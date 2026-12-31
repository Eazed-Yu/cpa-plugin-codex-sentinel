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

func TestCheckpointPreservesPartialEvidenceWithoutVote(t *testing.T) {
	a := evidenceDB(t)
	c := defaults()
	j := Job{ID: "job", Total: 1, Status: "running"}
	if _, err := a.db.Exec("INSERT INTO jobs VALUES(?,1,?)", j.ID, encode(j)); err != nil {
		t.Fatal(err)
	}
	r := evidence{Result: Result{ID: "r", Job: j.ID, Model: c.PolicyModel, Actual: c.PolicyModel, PlannedRounds: 3, Partial: true, Valid: 3, Reason: "collecting", Verdict: "inconclusive"}, fingerprint: true}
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
	if err := one(a.db, "SELECT data FROM results", &saved); err != nil || saved.Error != "interrupted" || !saved.Partial || saved.Top != "gpt-5.6-luna" || saved.Actual != c.PolicyModel {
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
	h := Health{Bad: 1, Health: "suspect"}
	advance(&h, r, c, true)
	if vote(r, c) != 0 || h.Bad != 1 || h.LastJob != "" {
		t.Fatal("partial evidence affected policy")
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

func TestRoundIsolationAndConservativeRanking(t *testing.T) {
	c := defaults()
	for _, tc := range []struct {
		second     int
		last, want string
		vote       int
	}{
		{2, "gpt-5.6-luna", "insufficient_samples", 0},
		{3, c.PolicyModel, "disagreement", 0},
		{3, "gpt-5.6-luna", "reference_ranking", -1},
	} {
		r := evidence{Result: Result{Model: c.PolicyModel, PlannedRounds: 3, Partial: true}, fingerprint: true}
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
		if r.Reason != tc.want || vote(r, c) != tc.vote || r.Probability != .94 || len(r.Rounds) != 3 || r.Partial != (tc.second != 3) {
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
