package sentinel

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"
)

// Exercise the authorization boundary with SQLite only; no upstream or jobs.
func TestIsolationGrantRevocationAndCooldown(t *testing.T) {
	a := evidenceDB(t)
	a.cfg = defaults()
	a.cfg.Isolation = "all"
	a.cfg.SkipDisabled = false
	a.cfg.SkipCooling = false
	x := target{Account: Account{ID: "x", Disabled: true, IsolationKey: "revision"}, plan: "plan"}
	if eligible(a.cfg, x) || inScope(Plan{}, x) {
		t.Fatal("legacy settings must not authorize disabled accounts")
	}
	grant := observation{Key: x.IsolationKey, Session: "grant"}
	store := func() {
		t.Helper()
		if err := save(a.db, "settings", "observe:x", grant); err != nil {
			t.Fatal(err)
		}
	}
	store()
	x.Observing, x.session = true, grant.Session
	if !a.stillObserving(x) || !inScope(Plan{Scope: "disabled"}, x) {
		t.Fatal("expected explicit grant")
	}
	a.cfg.Isolation = "manual"
	if a.stillObserving(x) {
		t.Fatal("manual-only grant admitted a plan")
	}
	x.plan = ""
	if !a.stillObserving(x) {
		t.Fatal("manual grant not honored")
	}
	grant.Session = "replacement"
	store()
	if a.stillObserving(x) {
		t.Fatal("queued work revived after revocation")
	}
	x.session = grant.Session
	if sameRoute(x, "retry", "grant") || sameRoute(x, "manual", "") || sameRoute(target{}, "retry", grant.Session) || sameRoute(target{}, "manual", grant.Key) {
		t.Fatal("retry or confirmation changed observation grant or route")
	}
	if !sameRoute(x, "retry", grant.Session) || !sameRoute(x, "manual", grant.Key) {
		t.Fatal("matching route was rejected")
	}
	x.IsolationKey = "different"
	if a.stillObserving(x) {
		t.Fatal("new file revision inherited grant")
	}
	x.IsolationKey = grant.Key
	if err := a.backoff(x.ID, http.Header{"Retry-After": {"600"}}); err != nil {
		t.Fatal(err)
	}
	if a.stillObserving(x) {
		t.Fatal("manual grant overrode isolated rate limit")
	}
}

func TestIsolatedEvidenceCannotChangeLivePolicy(t *testing.T) {
	a := evidenceDB(t)
	a.cfg = defaults()
	a.cfg.Action = "auto"
	a.cfg.Isolation = "all"
	a.cfg.Webhook = true
	snap := Snapshot{Config: a.cfg, Apply: true, Test: a.cfg.Test}
	var targets []target
	for _, id := range []string{"x", "y"} {
		x := target{Account: Account{ID: id, Disabled: true, IsolationKey: "rev", Observing: true}, session: "grant", plan: "plan"}
		if err := save(a.db, "settings", "observe:"+id, observation{Key: "rev", Session: "grant"}); err != nil {
			t.Fatal(err)
		}
		targets = append(targets, x)
	}
	for i, verdict := range []string{"model_mismatch", "matched", "matched", "inconclusive", "matched", "matched", "matched"} {
		batch := map[string]evidence{}
		for _, x := range targets {
			r := evidence{fingerprint: true, Result: Result{Job: uid(), Model: snap.Test.Model, Isolated: true, Account: x.ID, Verdict: verdict, Valid: 3}}
			batch[x.ID] = r
		}
		if err := a.finalize(targets, batch, snap, len(targets), ""); err != nil {
			t.Fatal(err)
		}
		if a.guard != "" || notifyCountRows(t, a.db, "SELECT count(*) FROM health") != 0 || notifyCountRows(t, a.db, "SELECT count(*) FROM owners") != 0 {
			t.Fatal("isolated batch changed live state")
		}
		want := 0
		if i == 6 {
			want = 2
		}
		if notifyCountRows(t, a.db, "SELECT count(*) FROM outbox WHERE event='isolated_recovered'") != want {
			t.Fatal("recovery must require three consecutive fingerprint matches")
		}
	}
}

func TestIsolationCredentialBinding(t *testing.T) {
	f := entry{ID: "file", Source: "file", Index: "index", Name: "file.json", Provider: "codex", Disabled: true, ModTime: time.Now()}
	claims := encode(object{"exp": now() + 600, "https://api.openai.com/auth": object{"chatgpt_account_id": "a"}})
	bearer := "fixture." + base64.RawURLEncoding.EncodeToString([]byte(claims)) + ".fixture"
	file := object{"type": "codex", "disabled": true, "account_id": "a", "access_token": bearer}
	a := &App{call: func(_ string, _ any, v any) error {
		return json.Unmarshal([]byte(encode(object{"auth_index": f.Index, "name": f.Name, "json": file})), v)
	}}
	check := func(want string) {
		t.Helper()
		var c isolatedCredential
		x, err := a.readCredential(f, &c)
		if err != nil || x.IsolationKey == "" || c.check() != want || strings.Contains(encode(x.Account), bearer) {
			t.Fatal("credential gate or roster redaction failed")
		}
	}
	check("")
	file["account_id"] = "b"
	check("isolated_credentials")
	file["account_id"] = "a"
	file["proxy_url"] = "http://proxy.invalid"
	check("isolated_transport")
}
