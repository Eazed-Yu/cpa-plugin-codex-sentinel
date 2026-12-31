package sentinel

import (
	"context"
	"regexp"
	"slices"
	"strings"
	"time"

	"cpa-plugin-codex-sentinel/internal/fingerprint"
)

type evidence struct {
	Result
	samples []Sample
	ranks   []fingerprint.Candidate
}

var snapshotDate = regexp.MustCompile(`^(.+)-(20\d\d-?\d\d-?\d\d|\d{4})$`)

func normalize(model string, c Config) string {
	if alias := c.Aliases[model]; alias != "" {
		model = alias
	}
	model = strings.ToLower(strings.TrimSpace(model))
	model = model[strings.LastIndex(model, "/")+1:]
	return strings.TrimSuffix(strings.ReplaceAll(model, "_", "-"), "-latest")
}
func splitVersion(m string) (string, string) {
	sub := snapshotDate.FindStringSubmatch(m)
	if sub == nil {
		return m, ""
	}
	v := strings.ReplaceAll(sub[2], "-", "")
	test := v
	if len(v) == 4 {
		test = "2000" + v
	}
	if _, err := time.Parse("20060102", test); err != nil {
		return m, ""
	}
	return sub[1], v
}
func compareModel(want, got string, c Config) string {
	a, x := splitVersion(normalize(want, c))
	b, y := splitVersion(normalize(got, c))
	if a == b {
		if x == "" || x == y {
			return "matched"
		}
		if y == "" {
			return "inconclusive"
		}
		return "version_drift"
	}
	if strings.Split(a, "-")[0] != strings.Split(b, "-")[0] {
		return "family_mismatch"
	}
	return "model_mismatch"
}
func listed(want string, models []string, c Config) bool {
	a, _ := splitVersion(normalize(want, c))
	for _, m := range models {
		b, _ := splitVersion(normalize(m, c))
		if b == a {
			return true
		}
	}
	return false
}
func (r *evidence) fail(code string) {
	r.Screened = false
	r.Error = code
	r.Reason = code
	r.Verdict = "error"
	switch code {
	case "routing_mismatch":
		r.Verdict = code
	case "cancelled", "bank_unavailable", "insufficient_samples", "low_confidence", "config_changed", "rank_failed", "unknown_audio", "disagreement", "budget":
		r.Verdict = "inconclusive"
	}
}
func (r *evidence) add(s Sample, called bool) {
	if called {
		if r.Requests == 0 {
			r.TTFB = s.TTFB
		}
		r.Requests++
	}
	r.Tokens += s.Tokens
	if s.Actual != "" {
		r.Actual = s.Actual
	}
	if s.Error != "" {
		s.Outcome = "error"
		r.fail(s.Error)
	}
	r.samples = append(r.samples, s)
}
func needFP(t Test, c Config, audio string, streak int) bool {
	switch t.Mode {
	case "audio_only":
		return false
	case "standard":
		return audio != "correct"
	case "full", "fingerprint_only":
		return true
	}
	return audio != "correct" || c.Period > 0 && (streak+1)%c.Period == 0
}

// A manual screen may spend one optional request on a failed sample. A
// completed anomalous answer is evidence and never enters this path.
func retryableManualFailure(s Sample) bool {
	if s.Error == "" {
		return false
	}
	switch s.Error {
	case "cancelled", "config_changed", "routing_mismatch", "budget", "http_401", "http_403", "http_429",
		"permission_denied", "unauthorized", "forbidden":
		return false
	default:
		return true
	}
}

func canRetryManual(j Job, s Sample) bool {
	return j.Source == "manual" && (retryableManualFailure(s) || s.Kind == "fingerprint" && s.Outcome == "invalid")
}

func (r *evidence) clearSampleFailure() {
	r.Error, r.Reason = "", ""
	r.Verdict = "inconclusive"
}

