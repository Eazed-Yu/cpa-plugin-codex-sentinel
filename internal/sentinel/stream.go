package sentinel

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"

	"cpa-plugin-codex-sentinel/internal/fingerprint"
)

type outputItem struct {
	Type    string
	Content []struct{ Type, Text string }
}

func (it outputItem) appendTo(dst *strings.Builder) {
	if it.Type == "message" {
		for _, c := range it.Content {
			if c.Type == "output_text" {
				dst.WriteString(c.Text)
			}
		}
	}
}

type responseError struct{ Code, Type, Message string }

type responseEvent struct {
	Type, Delta, Text, Code, Message string
	Error                            responseError
	Item                             outputItem
	Response                         struct {
		Status, Model string
		Output        []outputItem
		Error         responseError
		Incomplete    struct{ Reason string } `json:"incomplete_details"`
		Usage         struct {
			In  int `json:"input_tokens"`
			Out int `json:"output_tokens"`
		}
	}
}

// Responses can repeat the same text in deltas, output_text.done, item.done
// and completed. Prefer the most authoritative complete representation.
type responseStream struct {
	pending              []byte
	deltas, texts, items strings.Builder
	complete             bool
}

func (p *responseStream) text() string {
	if p.items.Len() > 0 {
		return p.items.String()
	}
	if p.texts.Len() > 0 {
		return p.texts.String()
	}
	return p.deltas.String()
}

func (p *responseStream) event(b []byte, s *Sample) string {
	if bytes.Equal(b, []byte("[DONE]")) {
		if !p.complete {
			return "incomplete"
		}
		return ""
	}
	var e responseEvent
	if json.Unmarshal(b, &e) != nil {
		return "invalid_event"
	}
	r := e.Response
	hasError := r.Error != (responseError{}) || e.Error != (responseError{})
	if e.Type == "response.failed" || e.Type == "error" || e.Type == "response.completed" && hasError {
		s.LastEvent = e.Type
		for _, detail := range []responseError{r.Error, e.Error, {Code: e.Code, Message: e.Message}} {
			code := classify(errors.New(strings.TrimSpace(detail.Code + " " + detail.Type + " " + detail.Message)))
			if code != "upstream" {
				return code
			}
		}
		return "response_failed"
	}
	// Persist only recognized event names and bounded error categories.
	if e.Type == "response.incomplete" || e.Type == "response.cancelled" || e.Type == "response.completed" {
		s.LastEvent = e.Type
		s.Tokens = r.Usage.In + r.Usage.Out
		if len(r.Output) > 0 {
			p.items.Reset()
			p.texts.Reset()
			p.deltas.Reset()
			for _, it := range r.Output {
				it.appendTo(&p.items)
			}
		}
		if e.Type != "response.completed" || r.Status != "completed" {
			switch r.Incomplete.Reason {
			case "max_output_tokens", "content_filter":
				s.StreamError = r.Incomplete.Reason
			}
			return "incomplete"
		}
		if modelPattern.MatchString(r.Model) {
			s.Actual = r.Model
		}
		p.complete = true
		return ""
	}
	if p.complete {
		return ""
	}
	switch e.Type {
	case "response.created", "response.in_progress", "response.output_item.added", "response.content_part.added", "response.reasoning_summary_text.delta":
	case "response.output_text.delta":
		p.deltas.WriteString(e.Delta)
	case "response.output_text.done":
		p.texts.WriteString(e.Text)
	case "response.output_item.done":
		e.Item.appendTo(&p.items)
	default:
		return ""
	}
	s.LastEvent = e.Type
	return ""
}

// CPA may deliver whole data: events without newlines, split one event over
// several callbacks, or batch several SSE lines in a single callback.
func (p *responseStream) feed(payload []byte, done bool, s *Sample) string {
	s.ReceivedBytes += len(payload)
	if s.ReceivedBytes > 4<<20 {
		return "response_too_large"
	}
	p.pending = append(p.pending, payload...)
	for len(p.pending) > 0 {
		line, rest, terminated := bytes.Cut(p.pending, []byte{'\n'})
		line = bytes.TrimSpace(line)
		b, data := bytes.CutPrefix(line, []byte("data:"))
		b = bytes.TrimSpace(b)
		if !terminated && !done {
			// Standalone SSE comments and event: lines may also lack an
			// ending newline. Only buffer fragments of data: lines.
			if !data && bytes.HasPrefix([]byte("data:"), line) {
				break
			}
			if data && !bytes.Equal(b, []byte("[DONE]")) && (!bytes.HasSuffix(b, []byte("}")) || !json.Valid(b)) {
				break
			}
		}
		p.pending = rest
		if data && len(b) > 0 {
			if code := p.event(b, s); code != "" {
				return code
			}
		}
	}
	if done && !p.complete {
		return "incomplete"
	}
	return ""
}

func (p *responseStream) partial(s *Sample, code string) string {
	if s.StreamError == "" {
		s.StreamError = code
	}
	if s.Kind == "fingerprint" {
		// A single oversize frame must not trigger an unbounded diagnostic parse.
		text := p.text()
		text = text[:min(len(text), maxFingerprintText)]
		s.Numbers = len(fingerprint.ParseNumbers(text))
		if code != "cancelled" {
			s.Answer = numberExcerpt(text)
		}
	}
	return p.text()
}

