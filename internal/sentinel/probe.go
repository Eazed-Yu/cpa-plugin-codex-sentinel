package sentinel

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"math"
	"math/rand/v2"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const audioPrompt = "不使用工具。音频里有一串蜂鸣声。按顺序用 L 表示长音、S 表示短音，只输出字母序列。如果未收到音频，只输出 NO_AUDIO。"

func tones() string {
	seq := []byte("LS")
	for len(seq) < 7 {
		seq = append(seq, "LS"[rand.IntN(2)])
	}
	rand.Shuffle(len(seq), func(i, j int) { seq[i], seq[j] = seq[j], seq[i] })
	return string(seq)
}
func wav(seq string) string {
	const rate = 8000
	pcm := make([]int16, 1200, rate*6)
	for _, tone := range seq {
		n := rate * 16 / 100
		if tone == 'L' {
			n = rate / 2
		}
		for i := range n {
			fade := float64(min(64, i, n-i)) / 64
			pcm = append(pcm, int16(fade*21000*math.Sin(2*math.Pi*660*float64(i)/rate)))
		}
		pcm = append(pcm, make([]int16, rate/5)...)
	}
	buf := new(bytes.Buffer)
	le := binary.LittleEndian
	size := uint32(2 * len(pcm))
	buf.WriteString("RIFF")
	binary.Write(buf, le, size+36)
	buf.WriteString("WAVEfmt ")
	binary.Write(buf, le, []uint32{16, 65537, rate, rate * 2, 16<<16 | 2})
	buf.WriteString("data")
	binary.Write(buf, le, size)
	binary.Write(buf, le, pcm)
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}
func audioOutcome(want, answer string) (string, string) {
	x := strings.ToUpper(strings.TrimSpace(answer))
	if x == "NO_AUDIO" {
		return "unheard", x
	}
	if x == "" {
		return "unknown", ""
	}
	x = strings.NewReplacer(" ", "", "-", "", ",", "", "\n", "", "，", "").Replace(x)
	if x == want {
		return "correct", x
	}
	if len(x) >= 2 && len(x) <= 32 && strings.Trim(x, "LS") == "" {
		return "partial", x
	}
	return "unheard", ""
}

var statusPattern = regexp.MustCompile(`(?:^|\b(?:http|status(?: code)?)[:= ]+)([45]\d\d)\b`)

func classify(e error) string {
	if e == nil {
		return ""
	}
	if errors.Is(e, context.Canceled) {
		return "cancelled"
	}
	if errors.Is(e, context.DeadlineExceeded) {
		return "timeout"
	}
	var status interface{ StatusCode() int }
	code := 0
	if errors.As(e, &status) {
		code = status.StatusCode()
	}
	s := strings.ToLower(e.Error())
	if code == 0 {
		if m := statusPattern.FindStringSubmatch(s); m != nil {
			code, _ = strconv.Atoi(m[1])
		}
	}
	if code == 429 || code == 401 || code == 403 {
		return "http_" + strconv.Itoa(code)
	}
	if strings.Contains(s, "audio input is not supported") || strings.Contains(s, "does not support audio") {
		return "unsupported"
	}
	if strings.Contains(s, "timeout") || strings.Contains(s, "deadline exceeded") {
		return "timeout"
	}
	if code > 0 {
		return "http_" + strconv.Itoa(code)
	}
	switch {
	case strings.Contains(s, "connection reset"):
		return "connection_reset"
	case strings.Contains(s, "unexpected eof"), s == "eof":
		return "unexpected_eof"
	case strings.Contains(s, "connection closed"), strings.Contains(s, "websocket: close"):
		return "connection_closed"
	case strings.Contains(s, "rate_limit_exceeded"):
		return "http_429"
	case strings.Contains(s, "server_error"):
		return "server_error"
	case strings.Contains(s, "overloaded"):
		return "overloaded"
	}
	return "upstream"
}