func (a *App) inspect(ctx context.Context, t target, j Job, snap Snapshot, bank *fingerprint.Bank) (r evidence) {
	start := time.Now()
	c, opt := snap.Config, snap.Test
	if snap.RetryFingerprint[t.ID] {
		opt.Mode = "fingerprint_only"
	}
	r.Result = Result{ID: uid(), Job: j.ID, Source: j.Source, Account: t.ID, Name: t.Name, Mode: opt.Mode, Model: opt.Model, Version: snap.Version, Threshold: c.Threshold, Verdict: "inconclusive"}
	defer func() {
		if recover() != nil {
			r.fail("probe_error")
		}
		if ctx.Err() != nil {
			r.fail("cancelled")
		}
		if opt.Mode == "question" && r.Error != "" {
			for i := range r.samples {
				r.samples[i].Answer, r.samples[i].MatchRange, r.samples[i].Outcome = "", nil, "error"
			}
		}
		r.Elapsed = time.Since(start).Milliseconds()
		r.Time = now()
	}()
	if opt.Mode == "question" {
		r.Preset = opt.question.spec.Name
		r.Version, r.Threshold = "", 0
	}
	if !a.awaitBudget(ctx, t, c.Budget, opt.calls(c)) {
		r.fail("budget")
		return
	}
	defer a.release(t.ID)
	if opt.Mode == "question" {
		s := Sample{Kind: "question", Model: opt.Model, Challenge: opt.question.spec.Prompt}
		t.watch.publish(r, "question", &s)
		answer, called := a.probe(ctx, t, c, &s)
		opt.question.score(&s, answer)
		r.add(s, called)
		if s.Error == "" {
			r.Verdict, r.Reason = s.Outcome, s.Outcome
		}
		return
	}
	var audioFailure string
	retryUsed := false
	if opt.Mode != "fingerprint_only" {
		r.Model = opt.AudioModel
		if !slices.Contains(c.AudioModels, opt.AudioModel) {
			r.Audio = "not_expected"
			r.Verdict = "audio_unsupported"
			r.Reason = "outside_audio_baseline"
		} else {
			r.Audio = "correct"
			for slot := range opt.AudioCount {
				challenge := tones()
				var audioError string
				var audioOutcomeValue string
				for attempt := 1; ; attempt++ {
					attemptNumber := 0
					if j.Source == "manual" {
						attemptNumber = attempt
					}
					s := Sample{Kind: "audio", Model: opt.AudioModel, Challenge: challenge, Slot: slot + 1, Attempt: attemptNumber}
					t.watch.publish(r, "audio", &s)
					answer, called := a.probe(ctx, t, c, &s)
					if s.Error == "" && s.Outcome == "" {
						s.Outcome, s.Answer = audioOutcome(challenge, answer)
					}
					// A budget refusal for the optional attempt is not a second
					// sample and must not replace the original failure evidence.
					if attempt > 1 && !called && s.Error == "budget" {
						break
					}
					r.add(s, called)
					if s.Error == "" {
						if attempt > 1 {
							r.clearSampleFailure()
						}
						audioOutcomeValue = s.Outcome
						audioError = ""
						break
					}
					audioError = s.Error
					if retryUsed || !canRetryManual(j, s) {
						break
					}
					retryUsed = true
				}
				if audioError != "" {
					r.Audio = "error"
					if opt.Mode == "full" && audioError != "routing_mismatch" && audioError != "config_changed" && audioError != "budget" && ctx.Err() == nil {
						audioFailure = audioError
						break
					}
					return
				}
				if audioOutcomeValue != "correct" {
					r.Audio = audioOutcomeValue
				}
				if audioOutcomeValue == "unsupported" {
					break
				}
			}
			r.Reason = "audio_" + r.Audio
			switch r.Audio {
			case "correct":
				r.Verdict = "screened"
			case "unsupported":
				r.Verdict = "audio_unsupported"
			case "unknown":
				r.Verdict = "inconclusive"
			default:
				r.Verdict = "audio_mismatch"
			}
		}
	}
	streak := t.screen.Streak
	if t.screen.ScreenModel != opt.AudioModel {
		streak = 0
	}
	if !needFP(opt, c, r.Audio, streak) {
		r.Screened = r.Audio == "correct"
		return
	}
	r.Model = opt.Model
	r.Actual = ""
	if opt.Mode == "standard" && !a.extendHold(t.ID, c.Budget, opt.Rounds*fingerprint.ProbesPerRound) {
		r.fail("budget")
		return
	}
	r.PlannedRounds = opt.Rounds
	r.Partial = true
	r.Verdict = "inconclusive"
	if bank == nil {
		r.fail("bank_unavailable")
		return
	}
	if !listed(opt.Model, bank.Models(), c) {
		r.Verdict = "unknown_model"
		r.Reason = "not_in_bank"
		return
	}
	replacement := true
	for round := 1; round <= opt.Rounds; round++ {
		var samples []fingerprint.Sample
		for slot, p := range fingerprint.Generate() {
			var previousError string
			for attempt := 1; ; attempt++ {
				if ctx.Err() != nil {
					return
				}
				s := Sample{Kind: "fingerprint", Model: opt.Model, Language: p.Language, Challenge: p.Prompt,
					Round: round, Slot: slot + 1, Attempt: attempt, ExpectedCount: p.ExpectedCount}
				t.watch.publish(r, "fingerprint", &s)
				answer, called := a.probe(ctx, t, c, &s)
				if s.Error == "" {
					s.Outcome = "invalid"
					sample, valid := fingerprint.Parse(p, answer)
					if valid {
						samples = append(samples, sample)
						s.Outcome = "accepted"
						r.Valid++
						s.Answer = sample.Text
					} else {
						s.Answer = numberExcerpt(answer)
					}
					s.Numbers = len(strings.Fields(s.Answer))
				}
				// No spare budget for the optional replacement. Continue with
				// the remaining slots and preserve their original grouping.
				if attempt > 1 && !called && s.Error == "budget" {
					if previousError != "" {
						r.Rounds = append(r.Rounds, Round{Round: round, Valid: len(samples), Error: previousError})
						return
					}
					break
				}
				r.add(s, called)
				if s.Error != "" {
					previousError = s.Error
					if !retryUsed && canRetryManual(j, s) {
						retryUsed = true
						continue
					}
					r.Rounds = append(r.Rounds, Round{Round: round, Valid: len(samples), Error: s.Error})
					return
				}
				if attempt > 1 {
					r.clearSampleFailure()
				}
				if s.Outcome == "accepted" || !replacement {
					break
				}
				if j.Source == "manual" {
					if !retryUsed && canRetryManual(j, s) {
						retryUsed = true
						replacement = false
						continue
					}
				} else if s.Outcome == "invalid" {
					// Preserve the original plan/scheduled replacement behavior.
					replacement = false
					continue
				}
				break
			}
		}
		t.watch.publish(r, "scoring", nil)
		r.recordRound(samples, bank.Rank)
		t.watch.publish(r, "scoring", nil)
		if round < opt.Rounds && j.ID != "" {
			// A process interruption must not erase an already scored group.
			checkpoint := r
			checkpoint.Time = now()
			checkpoint.Elapsed = time.Since(start).Milliseconds()
			checkpoint.Reason = "collecting"
			checkpoint.Error = ""
			if err := a.persist(checkpoint, nil); err != nil {
				r.fail("checkpoint_failed")
				return
			}
		}
	}
	r.decide(c, audioFailure)
	return
}

