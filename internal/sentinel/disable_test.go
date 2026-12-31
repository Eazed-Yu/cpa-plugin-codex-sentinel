package sentinel

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"
)

type statusTransport func(*http.Request) (*http.Response, error)

func (f statusTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// Exercise the credential write boundary without opening a socket or running a job.
func TestDisableAccountIdentityAndCancellation(t *testing.T) {
	t.Setenv("CODEX_SENTINEL_MANAGEMENT_URL", "http://127.0.0.1:8317")
	t.Setenv("CODEX_SENTINEL_MANAGEMENT_KEY", "local-test-key")
	original := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = original })
	for _, tc := range []struct {
		change  string
		writes  int
		success bool
	}{
		{"ambiguous", 0, false}, {"replaced", 0, false}, {"renamed", 0, false}, {"revision", 0, false}, {"disabled", 0, false},
		{"unchanged", 1, false}, {"replaced_after", 1, false}, {"success", 1, true},
	} {
		t.Run(tc.change, func(t *testing.T) {
			a := evidenceDB(t)
			h := hostFixture()
			h.file.ID = "internal-id"
			a.call = h.call
			a.ctx = t.Context()
			a.disabling = map[string]bool{}
			account, err := a.readFile(h.file)
			if err != nil {
				t.Fatal(err)
			}
			selected, cancel := context.WithCancel(a.ctx)
			defer cancel()
			other, cancelOther := context.WithCancel(a.ctx)
			defer cancelOther()
			a.busy = map[string]context.CancelFunc{account.ID: cancel, "other": cancelOther}
			// Simulate changes after list resolution, with the original name/index reused.
			a.call = func(method string, in, out any) error {
				if tc.change == "ambiguous" && method == "host.auth.list" {
					other := h.file
					other.ID = "conflicting-id"
					return json.Unmarshal([]byte(encode(object{"files": []entry{h.file, other}})), out)
				}
				if method == "host.auth.get_runtime" {
					switch tc.change {
					case "replaced":
						h.file.Email = "replacement@example.com"
					case "renamed":
						h.file.Name = "other.json"
					case "revision":
						h.file.ModTime = time.Unix(1, 0)
					case "disabled":
						h.file.Disabled = true
					}
				}
				return h.call(method, in, out)
			}
			writes := 0
			http.DefaultTransport = statusTransport(func(req *http.Request) (*http.Response, error) {
				writes++
				var fields map[string]any
				if req.Method != "PATCH" || req.URL.Path != "/v8/management/credentials/status" || req.Header.Get("Authorization") != "Bearer local-test-key" || json.NewDecoder(req.Body).Decode(&fields) != nil || len(fields) != 3 || fields["name"] != h.file.Name || fields["auth_index"] != h.file.Index || fields["disabled"] != true {
					t.Fatal("wrong CPA status request")
				}
				if tc.change != "unchanged" {
					h.file.Disabled = true
				}
				if tc.change == "replaced_after" {
					h.file.Email = "replacement@example.com"
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"status":"ok","disabled":true}`))}, nil
			})
			result, err := a.disable([]string{account.ID, "missing", account.ID})
			wantDisabled, wantFailed := []string{}, []string{account.ID, "missing"}
			if tc.success {
				wantDisabled, wantFailed = []string{account.ID}, []string{"missing"}
			}
			if err != nil || writes != tc.writes || !slices.Equal(result.Disabled, wantDisabled) || !slices.Equal(result.Failed, wantFailed) || (selected.Err() != nil) != tc.success || other.Err() != nil || len(a.disabling) != 0 {
				t.Fatalf("result=%+v err=%v writes=%d cancelled=%v other=%v", result, err, writes, selected.Err(), other.Err())
			}
		})
	}
}

func TestDisabledBeforeProbeDoesNotSpendBudget(t *testing.T) {
	a := evidenceDB(t)
	h := hostFixture()
	a.call = h.call
	a.cfg = defaults()
	x, err := a.readFile(h.file)
	if err != nil {
		t.Fatal(err)
	}
	if ok, _ := a.tryHold(x.ID, 1, 1); !ok {
		t.Fatal("reservation")
	}
	for _, state := range []string{"runtime", "file", "pending"} {
		a.disabling = map[string]bool{x.ID: state == "pending"}
		a.call = func(method string, in, out any) error {
			h.file.Disabled = method == "host.auth.get_runtime" && state == "runtime" || method == "host.auth.get" && state == "file"
			return h.call(method, in, out)
		}
		s := Sample{Kind: "question", Model: a.cfg.Test.Model}
		if _, called := a.probe(t.Context(), x, a.cfg, &s); called || s.Error != "config_changed" || h.calls != 0 || a.held() != 1 {
			t.Fatalf("%s: %+v calls=%d", state, s, h.calls)
		}
	}
	if used, err := a.requestsToday(); err != nil || used != 0 {
		t.Fatalf("disabled probe spent budget: %d %v", used, err)
	}
}
