package sentinel

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestAudioTranscription(t *testing.T) {
	const want = "0772"
	for _, tc := range []struct{ answer, outcome, stored string }{
		{"答案是：**０，７ ７-２**。", "correct", want},
		{"Zero seven seven two", "correct", want},
		{"零七七二", "correct", want},
		{"0773", "near", "0773"},
		{"0727", "partial", "0727"},
		{"`no_audio`", "unheard", "NO_AUDIO"},
		{"", "unknown", ""},
		{"772", "unknown", ""},
		{"0772 or 1772", "unknown", ""},
		{"NO_AUDIO 0772", "unknown", ""},
		{"Sorry, 0772 is a guess", "unknown", ""},
	} {
		if outcome, stored := audioOutcome(want, tc.answer); outcome != tc.outcome || stored != tc.stored {
			t.Errorf("%q: outcome=%s stored=%q", tc.answer, outcome, stored)
		}
	}
	if classify(errors.New("Audio input is not supported by this model")) != "unsupported" {
		t.Fatal("unsupported")
	}
}

func TestAudioVerdict(t *testing.T) {
	for _, tc := range []struct{ outcomes, audio, verdict string }{
		{"near", "correct", "screened"},
		{"error correct", "correct", "screened"},
		{"correct near partial", "correct", "screened"},
		{"correct unheard", "unknown", "inconclusive"},
		{"partial unknown", "unknown", "inconclusive"},
		{"unheard", "unheard", "audio_mismatch"},
		{"correct partial unheard", "partial", "audio_mismatch"},
		{"correct correct unsupported", "unsupported", "audio_unsupported"},
	} {
		var samples []Sample
		for _, outcome := range strings.Fields(tc.outcomes) {
			s := Sample{Kind: "audio", Outcome: outcome}
			if outcome == "error" {
				s.Error = "timeout" // failed attempt preceding a successful retry
			}
			samples = append(samples, s)
		}
		audio, verdict := audioVerdict(samples)
		if audio != tc.audio || verdict != tc.verdict {
			t.Errorf("%s: audio=%s verdict=%s", tc.outcomes, audio, verdict)
		}
	}
}

func TestAudioChallengeEncoding(t *testing.T) {
	const challenge = "0992"
	var body struct {
		Input []struct{ Content []map[string]string }
	}
	if err := json.Unmarshal(diagnosticBody(Sample{Kind: "audio", Challenge: challenge}), &body); err != nil {
		t.Fatal(err)
	}
	parts := body.Input[0].Content
	if len(parts) != 2 || parts[0]["text"] != audioPrompt || strings.Contains(parts[0]["text"], challenge) || parts[1]["type"] != "input_audio" {
		t.Fatal("answer must be sent only as audio")
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(parts[1]["audio_url"], "data:audio/wav;base64,"))
	const clip = 16000 * 2
	le := binary.LittleEndian
	if err != nil || len(raw) != 44+4*clip || string(raw[:4]) != "RIFF" || le.Uint32(raw[24:]) != 16000 || le.Uint32(raw[40:]) != 4*clip {
		t.Fatal("invalid WAV")
	}
	if len(digitPCM) != 10*clip {
		t.Fatal("incomplete speech asset")
	}
	for i, d := range challenge {
		start := int(d-'0') * clip
		data := raw[44+i*clip : 44+(i+1)*clip]
		if !bytes.Equal(data, digitPCM[start:start+clip]) || len(bytes.Trim(data, "\x00")) == 0 {
			t.Errorf("wrong or silent clip for digit %c at position %d", d, i)
		}
	}
}

func TestStrategiesAndAlias(t *testing.T) {
	c := defaults()
	for _, tc := range []struct {
		mode, audio string
		streak      int
		want        bool
	}{{"audio_only", "unheard", 0, false}, {"fingerprint_only", "", 0, true}, {"full", "correct", 0, true}, {"adaptive", "correct", 0, false}, {"adaptive", "not_expected", 0, true}, {"adaptive", "partial", 0, true}, {"adaptive", "correct", 11, true}} {
		s := c.Test
		s.Mode = tc.mode
		if needFP(s, c, tc.audio, tc.streak) != tc.want {
			t.Fatal(tc)
		}
	}
	c.Period = 0
	if needFP(c.Test, c, "correct", 11) {
		t.Fatal("period disabled")
	}
	c.Aliases["private"] = "gpt-5"
	for _, tc := range [][3]string{{"private", "gpt-5-2026-01-01", "matched"}, {"gpt-5-20260312", "gpt-5-2026-01-01", "version_drift"}, {"gpt-5-20260312", "gpt-5", "inconclusive"}, {"gpt-5", "gpt-4", "model_mismatch"}, {"gpt-5", "claude-4", "family_mismatch"}} {
		if compareModel(tc[0], tc[1], c) != tc[2] {
			t.Fatal(tc)
		}
	}
}

