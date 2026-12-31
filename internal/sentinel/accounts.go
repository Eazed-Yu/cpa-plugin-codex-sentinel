package sentinel

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Host-only fields never enter an exported account or a snapshot.
type entry struct {
	ID, Name, Email, Provider, Source, Status string
	Index                                     string `json:"auth_index"`
	Disabled, Unavailable                     bool
	ModTime                                   time.Time `json:"modtime"`
	Retry                                     time.Time `json:"next_retry_after"`
	Success, Failed                           int
}
type screening struct {
	LastResult  string `json:"last_result"`
	ScreenModel string `json:"screen_model"`
	Streak      int    `json:"streak"`
}

type target struct {
	watch *tracker
	ctx   context.Context
	Account
	file         entry
	strong       bool
	fileDisabled bool
	screen       screening
}

var errRoute = errors.New("routing_mismatch")

func digest(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:16]) }
func (a *App) readFile(f entry) (target, error) {
	if f.Source != "file" || f.Provider != "codex" || strings.TrimSpace(f.Index) == "" || strings.TrimSpace(f.ID) == "" || strings.TrimSpace(f.Name) == "" {
		return target{}, errRoute
	}
	var r struct {
		Index string `json:"auth_index"`
		Name  string
		JSON  *struct {
			Disabled bool
			Email    string
			Type     string
			Account  string `json:"account_id"`
			Plan     string `json:"plan_type"`
			Token    string `json:"id_token"`
		}
	}
	if a.call("host.auth.get", map[string]string{"auth_index": f.Index}, &r) != nil || r.JSON == nil || r.Index != f.Index || r.Name != f.Name || r.JSON.Type != "codex" {
		return target{}, errRoute
	}
	m := r.JSON
	email := strings.ToLower(strings.TrimSpace(m.Email))
	if email != "" && f.Email != "" && !strings.EqualFold(f.Email, email) {
		return target{}, errRoute
	}
	if email == "" {
		email = strings.ToLower(f.Email)
	}
	if m.Plan == "" {
		if parts := strings.Split(m.Token, "."); len(parts) == 3 {
			var claims struct {
				Auth struct {
					Plan string `json:"chatgpt_plan_type"`
				} `json:"https://api.openai.com/auth"`
			}
			b, _ := base64.RawURLEncoding.DecodeString(parts[1])
			if json.Unmarshal(b, &claims) == nil {
				m.Plan = claims.Auth.Plan
			}
		}
	}
	if !modelPattern.MatchString(m.Plan) || len(m.Plan) > 32 {
		m.Plan = "unknown"
	}
	id := digest(strings.Join([]string{f.ID, f.Index, email, m.Account}, "\x00"))
	label := strings.SplitN(email, "@", 2)[0]
	if label == "" {
		label = strings.TrimSuffix(f.Name, ".json")
	}
	rs := []rune(label)
	label = fmt.Sprintf("%s*** · %s", string(rs[:min(2, len(rs))]), id[:6])
	return target{
		Account:      Account{ID: id, Name: label, Subscription: m.Plan, Disabled: f.Disabled || f.Status == "disabled" || m.Disabled, Cooling: f.Unavailable || f.Retry.After(time.Now())},
		file:         f,
		fileDisabled: m.Disabled,
		strong:       strings.TrimSpace(m.Email) != "" || strings.TrimSpace(m.Account) != "",
	}, nil
}
func (a *App) fresh(t target) (target, error) {
	var r struct{ Auth entry }
	if a.call("host.auth.get_runtime", map[string]string{"auth_index": t.file.Index}, &r) != nil || r.Auth.ID != t.file.ID || r.Auth.Index != t.file.Index || r.Auth.Name != t.file.Name {
		return target{}, errRoute
	}
	u, e := a.readFile(r.Auth)
	if e != nil || !u.strong || u.ID != t.ID {
		return target{}, errRoute
	}
	return u, nil
}
func (a *App) roster() (map[string]target, error) {
	var out struct{ Files []entry }
	if e := a.call("host.auth.list", struct{}{}, &out); e != nil {
		return nil, errors.New("credential_list_unavailable")
	}
	// Both host reads resolve only by index. An ambiguous index cannot safely
	// identify a file for either a model request or a status change.
	counts := make(map[string]int, len(out.Files))
	for _, f := range out.Files {
		counts[strings.TrimSpace(f.Index)]++
	}
	list := map[string]target{}
	for _, f := range out.Files {
		if f.Provider != "codex" || f.Source != "file" || counts[f.Index] != 1 {
			continue
		}
		u, e := a.readFile(f)
		if e != nil {
			continue
		}
		if e = optional(a.db, "SELECT data FROM accounts WHERE id=?", &u.screen, u.ID); e != nil {
			return nil, e
		}
		u.LastResult = u.screen.LastResult
		list[u.ID] = u
	}
	return list, nil
}
