package sentinel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"time"
)

// A successful screening on another model cannot vote for recovery.
func vote(r evidence, c Config) int {
	if r.Isolated || r.Partial || r.Error != "" || r.Model != c.PolicyModel || (!r.fingerprint && (!c.AllowAudio || r.Audio == "not_expected")) {
		return 0
	}
	switch r.Verdict {
	case "matched", "screened":
		return 1
	case "model_mismatch", "family_mismatch", "audio_unsupported", "audio_mismatch":
		return -1
	case "version_drift":
		if c.AllowVersion {
			return -1
		}
	}
	return 0
}
func advance(h *Health, r evidence, c Config, apply bool) string {
	if r.Error == "budget" && r.Requests == 0 {
		return ""
	}
	h.LastResult = r.Verdict
	if r.Partial || r.Error != "" {
		if r.Error != "budget" && r.Error != "cancelled" && r.Error != "config_changed" {
			h.Failures++
			if h.Failures == 3 {
				return "consecutive_failures"
			}
		}
		return ""
	}
	h.Failures = 0
	if r.Verdict == "inconclusive" || r.Verdict == "unknown_model" || r.Audio == "not_expected" && !r.fingerprint {
		return ""
	}
	if !r.Screened || c.AllowAudio {
		h.LastValid = h.LastResult
	}
	if !apply {
		return ""
	}
	if h.ScreenModel != c.Test.AudioModel {
		h.Streak = 0
	}
	h.ScreenModel = c.Test.AudioModel
	if r.fingerprint || r.Audio != "correct" {
		h.Streak = 0
	} else {
		h.Streak++
	}
	v := vote(r, c)
	if v == 0 {
		return ""
	}
	if h.Policy != c.PolicyModel || h.Reference != r.Version {
		h.Reference = r.Version
		h.Bad, h.Good, h.LastVote = 0, 0, 0
		h.Policy = c.PolicyModel
	}
	if h.LastJob == r.Job || r.Time-h.LastVote < int64(c.Gap)*60 {
		return ""
	}
	h.LastVote = r.Time
	h.LastJob = r.Job
	prev := h.Health
	event := ""
	if v < 0 {
		h.Good = 0
		h.Bad++
		if h.FirstBad == 0 || prev == "healthy" || prev == "unknown" {
			h.FirstBad = r.Time
		}
		if prev == "recovering" || prev == "degraded" || h.Bad >= c.BadCount {
			h.Health = "degraded"
			if prev != "degraded" && prev != "recovering" {
				event = "confirmed_anomaly"
			}
		} else {
			h.Health = "suspect"
		}
	} else {
		h.Bad = 0
		h.Good++
		if prev == "degraded" || prev == "recovering" {
			if h.Good >= c.GoodCount {
				h.Recovered = r.Time
				h.Health = "healthy"
			} else {
				h.Health = "recovering"
			}
		} else {
			h.Health = "healthy"
		}
	}
	if prev != h.Health {
		h.Changed = r.Time
	}
	return event
}
func patchURL() string {
	u, e := url.Parse(os.Getenv("CODEX_SENTINEL_MANAGEMENT_URL"))
	if e != nil || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Scheme != "http" && u.Scheme != "https" || !net.ParseIP(u.Hostname()).IsLoopback() || os.Getenv("CODEX_SENTINEL_MANAGEMENT_KEY") == "" {
		return ""
	}
	u.Path = strings.TrimSuffix(u.Path, "/") + "/v8/management/credentials/fields"
	return u.String()
}
func patch(ctx context.Context, t target, p *int) error {
	url := patchURL()
	if url == "" {
		return errors.New("management_not_configured")
	}
	body := encode(map[string]any{"name": t.file.ID, "priority": p})
	req, e := http.NewRequestWithContext(ctx, "PATCH", url, strings.NewReader(body))
	if e != nil {
		return errors.New("invalid_endpoint")
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+os.Getenv("CODEX_SENTINEL_MANAGEMENT_KEY"))
	client := http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, e := client.Do(req)
	if e != nil {
		return errors.New("patch_unavailable")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("patch_http_%d", resp.StatusCode)
	}
	return nil
}
func owned(o Ownership) bool { return o.Route == "demoted" || o.Route == "recovery_pending" }
func original(o Ownership) int {
	if o.Original == nil {
		return 0
	}
	return *o.Original
}
func (a *App) recordOwner(id string, o Ownership, event, detail string) error {
	return transaction(a.db, func(tx *sql.Tx) error {
		if e := save(tx, "owners", id, o); e != nil {
			return e
		}
		if e := logEvent(tx, "audit", id, event, detail); e != nil {
			return e
		}
		switch event {
		case "demoted", "restored", "manual_override", "conflict":
			return enqueue(tx, a.cfg, id, event)
		}
		return nil
	})
}
func (a *App) conflict(id string, o Ownership, reason string) error {
	o.Route = "conflict"
	o.Intent = ""
	if reason == "priority_changed" {
		o.Route = "manual_override"
	}
	if e := a.recordOwner(id, o, o.Route, reason); e != nil {
		return e
	}
	return errors.New(reason)
}

