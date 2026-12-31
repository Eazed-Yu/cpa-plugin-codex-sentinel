package sentinel

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

func patchURL() string {
	u, e := url.Parse(os.Getenv("CODEX_SENTINEL_MANAGEMENT_URL"))
	if e != nil || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Scheme != "http" && u.Scheme != "https" || !net.ParseIP(u.Hostname()).IsLoopback() || os.Getenv("CODEX_SENTINEL_MANAGEMENT_KEY") == "" {
		return ""
	}
	u.Path = strings.TrimSuffix(u.Path, "/") + "/v8/management/credentials/status"
	return u.String()
}

func patchDisabled(ctx context.Context, endpoint string, f entry) bool {
	body := encode(object{"name": f.Name, "auth_index": f.Index, "disabled": true})
	req, err := http.NewRequestWithContext(ctx, http.MethodPatch, endpoint, strings.NewReader(body))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+os.Getenv("CODEX_SENTINEL_MANAGEMENT_KEY"))
	client := http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	var result struct {
		Status   string
		Disabled bool
	}
	return resp.StatusCode == http.StatusOK && json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&result) == nil && result.Status == "ok" && result.Disabled
}

type disableResult struct {
	Disabled []string `json:"disabled"`
	Failed   []string `json:"failed"`
}

func (a *App) disable(ids []string) (disableResult, error) {
	result := disableResult{Disabled: []string{}, Failed: []string{}}
	if len(ids) == 0 {
		return result, errInput
	}
	endpoint := patchURL()
	if endpoint == "" {
		return result, errors.New("management_not_configured")
	}
	list, err := a.roster()
	if err != nil {
		return result, err
	}
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		if seen[id] {
			continue
		}
		seen[id] = true
		t, found := list[id]
		if found && a.disableAccount(endpoint, t) {
			result.Disabled = append(result.Disabled, id)
			_ = logEvent(a.db, "audit", id, "disabled", "manual")
		} else {
			result.Failed = append(result.Failed, id)
			if found {
				_ = logEvent(a.db, "audit", id, "disable_failed", "manual")
			}
		}
	}
	return result, nil
}

func (a *App) disableAccount(endpoint string, t target) (disabled bool) {
	if !t.strong || t.Disabled {
		return false
	}
	a.mu.Lock()
	if a.disabling[t.ID] {
		a.mu.Unlock()
		return false
	}
	a.disabling[t.ID] = true
	a.mu.Unlock()
	defer func() {
		a.mu.Lock()
		defer a.mu.Unlock()
		delete(a.disabling, t.ID)
		if stop := a.busy[t.ID]; disabled && stop != nil {
			stop()
		}
	}()
	// CPA indexes can be reused when a file is replaced at the same path.
	// Check the opaque identity and revision immediately before the scoped write.
	before, err := a.fresh(t)
	if err != nil || !before.strong || before.Disabled || !before.file.ModTime.Equal(t.file.ModTime) {
		return false
	}
	if !patchDisabled(a.ctx, endpoint, before.file) {
		return false
	}
	after, err := a.fresh(t)
	return err == nil && after.file.Disabled && after.fileDisabled
}
