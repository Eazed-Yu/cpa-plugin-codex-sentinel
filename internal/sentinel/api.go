package sentinel

import (
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"

	"cpa-plugin-codex-sentinel/internal/fingerprint"
)

//go:embed index.html
var page []byte

type object = map[string]any
type command struct {
	Op, ID, Account, Job, Channel string
	IDs                           []string
	IsolationKeys                 map[string]string `json:"isolation_keys"`
	Apply                         bool
	Test                          Test
	Question                      *questionSpec
	Config                        Config
	Plan                          Plan
	From, To                      int64
	Limit, Offset                 int
}

func (a *App) Handle(method string, body []byte) (int, string, []byte) {
	if method == http.MethodGet {
		return 200, "text/html; charset=utf-8", page
	}
	const mime = "application/json; charset=utf-8"
	var q command
	if method != http.MethodPost || len(body) > 1<<20 || json.Unmarshal(body, &q) != nil {
		return 400, mime, []byte(`{"error":"invalid_input"}`)
	}
	v, e := a.command(q)
	if e != nil {
		code := e.Error()
		if !safeError.MatchString(code) {
			code = "operation_failed"
		}
		return 400, mime, []byte(encode(object{"error": code}))
	}
	if v == nil {
		v = object{"ok": true}
	}
	return 200, mime, []byte(encode(v))
}

var safeError = modelPattern

