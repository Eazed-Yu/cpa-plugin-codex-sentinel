package sentinel

import (
	"cpa-plugin-codex-sentinel/internal/fingerprint"
	"slices"
)

// Reserve capacity before the first call. One active inspection per account
// is guaranteed by start. Only requests actually dispatched debit SQLite.
func (t Test) calls(c Config) int {
	n := 0
	if t.Mode != "fingerprint_only" && slices.Contains(c.AudioModels, t.AudioModel) {
		n = t.AudioCount
	}
	if t.Mode != "audio_only" {
		n += t.Rounds * fingerprint.ProbesPerRound
	}
	return n
}

// Caller holds mu. Outstanding holds also count across UTC midnight.
func (a *App) fits(limit, extra int) bool {
	if limit == 0 {
		return true
	}
	var used int
	if a.db.QueryRow("SELECT coalesce((SELECT used FROM budget WHERE day=?),0)", now()/86400).Scan(&used) != nil {
		return false
	}
	for _, n := range a.holds {
		used += n
	}
	return used+extra <= limit
}

func (a *App) hold(id string, limit, n int) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	if _, busy := a.holds[id]; busy || !a.fits(limit, n) {
		return false
	}
	if a.holds == nil {
		a.holds = make(map[string]int)
	}
	a.holds[id] = n
	return true
}
func (a *App) release(id string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.holds, id)
}

// An optional replacement must never consume another slot's reservation.
func (a *App) charge(id string, limit int, replacement bool) bool {
	if replacement {
		if !a.fits(limit, 1) {
			return false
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
	return true
}