// Called with mu held, including on startup. Never replay an unconfirmed write.
func (a *App) reconcile(t target) error {
	o := t.Ownership
	if o.Intent == "" && !owned(o) {
		return nil
	}
	cur, e := a.fresh(t)
	if e != nil {
		return a.conflict(t.ID, o, "identity_changed")
	}
	if o.Intent != "" {
		switch {
		case cur.present && cur.Priority == o.Applied:
			o.Route = "demoted"
		case cur.present == o.Present && cur.Priority == original(o):
			o.Route = "restored"
			if o.Intent == "demote" {
				o.Route = "unmanaged"
			}
		default:
			return a.conflict(t.ID, o, "priority_changed")
		}
		o.Intent = ""
		return a.recordOwner(t.ID, o, "reconciled", o.Route)
	}
	if !cur.present || cur.Priority != o.Applied {
		return a.conflict(t.ID, o, "priority_changed")
	}
	return nil
}
func (a *App) change(t target, restore bool) (int, error) {
	o := t.Ownership
	cur, e := a.fresh(t)
	if e != nil || !t.strong {
		return t.Priority, a.conflict(t.ID, o, "identity_changed")
	}
	if cur.Priority != t.Priority || cur.present != t.present {
		return cur.Priority, a.conflict(t.ID, o, "priority_changed")
	}
	var value *int
	intent := "demote"
	finish := "demoted"
	if restore {
		if !owned(o) {
			return cur.Priority, errors.New("not_owned")
		}
		if !cur.present || cur.Priority != o.Applied {
			return cur.Priority, a.conflict(t.ID, o, "priority_changed")
		}
		value = o.Original
		intent = "restore"
		finish = "restored"
	} else {
		if owned(o) || o.Route == "manual_override" || o.Route == "conflict" || cur.Priority <= a.cfg.Priority {
			return cur.Priority, nil
		}
		o = Ownership{Route: "unmanaged", Applied: a.cfg.Priority, Present: cur.present, Model: a.cfg.PolicyModel, FileKey: digest(t.file.ID)}
		if cur.present {
			v := cur.Priority
			o.Original = &v
		}
		value = &o.Applied
	}
	o.Intent = intent
	detail := fmt.Sprintf("%d -> %s", cur.Priority, encode(value))
	if e = a.recordOwner(t.ID, o, intent+"_pending", detail); e != nil {
		return cur.Priority, e
	}
	// PATCH is field scoped, but v8 has no compare-and-swap. Re-read immediately before dispatch.
	again, e := a.fresh(t)
	if e != nil || again.Priority != cur.Priority || again.present != cur.present {
		return cur.Priority, a.conflict(t.ID, o, "precondition_changed")
	}
	if e = patch(a.ctx, t, value); e != nil {
		_ = logEvent(a.db, "audit", t.ID, intent+"_failed", e.Error())
		return cur.Priority, e
	}
	after, e := a.fresh(t)
	if e != nil || after.present != (value != nil) || value != nil && after.Priority != *value {
		return cur.Priority, a.conflict(t.ID, o, "verification_failed")
	}
	o.Intent = ""
	o.Route = finish
	return after.Priority, a.recordOwner(t.ID, o, finish, detail)
}
func (a *App) guardLocked(reason string) error {
	a.guard = reason
	return transaction(a.db, func(tx *sql.Tx) error {
		if e := save(tx, "settings", "guard", reason); e != nil {
			return e
		}
		if e := logEvent(tx, "audit", "", "guard", reason); e != nil {
			return e
		}
		if reason != "" {
			return enqueue(tx, a.cfg, "global", reason)
		}
		return nil
	})
}
func (a *App) adjust(t target, r evidence, total int) int {
	if t.Disabled || r.Isolated || a.cfg.Action != "auto" || a.updating || a.cfg.Paused || a.guard != "" || slices.Contains(a.cfg.Exclude, t.ID) || t.Intent != "" || t.LastJob != r.Job || r.Error != "" {
		return t.Priority
	}
	if owned(t.Ownership) {
		if t.Priority != t.Applied || !t.present {
			_ = a.conflict(t.ID, t.Ownership, "priority_changed")
			return t.Priority
		}
		if t.Model != a.cfg.PolicyModel {
			return t.Priority
		}
		if t.Health.Health == "healthy" && t.Good >= a.cfg.GoodCount {
			p, _ := a.change(t, true)
			return p
		}
		if t.Health.Health == "recovering" && t.Route != "recovery_pending" {
			t.Route = "recovery_pending"
			_ = a.recordOwner(t.ID, t.Ownership, "recovery_pending", "")
		}
		return t.Priority
	}
	if t.Health.Health != "degraded" || t.Bad < a.cfg.BadCount || vote(r, a.cfg) >= 0 {
		return t.Priority
	}
	var n int
	if a.db.QueryRow(`SELECT count(*) FROM owners WHERE json_extract(data,'$.route') IN ('demoted','recovery_pending') OR json_extract(data,'$.intent')!=''`).Scan(&n) != nil || (n+1)*100 > total*a.cfg.MaxPercent {
		_ = logEvent(a.db, "audit", t.ID, "ratio_limit", "")
		return t.Priority
	}
	p, _ := a.change(t, false)
	return p
}
