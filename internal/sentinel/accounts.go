package sentinel

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Host-only fields never enter an exported account or a snapshot.
type entry struct {
	ID, Name, Email, Provider, Source string
	Index                             string `json:"auth_index"`
	Disabled, Unavailable             bool
	ModTime                           time.Time `json:"modtime"`
	Retry                             time.Time `json:"next_retry_after"`
	Priority, Success, Failed         int
}
type target struct {
	watch   *tracker
	session string
	plan    string
	Account
	file    entry
	present bool
	strong  bool
}

var errRoute = errors.New("routing_mismatch")

func digest(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:16]) }
func (a *App) readFile(f entry) (target, error) {
	return a.readCredential(f, nil)
}
func (a *App) readCredential(f entry, credential *isolatedCredential) (target, error) {
	if f.Source != "file" || f.Provider != "codex" || f.Index == "" || f.ID == "" || f.Name == "" {
		return target{}, errRoute
	}
	var r struct {
		Index string `json:"auth_index"`
		Name  string
		JSON  *struct {
			isolatedCredential
			Email    string
			Type     string
			Priority json.RawMessage
			Account  string `json:"account_id"`
			Plan     string `json:"plan_type"`
			Token    string `json:"id_token"`
		}
	}
	if a.call("host.auth.get", map[string]string{"auth_index": f.Index}, &r) != nil || r.JSON == nil || r.Index != f.Index || r.Name != f.Name || r.JSON.Type != "codex" {
		return target{}, errRoute
	}
	m := r.JSON
	if !f.Disabled && m.Disabled {
		return target{}, errRoute
	}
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
	present := len(m.Priority) > 0 && string(m.Priority) != "null"
	p := 0
	if present {
		v, err := strconv.Atoi(strings.Trim(string(m.Priority), `"`))
		if err != nil {
			return target{}, errRoute
		}
		p = v
	}
	if p != f.Priority {
		return target{}, errRoute
	}
	id := digest(strings.Join([]string{f.ID, f.Index, email, m.Account}, "\x00"))
	label := strings.SplitN(email, "@", 2)[0]
	if label == "" {
		label = strings.TrimSuffix(f.Name, ".json")
	}
	rs := []rune(label)
	label = fmt.Sprintf("%s*** · %s", string(rs[:min(2, len(rs))]), id[:6])
	var key string
	if f.Disabled && m.Disabled && !f.ModTime.IsZero() {
		key = digest(id + ":" + f.ModTime.UTC().Format(time.RFC3339Nano))
		if credential != nil {
			*credential = m.isolatedCredential
			credential.account = m.Account
		}
	}
	return target{Account: Account{IsolationKey: key, ID: id, Name: label, Subscription: m.Plan, Priority: f.Priority, PriorityPresent: present, Disabled: f.Disabled, Cooling: f.Unavailable || f.Retry.After(time.Now()), Health: Health{Health: "unknown"}, Ownership: Ownership{Route: "unmanaged"}}, file: f, present: present, strong: email != "" || m.Account != ""}, nil
}
func (a *App) fresh(t target) (target, error) {
	return a.freshCredential(t, nil)
}
func (a *App) freshCredential(t target, credential *isolatedCredential) (target, error) {
	var r struct{ Auth entry }
	if a.call("host.auth.get_runtime", map[string]string{"auth_index": t.file.Index}, &r) != nil || r.Auth.ID != t.file.ID || r.Auth.Index != t.file.Index {
		return target{}, errRoute
	}
	u, e := a.readCredential(r.Auth, credential)
	if e != nil || u.ID != t.ID {
		return target{}, errRoute
	}
	return u, nil
}
func (a *App) roster() (map[string]target, error) {
	var out struct{ Files []entry }
	if e := a.call("host.auth.list", struct{}{}, &out); e != nil {
		return nil, errors.New("credential_list_unavailable")
	}
	list := map[string]target{}
	for _, f := range out.Files {
		if f.Provider != "codex" || f.Source != "file" {
			continue
		}
		u, e := a.readFile(f)
		if e != nil {
			continue
		}
		if e = optional(a.db, "SELECT data FROM health WHERE id=?", &u.Health, u.ID); e != nil {
			return nil, e
		}
		if e = optional(a.db, "SELECT data FROM owners WHERE id=?", &u.Ownership, u.ID); e != nil {
			return nil, e
		}
		if u.Disabled {
			var obs observation
			if e = loadObservation(a.db, u.ID, &obs); e != nil {
				return nil, e
			}
			u.Observing = obs.matches(u)
			if u.Observing {
				u.session = obs.Session
				u.IsolatedResult = obs.LastResult
			}
			u.Cooling = u.Cooling || obs.Until > now()
		}
		list[u.ID] = u
	}
	return list, nil
}
