package sentinel

import (
	"database/sql"
	"encoding/json"
	"os"
	"testing"
	"time"
)

func TestScheduleTimeAndCatchup(t *testing.T) {
	a, _, x := appFixture(t)
	p := Plan{Name: "nightly", Enabled: true, Interval: 120, Retest: 60, Missed: "once", Zone: "Asia/Shanghai", Daily: "01:00", Test: a.cfg.Test}
	p.Test.Mode = "audio_only"
	p.Test.AudioModel = "outside-baseline"
	t0 := time.Date(2026, 1, 1, 16, 30, 0, 0, time.UTC).Unix()
	if nextTime(p, t0, false) != t0+1800 || nextTime(p, t0, true) != t0+3600 {
		t.Fatal("zone or retest")
	}
	p.Include = []string{x.ID}
	p.Exclude = []string{x.ID}
	if inScope(p, x) {
		t.Fatal("exclusion lost")
	}
	p.Exclude = nil
	p.Subscription = "free"
	if inScope(p, x) {
		t.Fatal("subscription lost")
	}
	p.Subscription = "plus"
	p.ID = "catchup"
	p.Next = now() - 3600
	if e := save(a.db, "plans", p.ID, p); e != nil {
		t.Fatal(e)
	}
	a.tick(true)
	jobs, e := a.jobs()
	if e != nil || len(jobs) != 1 {
		t.Fatal(e, jobs)
	}
	j := waitJob(t, a, jobs[0].ID)
	if j.PlanID != p.ID || j.Status != "completed" {
		t.Fatal(j)
	}
	var updated Plan
	if one(a.db, "SELECT data FROM plans WHERE id=?", &updated, p.ID) != nil || updated.Next <= now() || updated.LastSuccess == 0 {
		t.Fatal(updated)
	}
	p.ID = "skip"
	p.Missed = "skip"
	if e := save(a.db, "plans", p.ID, p); e != nil {
		t.Fatal(e)
	}
	a.tick(false)
	jobs, _ = a.jobs()
	if len(jobs) != 1 {
		t.Fatal("repeated catchup")
	}
}
func TestFingerprintRoundTrip(t *testing.T) {
	a, _, x := appFixture(t)
	raw, e := os.ReadFile("../fingerprint/testdata/analyze.json")
	if e != nil {
		t.Fatal(e)
	}
	var fixtures []struct{ Outputs []struct{ Text string } }
	if json.Unmarshal(raw, &fixtures) != nil || len(fixtures[0].Outputs) != 3 {
		t.Fatal("fixture")
	}
	i := 0
	original := a.call
	a.call = func(method string, req, out any) error {
		if e := original(method, req, out); e != nil {
			return e
		}
		if method == "host.model.stream_read" {
			response := object{"type": "response.completed", "response": object{"model": "actual", "status": "completed", "output": []object{{"type": "message", "content": []object{{"type": "output_text", "text": fixtures[0].Outputs[i%3].Text}}}}}}
			i++
			return json.Unmarshal([]byte(encode(object{"done": true, "payload": []byte("data: " + encode(response))})), out)
		}
		return nil
	}
	opt := a.cfg.Test
	opt.Mode = "fingerprint_only"
	opt.Rounds = 1
	id, e := a.start([]string{x.ID}, opt, "manual", "", false)
	if e != nil {
		t.Fatal(e)
	}
	waitJob(t, a, id)
	var r Result
	if one(a.db, "SELECT data FROM results WHERE job=?", &r, id) != nil || r.Valid != 3 || r.Requests != 3 || r.Top == "" || r.Version == "" {
		t.Fatal(r)
	}
	var n int
	if a.db.QueryRow("SELECT count(*) FROM candidates WHERE result=?", r.ID).Scan(&n) != nil || n != 5 {
		t.Fatal(n)
	}
	if e := a.cleanup(r.Time, r.Time); e != nil {
		t.Fatal(e)
	}
	for _, table := range []string{"jobs", "results", "samples", "candidates", "snapshots"} {
		if a.db.QueryRow("SELECT count(*) FROM "+table).Scan(&n) != nil || n != 0 {
			t.Fatal(table, n)
		}
	}
}

func TestAdmissionAndNewAccountsExcludeDisabled(t *testing.T) {
	a := evidenceDB(t)
	a.cfg = defaults()
	list := map[string]target{
		"enabled":  {Account: Account{ID: "enabled", Cooling: true}},
		"disabled": {Account: Account{ID: "disabled", Disabled: true}},
	}
	p := Plan{ID: "p", Enabled: true, CheckNewAccounts: true}
	var omitted, empty command
	if json.Unmarshal([]byte(`{"op":"run"}`), &omitted) != nil || json.Unmarshal([]byte(`{"op":"run","ids":[]}`), &empty) != nil || json.Unmarshal([]byte(`{"op":"run","ids":null}`), &command{}) == nil {
		t.Fatal("ambiguous manual selection")
	}
	for _, tc := range []struct {
		source string
		ids    []string
		plan   Plan
		want   int
	}{
		{"manual", omitted.IDs, Plan{}, 1}, {"manual", empty.IDs, Plan{}, 0}, {"manual", []string{"disabled"}, Plan{}, 0},
		{"retry", nil, Plan{}, 0}, {"retry", []string{"disabled", "enabled"}, Plan{}, 1},
		{"plan", nil, p, 1}, {"plan", []string{"disabled"}, p, 0}, {"plan", nil, Plan{ID: "retired", Retired: true}, 0},
	} {
		got, err := a.selectTargets(list, tc.ids, tc.source, tc.plan, false)
		if len(got) != tc.want || tc.want == 0 && err != errEmpty || tc.want == 1 && (err != nil || got[0].ID != "enabled") {
			t.Fatalf("%+v admitted %+v, err %v", tc, got, err)
		}
	}
	if err := transaction(a.db, func(tx *sql.Tx) error { return initializePlanAccounts(tx, p, list) }); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Exec(`INSERT INTO schedules VALUES('p','enabled',?)`, now()+3600); err != nil {
		t.Fatal(err)
	}
	if _, err := a.selectTargets(list, nil, "plan", p, true); err != errEmpty {
		t.Fatalf("scheduled a disabled or non-due account: %v", err)
	}
	if ids, err := newPlanAccounts(a, p, a.cfg, list); err != nil || len(ids) != 0 {
		t.Fatalf("unexpected new accounts %v %v", ids, err)
	}
	list["disabled"] = target{Account: Account{ID: "disabled"}}
	if ids, err := newPlanAccounts(a, p, a.cfg, list); err != nil || len(ids) != 1 || ids[0] != "disabled" {
		t.Fatalf("missed newly eligible account %v %v", ids, err)
	}
}