func (a *App) command(q command) (any, error) {
	if q.Question != nil && q.Op != "run" && q.Op != "validate_question" {
		return nil, errInput
	}
	switch q.Op {
	case "validate_question":
		_, err := q.Question.compile()
		return nil, err
	case "state":
		return a.state()
	case "licenses":
		return object{"text": notices()}, nil
	case "jobs":
		jobs, e := a.jobs()
		if e != nil {
			return nil, e
		}
		used, e := a.requestsToday()
		a.mu.Lock()
		limit := a.cfg.Concurrency
		a.mu.Unlock()
		return object{"jobs": jobs, "requests_today": used, "concurrency": limit}, e
	case "observe":
		return nil, a.observe(q.Account, q.ID, q.Apply)
	case "run":
		if q.Test.Mode == "question" || q.Question != nil {
			probe, err := q.Question.compile()
			if err != nil {
				return nil, err
			}
			q.Test.question = probe
		}
		id, e := a.startWithRetries(q.IDs, q.Test, "manual", q.Apply, "", false, nil, q.IsolationKeys)
		return object{"id": id}, e
	case "retry":
		id, e := a.retry(q.ID)
		return object{"id": id}, e
	case "cancel":
		a.mu.Lock()
		defer a.mu.Unlock()
		if stop := a.active[q.ID]; stop != nil {
			stop()
			return nil, nil
		}
		return nil, errInput
	case "plan":
		id, e := a.setPlan(q.Plan)
		return object{"id": id}, e
	case "delete_plan":
		a.mu.Lock()
		defer a.mu.Unlock()
		if a.plans[q.ID] {
			return nil, errBusy
		}
		return nil, transaction(a.db, func(tx *sql.Tx) error {
			if _, e := tx.Exec("DELETE FROM schedules WHERE plan=?", q.ID); e != nil {
				return e
			}
			if _, e := tx.Exec("DELETE FROM plan_accounts WHERE plan=?", q.ID); e != nil {
				return e
			}
			_, e := tx.Exec("DELETE FROM plans WHERE id=?", q.ID)
			return e
		})
	case "start_plan":
		var p Plan
		if one(a.db, "SELECT data FROM plans WHERE id=?", &p, q.ID) != nil {
			return nil, errInput
		}
		id, e := a.start(nil, p.Test, "plan", true, p.ID, false)
		return object{"id": id}, e
	case "concurrency":
		if !between(q.Limit, 1, 32) {
			return nil, errInput
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		if len(a.active) > 0 {
			return nil, errBusy
		}
		cfg := a.cfg
		cfg.Concurrency = q.Limit
		if err := transaction(a.db, func(tx *sql.Tx) error {
			if err := save(tx, "settings", "config", cfg); err != nil {
				return err
			}
			return logEvent(tx, "audit", "", "configuration", "concurrency")
		}); err != nil {
			return nil, err
		}
		a.cfg = cfg
		return object{"concurrency": cfg.Concurrency}, nil
	case "config":
		if !q.Config.valid() {
			return nil, errInput
		}
		if q.Config.Action == "auto" && patchURL() == "" {
			return nil, errors.New("management_not_configured")
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		if e := save(a.db, "settings", "config", q.Config); e != nil {
			return nil, e
		}
		if policyChanged(a.cfg, q.Config) {
			a.epoch++
		}
		if q.Config.Isolation != a.cfg.Isolation {
			for _, stop := range a.isolated {
				stop()
			}
		}
		a.cfg = q.Config
		return nil, logEvent(a.db, "audit", "", "configuration", q.Config.Action)
	case "resume":
		a.mu.Lock()
		defer a.mu.Unlock()
		a.epoch++
		return nil, a.guardLocked("")
	case "restore":
		return nil, a.restore(q.ID)
	case "release":
		a.mu.Lock()
		defer a.mu.Unlock()
		if q.ID == "" || a.busy[q.ID] != "" {
			return nil, errInput
		}
		return nil, a.recordOwner(q.ID, Ownership{Route: "manual_override"}, "released", "operator")
	case "notify":
		if a.testNotify(a.ctx, q.Channel) != nil {
			return nil, errors.New("notification_failed")
		}
		return nil, nil
	case "update":
		return nil, a.update()
	case "history", "trend":
		return a.history(q)
	case "detail":
		return a.detail(q.ID)
	case "clear":
		if q.From <= 0 || q.To < q.From {
			return nil, errInput
		}
		return nil, a.cleanup(q.From, q.To)
	}
	return nil, errInput
}
func (a *App) restore(id string) error {
	if patchURL() == "" {
		return errors.New("management_not_configured")
	}
	list, e := a.roster()
	if e != nil {
		return e
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if id == "" {
		c := a.cfg
		c.Paused = true
		if e = save(a.db, "settings", "config", c); e != nil {
			return e
		}
		a.cfg = c
		a.epoch++
	}
	var failed bool
	count := 0
	for k, t := range list {
		if id != "" && id != k {
			continue
		}
		if one(a.db, "SELECT data FROM owners WHERE id=?", &t.Ownership, k) != nil || !owned(t.Ownership) {
			continue
		}
		count++
		if a.busy[k] != "" {
			failed = true
			continue
		}
		if _, e = a.change(t, true); e != nil {
			failed = true
		}
	}
	if id == "" {
		var left int
		if a.db.QueryRow(`SELECT count(*) FROM owners WHERE json_extract(data,'$.route') IN ('demoted','recovery_pending') OR json_extract(data,'$.intent')!=''`).Scan(&left) != nil || left > 0 {
			failed = true
		}
	}
	if failed {
		return errors.New("restore_incomplete")
	}
	if count == 0 && id != "" {
		return errors.New("not_owned")
	}
	return nil
}
func (a *App) jobs() ([]Job, error) {
	// Avoid a JSON scan over the entire history on every progress poll.
	jobs, e := many[Job](a.db, `SELECT data FROM jobs
        WHERE rowid IN (SELECT rowid FROM jobs ORDER BY rowid DESC LIMIT 30)
        OR id IN (SELECT value FROM json_each(?)) ORDER BY rowid DESC`, encode(a.progress.ids()))
	for i := range jobs {
		jobs[i].Progress = a.progress.get(jobs[i].ID)
	}
	return jobs, e
}
func (a *App) requestsToday() (int, error) {
	var used int
	e := a.db.QueryRow("SELECT coalesce((SELECT used FROM budget WHERE day=?),0)", now()/86400).Scan(&used)
	return used, e
}
func (a *App) state() (any, error) {
	list, e := a.roster()
	if e != nil {
		return nil, e
	}
	accounts := []Account{}
	for _, t := range list {
		accounts = append(accounts, t.Account)
	}
	slices.SortFunc(accounts, func(x, y Account) int { return strings.Compare(x.Name, y.Name) })
	jobs, e := a.jobs()
	if e != nil {
		return nil, e
	}
	plans, e := many[Plan](a.db, "SELECT data FROM plans ORDER BY rowid")
	if e != nil {
		return nil, e
	}
	a.mu.Lock()
	cfg, guard, updating := a.cfg, a.guard, a.updating
	a.mu.Unlock()
	bank := a.current()
	var models []string
	if bank != nil {
		models = bank.Models()
	}
	used, e := a.requestsToday()
	if e != nil {
		return nil, e
	}
	state := object{"requests_today": used, "accounts": accounts, "config": cfg, "guard": guard, "jobs": jobs, "plans": plans, "version": bankVersion(bank), "models": models, "updating": updating, "can_patch": patchURL() != ""}
	for _, table := range []string{"audit", "updates", "notifications"} {
		items, e := many[Audit](a.db, `SELECT json_object('time',time,'account',account,'event',event,'detail',detail) FROM `+table+` ORDER BY rowid DESC LIMIT 100`)
		if e != nil {
			return nil, e
		}
		state[table] = items
	}
	return state, nil
}
func (a *App) history(q command) (any, error) {
	if q.Limit <= 0 {
		q.Limit = 100
	}
	if q.To == 0 {
		q.To = now()
	}
	if q.From < 0 || q.To < q.From || q.Offset < 0 {
		return nil, errInput
	}
	where := " FROM results WHERE time BETWEEN ? AND ?"
	args := []any{q.From, q.To}
	if q.Account != "" {
		where += " AND account=?"
		args = append(args, q.Account)
	}
	if q.Job != "" {
		where += " AND job=?"
		args = append(args, q.Job)
	}
	if q.Op == "trend" {
		where += " AND coalesce(json_extract(data,'$.mode'),'') != 'question'"
		rows, e := many[map[string]int64](a.db, `SELECT json_object('time',time/3600*3600,'total',count(*),'matched',sum(json_extract(data,'$.verdict')='matched' AND json_extract(data,'$.valid')>0),'bad',sum(json_extract(data,'$.verdict') IN ('family_mismatch','model_mismatch','audio_mismatch','version_drift')))`+where+" GROUP BY time/3600 ORDER BY time/3600", args...)
		return object{"rows": rows}, e
	}
	var total int
	if e := a.db.QueryRow("SELECT count(*)"+where, args...).Scan(&total); e != nil {
		return nil, e
	}
	rows, e := many[Result](a.db, "SELECT data"+where+" ORDER BY time DESC,rowid DESC LIMIT ? OFFSET ?", append(args, min(q.Limit, 500), q.Offset)...)
	return object{"rows": rows, "total": total}, e
}
func (a *App) detail(id string) (any, error) {
	var r Result
	var snap Snapshot
	if one(a.db, "SELECT data FROM results WHERE id=?", &r, id) != nil || one(a.db, "SELECT data FROM snapshots WHERE job=?", &snap, r.Job) != nil {
		return nil, errInput
	}
	ss, e := many[Sample](a.db, "SELECT data FROM samples WHERE result=? ORDER BY rowid", id)
	if e != nil {
		return nil, e
	}
	cs, e := many[fingerprint.Candidate](a.db, "SELECT data FROM candidates WHERE result=? ORDER BY rowid", id)
	if e != nil {
		return nil, e
	}
	if snap.RetryFingerprint[r.Account] {
		snap.Test.Mode = "fingerprint_only"
	}
	if r.Mode == "question" {
		return object{"result": r, "question": snap.Question, "previous": nil, "config": snap.Config, "test": snap.Test, "samples": ss, "candidates": cs}, nil
	}
	var prev *Result
	e = optional(a.db, `SELECT data FROM results WHERE account=? AND json_extract(data,'$.model')=? AND coalesce(json_extract(data,'$.isolated'),0)=? AND rowid < (SELECT rowid FROM results WHERE id=?) AND json_extract(data,'$.verdict') IN ('matched','screened','model_mismatch','family_mismatch','audio_mismatch','version_drift','audio_unsupported') AND json_extract(data,'$.reason')!='outside_audio_baseline' AND (json_extract(data,'$.valid')>0)=? ORDER BY rowid DESC LIMIT 1`, &prev, r.Account, r.Model, r.Isolated, r.ID, r.Valid > 0)
	return object{"result": r, "previous": prev, "config": snap.Config, "test": snap.Test, "samples": ss, "candidates": cs}, e
}