func (r *evidence) recordRound(samples []fingerprint.Sample, rank func([]fingerprint.Sample) ([]fingerprint.Candidate, error)) {
	group := Round{Round: len(r.Rounds) + 1, Valid: len(samples)}
	defer func() { r.Rounds = append(r.Rounds, group) }()
	if len(samples) != fingerprint.ProbesPerRound {
		group.Error = "insufficient_samples"
		return
	}
	ranks, err := rank(samples)
	if err != nil || len(ranks) == 0 {
		group.Error = "rank_failed"
		return
	}
	group.Top, group.Probability = ranks[0].Model, ranks[0].Probability
	if r.Top == "" || group.Probability < r.Probability {
		r.ranks = ranks[:min(5, len(ranks))]
		r.Top, r.Probability = group.Top, group.Probability
	}
}

func (r *evidence) decide(c Config, audioFailure string) {
	if audioFailure != "" {
		r.fail(audioFailure)
		return
	}
	if len(r.Rounds) != r.PlannedRounds || len(r.Rounds) == 0 {
		r.fail("insufficient_samples")
		return
	}
	for _, round := range r.Rounds {
		if round.Error != "" {
			r.fail(round.Error)
			return
		}
	}
	r.Partial = false
	for _, round := range r.Rounds {
		if round.Top != r.Top {
			r.fail("disagreement")
			return
		}
	}
	if r.Valid < c.MinSamples {
		r.fail("insufficient_samples")
		return
	}
	if r.Probability < c.Threshold {
		r.fail("low_confidence")
		return
	}
	r.Verdict = compareModel(r.Model, r.Top, c)
	r.Reason = "reference_ranking"
	return
}

// Store a bounded excerpt of numeric probe answers only, never arbitrary upstream strings.
var numbers = regexp.MustCompile(`\b\d{1,3}\b`)

func numberExcerpt(s string) string { return strings.Join(numbers.FindAllString(s, 360), " ") }
