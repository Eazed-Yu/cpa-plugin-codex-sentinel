package sentinel

import (
	"context"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func TestFingerprintStreamDeadlines(t *testing.T) {
	const (
		digit      = `data: {"type":"response.output_text.delta","delta":"12 "}`
		full       = `data: {"type":"response.output_text.delta","delta":"12 13 14 "}`
		nonNumeric = `data: {"type":"response.reasoning_summary_text.delta","delta":"12 13 14"}`
		completed  = `data: {"type":"response.completed","response":{"status":"completed"}}`
	)
	for _, tc := range []struct {
		name              string
		first, repeat     string
		want, streamError string
		seconds, count    int
		wantText          bool
	}{
		{"reasoning only", nonNumeric, nonNumeric, "fingerprint_stalled", "fingerprint_stalled", 30, 0, false},
		{"heartbeats after first digit", digit, ": ping", "fingerprint_stalled", "fingerprint_stalled", 15, 1, false},
		{"collected numbers survive missing completion", full, digit, "", "fingerprint_overrun", 30, -1, true},
		{"completion without EOF", completed, ": ping", "incomplete", "incomplete", 1, 0, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				a := &App{opening: make(map[string]bool)}
				first := true
				closed := 0
				a.call = func(method string, _, out any) error {
					if method == "host.model.stream_close" {
						closed++
						return nil
					}
					c := out.(*streamChunk)
					if first {
						first = false
						c.Payload = []byte(tc.first)
					} else {
						time.Sleep(900 * time.Millisecond)
						c.Payload = []byte(tc.repeat)
					}
					return nil
				}
				s := Sample{Kind: "fingerprint", ExpectedCount: 3}
				start := time.Now()
				text, code := a.readStream(t.Context(), streamHandle{ID: "stream"}, &s, start, target{})
				if (tc.wantText && text == "") || (!tc.wantText && text != "") || code != tc.want || s.StreamError != tc.streamError || tc.count >= 0 && s.Numbers != tc.count || time.Since(start) != time.Duration(tc.seconds)*time.Second {
					t.Fatalf("after %v: %q %s %+v", time.Since(start), text, code, s)
				}
				a.wg.Wait()
				if closed != 1 || len(a.opening) != 0 {
					t.Fatalf("closes=%d, outstanding=%v", closed, a.opening)
				}
			})
		})
	}
}

func TestCancelledFingerprintDoesNotWaitForStuckHost(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		a := &App{opening: make(map[string]bool)}
		release := make(chan struct{})
		first := true
		a.call = func(method string, _, out any) error {
			if method == "host.model.stream_close" {
				<-release
				return nil
			}
			c := out.(*streamChunk)
			if first {
				first = false
				c.Payload = []byte(`data: {"type":"response.output_text.delta","delta":"PRIVATE 7 8 9"}`)
			} else {
				cancel()
				<-release
				c.Done = true
			}
			return nil
		}
		s := Sample{Kind: "fingerprint", ExpectedCount: 317}
		text, code := a.readStream(ctx, streamHandle{ID: "stream"}, &s, time.Now(), target{Account: Account{ID: "a"}})
		held := a.opening["a"]
		close(release)
		a.wg.Wait()
		if !held || a.opening["a"] || code != "cancelled" || text != "" || s.Answer != "" || s.Numbers != 3 || strings.Contains(encode(s), "PRIVATE") {
			t.Fatalf("held=%t, code=%q, sample=%+v", held, code, s)
		}
	})
}

func TestFingerprintProgressAllowsNormalCompletion(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := &App{}
		frames := []string{
			`data: {"type":"response.output_text.delta","delta":"1 "}`,
			`data: {"type":"response.output_text.delta","delta":"2 "}`,
			`data: {"type":"response.output_text.delta","delta":"3 "}`,
			`data: {"type":"response.completed","response":{"status":"completed","usage":{"output_tokens":6}}}`,
		}
		a.call = func(method string, _, out any) error {
			if method == "host.model.stream_close" {
				return nil
			}
			if len(frames) > 1 {
				time.Sleep(12 * time.Second)
			} else {
				time.Sleep(2 * time.Second)
			}
			c := out.(*streamChunk)
			c.Payload, frames = []byte(frames[0]), frames[1:]
			c.Done = len(frames) == 0
			return nil
		}
		s := Sample{Kind: "fingerprint", ExpectedCount: 3}
		text, code := a.readStream(t.Context(), streamHandle{ID: "stream"}, &s, time.Now(), target{})
		if code != "" || text != "1 2 3 " || s.Tokens != 6 || s.Numbers != 3 {
			t.Fatalf("%q %s %+v", text, code, s)
		}
	})
}
