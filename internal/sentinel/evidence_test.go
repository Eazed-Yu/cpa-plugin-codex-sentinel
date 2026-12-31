package sentinel

import (
	"database/sql"
	"testing"

	"cpa-plugin-codex-sentinel/internal/fingerprint"
)

// Only exercise the SQLite repository. No host, scheduler, or transport.
func evidenceDB(t *testing.T) *App {
	t.Helper()
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	if _, err = db.Exec("PRAGMA foreign_keys=ON"); err != nil {
		t.Fatal(err)
	}
	if err = migrate(db); err != nil {
		t.Fatal(err)
	}
	return &App{db: db}
}

func TestCheckpointPreservesPartialEvidence(t *testing.T) {
	a := evidenceDB(t)
	c := defaults()
	j := Job{ID: "job", Total: 1, Status: "running"}
	if _, err := a.db.Exec("INSERT INTO jobs VALUES(?,1,?)", j.ID, encode(j)); err != nil {
		t.Fatal(err)
	}
	r := evidence{Result: Result{ID: "r", Job: j.ID, Model: c.Test.Model, Actual: c.Test.Model, PlannedRounds: 3, Partial: true, Valid: 3, Reason: "collecting", Verdict: "inconclusive"}}
	r.samples = make([]Sample, 3)
	r.recordRound(make([]fingerprint.Sample, 3), func([]fingerprint.Sample) ([]fingerprint.Candidate, error) {
		return []fingerprint.Candidate{{Model: "gpt-5.6-luna", Probability: .99}}, nil
	})
	if err := a.persist(r, nil); err != nil {
		t.Fatal(err)
	}
	if err := migrate(a.db); err != nil {
		t.Fatal(err)
	}
	var saved Result
	if err := one(a.db, "SELECT data FROM results", &saved); err != nil || saved.Error != "interrupted" || !saved.Partial || saved.Top != "gpt-5.6-luna" || saved.Actual != c.Test.Model {
		t.Fatalf("interrupted checkpoint: %+v %v", saved, err)
	}
	r.fail("timeout")
	r.samples = append(r.samples, Sample{Error: "timeout"})
	if err := a.persist(r, &j); err != nil {
		t.Fatal(err)
	}
	var samples, candidates int
	if err := a.db.QueryRow("SELECT (SELECT count(*) FROM samples),(SELECT count(*) FROM candidates)").Scan(&samples, &candidates); err != nil || samples != 4 || candidates != 1 {
		t.Fatalf("children %d %d %v", samples, candidates, err)
	}
}

func TestRetryFingerprintStage(t *testing.T) {
	// The first two rows predate planned_rounds. Budget skips before any
	// calls and full inspections that failed audio still need screening.
	for _, tc := range []struct {
		mode string
		r    Result
		want bool
	}{
		{"adaptive", Result{Audio: "unheard", Error: "timeout"}, true},
		{"adaptive", Result{Audio: "correct", Valid: 4, Error: "upstream"}, true},
		{"adaptive", Result{PlannedRounds: 1, Error: "fingerprint_overrun"}, true},
		{"adaptive", Result{Error: "budget"}, false},
		{"full", Result{Audio: "error", PlannedRounds: 3, Error: "timeout"}, false},
		{"full", Result{Audio: "correct", PlannedRounds: 3, Error: "timeout"}, true},
		{"audio_only", Result{Audio: "unknown", Error: "unknown_audio"}, false},
	} {
		if retryFingerprint(Test{Mode: tc.mode}, tc.r) != tc.want {
			t.Fatalf("wrong retry stage for %+v", tc)
		}
	}
}

func TestManualRetryEligibility(t *testing.T) {
	for _, tc := range []struct {
		name   string
		job    string
		sample Sample
		want   bool
	}{
		{"transient audio failure", "manual", Sample{Kind: "audio", Error: "timeout"}, true},
		{"invalid fingerprint", "manual", Sample{Kind: "fingerprint", Outcome: "invalid"}, true},
		{"valid audio anomaly", "manual", Sample{Kind: "audio", Outcome: "unheard"}, false},
		{"rate limit", "manual", Sample{Kind: "fingerprint", Error: "http_429"}, false},
		{"permission", "manual", Sample{Kind: "fingerprint", Error: "http_403"}, false},
		{"identity change", "manual", Sample{Kind: "audio", Error: "config_changed"}, false},
		{"cancelled", "manual", Sample{Kind: "audio", Error: "cancelled"}, false},
		{"budget", "manual", Sample{Kind: "audio", Error: "budget"}, false},
		{"scheduled transient failure", "plan", Sample{Kind: "audio", Error: "timeout"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := canRetryManual(Job{Source: tc.job}, tc.sample); got != tc.want {
				t.Fatalf("canRetryManual(%q, %+v) = %v, want %v", tc.job, tc.sample, got, tc.want)
			}
		})
	}
}

