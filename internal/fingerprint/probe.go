package fingerprint

import (
	"crypto/rand"
	_ "embed"
	"encoding/json"
	"math/big"
	"strconv"
	"strings"
)

// Probe templates come from the MIT-licensed Dubias SDK and cover all 11
// languages offered by lmfpd-sdk (zh, en, ja, ko, fr, ru, de, es, pt, it, vi).
//
//go:embed data/templates.json
var templatesJSON []byte

// ProbesPerRound is the number of probes Generate returns. Three valid replies
// form the calibrated Dubias ranking.
const ProbesPerRound = 3

// Probe is one multilingual number-challenge prompt.
type Probe struct {
	Language      string `json:"language"`
	Prompt        string `json:"prompt"`
	ExpectedCount int    `json:"expected_count"`
}

type probeLanguage struct {
	ID         string   `json:"id"`
	Space      string   `json:"space"`
	Openings   []string `json:"openings"`
	Actions    []string `json:"actions"`
	Request    string   `json:"request"`
	Rules      string   `json:"rules"`
	Endings    []string `json:"endings"`
	Separators []string `json:"separators"`
	Start      string   `json:"start"`
}

var probeLanguages = func() []probeLanguage {
	var file struct {
		Languages []probeLanguage `json:"languages"`
	}
	if err := json.Unmarshal(templatesJSON, &file); err != nil {
		panic("fingerprint: invalid embedded probe templates: " + err.Error())
	}
	if len(file.Languages) == 0 {
		panic("fingerprint: embedded probe templates are empty")
	}
	return file.Languages
}()

// randomIndex draws uniformly from 0..n-1 with a CSPRNG, matching the upstream
// challenge generator.
func randomIndex(n int) int {
	v, err := rand.Int(rand.Reader, big.NewInt(int64(n)))
	if err != nil {
		panic("fingerprint: crypto/rand failed: " + err.Error())
	}
	return int(v.Int64())
}

func choose[T any](values []T) T { return values[randomIndex(len(values))] }

// Generate returns one round of ProbesPerRound probes with distinct expected
// counts drawn from 292..332 and independently selected languages, matching
// lmfpd-sdk's generateChallenges.
func Generate() []Probe {
	available := make([]int, 41)
	for i := range available {
		available[i] = 292 + i
	}
	probes := make([]Probe, ProbesPerRound)
	for index := range probes {
		k := randomIndex(len(available))
		length := available[k]
		available = append(available[:k], available[k+1:]...)
		language := choose(probeLanguages)
		request := strings.Replace(language.Request, "{action}", choose(language.Actions), 1)
		request = strings.Replace(request, "{count}", strconv.Itoa(length), 1)
		probes[index] = Probe{
			Language:      language.ID,
			ExpectedCount: length,
			Prompt: strings.Join([]string{
				choose(language.Openings),
				request,
				language.Rules,
				choose(language.Endings),
				choose(language.Separators),
				language.Start,
			}, language.Space),
		}
	}
	return probes
}

// Parse extracts the accepted reply for probe. It returns false when the reply
// has fewer valid numbers than the bank's minimum window
// (max(80, ceil(expected_count * 0.55))). On success Sample holds the first
// ExpectedCount numbers, matching non-strict lmfpd-sdk scoring.
func Parse(probe Probe, text string) (Sample, bool) {
	expected := probe.ExpectedCount
	if expected <= 0 {
		return Sample{ExpectedCount: expected}, false
	}
	numbers := requestedNumbers(ParseNumbers(text), expected)
	if len(numbers) == 0 || len(numbers) < minimumNumbers(expected) {
		return Sample{ExpectedCount: expected}, false
	}
	return Sample{
		Text:          joinNumbers(numbers),
		ExpectedCount: expected,
		numbers:       numbers,
	}, true
}
