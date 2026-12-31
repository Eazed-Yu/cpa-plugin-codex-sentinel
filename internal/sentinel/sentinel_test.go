package sentinel

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestAudio(t *testing.T) {
	want := "LSLLSLS"
	for _, tc := range []struct{ answer, state string }{{"l s l l s l s", "correct"}, {"SLSS", "partial"}, {"NO_AUDIO", "unheard"}, {"", "unknown"}, {"Sorry", "unheard"}} {
		if got, _ := audioOutcome(want, tc.answer); got != tc.state {
			t.Fatal(tc, got)
		}
	}
	seq := tones()
	raw, err := base64.StdEncoding.DecodeString(wav(seq))
	if err != nil || !strings.Contains(seq, "L") || !strings.Contains(seq, "S") || !bytes.Equal(raw[:4], []byte("RIFF")) || int(binary.LittleEndian.Uint32(raw[40:])) != len(raw)-44 {
		t.Fatal("invalid WAV")
	}
	if classify(errors.New("Audio input is not supported by this model")) != "unsupported" {
		t.Fatal("unsupported")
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
func TestHealthTransitions(t *testing.T) {
	c := defaults()
	h := Health{Health: "unknown"}
	r := evidence{fingerprint: true, Result: Result{Job: "one", Time: 1000, Model: c.PolicyModel, Verdict: "model_mismatch"}}
	advance(&h, r, c, false)
	if h.Bad != 0 {
		t.Fatal("manual")
	}
	advance(&h, r, c, true)
	if h.Health != "suspect" {
		t.Fatal(h)
	}
	r.Time += 600
	advance(&h, r, c, true)
	if h.Bad != 1 {
		t.Fatal("duplicate")
	}
	r.Job = "two"
	r.Time = 1100
	advance(&h, r, c, true)
	if h.Bad != 1 {
		t.Fatal("too early")
	}
	for _, code := range []string{"http_429", "http_401", "http_403", "timeout", "fingerprint_stalled", "fingerprint_overrun", "bank_unavailable", "insufficient_samples", "routing_mismatch", "config_changed", "cancelled"} {
		x := r
		x.Time = 2000
		x.fail(code)
		advance(&h, x, c, true)
		if h.Bad != 1 || h.LastValid != "model_mismatch" || h.Health != "suspect" {
			t.Fatal(code, h)
		}
	}
	r.Time = 2000
	if advance(&h, r, c, true) != "confirmed_anomaly" || h.Health != "degraded" {
		t.Fatal(h)
	}
	r.Verdict = "matched"
	r.Time += 400
	r.Job = "three"
	advance(&h, r, c, true)
	if h.Health != "recovering" {
		t.Fatal(h)
	}
	r.Job = "four"
	r.Time += 400
	advance(&h, r, c, true)
	if h.Health != "healthy" || h.Good != 2 || h.Recovered != r.Time {
		t.Fatal(h)
	}
	r.Model = "other"
	if vote(r, c) != 0 {
		t.Fatal("unrelated model")
	}
	r.Model = c.PolicyModel
	r.fingerprint = false
	r.Verdict = "audio_mismatch"
	if vote(r, c) != 0 {
		t.Fatal("audio voted")
	}
}

// The fake host behaves like an adversarial scheduler when a pin is missing.
// It never silently falls back to the requested credential.
type localHost struct {
	mu                    sync.Mutex
	file                  entry
	present, wrong, block bool
	failure               string
	opened, closed        chan struct{}
	calls, patches        int
	err                   error
}

func hostFixture() *localHost {
	return &localHost{file: entry{ID: "codex-A.json", Index: "index-A", Name: "codex-A.json", Provider: "codex", Source: "file", Email: "redacted@example.com", Priority: 100}, present: true, opened: make(chan struct{}, 1), closed: make(chan struct{})}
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
		if h.present {
			m["priority"] = h.file.Priority
		}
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
	id, e := a.start([]string{x.ID}, opt, "manual", false, "", false)
	if e != nil {
		t.Fatal(e)
	}
	j := waitJob(t, a, id)
	if j.Status != "completed" {
		t.Fatal(j)
	}
	var r Result
	if one(a.db, "SELECT data FROM results WHERE job=?", &r, id) != nil || r.Audio != "unheard" || r.Actual != "returned-model" || r.Tokens != 7 || r.Health != "unknown" || h.err != nil {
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
		if r.Verdict != tc[1] || r.Error != tc[2] || vote(r, s.Config) != 0 || strings.Contains(encode(r), "SECRET_OAUTH") {
			t.Fatal(r)
		}
	}
	s.Test.Mode = "fingerprint_only"
	if r := a.inspect(a.ctx, x, Job{}, s, nil); r.Error != "bank_unavailable" || vote(r, s.Config) != 0 {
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
	jid, e := a.start(nil, p.Test, "plan", true, id, false)
	if e != nil {
		t.Fatal(e)
	}
	select {
	case <-h.opened:
	case <-time.After(2 * time.Second):
		t.Fatal("not opened")
	}
	if _, e = a.start(nil, p.Test, "plan", true, id, false); e != errBusy {
		t.Fatal(e)
	}
	if _, e = a.start(nil, p.Test, "plan", true, other, false); e != errEmpty {
		t.Fatal(e)
	}
	if _, e = a.command(command{Op: "cancel", ID: jid}); e != nil {
		t.Fatal(e)
	}
	if j := waitJob(t, a, jid); j.Status != "cancelled" {
		t.Fatal(j)
	}
	var state Health
	_ = optional(a.db, "SELECT data FROM health WHERE id=?", &state, x.ID)
	if state.Bad != 0 || state.Good != 0 {
		t.Fatal(state)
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
	if b.db.QueryRow("PRAGMA user_version").Scan(&v) != nil || v != 2 || b.reserve(1) || waitJob(t, b, "old").Status != "interrupted" {
		t.Fatal("restart")
	}
}
func (h *localHost) management(t *testing.T, fail bool) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.mu.Lock()
		defer h.mu.Unlock()
		var patch map[string]json.RawMessage
		if r.URL.Path != "/v8/management/credentials/fields" || r.Method != "PATCH" || r.Header.Get("Authorization") != "Bearer test-key" || json.NewDecoder(r.Body).Decode(&patch) != nil || len(patch) != 2 || string(patch["name"]) != encode(h.file.ID) {
			t.Error("invalid patch")
			w.WriteHeader(400)
			return
		}
		h.patches++
		if fail {
			w.WriteHeader(500)
			return
		}
		h.present = string(patch["priority"]) != "null"
		h.file.Priority = 0
		_ = json.Unmarshal(patch["priority"], &h.file.Priority)
		fmt.Fprint(w, `{"status":"ok"}`)
	}))
	t.Cleanup(server.Close)
	t.Setenv("CODEX_SENTINEL_MANAGEMENT_URL", server.URL)
	t.Setenv("CODEX_SENTINEL_MANAGEMENT_KEY", "test-key")
}
func TestPriorityOwnership(t *testing.T) {
	for _, mode := range []string{"present", "absent", "manual", "failure", "lower"} {
		t.Run(mode, func(t *testing.T) {
			a, h, x := appFixture(t)
			h.management(t, mode == "failure")
			if mode == "absent" {
				h.present = false
				h.file.Priority = 0
			}
			if mode == "lower" {
				h.file.Priority = -200
			}
			x, _ = a.fresh(x)
			p, e := a.change(x, false)
			if mode == "lower" {
				if h.patches != 0 || p != -200 {
					t.Fatal(p)
				}
				return
			}
			var o Ownership
			if one(a.db, "SELECT data FROM owners WHERE id=?", &o, x.ID) != nil {
				t.Fatal("no intent")
			}
			if mode == "failure" {
				if e == nil || owned(o) || o.Intent != "demote" {
					t.Fatal(o, e)
				}
				x.Ownership = o
				if a.reconcile(x) != nil {
					t.Fatal("reconcile")
				}
				return
			}
			if e != nil || p != -100 || !owned(o) {
				t.Fatal(p, e, o)
			}
			if mode == "manual" {
				h.file.Priority = 9
			}
			e = a.restore(x.ID)
			if mode == "manual" {
				if e == nil || h.file.Priority != 9 || h.patches != 1 {
					t.Fatal(e)
				}
				return
			}
			if e != nil || h.present != x.present || h.file.Priority != x.Priority {
				t.Fatal(e, h.file.Priority)
			}
		})
	}
}
func TestMassAnomalyAndRatio(t *testing.T) {
	a, h, x := appFixture(t)
	h.management(t, false)
	a.cfg.Action = "auto"
	a.cfg.BadCount = 1
	y := x
	y.ID = "second"
	batch := map[string]evidence{}
	for _, u := range []target{x, y} {
		batch[u.ID] = evidence{fingerprint: true, Result: Result{Job: "one", Account: u.ID, Time: now(), Model: a.cfg.PolicyModel, Verdict: "model_mismatch"}}
	}
	if e := a.finalize([]target{x, y}, batch, Snapshot{Config: a.cfg, Apply: true}, 2, ""); e != nil || a.guard != "mass_anomaly" || h.patches != 0 {
		t.Fatal(e, a.guard)
	}
	a.guard = ""
	x.Health = Health{Health: "degraded", Bad: 2, LastJob: "one"}
	a.adjust(x, batch[x.ID], 1)
	if h.patches != 0 {
		t.Fatal("ratio exceeded")
	}
}
func TestUnknownSchema(t *testing.T) {
	db, e := sql.Open("sqlite3", ":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	_, _ = db.Exec("PRAGMA user_version=2")
	if migrate(db) == nil {
		t.Fatal("schema downgrade")
	}
}