func TestRetryEvidenceKeepsFailureAndClearsRecoveredResultError(t *testing.T) {
	a := evidenceDB(t)
	job := Job{ID: "retry-job"}
	if _, err := a.db.Exec("INSERT INTO jobs VALUES(?,?,?)", job.ID, 1, encode(job)); err != nil {
		t.Fatal(err)
	}
	r := evidence{Result: Result{ID: "retry-result", Job: job.ID, Account: "account", Verdict: "inconclusive"}}
	r.add(Sample{Kind: "audio", Attempt: 1, Error: "timeout"}, true)
	r.add(Sample{Kind: "audio", Attempt: 2, Outcome: "correct"}, true)
	r.clearSampleFailure()
	if r.Error != "" || r.Requests != 2 || len(r.samples) != 2 {
		t.Fatalf("recovered result state = %+v samples=%d", r.Result, len(r.samples))
	}
	if err := a.persist(r, nil); err != nil {
		t.Fatal(err)
	}
	rows, err := many[Sample](a.db, "SELECT data FROM samples WHERE result=? ORDER BY rowid", r.ID)
	if err != nil || len(rows) != 2 {
		t.Fatalf("stored retry evidence = %d %v", len(rows), err)
	}
	if rows[0].Error != "timeout" || rows[0].Attempt != 1 || rows[1].Outcome != "correct" || rows[1].Attempt != 2 {
		t.Fatalf("stored retry evidence = %+v", rows)
	}
}

func TestRoundIsolationAndConservativeRanking(t *testing.T) {
	c := defaults()
	for _, tc := range []struct {
		second     int
		last, want string
		abnormal   bool
	}{
		{2, "gpt-5.6-luna", "insufficient_samples", false},
		{3, c.Test.Model, "disagreement", false},
		{3, "gpt-5.6-luna", "reference_ranking", true},
	} {
		r := evidence{Result: Result{Model: c.Test.Model, PlannedRounds: 3, Partial: true}}
		for i, n := range []int{3, tc.second, 3} {
			r.Valid += n
			r.recordRound(make([]fingerprint.Sample, n), func(group []fingerprint.Sample) ([]fingerprint.Candidate, error) {
				if len(group) != 3 {
					t.Fatal("incomplete group ranked")
				}
				name := "gpt-5.6-luna"
				if i == 2 {
					name = tc.last
				}
				return []fingerprint.Candidate{{Model: name, Probability: []float64{.99, .98, .94}[i]}}, nil
			})
		}
		r.decide(c, "")
		if r.Reason != tc.want || r.anomalous() != tc.abnormal || r.Probability != .94 || len(r.Rounds) != 3 || r.Partial != (tc.second != 3) {
			t.Fatalf("wrong decision %+v", r.Result)
		}
	}
}

func TestBudgetHoldsProtectOtherInspections(t *testing.T) {
	a := evidenceDB(t)
	hold := func(id string, limit, n int) bool { ok, _ := a.tryHold(id, limit, n); return ok }
	if !hold("a", 8, 4) || !hold("b", 8, 4) || a.charge("b", 8, true) || hold("c", 8, 1) {
		t.Fatal("overcommitted")
	}
	if !a.charge("a", 8, false) {
		t.Fatal("screen rejected")
	}
	a.release("a")
	if !a.charge("b", 8, true) || hold("c", 8, 3) || !hold("c", 8, 2) {
		t.Fatal("unused capacity or optional replacement miscounted")
	}
	for range 4 {
		if !a.charge("b", 8, false) {
			t.Fatal("lost reservation")
		}
	}
	for range 2 {
		if !a.charge("c", 8, false) {
			t.Fatal("lost reservation")
		}
	}
	if a.charge("b", 8, true) || hold("d", 8, 1) {
		t.Fatal("daily limit exceeded")
	}
}

