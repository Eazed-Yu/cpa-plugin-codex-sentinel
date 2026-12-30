package sentinel

import (
	"strings"
	"testing"
)

// Regression: a question must not be replayable or become policy evidence,
// even when the host enables manual policy votes.
func TestQuestionManualBoundary(t *testing.T) {
	cfg := defaults()
	cfg.AllowManual = true
	q := questionSpec{Prompt: "private-prompt", Match: "regex", Pattern: "^private-rule$"}
	opt := cfg.Test
	opt.Mode = "question"
	var err error
	if opt.question, err = q.compile(); err != nil {
		t.Fatal(err)
	}
	cfg.Test = opt
	if cfg.valid() || opt.valid() || opt.calls(cfg) != 1 {
		t.Fatal("question accepted as default/plan or budgeted as a fingerprint")
	}
	var app App // no host or database: rejection must precede roster access
	for _, tc := range []struct {
		source, plan string
		apply        bool
	}{
		{"manual", "", true}, {"plan", "p", false}, {"retry", "", false}, {"manual", "p", false},
	} {
		if _, err := app.start([]string{"target"}, opt, tc.source, tc.apply, tc.plan, false); err != errInput {
			t.Fatalf("accepted unsafe submission: %+v", tc)
		}
	}
	snap := Snapshot{Test: opt, Question: &opt.question.spec}
	if strings.Contains(encode(snap.Test), "private-") {
		t.Fatal("question leaked into reusable test config")
	}
	if err := app.finalize(nil, nil, snap, 0, ""); err != nil {
		t.Fatal(err)
	}
}

func TestQuestionRejectsUnsafeEvidence(t *testing.T) {
	q := questionSpec{Prompt: "private-prompt", Match: "regex", Pattern: "(?=OK)"}
	for _, pattern := range []string{"(?=OK)", "(abcdefghij){900}", "["} {
		q.Pattern = pattern
		if _, err := q.compile(); err != errPattern {
			t.Fatalf("accepted %q", pattern)
		}
	}
	q.Match, q.Pattern, q.IgnoreCase = "exact", "A+B", true
	probe, err := q.compile()
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ answer, failure, outcome string }{
		{"  a+b\n", "", "rule_match"}, {"AAAB", "", "rule_miss"},
		{"a+b", "routing_mismatch", ""}, {"a+b", "incomplete", ""}, {" ", "", ""},
	} {
		s := Sample{Challenge: q.Prompt, Error: tc.failure}
		probe.score(&s, tc.answer)
		if s.Outcome != tc.outcome || s.Challenge != "" || (s.MatchRange != nil) != (tc.outcome == "rule_match") ||
			tc.outcome == "" && (s.Error == "" || s.Answer != "") || tc.outcome != "" && s.Answer != tc.answer {
			t.Fatalf("incorrect evidence or redaction: %+v", tc)
		}
	}
}

func TestQuestionMatchOffsetsAndProgressPrivacy(t *testing.T) {
	q := questionSpec{Prompt: "private-prompt", Match: "regex", Pattern: `(?i)答案：ok`}
	probe, err := q.compile()
	if err != nil {
		t.Fatal(err)
	}
	answer := "\u3000🙂 答案：OK\nprivate-answer\n"
	s := Sample{Kind: "question", Challenge: q.Prompt}
	probe.score(&s, answer)
	if s.MatchRange == nil || *s.MatchRange != [2]int{3, 8} || s.Answer != answer {
		t.Fatal("match must index the original untrimmed answer by code point")
	}
	if strings.Contains(encode(metrics(s)), "private-") || strings.Contains(encode(metrics(s)), "match_range") {
		t.Fatal("question evidence leaked into progress")
	}
}
