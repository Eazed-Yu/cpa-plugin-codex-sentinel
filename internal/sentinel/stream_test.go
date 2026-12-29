package sentinel

import (
	"strings"
	"testing"
)

func TestResponseStreamSplitAndDeduplicate(t *testing.T) {
	const delta = `data: {"type":"response.output_text.delta","delta":"12 "}` + "\r\n\r\n" + `data: {"type":"response.output_text.delta","delta":"34"}`
	const text = `data: {"type":"response.output_text.done","text":"12 35"}`
	const item = `data: {"type":"response.output_item.done","item":{"type":"message","content":[{"type":"output_text","text":"12 36"}]}}`
	const empty = `data: {"type":"response.completed","response":{"status":"completed","model":"astra"}}`
	const final = `data: {"type":"response.completed","response":{"status":"completed","model":"astra","output":[{"type":"message","content":[{"type":"output_text","text":"12 37"}]}],"usage":{"input_tokens":18,"output_tokens":4}}}`
	for _, tc := range []struct {
		frames []string
		want   string
		tokens int
	}{
		{[]string{delta, empty}, "12 34", 0},
		{[]string{delta, text, empty}, "12 35", 0},
		{[]string{delta, text, item, empty}, "12 36", 0},
		{[]string{delta, text, item, final}, "12 37", 22},
	} {
		var p responseStream
		var s Sample
		_ = p.feed([]byte("event: response.output_text.delta"), false, &s)
		for _, f := range tc.frames {
			for i := range len(f) {
				if code := p.feed([]byte(f[i:i+1]), false, &s); code != "" {
					t.Fatal(code)
				}
			}
		}
		if !p.complete || p.text() != tc.want || s.Actual != "astra" || s.Tokens != tc.tokens || s.LastEvent != "response.completed" {
			t.Fatal(p.text(), s)
		}
		if code := p.feed([]byte("data: [DONE]\n\n"), true, &s); code != "" {
			t.Fatal(code)
		}
	}
}

func TestResponseStreamPartialAndRedaction(t *testing.T) {
	const prefix = `data: {"type":"response.output_text.delta","delta":"12 34 PRIVATE"}` + "\n\n"
	for _, tc := range []struct{ tail, want, detail string }{
		{"", "incomplete", "incomplete"},
		{`data: [DONE]`, "incomplete", "incomplete"},
		{`data: {"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"}}}`, "incomplete", "max_output_tokens"},
		{`data: {"type":"response.failed","response":{"error":{"code":"server_error","message":"PRIVATE-429"}}}`, "server_error", "server_error"},
		{`data: {"type":"error","code":"PRIVATE","message":"PRIVATE"}`, "response_failed", "response_failed"},
		{`data: {"type":"response.completed","response":{"status":"failed"}}`, "incomplete", "incomplete"},
		{`data: {"type":"response.completed","response":{"status":"completed","error":{"code":"server_error"}}}`, "server_error", "server_error"},
		{`data: {"type":"response.completed","response":{"status":"completed"}}` + "\n" + `data: {"type":"error","code":"rate_limit_exceeded"}`, "http_429", "http_429"},
		{`data: {"type":"response.completed"`, "invalid_event", "invalid_event"},
	} {
		var p responseStream
		s := Sample{Kind: "fingerprint"}
		code := p.feed([]byte(prefix+tc.tail), true, &s)
		answer, failure := p.failure(&s, code)
		if code != tc.want || failure != tc.want || answer != "" || s.StreamError != tc.detail || s.Answer != "12 34" || s.Numbers != 2 || strings.Contains(encode(s), "PRIVATE") || s.ReceivedBytes != len(prefix+tc.tail) {
			t.Fatalf("%s: code %q, diagnostic %+v", tc.want, code, s)
		}
	}
}
