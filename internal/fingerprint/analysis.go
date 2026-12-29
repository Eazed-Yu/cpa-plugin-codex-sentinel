package fingerprint

import (
	"cmp"
	"errors"
	"slices"
)

// ErrInvalidSamples is returned when Rank receives fewer than one or more than
// three samples, or a sample with a non-positive expected count.
var ErrInvalidSamples = errors.New("fingerprint: ranking requires one to three samples with a positive expected count")

// Sequence summarizes how consecutive numbers change across the accepted
// samples and whether they look like a language-model reply.
type Sequence struct {
	Autocorrelation float64 `json:"autocorrelation"`
	SmallStepShare  float64 `json:"small_step_share"`
	ModelLike       bool    `json:"model_like"`
}

// Candidate is one model in a reference-bank ranking, best first.
type Candidate struct {
	Model string  `json:"model"`
	Score float64 `json:"score"`
	// Probability is the calibrated closed-set probability within the reference
	// bank. It is in [0,1] only for a scored ranking of exactly three valid
	// samples when the detector's calibration binding matches; otherwise it is
	// 0 to mean unavailable. It is not an identity probability.
	Probability float64 `json:"probability"`
}

// Sample is a checked reply for one probe. Text holds the first ExpectedCount
// valid numbers in reply order. numbers keeps the parsed values without
// reparsing Text during ranking.
type Sample struct {
	Text          string `json:"text"`
	ExpectedCount int    `json:"expected_count"`
	numbers       []int
}

type diagnostic struct {
	Index          int
	ParsedNumbers  int
	MinimumNumbers int
	Accepted       bool
}

// attribution mirrors the fields of the upstream non-strict analysis needed by
// Rank and the conformance tests.
type attribution struct {
	Decision         string
	Prediction       string
	FamilyPrediction string
	Probability      *float64
	UsedOutputs      int
	Sequence         *Sequence
	Results          []Candidate
	Diagnostics      []diagnostic
}

func (s Sample) parsed() ([]int, error) {
	if s.ExpectedCount <= 0 {
		return nil, ErrInvalidSamples
	}
	if s.numbers != nil {
		return s.numbers, nil
	}
	return requestedNumbers(ParseNumbers(s.Text), s.ExpectedCount), nil
}

// analyze ports lmfpd-sdk's non-strict analyzeOutputs: one to three replies,
// calibrating only when all three are valid and the sequence looks model-like.
func (b *Bank) analyze(samples []Sample) (*attribution, error) {
	if b == nil || b.detector == nil {
		return nil, errors.New("fingerprint: bank unavailable")
	}
	if len(samples) < 1 || len(samples) > 3 {
		return nil, ErrInvalidSamples
	}
	det, models := b.detector, b.models
	scored := make([][]int, len(samples))
	diagnostics := make([]diagnostic, len(samples))
	var accepted [][]int
	for i, sample := range samples {
		numbers, err := sample.parsed()
		if err != nil {
			return nil, err
		}
		minimum := minimumNumbers(sample.ExpectedCount)
		ok := len(numbers) > 0 && len(numbers) >= minimum
		diagnostics[i] = diagnostic{Index: i, ParsedNumbers: len(numbers), MinimumNumbers: minimum, Accepted: ok}
		scored[i] = numbers
		if ok {
			accepted = append(accepted, numbers)
		}
	}
	used := len(accepted)
	a := &attribution{UsedOutputs: used, Diagnostics: diagnostics, Results: []Candidate{}}
	if used > 0 {
		a.Sequence = sequenceShape(accepted, det.rerank != nil)
	}
	if used == 0 {
		a.Decision = "unscorable"
		return a, nil
	}
	if !a.Sequence.ModelLike {
		a.Decision = "not_model"
		return a, nil
	}
	rank := func(numbers [][]int, calibrated bool) error {
		ranking, err := det.rankNumbers(numbers)
		if err != nil {
			return err
		}
		var probabilities []float64
		if calibrated {
			probabilities = det.calibrate(ranking)
		}
		order := make([]int, len(det.modelIDs))
		for i := range order {
			order[i] = i
		}
		slices.SortStableFunc(order, func(x, y int) int { return cmp.Compare(ranking[y], ranking[x]) })
		results := make([]Candidate, len(order))
		for k, i := range order {
			candidate := Candidate{Model: det.modelIDs[i], Score: ranking[i]}
			if probabilities != nil {
				candidate.Probability = probabilities[i]
			}
			results[k] = candidate
		}
		first := order[0]
		a.Results = results
		a.Prediction = det.modelIDs[first]
		a.FamilyPrediction = models[first].FamilyName
		if probabilities != nil {
			a.Probability = &results[0].Probability
		}
		return nil
	}
	if used < 3 {
		a.Decision = "partial"
		if err := rank(accepted, false); err != nil {
			return nil, err
		}
		return a, nil
	}
	a.Decision = "scored"
	if err := rank(scored, true); err != nil {
		return nil, err
	}
	return a, nil
}

// Rank scores one to three samples and returns every reference-bank model in
// descending score order. A partial ranking (fewer than three valid samples)
// and an uncalibrated detector return Probability 0 for every candidate; a
// not_model or unscorable result returns an empty slice with a nil error.
func (b *Bank) Rank(samples []Sample) ([]Candidate, error) {
	analysis, err := b.analyze(samples)
	if err != nil {
		return nil, err
	}
	return analysis.Results, nil
}
