package sentinel

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"cpa-plugin-codex-sentinel/internal/fingerprint"
)

// A grant is specific to one disabled file revision. Revocation and re-enrollment
// also invalidate queued probes and retries, even if the file did not change.
type observation struct {
	Key, Session string
	LastResult   string
	Until        int64
	Streaks      map[string]observationStreak
}

type observationStreak struct {
	Basis string
	Count int
}

func loadObservation(db database, id string, dst *observation) error {
	return optional(db, "SELECT data FROM settings WHERE key=?", dst, "observe:"+id)
}

func (o observation) matches(t target) bool {
	return t.Disabled && o.Session != "" && o.Key != "" && o.Key == t.IsolationKey
}

func (a *App) observe(id, key string, enable bool) error {
	if id == "" || key == "" {
		return errInput
	}
	list, err := a.roster()
	if err != nil {
		return err
	}
	t, ok := list[id]
	if !ok || !t.Disabled || t.IsolationKey != key {
		return errInput
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	err = transaction(a.db, func(tx *sql.Tx) error {
		var prev observation
		if err := loadObservation(tx, id, &prev); err != nil {
			return err
		}
		if enable && prev.matches(t) {
			return nil
		}
		// A rate limit belongs to the account, not to the observation grant.
		next := observation{Until: prev.Until}
		event := "observation_stopped"
		if enable {
			next.Key, next.Session = key, uid()
			event = "observation_started"
		}
		if err := save(tx, "settings", "observe:"+id, next); err != nil {
			return err
		}
		return logEvent(tx, "audit", id, event, "")
	})
	if err == nil && !enable {
		if stop := a.isolated[id]; stop != nil {
			stop()
		}
	}
	return err
}

// A manual confirmation binds to the displayed route. A retry also
// requires the original grant, even after re-enrollment of the same file.
func sameRoute(t target, source, expected string) bool {
	switch source {
	case "manual":
		return expected == t.IsolationKey
	case "retry":
		return expected == t.session
	case "plan":
		return t.plan != ""
	default:
		return false
	}
}

func eligible(c Config, t target) bool {
	if !t.Disabled {
		return !c.SkipCooling || !t.Cooling
	}
	return t.Observing && t.session != "" && !t.Cooling && (c.Isolation == "all" || c.Isolation == "manual" && t.plan == "")
}

// Called under mu before charging for each sample and after the last byte.
func (a *App) stillObserving(t target) bool {
	var o observation
	return eligible(a.cfg, t) && loadObservation(a.db, t.ID, &o) == nil && o.matches(t) && o.Session == t.session && o.Until <= now()
}

func (a *App) inspectTarget(ctx context.Context, t target, j Job, s Snapshot, b *fingerprint.Bank) evidence {
	if !t.Disabled {
		return a.inspect(ctx, t, j, s, b)
	}
	ctx, stop := context.WithCancel(ctx)
	a.mu.Lock()
	a.isolated[t.ID] = stop
	if !a.stillObserving(t) {
		stop()
	}
	a.mu.Unlock()
	defer func() {
		stop()
		a.mu.Lock()
		delete(a.isolated, t.ID)
		a.mu.Unlock()
	}()
	return a.inspect(ctx, t, j, s, b)
}

// Never update health, ownership or the batch guard. Only scheduled checks
// contribute to an independent per-plan notification streak.
func finalizeObservation(tx *sql.Tx, t target, r *evidence, snap Snapshot) error {
	var obs observation
	if err := loadObservation(tx, t.ID, &obs); err != nil {
		return err
	}
	if !obs.matches(t) || obs.Session != t.session {
		r.fail("isolated_blocked")
		return nil
	}
	if r.Error == "cancelled" || r.Error == "config_changed" || r.Error == "budget" && r.Requests == 0 {
		return nil
	}
	obs.LastResult = r.Verdict
	if t.plan == "" {
		return save(tx, "settings", "observe:"+t.ID, obs)
	}
	if obs.Streaks == nil {
		obs.Streaks = make(map[string]observationStreak)
	}
	v := obs.Streaks[t.plan]
	basis := digest(encode([]any{snap.Test, snap.Version, snap.Config.Threshold, snap.Config.MinSamples, snap.Config.Aliases}))
	if basis != v.Basis {
		v = observationStreak{Basis: basis}
	}
	event := ""
	if r.Error == "" && !r.Partial && r.fingerprint && r.Verdict == "matched" {
		v.Count++
		if v.Count == 3 {
			event = "isolated_recovered"
		}
	} else {
		v.Count = 0
		if r.Error == "" && !r.Partial {
			switch r.Verdict {
			case "family_mismatch", "model_mismatch", "version_drift", "audio_mismatch", "audio_unsupported":
				if r.Audio != "not_expected" || r.fingerprint {
					event = "isolated_anomaly"
				}
			}
		}
	}
	obs.Streaks[t.plan] = v
	if event != "" {
		if err := enqueue(tx, snap.Config, t.ID, event); err != nil {
			return err
		}
	}
	return save(tx, "settings", "observe:"+t.ID, obs)
}

// Only the current sample holds the bearer. Never place it in target, history,
// snapshots, errors, or the API. The host HTTP callback inherits global proxy
// policy, not per-file transport overrides, so reject those rather than fall back.
type isolatedCredential struct {
	Disabled bool            `json:"disabled"`
	Access   string          `json:"access_token"`
	Proxy    string          `json:"proxy_url"`
	ProxyAlt string          `json:"proxy-url"`
	Base     string          `json:"base_url"`
	BaseAlt  string          `json:"base-url"`
	Headers  json.RawMessage `json:"headers"`
	account  string
}

func (c isolatedCredential) check() string {
	if c.Proxy != "" || c.ProxyAlt != "" || c.Base != "" || c.BaseAlt != "" || len(c.Headers) > 0 {
		return "isolated_transport"
	}
	parts := strings.Split(c.Access, ".")
	if !c.Disabled || c.account == "" || len(parts) != 3 || parts[0] == "" || parts[2] == "" {
		return "isolated_credentials"
	}
	var claims struct {
		Exp  int64 `json:"exp"`
		Auth struct {
			ID string `json:"chatgpt_account_id"`
		} `json:"https://api.openai.com/auth"`
	}
	// Consistency check only. Authentication remains the upstream's job.
	b, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil || json.Unmarshal(b, &claims) != nil || claims.Exp <= now() || claims.Auth.ID != c.account {
		return "isolated_credentials"
	}
	return ""
}

func (c isolatedCredential) request(body []byte) object {
	h := http.Header{}
	h.Set("Authorization", "Bearer "+c.Access)
	h.Set("Chatgpt-Account-Id", c.account)
	h.Set("Content-Type", "application/json")
	h.Set("Accept", "text/event-stream")
	h.Set("Originator", "codex-tui")
	h.Set("User-Agent", "codex-tui/0.154.0")
	return object{"method": "POST", "url": "https://chatgpt.com/backend-api/codex/responses", "headers": h, "body": body}
}

func (a *App) backoff(id string, headers http.Header) error {
	until := now() + 3600
	value := headers.Get("Retry-After")
	if n, err := strconv.ParseInt(value, 10, 32); err == nil && n > 0 {
		until = now() + n
	} else if dt, err := http.ParseTime(value); err == nil && dt.After(time.Now()) {
		until = dt.Unix()
	}
	var o observation
	if err := loadObservation(a.db, id, &o); err != nil {
		return err
	}
	o.Until = max(o.Until, until)
	return save(a.db, "settings", "observe:"+id, o)
}
