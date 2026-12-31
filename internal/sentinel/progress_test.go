package sentinel

import (
	"context"
	"strings"
	"sync"
	"testing"
)

func TestParallelProgressIsolation(t *testing.T) {
	var b progressBook
	targets := []target{{Account: Account{ID: "alpha"}}, {Account: Account{ID: "beta"}}}
	b.begin("j", targets, Snapshot{Test: defaults().Test})
	a, z := targets[0].watch, targets[1].watch
	r := evidence{Result: Result{Account: "alpha", Audio: "correct", ID: "not-yet-persisted"}}
	audio := Sample{Kind: "audio", Challenge: "PRIVATE", Answer: "SECRET"}
	a.publish(r, "audio", &audio)
	if rows := b.get("j"); rows[0].Audio != "" || rows[0].ResultID != "" || rows[1].Stage != "queued" {
		t.Fatal("optimistic pass or incorrect queue")
	}
	audio.Outcome = "partial"
	r.Audio = "partial"
	r.samples = []Sample{audio}
	fp := Sample{Kind: "fingerprint", Round: 1, Slot: 1, ExpectedCount: 300, ReceivedBytes: 450}
	a.publish(r, "fingerprint", &fp)
	z.publish(evidence{Result: Result{Account: "beta"}}, "audio", &audio)
	fp.Numbers = 3
	a.receive(fp)
	old := b.get("j")
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		for range 100 {
			fp.Numbers = 5
			a.receive(fp)
		}
	}()
	go func() {
		defer wg.Done()
		for range 100 {
			z.receive(audio)
		}
	}()
	for range 100 {
		rows := b.get("j")
		if rows[0].Audio != "partial" || rows[0].Samples[1].Round != 1 || rows[1].Samples[0].Numbers != 0 || rows[1].Stage != "audio" {
			t.Fatal("mixed accounts")
		}
		for _, hidden := range []string{"PRIVATE", "SECRET", "not-yet-persisted"} {
			if strings.Contains(encode(rows), hidden) {
				t.Fatal("private sample data exposed")
			}
		}
	}
	wg.Wait()
	if old[0].Samples[1].Numbers != 3 || b.get("j")[0].Samples[1].Numbers != 5 {
		t.Fatal("mutated snapshot")
	}
}

func TestProgressRetainsRetryAndRecoveredSample(t *testing.T) {
	tr := &tracker{}
	failed := evidence{Result: Result{Account: "a", Error: "timeout", Verdict: "error"}, samples: []Sample{
		{Kind: "audio", Attempt: 1, Error: "timeout", Outcome: "error"},
	}}
	tr.publish(failed, "audio", nil)
	recovered := evidence{Result: Result{Account: "a", Verdict: "screened"}, samples: []Sample{
		failed.samples[0], {Kind: "audio", Attempt: 2, Outcome: "correct"},
	}}
	tr.publish(recovered, "done", nil)
	p := tr.snapshot()
	if p.Error != "" || p.Verdict != "screened" || len(p.Samples) != 2 {
		t.Fatalf("progress result = %+v samples=%d", p.Result, len(p.Samples))
	}
	if p.Samples[0].Error != "timeout" || p.Samples[0].Attempt != 1 || p.Samples[1].Outcome != "correct" || p.Samples[1].Attempt != 2 {
		t.Fatalf("progress retry samples = %+v", p.Samples)
	}
}

func TestRestoredProgressRedactsSamplesAndRetainsOlderRunningJob(t *testing.T) {
	a := evidenceDB(t)
	old := Job{ID: "active", Status: "running", Total: 1}
	if _, err := a.db.Exec("INSERT INTO jobs VALUES(?,1,?)", old.ID, encode(old)); err != nil {
		t.Fatal(err)
	}
	for i := range 31 {
		j := Job{ID: uid(), Status: "completed", Total: 1, Done: 1}
		if _, err := a.db.Exec("INSERT INTO jobs VALUES(?,?,?)", j.ID, i+2, encode(j)); err != nil {
			t.Fatal(err)
		}
		if i == 30 {
			r := evidence{Result: Result{ID: "stored", Account: "masked", Job: j.ID, Verdict: "screened", Screened: true},
				samples: []Sample{{Kind: "audio", Challenge: "PRIVATE", Answer: "SECRET", Outcome: "correct"}}}
			if err := a.persist(r, &j); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := a.restoreProgress(); err != nil {
		t.Fatal(err)
	}
	a.progress.begin(old.ID, []target{{Account: Account{ID: "older"}}}, Snapshot{})
	rows, err := a.jobs()
	if err != nil || len(rows) != 31 || rows[30].ID != old.ID || len(rows[0].Progress) != 1 {
		t.Fatalf("lost progress: %v (%d jobs)", err, len(rows))
	}
	p := rows[0].Progress[0]
	if p.ResultID != "stored" || !p.Screened || p.Samples[0].Outcome != "correct" || strings.Contains(encode(rows), "PRIVATE") || strings.Contains(encode(rows), "SECRET") {
		t.Fatal("incorrect or sensitive progress")
	}
}

func TestReservedBudgetWaitAndCancellation(t *testing.T) {
	a := evidenceDB(t)
	if ok, _ := a.tryHold("first", 5, 4); !ok {
		t.Fatal("reservation")
	}
	if !a.charge("first", 5, false) {
		t.Fatal("screen charge")
	}
	if ok, ch := a.tryHold("impossible", 5, 5); ok || ch != nil {
		t.Fatal("cannot wait for consumed capacity")
	}
	ok, ch := a.tryHold("next", 5, 4)
	if ok || ch == nil {
		t.Fatal("temporary hold should wait")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if a.awaitBudget(ctx, target{Account: Account{ID: "cancelled"}}, 5, 4) {
		t.Fatal("cancelled admission")
	}
	a.release("first")
	select {
	case <-ch:
	default:
		t.Fatal("waiter was not notified")
	}
	if ok, _ := a.tryHold("next", 5, 4); !ok {
		t.Fatal("released quota not reusable")
	}
}