func TestMigrationRetiresDisabledPlansAndPreservesEvidence(t *testing.T) {
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer db.Close()
	if _, err := db.Exec(schema + migration002 + `
  INSERT INTO settings VALUES ('config','{"action":"auto","priority":-100,"skip_cooling":true,"webhook":true}');
  INSERT INTO accounts VALUES ('a','{"name":"masked"}');
  INSERT INTO health VALUES ('a','{"last_result":"screened","screen_model":"x","streak":11,"bad":1}');
  INSERT INTO jobs VALUES ('j',1,'{"id":"j","status":"completed"}');
  INSERT INTO snapshots VALUES ('j','{"config":{"action":"auto"},"sessions":{"a":"old"}}');
  INSERT INTO results VALUES ('r','j','a',1,'{"id":"r","job":"j","account":"a","isolated":true,"verdict":"matched"}');
  INSERT INTO samples VALUES ('r','{"answer":"stored"}');
  INSERT INTO outbox VALUES ('a','demoted','webhook',0,0),('a','confirmed_anomaly','webhook',1,1);
  INSERT INTO audit VALUES (1,'a','demoted','previous');
 `); err != nil {
		t.Fatal(err)
	}
	for _, scope := range []string{"disabled", "enabled", "all"} {
		p := Plan{ID: scope, Scope: scope, Name: scope, Enabled: true, CheckNewAccounts: true, Include: []string{"a"}, Next: 123, Interval: 120, Retest: 60, Zone: "UTC", Missed: "once", Test: defaults().Test}
		if err := save(db, "plans", scope, p); err != nil {
			t.Fatal(err)
		}
	}
	if err := migrate(db); err != nil {
		t.Fatal(err)
	}
	a := &App{db: db, cfg: defaults()}
	if err := one(db, "SELECT data FROM settings WHERE key='config'", &a.cfg); err != nil || !a.cfg.valid() || a.cfg.Action != "alert" || !a.cfg.Webhook || !a.cfg.SkipCooling {
		t.Fatalf("lost configuration: %+v %v", a.cfg, err)
	}
	plans, err := many[Plan](db, "SELECT data FROM plans ORDER BY rowid")
	if err != nil || len(plans) != 3 {
		t.Fatal(err, plans)
	}
	retired := plans[0]
	if !retired.Retired || retired.Enabled || retired.Next != 0 || retired.valid() {
		t.Fatalf("unsafe migration: %+v", retired)
	}
	if _, err := a.command(command{Op: "start_plan", ID: retired.ID}); err != errInput {
		t.Fatalf("retired plan runnable: %v", err)
	}
	retired.Retired, retired.Enabled = false, true
	if _, err := a.setPlan(retired); err != errInput {
		t.Fatalf("retired plan editable: %v", err)
	}
	for _, p := range plans[1:] {
		if !p.valid() || !p.Enabled || p.Next != 123 || len(p.Include) != 1 || p.Include[0] != "a" || !p.CheckNewAccounts {
			t.Fatalf("lost existing plan: %+v", p)
		}
	}
	var s screening
	if err := one(db, "SELECT data FROM accounts WHERE id='a'", &s); err != nil || s.LastResult != "screened" || s.ScreenModel != "x" || s.Streak != 11 {
		t.Fatalf("lost screening cadence: %+v %v", s, err)
	}
	if notifyCountRows(t, db, `SELECT count(*) FROM outbox`) != 1 || notifyCountRows(t, db, `SELECT count(*) FROM outbox WHERE event='confirmed_anomaly' AND attempt=1`) != 1 {
		t.Fatal("obsolete work survived or notification lost")
	}
	if notifyCountRows(t, db, `SELECT count(*) FROM audit`) != 1 || notifyCountRows(t, db, `SELECT count(*) FROM results WHERE json_extract(data,'$.isolated')=1`) != 1 {
		t.Fatal("lost historical record")
	}
	detail, err := a.detail("r")
	if err != nil {
		t.Fatal(err)
	}
	samples := detail.(object)["samples"].([]Sample)
	if len(samples) != 1 || samples[0].Answer != "stored" {
		t.Fatalf("lost sample: %+v", samples)
	}
}

func TestAnomalyNotificationsAndRetestUseSameEvidence(t *testing.T) {
	a := evidenceDB(t)
	a.cfg = defaults()
	a.cfg.Action = "alert"
	a.cfg.Webhook = true
	p := Plan{ID: "p", Name: "p", Interval: 120, Retest: 30}
	if err := save(a.db, "plans", p.ID, p); err != nil {
		t.Fatal(err)
	}
	j := Job{ID: "j", PlanID: p.ID, Finished: now()}
	if _, err := a.db.Exec("INSERT INTO jobs VALUES(?,1,?)", j.ID, encode(j)); err != nil {
		t.Fatal(err)
	}
	batch := map[string]evidence{}
	cases := []struct {
		r     Result
		alert bool
	}{
		{Result{Verdict: "model_mismatch"}, true}, {Result{Verdict: "family_mismatch"}, true}, {Result{Verdict: "audio_mismatch"}, true},
		{Result{Verdict: "audio_unsupported"}, false}, {Result{Verdict: "version_drift"}, false}, {Result{Verdict: "model_mismatch", Partial: true}, false},
		{Result{Verdict: "model_mismatch", Error: "timeout"}, false}, {Result{Mode: "question", Verdict: "rule_miss"}, false},
	}
	for i := range cases {
		r := &cases[i].r
		r.Account, r.ID, r.Job = uid(), uid(), j.ID
		ev := evidence{Result: *r}
		if err := a.persist(ev, &j); err != nil {
			t.Fatal(err)
		}
		batch[r.Account] = ev
	}
	a.reschedule(j, batch)
	for _, tc := range cases {
		var next int64
		if err := a.db.QueryRow("SELECT next FROM schedules WHERE account=?", tc.r.Account).Scan(&next); err != nil {
			t.Fatal(err)
		}
		n := notifyCountRows(t, a.db, "SELECT count(*) FROM outbox WHERE account=?", tc.r.Account)
		if (n == 1) != tc.alert || next != nextTime(p, j.Finished, tc.alert) {
			t.Fatalf("wrong notification or retest for %+v: outbox=%d next=%d", tc.r, n, next)
		}
	}
}