// Only diagnostic input is sent. No caller scope, session id, cache key or request headers are copied.
func diagnosticBody(s Sample) []byte {
	prompt := s.Challenge
	var parts []map[string]string
	if s.Kind == "audio" {
		prompt = audioPrompt
	}
	parts = append(parts, map[string]string{"type": "input_text", "text": prompt})
	if s.Kind == "audio" {
		parts = append(parts, map[string]string{"type": "input_audio", "audio_url": "data:audio/wav;base64," + wav(s.Challenge)})
	}
	body := map[string]any{"model": s.Model, "stream": true, "store": false, "instructions": "Follow the user request exactly. Do not use tools.", "input": []any{map[string]any{"role": "user", "content": parts}}}
	if s.Kind == "question" {
		body["max_output_tokens"] = 2048
	}
	if s.Kind == "fingerprint" {
		// Allow room for reasoning and separators around the 292–332 numbers.
		body["max_output_tokens"] = 2048
		// CPA v8.1.40 advertises low as Astra's minimum effort.
		if s.Model == "gpt-6.3-astra" {
			body["reasoning"] = map[string]string{"effort": "low"}
		}
	}
	return []byte(encode(body))
}

func request(t target, s Sample) map[string]any {
	return map[string]any{"entry_protocol": "openai-response", "exit_protocol": "openai-response", "forced_provider": "codex", "auth_id": t.file.ID, "model": s.Model, "stream": true, "body": diagnosticBody(s)}
}

type streamHandle struct {
	isolated bool
	ID       string      `json:"stream_id"`
	Headers  http.Header `json:"headers"`
	Status   int         `json:"status_code"`
}

func (h streamHandle) method(op string) string {
	if h.isolated {
		return "host.http." + op
	}
	return "host.model." + op
}
func (a *App) closeStream(h streamHandle) {
	if h.ID != "" {
		_ = a.call(h.method("stream_close"), map[string]string{"stream_id": h.ID}, &struct{}{})
	}
}

