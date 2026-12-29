package sentinel

import (
	"slices"
	"sync"
	"time"

	"cpa-plugin-codex-sentinel/internal/fingerprint"
)

// Only the management API sees live snapshots. They never enter job records,
// the scoring input, or the policy engine.
type accountProgress struct {
	Result
	Stage     string           `json:"stage"`
	ResultID  string           `json:"result_id,omitempty"`
	StartedMS int64            `json:"started_ms,omitempty"`
	Samples   []sampleProgress `json:"samples,omitempty"`
}

// Explicitly exclude challenge, response text, upstream and credential data.
type sampleProgress struct {
	Kind          string `json:"kind"`
	Outcome       string `json:"outcome"`
	Round         int    `json:"round,omitempty"`
	Slot          int    `json:"slot,omitempty"`
	Attempt       int    `json:"attempt,omitempty"`
	Language      string `json:"language,omitempty"`
	Numbers       int    `json:"numbers,omitempty"`
	ExpectedCount int    `json:"expected_count,omitempty"`
	Elapsed       int64  `json:"elapsed"`
	TTFB          int64  `json:"ttfb,omitempty"`
	ProgressMS    int64  `json:"progress_ms,omitempty"`
	ReceivedBytes int    `json:"received_bytes,omitempty"`
	LastEvent     string `json:"last_event,omitempty"`
	StreamError   string `json:"stream_error,omitempty"`
	Error         string `json:"error,omitempty"`
}

func metrics(s Sample) sampleProgress {
	return sampleProgress{Kind: s.Kind, Outcome: s.Outcome, Round: s.Round, Slot: s.Slot, Attempt: s.Attempt,
		Language: s.Language, Numbers: s.Numbers, ExpectedCount: s.ExpectedCount, Elapsed: s.Elapsed,
		TTFB: s.TTFB, ProgressMS: s.ProgressMS, ReceivedBytes: s.ReceivedBytes, LastEvent: s.LastEvent,
		StreamError: s.StreamError, Error: s.Error}
}

type tracker struct {
	mu          sync.Mutex
	state       accountProgress
	sampleStart time.Time
}

func (t *tracker) stage(stage string) {
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	t.state.Stage = stage
}

func (t *tracker) publish(r evidence, stage string, current *Sample) {
	if t == nil {
		return
	}
	p := accountProgress{Result: r.Result, Stage: stage}
	p.Rounds = slices.Clone(r.Rounds)
	for _, s := range r.samples {
		p.Samples = append(p.Samples, metrics(s))
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	p.StartedMS = t.state.StartedMS
	if p.StartedMS == 0 {
		p.StartedMS = time.Now().UnixMilli()
	}
	t.sampleStart = time.Time{}
	if current != nil {
		t.sampleStart = time.Now()
		s := metrics(*current)
		s.Outcome = "running"
		p.Samples = append(p.Samples, s)
		// The audio loop seeds its accumulator with "correct".
		if s.Kind == "audio" && len(r.samples) == 0 {
			p.Audio = ""
		}
	}
	if stage == "done" || stage == "cancelled" {
		p.ResultID = r.ID
	} else {
		p.ID, p.Verdict, p.Reason, p.Error = "", "", "", ""
	}
	t.state = p
}

// Called on the reader goroutine at most a few times per second. The numeric
// count is provisional until the completed response has passed routing checks.
func (t *tracker) receive(s Sample, text string) {
	if t == nil {
		return
	}
	m := metrics(s)
	m.Outcome = "running"
	if s.Kind == "fingerprint" {
		m.Numbers = min(s.ExpectedCount, len(fingerprint.ParseNumbers(text)))
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if n := len(t.state.Samples); n > 0 && !t.sampleStart.IsZero() {
		t.state.Samples[n-1] = m
	}
}

func (t *tracker) snapshot() accountProgress {
	t.mu.Lock()
	defer t.mu.Unlock()
	p := t.state
	p.Samples = slices.Clone(p.Samples)
	if p.StartedMS != 0 && p.Stage != "done" && p.Stage != "cancelled" {
		p.Elapsed = max(0, time.Now().UnixMilli()-p.StartedMS)
		if !t.sampleStart.IsZero() {
			p.Samples[len(p.Samples)-1].Elapsed = time.Since(t.sampleStart).Milliseconds()
		}
	}
	return p
}

type progressBook struct {
	mu     sync.RWMutex
	tasks  map[string][]*tracker
	recent string
}

func (b *progressBook) begin(id string, targets []target, snap Snapshot) {
	rows := make([]*tracker, len(targets))
	for i, t := range targets {
		mode := snap.Test.Mode
		if snap.RetryFingerprint[t.ID] {
			mode = "fingerprint_only"
		}
		r := Result{Account: t.ID, Name: t.Name, Mode: mode, PlannedRounds: snap.Test.Rounds}
		rows[i] = &tracker{state: accountProgress{Result: r, Stage: "queued"}}
		targets[i].watch = rows[i]
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.tasks == nil {
		b.tasks = make(map[string][]*tracker)
	}
	b.tasks[id] = rows
}

// Only the latest finished batch stays resident. The durable records are
// always accessible from history, including after a process restart.
func (b *progressBook) finish(id string, batch map[string]evidence) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, t := range b.tasks[id] {
		t.mu.Lock()
		if r, ok := batch[t.state.Account]; ok {
			t.state.Result = r.Result
			t.state.Rounds = slices.Clone(r.Rounds)
		} else {
			t.state.Stage = "cancelled"
		}
		t.mu.Unlock()
	}
	delete(b.tasks, b.recent)
	b.recent = id
}

// Load the latest completed batch once on startup, before workers start.
// Only the whitelisted metrics cross the API boundary.
func (a *App) restoreProgress() error {
	var job Job
	if err := optional(a.db, "SELECT data FROM jobs ORDER BY rowid DESC LIMIT 1", &job); err != nil || job.ID == "" {
		return err
	}
	rows, err := many[Result](a.db, "SELECT data FROM results WHERE job=? ORDER BY rowid", job.ID)
	if err != nil {
		return err
	}
	list := make([]*tracker, 0, len(rows))
	for _, r := range rows {
		samples, err := many[sampleProgress](a.db, "SELECT data FROM samples WHERE result=? ORDER BY rowid", r.ID)
		if err != nil {
			return err
		}
		stage := "done"
		if r.Error == "cancelled" || r.Error == "interrupted" {
			stage = "cancelled"
		}
		p := accountProgress{Result: r, ResultID: r.ID, Stage: stage, Samples: samples}
		list = append(list, &tracker{state: p})
	}
	a.progress.tasks = map[string][]*tracker{job.ID: list}
	a.progress.recent = job.ID
	return nil
}

func (b *progressBook) ids() []string {
	b.mu.RLock()
	defer b.mu.RUnlock()
	ids := make([]string, 0, len(b.tasks))
	for id := range b.tasks {
		ids = append(ids, id)
	}
	return ids
}

func (b *progressBook) get(id string) []accountProgress {
	b.mu.RLock()
	rows := b.tasks[id]
	b.mu.RUnlock()
	if len(rows) == 0 {
		return nil
	}
	out := make([]accountProgress, len(rows))
	for i, t := range rows {
		out[i] = t.snapshot()
	}
	return out
}
