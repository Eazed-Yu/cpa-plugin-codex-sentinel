package sentinel

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"math"
	"math/rand/v2"
	"net/http"
	"strconv"
	"strings"
	"sync"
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
	for _, n := range []int{429, 401, 403} {
		if code == n || strings.Contains(s, strconv.Itoa(n)) {
			return "http_" + strconv.Itoa(n)
		}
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
	return "upstream"
}

// Only diagnostic input is sent. No caller scope, session id, cache key or request headers are copied.
func request(t target, s Sample) map[string]any {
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
	return map[string]any{"entry_protocol": "openai-response", "exit_protocol": "openai-response", "forced_provider": "codex", "auth_id": t.file.ID, "model": s.Model, "stream": true, "body": []byte(encode(body))}
}

type streamHandle struct {
	ID      string      `json:"stream_id"`
	Headers http.Header `json:"headers"`
	Status  int         `json:"status_code"`
}

func (a *App) closeStream(id string) {
	if id != "" {
		_ = a.call("host.model.stream_close", map[string]string{"stream_id": id}, &struct{}{})
	}
}

// The synchronous ABI has no cancel handle before execute_stream returns.
// Drain late handles within this instance's lifetime, even after the job times out.
func (a *App) openStream(ctx context.Context, account string, req any) (streamHandle, error) {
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
			r.e = a.call("host.model.execute_stream", req, &r.h)
		}()
		select {
		case ch <- r:
		case <-ctx.Done():
			a.closeStream(r.h.ID)
		}
	})
	select {
	case r := <-ch:
		return r.h, r.e
	case <-ctx.Done():
		return streamHandle{}, ctx.Err()
	}
}
func (a *App) readStream(ctx context.Context, h streamHandle, s *Sample, start time.Time) (string, string) {
	closeStream := sync.OnceFunc(func() { a.closeStream(h.ID) })
	defer closeStream()
	stop := context.AfterFunc(ctx, closeStream)
	defer stop()
	var data []byte
	for {
		var c struct {
			Payload []byte
			Done    bool
			Error   string
		}
		err := a.call("host.model.stream_read", map[string]string{"stream_id": h.ID}, &c)
		if ctx.Err() != nil {
			return "", classify(ctx.Err())
		}
		if err != nil {
			return "", classify(err)
		}
		if c.Error != "" {
			return "", classify(errors.New(c.Error))
		}
		if len(c.Payload) > 0 && len(data) == 0 {
			s.TTFB = time.Since(start).Milliseconds()
		}
		if len(data) > 0 && data[len(data)-1] != '\n' && bytes.HasPrefix(c.Payload, []byte("data:")) {
			data = append(data, '\n')
		}
		data = append(data, c.Payload...)
		if len(data) > 4<<20 {
			return "", "response_too_large"
		}
		if c.Done {
			break
		}
	}
	return parseEvents(data, s)
}
func parseEvents(data []byte, s *Sample) (string, string) {
	type item struct {
		Type    string
		Content []struct {
			Text string
			Type string
		}
	}
	var text strings.Builder
	complete := false
	for line := range bytes.Lines(data) {
		b, ok := bytes.CutPrefix(bytes.TrimSpace(line), []byte("data:"))
		if !ok {
			continue
		}
		var ev struct {
			Type     string
			Item     item
			Response struct {
				Status, Model string
				Output        []item
				Usage         struct {
					In  int `json:"input_tokens"`
					Out int `json:"output_tokens"`
				}
			}
		}
		if json.Unmarshal(b, &ev) != nil {
			continue
		}
		r := ev.Response
		switch ev.Type {
		case "response.failed", "error":
			return "", classify(errors.New(string(b)))
		case "response.output_item.done":
			r.Output = []item{ev.Item}
		case "response.completed":
			if r.Status != "completed" {
				return "", "incomplete"
			}
			complete = true
			if modelPattern.MatchString(r.Model) {
				s.Actual = r.Model
			}
			s.Tokens = r.Usage.In + r.Usage.Out
			if len(r.Output) > 0 {
				text.Reset()
			}
		default:
			continue
		}
		for _, it := range r.Output {
			if it.Type == "message" {
				for _, c := range it.Content {
					if c.Type == "output_text" {
						text.WriteString(c.Text)
					}
				}
			}
		}
	}
	if !complete {
		return "", "incomplete"
	}
	return text.String(), ""
}
func (a *App) probe(parent context.Context, t target, c Config, s *Sample) (string, bool) {
	start := time.Now()
	defer func() { s.Elapsed = time.Since(start).Milliseconds() }()
	ctx, cancel := context.WithTimeout(parent, time.Duration(c.Timeout)*time.Second)
	defer cancel()
	before, e := a.fresh(t)
	if e != nil || !t.strong {
		s.Error = "routing_mismatch"
		return "", false
	}
	if ctx.Err() != nil {
		s.Error = classify(ctx.Err())
		return "", false
	}
	a.mu.Lock()
	if a.opening[t.ID] || len(a.opening) >= c.Concurrency {
		a.mu.Unlock()
		s.Error = "bootstrap_busy"
		return "", false
	}
	if !a.reserve(c.Budget) {
		a.mu.Unlock()
		s.Error = "budget"
		return "", false
	}
	a.opening[t.ID] = true
	a.mu.Unlock()
	h, e := a.openStream(ctx, t.ID, request(t, *s))
	var text string
	switch {
	case e != nil:
		s.Error = classify(e)
	case h.ID == "":
		s.Error = "incomplete"
	case h.Status >= 400:
		a.closeStream(h.ID)
		s.Error = "http_" + strconv.Itoa(h.Status)
	default:
		text, s.Error = a.readStream(ctx, h, s, start)
	}
	if ctx.Err() != nil {
		s.Error = classify(ctx.Err())
		return "", true
	}
	// v8.1.40 pins every attempt. Require corroborating runtime accounting after EOF.
	after, e := a.fresh(t)
	if e == nil && (after.Priority != t.Priority || after.present != t.present || after.Disabled != t.Disabled || before.Priority != t.Priority) {
		s.Error = "config_changed"
		return "", true
	}
	if e != nil || s.Error == "" && after.file.Success <= before.file.Success || s.Error == "unsupported" && after.file.Failed <= before.file.Failed {
		s.Error = "routing_mismatch"
		return "", true
	}
	if s.Error == "unsupported" && s.Kind == "audio" {
		s.Outcome = "unsupported"
		s.Error = ""
	}
	return text, true
}