// The synchronous ABI has no cancel handle before execute_stream returns.
// Drain late handles within this instance's lifetime, even after the job times out.
func (a *App) openStream(ctx context.Context, account string, req object, isolated bool) (streamHandle, error) {
	type answer struct {
		h streamHandle
		e error
	}
	ch := make(chan answer)
	a.spawn(func() {
		var r answer
		func() {
			defer func() {
				a.mu.Lock()
				delete(a.opening, account)
				a.mu.Unlock()
				if recover() != nil {
					r.e = errors.New("host_callback_failed")
				}
			}()
			if !isolated {
				r.e = a.call("host.model.execute_stream", req, &r.h)
				return
			}
			r.h.isolated = true
			var op struct {
				ID string `json:"operation_id"`
			}
			if a.call("host.http.operation_open", struct{}{}, &op) != nil || op.ID == "" {
				r.e = errors.New("operation_unavailable")
				return
			}
			req["operation_id"] = op.ID
			cancel := func() { _ = a.call("host.http.cancel", object{"operation_id": op.ID}, &struct{}{}) }
			if ctx.Err() != nil {
				cancel()
				r.e = ctx.Err()
				return
			}
			done := make(chan struct{})
			stop := context.AfterFunc(ctx, func() { defer close(done); cancel() })
			defer func() {
				if !stop() {
					<-done
				}
			}()
			r.e = a.call("host.http.do_stream", req, &r.h)
		}()
		select {
		case ch <- r:
		case <-ctx.Done():
			a.closeStream(r.h)
		}
	})
	select {
	case r := <-ch:
		return r.h, r.e
	case <-ctx.Done():
		return streamHandle{}, ctx.Err()
	}
}
func (a *App) probe(parent context.Context, t target, c Config, s *Sample) (string, bool) {
	start := time.Now()
	defer func() {
		s.Elapsed = time.Since(start).Milliseconds()
		if s.Error == "routing_mismatch" || s.Error == "config_changed" || s.Error == "isolated_blocked" {
			s.Answer, s.Numbers = "", 0
		}
	}()
	ctx, cancel := context.WithTimeout(parent, time.Duration(c.Timeout)*time.Second)
	defer cancel()
	var credential isolatedCredential
	before, e := a.freshCredential(t, &credential)
	if e != nil || !t.strong {
		s.Error = "routing_mismatch"
		return "", false
	}
	if before.Disabled != t.Disabled || before.Priority != t.Priority || before.present != t.present {
		s.Error = "config_changed"
		return "", false
	}
	if t.Disabled {
		if before.Cooling || before.IsolationKey != t.IsolationKey {
			s.Error = "isolated_blocked"
			return "", false
		}
		if s.Error = credential.check(); s.Error != "" {
			return "", false
		}
	}
	if ctx.Err() != nil {
		s.Error = classify(ctx.Err())
		return "", false
	}
	a.mu.Lock()
	if t.Disabled && !a.stillObserving(t) {
		a.mu.Unlock()
		s.Error = "isolated_blocked"
		return "", false
	}
	if a.opening[t.ID] || len(a.opening) >= a.cfg.Concurrency {
		a.mu.Unlock()
		s.Error = "bootstrap_busy"
		return "", false
	}
	if !a.charge(t.ID, c.Budget, s.Attempt > 1) {
		a.mu.Unlock()
		s.Error = "budget"
		return "", false
	}
	a.opening[t.ID] = true
	a.mu.Unlock()
	openCtx := ctx
	if s.Kind == "fingerprint" {
		var stop context.CancelFunc
		openCtx, stop = context.WithDeadline(ctx, start.Add(firstNumberTimeout))
		defer stop()
	}
	var req object
	if t.Disabled {
		req = credential.request(diagnosticBody(*s))
	} else {
		req = request(t, *s)
	}
	h, e := a.openStream(openCtx, t.ID, req, t.Disabled)
	var text string
	switch {
	case e == context.DeadlineExceeded && openCtx.Err() != nil && ctx.Err() == nil:
		s.Error = "fingerprint_stalled"
	case e != nil:
		s.Error = classify(e)
	case h.ID == "":
		s.Error = "incomplete"
	case t.Disabled && s.Kind == "audio" && (h.Status == http.StatusBadRequest || h.Status == http.StatusUnprocessableEntity):
		_, s.Error = a.readStream(ctx, h, s, start, t)
	case h.Status >= 400 || t.Disabled && h.Status != 200:
		a.closeStream(h)
		s.Error = "http_" + strconv.Itoa(h.Status)
	default:
		text, s.Error = a.readStream(ctx, h, s, start, t)
	}
	if t.Disabled && s.Error == "http_429" {
		a.mu.Lock()
		if a.backoff(t.ID, h.Headers) != nil {
			s.Error = "commit_failed"
		}
		a.mu.Unlock()
	}
	if ctx.Err() != nil {
		s.Error = classify(ctx.Err())
		return "", true
	}
	// Only native attempts have CPA counter evidence. HTTP probes instead
	// require the same disabled file revision and observation grant after EOF.
	after, e := a.fresh(t)
	if e == nil && (after.Priority != t.Priority || after.present != t.present || after.Disabled != t.Disabled || before.Priority != t.Priority) {
		s.Error = "config_changed"
		return "", true
	}
	if t.Disabled {
		a.mu.Lock()
		allowed := a.stillObserving(t)
		a.mu.Unlock()
		if e != nil || after.IsolationKey != t.IsolationKey || after.Cooling || !allowed && s.Error == "" {
			s.Error = "isolated_blocked"
			return "", true
		}
	} else if e != nil || s.Error == "" && after.file.Success <= before.file.Success || s.Error == "unsupported" && after.file.Failed <= before.file.Failed {
		s.Error = "routing_mismatch"
		return "", true
	}
	if s.Error == "unsupported" && s.Kind == "audio" {
		s.Outcome = "unsupported"
		s.Error = ""
	}
	return text, true
}
