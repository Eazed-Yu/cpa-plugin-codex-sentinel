package sentinel

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"sync"
	"time"

	"cpa-plugin-codex-sentinel/internal/fingerprint"
)

var errEmpty = errors.New("no_available_accounts")
var errBusy = errors.New("already_running")
var errInput = errors.New("invalid_input")

func (a *App) start(ids []string, test Test, source, plan string, dueOnly bool) (string, error) {
	return a.startWithRetries(ids, test, source, plan, dueOnly, nil)
}
func (a *App) startWithRetries(ids []string, test Test, source, plan string, dueOnly bool, retries map[string]bool) (string, error) {
	if test.Mode == "question" {
		if source != "manual" || plan != "" || retries != nil || test.question == nil || !modelPattern.MatchString(test.Model) {
			return "", errInput
		}
		test.AudioCount, test.Rounds = 0, 0
	} else if !test.valid() || test.question != nil {
		return "", errInput
	}
	list, e := a.roster()
	if e != nil {
		return "", e
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.ctx.Err() != nil || a.plans[plan] {
		return "", errBusy
	}
	c := a.cfg
	var p Plan
	if plan != "" {
		if one(a.db, "SELECT data FROM plans WHERE id=?", &p, plan) != nil || p.ID != plan || !p.valid() || p.Test != test {
			return "", errInput
		}
		if dueOnly && (!p.Enabled || p.Next > now()) || ids != nil && (!p.Enabled || !p.CheckNewAccounts) {
			return "", errInput
		}
	}
	targets, e := a.selectTargets(list, ids, source, p, dueOnly)
	if e != nil {
		return "", e
	}
	selected := make([]string, len(targets))
	for i, t := range targets {
		selected[i] = t.ID
	}
	j := Job{ID: uid(), Mode: test.Mode, Source: source, Status: "running", Started: now(), Total: len(targets), PlanID: plan}
	b := a.current()
	snap := Snapshot{RetryFingerprint: retries, Config: c, Test: test, IDs: selected, Version: bankVersion(b)}
	if test.question != nil {
		snap.Question = &test.question.spec
	}
	e = transaction(a.db, func(tx *sql.Tx) error {
		if _, err := tx.Exec("INSERT INTO jobs VALUES(?,?,?)", j.ID, j.Started, encode(j)); err != nil {
			return err
		}
		if err := save(tx, "snapshots", j.ID, snap); err != nil {
			return err
		}
		for _, t := range targets {
			if p.CheckNewAccounts {
				if _, err := tx.Exec("INSERT OR IGNORE INTO plan_accounts(plan,account,seen) VALUES(?,?,?)", plan, t.ID, now()); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if e != nil {
		return "", e
	}
	ctx, stop := context.WithCancel(a.ctx)
	for i, t := range targets {
		targets[i].ctx, a.busy[t.ID] = context.WithCancel(ctx)
	}
	if plan != "" {
		a.plans[plan] = true
	}
	a.active[j.ID] = stop
	a.progress.begin(j.ID, targets, snap)
	a.spawn(func() {
		defer stop()
		defer func() {
			a.mu.Lock()
			defer a.mu.Unlock()
			delete(a.active, j.ID)
			delete(a.plans, plan)
			for _, t := range targets {
				delete(a.busy, t.ID)
			}
		}()
		a.run(ctx, j, snap, b, targets)
	})
	return j.ID, nil
}

// Caller holds mu so that pending disables and busy accounts cannot be admitted.
func (a *App) selectTargets(list map[string]target, ids []string, source string, p Plan, dueOnly bool) ([]target, error) {
	// Only an omitted manual selection or a full plan means all accounts.
	// In particular, an exhausted retry must never expand to the roster.
	if ids == nil && (source == "manual" || source == "plan" && p.ID != "") {
		for id := range list {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	ids = slices.Compact(ids)
	targets := []target{}
	for _, id := range ids {
		t, ok := list[id]
		if !ok || !eligible(a.cfg, t) || a.disabling[id] || p.ID != "" && !inScope(p, t) {
			continue
		}
		if dueOnly {
			var next int64
			err := a.db.QueryRow("SELECT next FROM schedules WHERE plan=? AND account=?", p.ID, id).Scan(&next)
			if err != nil && err != sql.ErrNoRows {
				return nil, err
			}
			if next > now() {
				continue
			}
		}
		if a.busy[id] != nil || a.opening[id] {
			if p.ID == "" {
				return nil, errBusy
			}
			continue
		}
		targets = append(targets, t)
	}
	if len(targets) == 0 {
		return nil, errEmpty
	}
	return targets, nil
}
func (a *App) slot(ctx context.Context) bool {
	for ctx.Err() == nil {
		a.mu.Lock()
		if a.slots < a.cfg.Concurrency {
			a.slots++
			a.mu.Unlock()
			return true
		}
		a.mu.Unlock()
		select {
		case <-ctx.Done():
			return false
		case <-time.After(50 * time.Millisecond):
		}
	}
	return false
}
func (a *App) run(ctx context.Context, j Job, snap Snapshot, b *fingerprint.Bank, targets []target) {
	watchers := make(map[string]*tracker, len(targets))
	work := make(chan target, len(targets))
	out := make(chan evidence, len(targets))
	for _, t := range targets {
		watchers[t.ID] = t.watch
		work <- t
	}
	close(work)
	var wg sync.WaitGroup
	initial := j // concurrent probes must not read the live progress counter
	for range min(snap.Config.Concurrency, len(targets)) {
		wg.Add(1)
		a.spawn(func() {
			defer wg.Done()
			for t := range work {
				acquired := a.slot(t.ctx)
				if !acquired && ctx.Err() != nil {
					return
				}
				r := a.inspect(t.ctx, t, initial, snap, b)
				if acquired {
					a.mu.Lock()
					a.slots--
					a.mu.Unlock()
				}
				out <- r
			}
		})
	}
	a.spawn(func() { wg.Wait(); close(out) })
	batch := make(map[string]evidence)
	var failed bool
	for r := range out {
		j.Done++
		if r.Error == "budget" && r.Requests == 0 {
			j.Skipped++
		} else if r.Error != "" || r.Verdict == "unknown_model" || r.Verdict == "inconclusive" {
			j.Failed++
		}
		if e := a.persist(r, &j); e != nil {
			failed = true
			r.fail("commit_failed")
			r.ID = ""
		}
		stage := "done"
		if r.Error == "cancelled" {
			stage = "cancelled"
		}
		watchers[r.Account].publish(r, stage, nil)
		r.samples = nil
		r.ranks = nil
		batch[r.Account] = r
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	j.Status = "completed"
	if j.Skipped == j.Total {
		j.Status = "skipped"
	} else if j.Failed+j.Skipped > 0 {
		j.Status = "partial"
		if j.Failed+j.Skipped == j.Total {
			j.Status = "failed"
		}
	}
	if ctx.Err() != nil {
		j.Status = "cancelled"
	} else if failed || j.Done != j.Total {
		j.Status = "failed"
	}
	a.progress.finish(j.ID, batch)
	j.Finished = now()
	if j.PlanID != "" {
		a.reschedule(j, batch)
	}
	_, _ = a.db.Exec("UPDATE jobs SET data=? WHERE id=?", encode(j), j.ID)
}
func (r Result) anomalous() bool {
	return r.Mode != "question" && !r.Partial && r.Error == "" && (r.Verdict == "model_mismatch" || r.Verdict == "family_mismatch" || r.Verdict == "audio_mismatch")
}

func recordInspection(tx *sql.Tx, c Config, r Result) error {
	if r.Mode == "question" || r.Error == "cancelled" || r.Error == "budget" && r.Requests == 0 {
		return nil
	}
	var s screening
	if err := optional(tx, "SELECT data FROM accounts WHERE id=?", &s, r.Account); err != nil {
		return err
	}
	s.LastResult = r.Verdict
	if r.Error == "" && !r.Partial {
		if r.Screened {
			if s.ScreenModel != r.Model {
				s.Streak = 0
			}
			s.ScreenModel = r.Model
			s.Streak++
		} else {
			s.Streak = 0
		}
	}
	if err := save(tx, "accounts", r.Account, s); err != nil {
		return err
	}
	if r.anomalous() {
		return enqueue(tx, c, r.Account, "confirmed_anomaly")
	}
	return nil
}

// Replace a checkpoint and all its children atomically. Only the final
// write advances job counters, screening cadence and notifications.
func (a *App) persist(r evidence, j *Job) error {
	a.mu.Lock()
	cfg := a.cfg
	a.mu.Unlock()
	return transaction(a.db, func(tx *sql.Tx) error {
		if _, e := tx.Exec("DELETE FROM results WHERE id=?", r.ID); e != nil {
			return e
		}
		if _, e := tx.Exec("INSERT INTO results VALUES(?,?,?,?,?)", r.ID, r.Job, r.Account, r.Time, encode(r.Result)); e != nil {
			return e
		}
		for _, s := range r.samples {
			if _, e := tx.Exec("INSERT INTO samples VALUES(?,?)", r.ID, encode(s)); e != nil {
				return e
			}
		}
		for _, v := range r.ranks {
			if _, e := tx.Exec("INSERT INTO candidates VALUES(?,?)", r.ID, encode(v)); e != nil {
				return e
			}
		}
		if j == nil {
			return nil
		}
		if err := recordInspection(tx, cfg, r.Result); err != nil {
			return err
		}
		_, e := tx.Exec("UPDATE jobs SET data=? WHERE id=?", encode(j), j.ID)
		return e
	})
}

func retryFingerprint(test Test, r Result) bool {
	if test.Mode == "audio_only" || r.Audio == "error" {
		return false
	}
	return test.Mode == "fingerprint_only" || r.PlannedRounds > 0 || r.Valid > 0 ||
		r.Audio != "" && (r.Error != "" || r.Verdict == "unknown_model")
}

func (a *App) retry(id string) (string, error) {
	var job Job
	if one(a.db, "SELECT data FROM jobs WHERE id=?", &job, id) != nil || job.Status == "running" || job.Mode == "question" {
		return "", errInput
	}
	var s Snapshot
	if one(a.db, "SELECT data FROM snapshots WHERE job=?", &s, id) != nil {
		return "", errInput
	}
	rs, e := many[Result](a.db, "SELECT data FROM results WHERE job=?", id)
	if e != nil {
		return "", e
	}
	done := map[string]bool{}
	retryFP := s.RetryFingerprint
	if retryFP == nil {
		retryFP = make(map[string]bool)
	}
	for _, r := range rs {
		// Older snapshots have no planned_rounds. A successful screen
		// must never turn a failed fingerprint retry into a pass.
		if retryFingerprint(s.Test, r) {
			retryFP[r.Account] = true
		}
		done[r.Account] = !r.Partial && r.Error == "" && r.Verdict != "inconclusive" && r.Verdict != "unknown_model"
	}
	ids := slices.DeleteFunc(s.IDs, func(id string) bool { return done[id] })
	return a.startWithRetries(ids, s.Test, "retry", "", false, retryFP)
}