func (p *responseStream) failure(s *Sample, code string) (string, string) {
	p.partial(s, code)
	return "", code
}

const (
	maxFingerprintText = 16 << 10
	firstNumberTimeout = 30 * time.Second
	numberIdleTimeout  = 15 * time.Second
	finishTimeout      = 30 * time.Second
)

type streamChunk struct {
	Payload []byte
	Done    bool
	Error   string
	err     error
}

// The ABI read is synchronous and may outlive stream_close. Keep it off the
// deadline path and never let a late callback touch the sample or tracker.
func (a *App) streamChunks(h streamHandle, reads <-chan struct{}) <-chan streamChunk {
	// One reply per request. A read finishing after cancellation can drop
	// its result into the buffer and exit without waiting for the caller.
	chunks := make(chan streamChunk, 1)
	a.spawn(func() {
		defer close(chunks)
		for range reads {
			var c streamChunk
			c.err = a.call(h.method("stream_read"), map[string]string{"stream_id": h.ID}, &c)
			chunks <- c
		}
	})
	return chunks
}

func (a *App) readStream(ctx context.Context, h streamHandle, s *Sample, start time.Time, t target) (string, string) {
	reads := make(chan struct{}, 1)
	chunks := a.streamChunks(h, reads)
	var interrupted bool
	defer func() {
		close(reads)
		if !interrupted {
			a.closeStream(h)
			return
		}
		// Keep a stuck host call within the same account/concurrency bound
		// as a late execute_stream. Unload must still wait for both calls.
		a.mu.Lock()
		a.opening[t.ID] = true
		a.mu.Unlock()
		a.spawn(func() {
			defer func() {
				a.mu.Lock()
				delete(a.opening, t.ID)
				a.mu.Unlock()
			}()
			a.closeStream(h)
			for range chunks {
			}
		})
	}()

	var p responseStream
	var audioError []byte
	var nextUpdate int64
	var highWater int
	timer := time.NewTimer(time.Until(start.Add(firstNumberTimeout)))
	defer timer.Stop()
	reason := "fingerprint_stalled"
	if s.Kind != "fingerprint" {
		timer.Stop()
	}
	for {
		reads <- struct{}{}
		var c streamChunk
		var ok bool
		select {
		case <-ctx.Done():
			interrupted = true
			return p.failure(s, classify(ctx.Err()))
		case <-timer.C:
			interrupted = true
			if reason == "fingerprint_overrun" && s.Numbers >= s.ExpectedCount {
				// The target is already complete. A missing terminal event must
				// not discard usable fingerprint evidence. Keep the stream error
				// for diagnostics while allowing probe to parse and rank it.
				return p.partial(s, reason), ""
			}
			return p.failure(s, reason)
		case c, ok = <-chunks:
		}
		if ctx.Err() != nil {
			interrupted = true
			return p.failure(s, classify(ctx.Err()))
		}
		if !ok {
			return p.failure(s, "incomplete")
		}
		if c.err != nil {
			return p.failure(s, classify(c.err))
		}
		if c.Error != "" {
			return p.failure(s, classify(errors.New(c.Error)))
		}
		// Raw HTTP errors are not SSE. Only recognize explicit unsupported
		// audio; never store arbitrary error bodies or treat them as answers.
		if h.isolated && h.Status >= 400 {
			if len(audioError)+len(c.Payload) > 16<<10 {
				return "", "http_" + strconv.Itoa(h.Status)
			}
			audioError = append(audioError, c.Payload...)
			if !c.Done {
				continue
			}
			if classify(errors.New(string(audioError))) == "unsupported" {
				return "", "unsupported"
			}
			return "", "http_" + strconv.Itoa(h.Status)
		}
		if len(c.Payload) > 0 {
			s.ProgressMS = time.Since(start).Milliseconds()
			if s.ReceivedBytes == 0 {
				s.TTFB = s.ProgressMS
			}
		}
		wasComplete := p.complete
		previous := p.text()
		if code := p.feed(c.Payload, c.Done, s); code != "" {
			return p.failure(s, code)
		}
		if s.Kind == "question" && len(p.text()) > 16<<10 {
			return p.failure(s, "response_too_large")
		}
		if s.Kind == "fingerprint" && previous != p.text() {
			// Bound repeated parsing even if the upstream ignores max_output_tokens.
			if len(p.text()) > maxFingerprintText {
				return p.failure(s, "response_too_large")
			}
			s.Numbers = len(fingerprint.ParseNumbers(p.text()))
		}
		if p.complete && !wasComplete {
			// CPA records success on EOF. Bound the drain even when more
			// frames arrive. A missing terminal event is handled by the
			// fingerprint overrun fallback after the longer grace period.
			reason = "incomplete"
			timer.Reset(time.Second)
		} else if !p.complete && s.Numbers > highWater && highWater < s.ExpectedCount {
			highWater = s.Numbers
			if highWater >= s.ExpectedCount {
				// More numbers must not extend the terminal-event deadline.
				reason = "fingerprint_overrun"
				timer.Reset(finishTimeout)
			} else {
				timer.Reset(numberIdleTimeout)
			}
		}
		if t.watch != nil && len(c.Payload) > 0 && (s.ProgressMS >= nextUpdate || p.complete) {
			t.watch.receive(*s)
			nextUpdate = s.ProgressMS + 200
		}
		if c.Done {
			return p.text(), ""
		}
	}
}
