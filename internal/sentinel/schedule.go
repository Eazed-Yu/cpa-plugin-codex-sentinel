package sentinel

import (
	"context"
	"database/sql"
	"errors"
	"math/rand/v2"
	"slices"
	"time"
)

func newPlanAccounts(a *App, p Plan, c Config, list map[string]target) ([]string, error) {
	seen := map[string]bool{}
	rows, e := a.db.Query("SELECT account FROM plan_accounts WHERE plan=?", p.ID)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if e := rows.Scan(&id); e != nil {
			return nil, e
		}
		seen[id] = true
	}
	if e := rows.Err(); e != nil {
		return nil, e
	}
	ids := make([]string, 0)
	for id, t := range list {
		if !seen[id] && inScope(p, t) && eligible(c, t) {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	return ids, nil
}

func initializePlanAccounts(tx *sql.Tx, p Plan, list map[string]target) error {
	if !p.CheckNewAccounts {
		return nil
	}
	for id, t := range list {
		if inScope(p, t) {
			if _, e := tx.Exec("INSERT OR IGNORE INTO plan_accounts(plan,account,seen) VALUES(?,?,?)", p.ID, id, now()); e != nil {
				return e
			}
		}
	}
	return nil
}

func eligible(c Config, t target) bool { return !t.Disabled && (!c.SkipCooling || !t.Cooling) }
func inScope(p Plan, t target) bool {
	if p.Retired || t.Disabled {
		return false
	}
	return (len(p.Include) == 0 || slices.Contains(p.Include, t.ID)) && !slices.Contains(p.Exclude, t.ID) && (p.Subscription == "" || p.Subscription == t.Subscription)
}
func nextTime(p Plan, from int64, abnormal bool) int64 {
	minutes := p.Interval
	if abnormal {
		minutes = p.Retest
	}
	delta := int64(minutes * 60)
	if p.Daily != "" && !abnormal {
		zone, _ := time.LoadLocation(p.Zone)
		tm, _ := time.Parse("15:04", p.Daily)
		base := time.Unix(from, 0).In(zone)
		n := time.Date(base.Year(), base.Month(), base.Day(), tm.Hour(), tm.Minute(), 0, 0, zone)
		if !n.After(base) {
			n = n.AddDate(0, 0, 1)
		}
		delta = n.Unix() - from
	}
	// Positive jitter never schedules a daily job before the selected time.
	return from + delta + rand.Int64N(1+delta*int64(p.Jitter)/100)
}
func (a *App) setPlan(p Plan) (string, error) {
	if !p.valid() {
		return "", errInput
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.plans[p.ID] {
		return "", errBusy
	}
	if p.ID == "" {
		p.ID = uid()
		p.LastSuccess = 0
	} else {
		var old Plan
		if one(a.db, "SELECT data FROM plans WHERE id=?", &old, p.ID) != nil || old.Retired {
			return "", errInput
		}
		p.LastSuccess = old.LastSuccess
	}
	p.Next = nextTime(p, now(), false)
	list, e := a.roster()
	if e != nil {
		return "", e
	}
	return p.ID, transaction(a.db, func(tx *sql.Tx) error {
		if _, e := tx.Exec("DELETE FROM schedules WHERE plan=?", p.ID); e != nil {
			return e
		}
		if e := save(tx, "plans", p.ID, p); e != nil {
			return e
		}
		return initializePlanAccounts(tx, p, list)
	})
}
func (a *App) reschedule(j Job, batch map[string]evidence) {
	_ = transaction(a.db, func(tx *sql.Tx) error {
		var p Plan
		if e := one(tx, "SELECT data FROM plans WHERE id=?", &p, j.PlanID); e != nil {
			return e
		}
		if j.Status == "completed" {
			p.LastSuccess = j.Finished
		}
		p.Next = nextTime(p, j.Finished, false)
		for id, r := range batch {
			due := p.Next
			if r.anomalous() {
				due = nextTime(p, j.Finished, true)
			}
			if _, e := tx.Exec("INSERT OR REPLACE INTO schedules VALUES(?,?,?)", p.ID, id, due); e != nil {
				return e
			}
		}
		if e := tx.QueryRow("SELECT coalesce(min(next),?) FROM schedules WHERE plan=? AND next>?", p.Next, p.ID, j.Finished).Scan(&p.Next); e != nil {
			return e
		}
		return save(tx, "plans", p.ID, p)
	})
}
func (a *App) tick(first bool) {
	ps, e := many[Plan](a.db, "SELECT data FROM plans ORDER BY id")
	if e != nil {
		return
	}
	for _, p := range ps {
		if !p.Enabled || !p.valid() {
			continue
		}
		a.mu.Lock()
		force := first && a.cfg.OnStart
		busy := a.plans[p.ID]
		cfg := a.cfg
		a.mu.Unlock()
		if busy {
			continue
		}
		if p.CheckNewAccounts {
			list, e := a.roster()
			if e == nil {
				ids, e := newPlanAccounts(a, p, cfg, list)
				if e == nil && len(ids) > 0 {
					if _, e = a.start(ids, p.Test, "plan", p.ID, false); e == nil {
						continue
					}
				}
			}
		}
		if !force && p.Next > now() {
			continue
		}
		missed := !force && p.Missed == "skip" && now()-p.Next > 60
		if !missed {
			_, err := a.start(nil, p.Test, "plan", p.ID, !force)
			if err == nil || errors.Is(err, errBusy) {
				continue
			}
		}
		a.mu.Lock()
		var latest Plan
		if one(a.db, "SELECT data FROM plans WHERE id=?", &latest, p.ID) == nil && latest.Next == p.Next && !a.plans[p.ID] {
			latest.Next = nextTime(p, now(), false)
			_ = save(a.db, "plans", p.ID, latest)
			_ = logEvent(a.db, "audit", "", "plan_skipped", p.ID)
		}
		a.mu.Unlock()
	}
}
func (a *App) worker(first bool) {
	ticker := time.NewTicker(3 * time.Second)
	defer ticker.Stop()
	var nextCleanup, nextCheck int64
	for {
		select {
		case <-a.ctx.Done():
			return
		case <-ticker.C:
		}
		a.mu.Lock()
		cfg := a.cfg
		a.mu.Unlock()
		if now() >= nextCleanup {
			_ = a.cleanup(0, now()-int64(cfg.Retention)*86400)
			nextCleanup = now() + 3600
		}
		if cfg.Online && now() >= nextCheck {
			_ = a.update()
			nextCheck = now() + 86400
		}
		a.tick(first)
		first = false
	}
}
func (a *App) notifier() {
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-a.ctx.Done():
			return
		case <-tick.C:
			a.mu.Lock()
			cfg := a.cfg
			a.mu.Unlock()
			_ = a.deliver(a.ctx, cfg)
		}
	}
}
func (a *App) update() error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.updating {
		return errBusy
	}
	if a.bank == nil {
		return errors.New("bank_unavailable")
	}
	a.updating = true
	before := a.current().Digest()
	a.spawn(func() {
		ctx, stop := context.WithTimeout(a.ctx, time.Minute)
		defer stop()
		defer func() { a.mu.Lock(); a.updating = false; a.mu.Unlock() }()
		err := a.bank.Update(ctx)
		a.mu.Lock()
		defer a.mu.Unlock()
		v := bankVersion(a.current())
		event := "unchanged"
		if err != nil {
			event = "update_failed"
		} else if before != a.current().Digest() {
			event = "updated"
		}
		_ = logEvent(a.db, "updates", "", event, v)
	})
	return nil
}

func (a *App) cleanup(from, to int64) error {
	return transaction(a.db, func(tx *sql.Tx) error {
		if _, e := tx.Exec(`DELETE FROM results WHERE time BETWEEN ? AND ? AND job IN (SELECT id FROM jobs WHERE json_extract(data,'$.status')!='running')`, from, to); e != nil {
			return e
		}
		if _, e := tx.Exec(`DELETE FROM jobs WHERE started<=? AND json_extract(data,'$.status')!='running' AND NOT EXISTS(SELECT 1 FROM results WHERE job=jobs.id)`, to); e != nil {
			return e
		}
		_, e := tx.Exec("DELETE FROM budget WHERE day<?", now()/86400-2)
		return e
	})
}
