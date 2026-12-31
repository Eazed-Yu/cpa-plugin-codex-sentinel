package sentinel

import (
	"regexp"
	"strings"
	"time"
)

func defaults() Config {
	const model = "gpt-6.3-astra"
	return Config{Test: Test{Mode: "adaptive", Model: model, AudioModel: model, Rounds: 1, AudioCount: 1}, AudioModels: []string{model}, Aliases: map[string]string{}, Concurrency: 4, Timeout: 120, Period: 12, Retention: 90, Action: "record", Threshold: .8, MinSamples: 3, Cooldown: 60}
}

var modelPattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,159}$`)

func between(n, lo, hi int) bool { return lo <= n && n <= hi }
func (t Test) valid() bool {
	switch t.Mode {
	case "adaptive", "standard", "full", "audio_only", "fingerprint_only":
	default:
		return false
	}
	return modelPattern.MatchString(t.Model) && modelPattern.MatchString(t.AudioModel) && between(t.AudioCount, 1, 10) && between(t.Rounds, 1, 12)
}

func (c Config) valid() bool {
	if c.Action != "record" && c.Action != "alert" {
		return false
	}
	for k, v := range c.Aliases {
		if !modelPattern.MatchString(k) || !modelPattern.MatchString(v) {
			return false
		}
	}
	for _, m := range c.AudioModels {
		if !modelPattern.MatchString(m) {
			return false
		}
	}
	return c.Test.valid() && between(c.Concurrency, 1, 32) && between(c.Timeout, 1, 900) && between(c.Retention, 1, 3650) && between(c.Budget, 0, 10000000) && between(c.Period, 0, 10000) && c.Threshold > 0 && c.Threshold <= 1 && between(c.MinSamples, 1, 1000) && between(c.Cooldown, 0, 43200)
}
func (p Plan) valid() bool {
	if p.Retired || p.Scope != "" {
		return false
	}
	if _, e := time.LoadLocation(p.Zone); p.Zone == "" || e != nil {
		return false
	}
	if p.Daily != "" {
		if _, e := time.Parse("15:04", p.Daily); e != nil {
			return false
		}
	}
	return p.Test.valid() && strings.TrimSpace(p.Name) != "" && len(p.Name) <= 150 && between(p.Interval, 1, 525600) && between(p.Retest, 1, 525600) && between(p.Jitter, 0, 50) && (p.Missed == "skip" || p.Missed == "once")
}
