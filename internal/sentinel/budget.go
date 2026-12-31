package sentinel

import (
	"context"
	"slices"

	"cpa-plugin-codex-sentinel/internal/fingerprint"
)

// Reserve capacity before the first call. One active inspection per account
// is guaranteed by start. Only requests actually dispatched debit SQLite.
func (t Test) calls(c Config) int {
	if t.Mode == "question" {
		return 1
	}
	if t.Mode == "standard" {
		if t.AudioModel == "" || !slices.Contains(c.AudioModels, t.AudioModel) {
			return 0
		}
		return t.AudioCount
	}
	n := 0
	if t.Mode != "fingerprint_only" && slices.Contains(c.AudioModels, t.AudioModel) {
		n = t.AudioCount
	}
	if t.Mode != "audio_only" {
		n += t.Rounds * fingerprint.ProbesPerRound
	}
	return n
}

// A concurrent screen can release three fingerprint calls. Do not report a
// permanent budget skip while a peer only holds the required capacity.
func (a *App) awaitBudget(ctx context.Context, t target, limit, n int) bool {
	for ctx.Err() == nil {
		ok, wait := a.tryHold(t.ID, limit, n)
		if wait == nil {
			return ok
		}
		t.watch.stage("waiting_budget")
		select {
		case <-wait:
		case <-ctx.Done():
			return false
		}
	}
	return false
}

func (a *App) tryHold(id string, limit, n int) (bool, <-chan struct{}) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if _, busy := a.holds[id]; busy {
		return false, nil
	}
	if limit > 0 {
		used, err := a.requestsToday()
		if err != nil || used+n > limit {
			return false, nil
		}
		if used+n+a.held() > limit {
			if a.budgetChanged == nil {
				a.budgetChanged = make(chan struct{})
			}
			return false, a.budgetChanged
		}
	}
	if a.holds == nil {
		a.holds = make(map[string]int)
	}
	a.holds[id] = n
	return true, nil
}

// Caller holds mu. Outstanding holds also count across UTC midnight.
func (a *App) held() int {
	total := 0
	for _, n := range a.holds {
		total += n
	}
	return total
}
func (a *App) notifyBudget() {
	if a.budgetChanged != nil {
		close(a.budgetChanged)
		a.budgetChanged = nil
	}
}

func (a *App) release(id string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.holds, id)
	a.notifyBudget()
}

func (a *App) extendHold(id string, limit, n int) bool {
	if n < 1 {
		return true
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if _, ok := a.holds[id]; !ok {
		return false
	}
	if limit > 0 {
		used, err := a.requestsToday()
		if err != nil || used+a.held()+n > limit {
			return false
		}
	}
	a.holds[id] += n
	return true
}

// An optional replacement must never consume another slot's reservation.
func (a *App) charge(id string, limit int, replacement bool) bool {
	if replacement {
		if limit > 0 {
			used, err := a.requestsToday()
			if err != nil || used+a.held()+1 > limit {
				return false
			}
		}
	} else if a.holds[id] < 1 {
		return false
	}
	if !a.reserve(limit) {
		return false
	}
	if !replacement {
		a.holds[id]--
	}
	a.notifyBudget()
	return true
}
