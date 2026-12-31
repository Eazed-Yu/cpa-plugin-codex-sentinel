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

func (a *App) start(ids []string, test Test, source string, apply bool, plan string, dueOnly bool) (string, error) {
	return a.startWithRetries(ids, test, source, apply, plan, dueOnly, nil, nil)
}
func (a *App) startWithRetries(ids []string, test Test, source string, apply bool, plan string, dueOnly bool, retries map[string]bool, expected map[string]string) (string, error) {
	if test.Mode == "question" {
		if source != "manual" || plan != "" || apply || retries != nil || test.question == nil || !modelPattern.MatchString(test.Model) {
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
	planCheckNewAccounts := false
	explicitIDs := len(ids) > 0
	if plan != "" {
		var p Plan
		if one(a.db, "SELECT data FROM plans WHERE id=?", &p, plan) != nil || p.Test != test || dueOnly && (!p.Enabled || p.Next > now()) {
			return "", errInput
		}
		planCheckNewAccounts = p.CheckNewAccounts
		if !explicitIDs {
			for id, t := range list {
				if !inScope(p, t) {
					continue
				}
				if dueOnly {
					var next int64
					err := a.db.QueryRow("SELECT next FROM schedules WHERE plan=? AND account=?", plan, id).Scan(&next)
					if err != nil && err != sql.ErrNoRows {
						return "", err
					}
					if next > now() {
						continue
					}

				}
				ids = append(ids, id)
			}
		}
	} else if len(ids) == 0 {
		return "", errEmpty
	}
	slices.Sort(ids)
	ids = slices.Compact(ids)
	targets := []target{}
	var selected []string
	sessions := map[string]string{}
	for _, id := range ids {
		t, ok := list[id]
		t.plan = plan
		if !ok || !eligible(c, t) || !sameRoute(t, source, expected[id]) {
			continue
		}
		if a.busy[id] != "" || a.opening[id] {
			if plan == "" {
				return "", errBusy
			}
			continue
		}
		if t.Disabled {
			sessions[id] = t.session
		}
		targets = append(targets, t)
		selected = append(selected, id)
	}
	if len(targets) == 0 {
		return "", errEmpty
	}
	j := Job{ID: uid(), Mode: test.Mode, Source: source, Status: "running", Started: now(), Total: len(targets), PlanID: plan}
	b := a.current()
	snap := Snapshot{Sessions: sessions, RetryFingerprint: retries, Config: c, Test: test, Apply: apply && (source == "plan" || c.AllowManual), IDs: selected, Version: bankVersion(b)}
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
			if err := save(tx, "accounts", t.ID, map[string]string{"name": t.Name, "subscription": t.Subscription}); err != nil {
				return err
			}
			if plan != "" && planCheckNewAccounts {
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
	for _, t := range targets {
		a.busy[t.ID] = j.ID
	}
	if plan != "" {
		a.plans[plan] = true
	}
	ctx, stop := context.WithCancel(a.ctx)
	a.active[j.ID] = stop
	a.progress.begin(j.ID, targets, snap)
	epoch := a.epoch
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
		a.run(ctx, j, snap, b, targets, epoch, len(list))
	})
	return j.ID, nil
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
func (a *App) run(ctx context.Context, j Job, snap Snapshot, b *fingerprint.Bank, targets []target, epoch uint64, total int) {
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
				if !a.slot(ctx) {
					return
				}
				r := a.inspectTarget(ctx, t, initial, snap, b)
				a.mu.Lock()
				a.slots--
				a.mu.Unlock()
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
		failed = true
	}
	invalid := ""
	if ctx.Err() != nil {
		invalid = "cancelled"
	} else if snap.Apply && (a.epoch != epoch || snap.Version != bankVersion(a.current())) {
		// Read-only checks retain their original snapshot and cannot write
		// priority. Never turn their completed results into batch errors.
		invalid = "config_changed"
		j.Status = "failed"
		j.Failed = j.Total
		j.Skipped = 0
	}
	if !failed {
		if err := a.finalize(targets, batch, snap, total, invalid); err != nil {
			j.Status = "failed"
			_ = logEvent(a.db, "audit", "", "commit_failed", j.ID)
		}
	}
	a.progress.finish(j.ID, batch)
	j.Finished = now()
	if j.PlanID != "" {
		a.reschedule(j, targets)
	}
	_, _ = a.db.Exec("UPDATE jobs SET data=? WHERE id=?", encode(j), j.ID)
}
func (a *App) finalize(ts []target, batch map[string]evidence, snap Snapshot, total int, invalid string) error {
	// Even read-only fingerprint checks update health and observation
	// streaks. A manual question is not identity evidence.
	if snap.Test.Mode == "question" {
		return nil
	}
	negative := 0
	valid := 0
	err := transaction(a.db, func(tx *sql.Tx) error {
		for i, t := range ts {
			r, ok := batch[t.ID]
			if !ok {
				continue
			}
			if invalid != "" {
				r.fail(invalid)
			}
			if t.Disabled || r.Isolated {
				if err := finalizeObservation(tx, t, &r, snap); err != nil {
					return err
				}
				batch[t.ID] = r
				if _, err := tx.Exec("UPDATE results SET data=? WHERE id=?", encode(r.Result), r.ID); err != nil {
					return err
				}
				continue
			}
			if e := optional(tx, "SELECT data FROM health WHERE id=?", &t.Health, t.ID); e != nil {
				return e
			}
			if e := optional(tx, "SELECT data FROM owners WHERE id=?", &t.Ownership, t.ID); e != nil {
				return e
			}
			policy := snap.Config
			policy.Test = snap.Test
			event := advance(&t.Health, r, policy, snap.Apply)
			if event != "" {
				if e := enqueue(tx, a.cfg, t.ID, event); e != nil {
					return e
				}
			}
			if v := vote(r, snap.Config); v != 0 {
				valid++
				if v < 0 {
					negative++
				}
			}
			if e := save(tx, "health", t.ID, t.Health); e != nil {
				return e
			}
			r.Health = t.Health.Health
			ts[i] = t
			batch[t.ID] = r
			if _, e := tx.Exec("UPDATE results SET data=? WHERE id=?", encode(r.Result), r.ID); e != nil {
				return e
			}
		}
		return nil
	})
	if err != nil || invalid != "" || !snap.Apply {
		return err
	}
	if negative >= 2 && negative*2 >= valid && a.cfg.Action != "record" {
		return a.guardLocked("mass_anomaly")
	}
	for _, t := range ts {
		r, ok := batch[t.ID]
		if !ok || t.Disabled || r.Isolated {
			continue
		}
		p := a.adjust(t, r, total)
		if p != r.PriorityAfter {
			r.PriorityAfter = p
			if _, e := a.db.Exec("UPDATE results SET data=? WHERE id=?", encode(r.Result), r.ID); e != nil {
				return e
			}
		}
	}
	return nil
}

// Replace a checkpoint and all its children atomically. Only the final
// write advances job counters. Partial rows never participate in finalize.
func (a *App) persist(r evidence, j *Job) error {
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
	return a.startWithRetries(ids, s.Test, "retry", false, "", false, retryFP, s.Sessions)
}
