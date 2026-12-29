package sentinel

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"time"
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

func (p *responseStream) failure(s *Sample, code string) (string, string) {
	if s.StreamError == "" {
		s.StreamError = code
	}
	if s.Kind == "fingerprint" && code != "cancelled" {
		s.Answer = numberExcerpt(p.text())
		s.Numbers = len(strings.Fields(s.Answer))
	}
	return "", code
}

func (a *App) readStream(ctx context.Context, h streamHandle, s *Sample, start time.Time, watch *tracker) (string, string) {
	closeStream := sync.OnceFunc(func() { a.closeStream(h.ID) })
	defer closeStream()
	stop := context.AfterFunc(ctx, closeStream)
	defer stop()
	var p responseStream
	var drain *time.Timer
	var nextUpdate int64
	for {
		var c struct {
			Payload []byte
			Done    bool
			Error   string
		}
		err := a.call("host.model.stream_read", map[string]string{"stream_id": h.ID}, &c)
		if ctx.Err() != nil {
			return p.failure(s, classify(ctx.Err()))
		}
		if err != nil {
			return p.failure(s, classify(err))
		}
		if c.Error != "" {
			return p.failure(s, classify(errors.New(c.Error)))
		}
		if len(c.Payload) > 0 {
			s.ProgressMS = time.Since(start).Milliseconds()
			if s.ReceivedBytes == 0 {
				s.TTFB = s.ProgressMS
			}
		}
		if code := p.feed(c.Payload, c.Done, s); code != "" {
			return p.failure(s, code)
		}
		if watch != nil && len(c.Payload) > 0 && (s.ProgressMS >= nextUpdate || p.complete) {
			watch.receive(*s, p.text())
			nextUpdate = s.ProgressMS + 200
		}
		if c.Done {
			return p.text(), ""
		}
		if p.complete && drain == nil {
			// CPA records credential success on EOF. Give it a short grace
			// period, then cancel any blocked read via the stream handle.
			// probe still requires positive runtime accounting on this path.
			grace := time.Second
			if deadline, ok := ctx.Deadline(); ok {
				grace = min(grace, time.Until(deadline)/2)
			}
			drain = time.AfterFunc(grace, closeStream)
			defer drain.Stop()
		}
	}
}