// The fake host behaves like an adversarial scheduler when a pin is missing.
// It never silently falls back to the requested credential.
type localHost struct {
	mu             sync.Mutex
	file           entry
	wrong, block   bool
	failure        string
	opened, closed chan struct{}
	calls          int
	err            error
}

func hostFixture() *localHost {
	return &localHost{file: entry{ID: "codex-A.json", Index: "index-A", Name: "codex-A.json", Provider: "codex", Source: "file", Email: "redacted@example.com"}, opened: make(chan struct{}, 1), closed: make(chan struct{})}
}
func (h *localHost) call(method string, req, out any) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	var x any
	switch method {
	case "host.auth.list":
		x = object{"files": []entry{h.file}}
	case "host.auth.get_runtime":
		x = object{"auth": h.file}
	case "host.auth.get":
		m := object{"type": "codex", "plan_type": "plus", "email": h.file.Email, "access_token": "SECRET_OAUTH", "account_id": "private-identity"}
		m["disabled"] = h.file.Disabled
		x = object{"name": h.file.Name, "auth_index": h.file.Index, "json": m}
	case "host.model.execute_stream":
		h.calls++
		q := req.(map[string]any)
		if q["auth_id"] != h.file.ID || q["forced_provider"] != "codex" || q["caller_scope"] != nil || q["headers"] != nil || q["host_callback_id"] != nil || strings.Contains(string(q["body"].([]byte)), "session") {
			h.err = errors.New("wrong pin or session metadata")
			return h.err
		}
		if h.failure != "" {
			h.file.Failed++
			return errors.New(h.failure)
		}
		select {
		case h.opened <- struct{}{}:
		default:
		}
		x = object{"stream_id": "stream-1"}
	case "host.model.stream_read":
		if h.block {
			h.mu.Unlock()
			<-h.closed
			h.mu.Lock()
			return context.Canceled
		}
		if !h.wrong {
			h.file.Success++
		}
		x = object{"done": true, "payload": []byte(`data: {"type":"response.completed","response":{"model":"returned-model","status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"NO_AUDIO"}]}],"usage":{"input_tokens":5,"output_tokens":2}}}`)}
	case "host.model.stream_close":
		select {
		case <-h.closed:
		default:
			close(h.closed)
		}
		return nil
	default:
		return errors.New("unexpected callback")
	}
	return json.Unmarshal([]byte(encode(x)), out)
}
func appFixture(t *testing.T) (*App, *localHost, target) {
	t.Helper()
	h := hostFixture()
	a, e := Open(t.TempDir(), h.call)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(a.Close)
	list, e := a.roster()
	if e != nil {
		t.Fatal(e)
	}
	for _, x := range list {
		return a, h, x
	}
	t.Fatal("no credential")
	return nil, nil, target{}
}
func waitJob(t *testing.T, a *App, id string) Job {
	t.Helper()
	for range 500 {
		var j Job
		if one(a.db, "SELECT data FROM jobs WHERE id=?", &j, id) == nil && j.Status != "running" {
			return j
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("job timeout")
	return Job{}
}
func TestPinnedProbeAndPrivacy(t *testing.T) {
	a, h, x := appFixture(t)
	opt := a.cfg.Test
	opt.Mode = "audio_only"
	id, e := a.start([]string{x.ID}, opt, "manual", "", false)
	if e != nil {
		t.Fatal(e)
	}
	j := waitJob(t, a, id)
	if j.Status != "completed" {
		t.Fatal(j)
	}
	var r Result
	if one(a.db, "SELECT data FROM results WHERE job=?", &r, id) != nil || r.Audio != "unheard" || r.Actual != "returned-model" || r.Tokens != 7 || h.err != nil {
		t.Fatal(r, h.err)
	}
	for _, op := range []string{"state", "detail", "history", "jobs", "trend"} {
		status, _, body := a.Handle("POST", []byte(encode(command{Op: op, ID: r.ID})))
		if status != 200 || !json.Valid(body) {
			t.Fatal(op, status, string(body))
		}
		for _, secret := range []string{"SECRET_OAUTH", "redacted@example.com", "private-identity", h.file.ID} {
			if bytes.Contains(body, []byte(secret)) {
				t.Fatal("secret in response")
			}
		}
	}
	path := filepath.Dir(a.lock.Name())
	a.Close()
	raw, e := os.ReadFile(filepath.Join(path, "sentinel.db"))
	if e != nil || bytes.Contains(raw, []byte("SECRET_OAUTH")) || bytes.Contains(raw, []byte(h.file.Email)) {
		t.Fatal("data leak", e)
	}
}
func TestProbeFailureAndRouting(t *testing.T) {
	a, h, x := appFixture(t)
	s := Snapshot{Test: a.cfg.Test, Config: a.cfg}
	s.Test.Mode = "audio_only"
	for _, tc := range [][3]string{{"429 SECRET_OAUTH", "error", "http_429"}, {"Audio input is not supported by this model", "audio_unsupported", ""}, {"", "routing_mismatch", "routing_mismatch"}} {
		h.failure = tc[0]
		h.wrong = h.failure == ""
		r := a.inspect(a.ctx, x, Job{}, s, nil)
		if r.Verdict != tc[1] || r.Error != tc[2] || strings.Contains(encode(r), "SECRET_OAUTH") {
			t.Fatal(r)
		}
	}
	s.Test.Mode = "fingerprint_only"
	if r := a.inspect(a.ctx, x, Job{}, s, nil); r.Error != "bank_unavailable" {
		t.Fatal(r)
	}
}
func TestPlanExclusionAndCancel(t *testing.T) {
	a, h, x := appFixture(t)
	h.block = true
	p := Plan{Name: "p", Interval: 120, Retest: 60, Zone: "UTC", Missed: "once", Test: a.cfg.Test}
	p.Test.Mode = "audio_only"
	id, _ := a.setPlan(p)
	other, _ := a.setPlan(p)
	jid, e := a.start(nil, p.Test, "plan", id, false)
	if e != nil {
		t.Fatal(e)
	}
	select {
	case <-h.opened:
	case <-time.After(2 * time.Second):
		t.Fatal("not opened")
	}
	if _, e = a.start(nil, p.Test, "plan", id, false); e != errBusy {
		t.Fatal(e)
	}
	if _, e = a.start(nil, p.Test, "plan", other, false); e != errEmpty {
		t.Fatal(e)
	}
	if _, e = a.command(command{Op: "cancel", ID: jid}); e != nil {
		t.Fatal(e)
	}
	if j := waitJob(t, a, jid); j.Status != "cancelled" {
		t.Fatal(j)
	}
	var state screening
	if err := optional(a.db, "SELECT data FROM accounts WHERE id=?", &state, x.ID); err != nil || state.LastResult != "" {
		t.Fatal(state, err)
	}
}
func TestWALRecoveryAndBudget(t *testing.T) {
	a, h, _ := appFixture(t)
	dir := filepath.Dir(a.lock.Name())
	if _, e := Open(dir, h.call); e == nil {
		t.Fatal("second worker admitted")
	}
	if !a.reserve(1) || a.reserve(1) {
		t.Fatal("budget")
	}
	if _, e := a.db.Exec("INSERT INTO jobs VALUES('old',1,?)", encode(Job{ID: "old", Status: "running"})); e != nil {
		t.Fatal(e)
	}
	a.Close()
	b, e := Open(dir, h.call)
	if e != nil {
		t.Fatal(e)
	}
	defer b.Close()
	var v int
	if b.db.QueryRow("PRAGMA user_version").Scan(&v) != nil || v != 3 || b.reserve(1) || waitJob(t, b, "old").Status != "interrupted" {
		t.Fatal("restart")
	}
}
func TestUnknownSchema(t *testing.T) {
	db, e := sql.Open("sqlite3", ":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	_, _ = db.Exec("PRAGMA user_version=4")
	if migrate(db) == nil {
		t.Fatal("schema downgrade")
	}
}
