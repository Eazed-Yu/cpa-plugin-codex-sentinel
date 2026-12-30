package sentinel

import (
	"errors"
	"regexp"
	"regexp/syntax"
	"strings"
	"unicode"
	"unicode/utf8"
)

type questionSpec struct {
	Name       string `json:"name"`
	Prompt     string `json:"prompt"`
	Match      string `json:"match"`
	Pattern    string `json:"pattern"`
	IgnoreCase bool   `json:"ignore_case"`
}

// Compiled once per manual submission, shared read-only by all its workers.
// Persist the input spec separately, never the executable matcher.
type questionProbe struct {
	spec    questionSpec
	matcher *regexp.Regexp
}

var errPattern = errors.New("invalid_pattern")

func (q *questionSpec) compile() (*questionProbe, error) {
	if q == nil || strings.TrimSpace(q.Prompt) == "" || strings.TrimSpace(q.Pattern) == "" ||
		utf8.RuneCountInString(q.Name) > 48 || utf8.RuneCountInString(q.Prompt) > 2000 || utf8.RuneCountInString(q.Pattern) > 256 {
		return nil, errInput
	}
	pattern := q.Pattern
	switch q.Match {
	case "contains":
		pattern = regexp.QuoteMeta(pattern)
	case "exact":
		pattern = `\A` + regexp.QuoteMeta(pattern) + `\z`
	case "regex":
		// A short pattern with counted repetitions can expand into a very
		// large program. Bound it before matching potentially long answers.
		tree, err := syntax.Parse(pattern, syntax.Perl)
		if err != nil || !fitsPattern(tree, 2048) {
			return nil, errPattern
		}
	default:
		return nil, errInput
	}
	if q.IgnoreCase {
		pattern = "(?i)" + pattern
	}
	re, err := regexp.Compile(pattern)
	if err != nil {
		return nil, errPattern
	}
	spec := *q
	spec.Name = strings.TrimSpace(q.Name)
	return &questionProbe{spec: spec, matcher: re}, nil
}

func fitsPattern(tree *syntax.Regexp, budget int) bool {
	var visit func(*syntax.Regexp, int) bool
	visit = func(r *syntax.Regexp, copies int) bool {
		if r.Op == syntax.OpRepeat {
			copies *= max(r.Max, r.Min+1)
		}
		budget -= copies * max(1, len(r.Rune))
		if budget < 0 {
			return false
		}
		for _, sub := range r.Sub {
			if !visit(sub, copies) {
				return false
			}
		}
		return true
	}
	return visit(tree, 1)
}

func (q *questionProbe) score(s *Sample, answer string) {
	// The prompt is in the job snapshot. Never keep partial or unverified text.
	s.Challenge, s.Answer, s.MatchRange = "", "", nil
	if s.Error != "" {
		return
	}
	left := strings.TrimLeftFunc(answer, unicode.IsSpace)
	trimmed := strings.TrimRightFunc(left, unicode.IsSpace)
	if trimmed == "" {
		s.Error = "incomplete"
		return
	}
	s.Answer = answer
	s.Outcome = "rule_miss"
	if loc := q.matcher.FindStringIndex(trimmed); loc != nil {
		// Store Unicode code point offsets into the *original* answer. The UI
		// must not re-run a Go pattern with JavaScript regex semantics.
		prefix := len(answer) - len(left)
		start := utf8.RuneCountInString(answer[:prefix+loc[0]])
		end := start + utf8.RuneCountInString(trimmed[loc[0]:loc[1]])
		s.MatchRange = &[2]int{start, end}
		s.Outcome = "rule_match"
	}
}
