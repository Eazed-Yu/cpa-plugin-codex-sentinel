package sentinel

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

func TestAutomaticRecoveryNeedsSeparateValidJobs(t *testing.T) {
	a, h, x := appFixture(t)
	h.management(t, false)
	a.cfg.Action = "auto"
	a.cfg.MaxPercent = 100
	run := func(job string, at int64, verdict string) {
		t.Helper()
		list, err := a.roster()
		if err != nil {
			t.Fatal(err)
		}
		x = list[x.ID]
		r := evidence{fingerprint: true, Result: Result{Account: x.ID, Model: a.cfg.PolicyModel, Time: at, Job: job, Verdict: verdict, Version: "v1"}}
		if verdict == "error" {
			r.fail("http_429")
		}
		if e := a.finalize([]target{x}, map[string]evidence{x.ID: r}, Snapshot{Config: a.cfg, Test: a.cfg.Test, Apply: true}, 1, ""); e != nil {
			t.Fatal(e)
		}
	}
	run("a", 1000, "family_mismatch")
	run("b", 1200, "family_mismatch")
	run("c", 1500, "error")
	if h.patches != 0 {
		t.Fatal("premature demotion")
	}
	run("d", 1800, "family_mismatch")
	if h.file.Priority != -100 || h.patches != 1 {
		t.Fatal("no demotion")
	}
	run("e", 2100, "matched")
	run("e", 2400, "matched")
	run("f", 2500, "error")
	if h.file.Priority != -100 {
		t.Fatal("premature recovery")
	}
	run("g", 2800, "matched")
	if h.file.Priority != 100 || h.patches != 2 {
		t.Fatal("original not restored")
	}
}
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
func TestInFlightPolicyChangeInvalidatesEvidence(t *testing.T) {
	a, h, x := appFixture(t)
	c := a.cfg
	c.AllowManual = true
	c.AllowAudio = true
	c.BadCount = 1
	c.Test.Mode = "audio_only"
	if _, e := a.command(command{Op: "config", Config: c}); e != nil {
		t.Fatal(e)
	}
	gate := make(chan struct{})
	original := a.call
	a.call = func(method string, req, out any) error {
		if method == "host.model.stream_read" {
			<-gate
		}
		return original(method, req, out)
	}
	id, e := a.start([]string{x.ID}, c.Test, "manual", true, "", false)
	if e != nil {
		t.Fatal(e)
	}
	select {
	case <-h.opened:
	case <-time.After(3 * time.Second):
		t.Fatal("never dispatched")
	}
	c.Gap++
	_, e = a.command(command{Op: "config", Config: c})
	close(gate)
	if e != nil {
		t.Fatal(e)
	}
	waitJob(t, a, id)
	var r Result
	if one(a.db, "SELECT data FROM results WHERE job=?", &r, id) != nil || r.Error != "config_changed" || r.Health != "unknown" {
		t.Fatal(r)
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
	id, e := a.start([]string{x.ID}, opt, "manual", false, "", false)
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
