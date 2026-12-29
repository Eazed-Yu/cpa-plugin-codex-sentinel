package sentinel

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

type notifyRecordedRequest struct {
	Method   string
	Path     string
	RawQuery string
	Header   http.Header
	Body     []byte
}

type notifyCaptureServer struct {
	*httptest.Server
	mu       sync.Mutex
	requests []notifyRecordedRequest
}

func newNotifyCaptureServer(t *testing.T, respond func(req notifyRecordedRequest, pathAttempt int) int) *notifyCaptureServer {
	t.Helper()
	cs := &notifyCaptureServer{}
	cs.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		req := notifyRecordedRequest{
			Method:   r.Method,
			Path:     r.URL.Path,
			RawQuery: r.URL.RawQuery,
			Header:   r.Header.Clone(),
			Body:     body,
		}
		cs.mu.Lock()
		cs.requests = append(cs.requests, req)
		attempt := 0
		for _, seen := range cs.requests {
			if seen.Path == req.Path {
				attempt++
			}
		}
		cs.mu.Unlock()
		status := http.StatusOK
		if respond != nil {
			status = respond(req, attempt)
		}
		w.WriteHeader(status)
	}))
	t.Cleanup(cs.Server.Close)
	return cs
}

func (cs *notifyCaptureServer) Requests() []notifyRecordedRequest {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	out := make([]notifyRecordedRequest, len(cs.requests))
	copy(out, cs.requests)
	return out
}

func newNotifyTestDB(t *testing.T) *sql.DB {
	t.Helper()
	schema, err := os.ReadFile("migrations/001.sql")
	if err != nil {
		t.Fatalf("read migration: %v", err)
	}
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "sentinel.db"))
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	if _, err := db.Exec(string(schema)); err != nil {
		t.Fatalf("apply migration: %v", err)
	}
	return db
}

func notifyCountRows(t *testing.T, db *sql.DB, query string, args ...any) int {
	t.Helper()
	var count int
	if err := db.QueryRow(query, args...).Scan(&count); err != nil {
		t.Fatalf("count query %q: %v", query, err)
	}
	return count
}

func notifyOutboxChannels(t *testing.T, db *sql.DB, account, event string) []string {
	t.Helper()
	rows, err := db.Query(`SELECT channel FROM outbox WHERE account=? AND event=? ORDER BY channel`, account, event)
	if err != nil {
		t.Fatalf("query outbox channels: %v", err)
	}
	defer rows.Close()
	var channels []string
	for rows.Next() {
		var channel string
		if err := rows.Scan(&channel); err != nil {
			t.Fatalf("scan outbox channel: %v", err)
		}
		channels = append(channels, channel)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read outbox channels: %v", err)
	}
	return channels
}

func notifyNotificationAudits(t *testing.T, db *sql.DB) []notificationAudit {
	t.Helper()
	rows, err := db.Query(`SELECT detail FROM notifications ORDER BY time,rowid`)
	if err != nil {
		t.Fatalf("query notifications: %v", err)
	}
	defer rows.Close()
	var out []notificationAudit
	for rows.Next() {
		var detail string
		if err := rows.Scan(&detail); err != nil {
			t.Fatalf("scan notification detail: %v", err)
		}
		var audit notificationAudit
		if err := json.Unmarshal([]byte(detail), &audit); err != nil {
			t.Fatalf("decode notification detail %q: %v", detail, err)
		}
		out = append(out, audit)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read notifications: %v", err)
	}
	return out
}

func notifyCountAuditStatus(audits []notificationAudit, status string) int {
	count := 0
	for _, audit := range audits {
		if audit.Status == status {
			count++
		}
	}
	return count
}

type notifyRewriteTransport struct {
	base   http.RoundTripper
	target *url.URL
}

func (rt notifyRewriteTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	clone.URL.Scheme = rt.target.Scheme
	clone.URL.Host = rt.target.Host
	return rt.base.RoundTrip(clone)
}

func redirectNotifyClientTo(t *testing.T, serverURL string) {
	t.Helper()
	target, err := url.Parse(serverURL)
	if err != nil {
		t.Fatalf("parse server URL: %v", err)
	}
	old := notifyHTTPClient
	notifyHTTPClient = &http.Client{
		Timeout:   notifyTimeout,
		Transport: notifyRewriteTransport{base: http.DefaultTransport, target: target},
	}
	t.Cleanup(func() { notifyHTTPClient = old })
}

func TestEnqueueRespectsActionChannelsAndPendingDedup(t *testing.T) {
	db := newNotifyTestDB(t)
	account := "a4f2c9e1d0b3456789abcdef01234567"

	if err := enqueue(db, Config{Action: "record", Webhook: true, Bark: true, Telegram: true}, account, "account_bad"); err != nil {
		t.Fatalf("enqueue record: %v", err)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox`); got != 0 {
		t.Fatalf("record action enqueued %d rows, want 0", got)
	}

	cfg := Config{Action: "alert", Webhook: true, Bark: true, Telegram: false, Cooldown: 60}
	if err := enqueue(db, cfg, account, "account_bad"); err != nil {
		t.Fatalf("enqueue alert: %v", err)
	}
	if err := enqueue(db, cfg, account, "account_bad"); err != nil {
		t.Fatalf("enqueue duplicate: %v", err)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox`); got != 2 {
		t.Fatalf("outbox rows = %d, want 2", got)
	}
	gotChannels := notifyOutboxChannels(t, db, account, "account_bad")
	if strings.Join(gotChannels, ",") != "bark,webhook" {
		t.Fatalf("outbox channels = %v, want [bark webhook]", gotChannels)
	}
	var due, attempt int
	if err := db.QueryRow(`SELECT due,attempt FROM outbox WHERE channel='webhook'`).Scan(&due, &attempt); err != nil {
		t.Fatalf("read outbox row: %v", err)
	}
	if attempt != 0 || due <= 0 {
		t.Fatalf("outbox attempt=%d due=%d, want attempt 0 and positive due", attempt, due)
	}
}

func TestDeliverSuccessAuditsAndAppliesCooldownPerKeys(t *testing.T) {
	db := newNotifyTestDB(t)
	server := newNotifyCaptureServer(t, nil)
	t.Setenv("CODEX_SENTINEL_WEBHOOK", server.URL+"/webhook")
	t.Setenv("CODEX_SENTINEL_BARK", server.URL+"/bark")
	t.Setenv("CODEX_SENTINEL_TELEGRAM_TOKEN", "")
	t.Setenv("CODEX_SENTINEL_TELEGRAM_CHAT", "")

	app := &App{db: db}
	cfg := Config{Action: "alert", Webhook: true, Bark: true, Cooldown: 60}
	account := "b7c1d2e3f4a5968778695a4b3c2d1e0f"

	if err := enqueue(db, cfg, account, "account_bad"); err != nil {
		t.Fatalf("enqueue: %v", err)
	}
	if err := app.deliver(context.Background(), cfg); err != nil {
		t.Fatalf("deliver: %v", err)
	}

	requests := server.Requests()
	if len(requests) != 2 {
		t.Fatalf("notification requests = %d, want 2", len(requests))
	}
	seen := map[string]notifyRecordedRequest{}
	for _, req := range requests {
		seen[req.Path] = req
		if req.Method != http.MethodPost {
			t.Fatalf("%s method = %s, want POST", req.Path, req.Method)
		}
		if got := req.Header.Get("Content-Type"); got != "application/json" {
			t.Fatalf("%s content type = %q", req.Path, got)
		}
	}
	var hook webhookPayload
	if err := json.Unmarshal(seen["/webhook"].Body, &hook); err != nil {
		t.Fatalf("decode webhook payload: %v", err)
	}
	if hook.Account != account || hook.Event != "account_bad" || hook.Time <= 0 || !strings.Contains(hook.Message, account) {
		t.Fatalf("unexpected webhook payload: %+v", hook)
	}
	var bark barkPayload
	if err := json.Unmarshal(seen["/bark"].Body, &bark); err != nil {
		t.Fatalf("decode bark payload: %v", err)
	}
	if bark.Title == "" || !strings.Contains(bark.Body, "account_bad") || !strings.Contains(bark.Body, account) {
		t.Fatalf("unexpected bark payload: %+v", bark)
	}

	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox`); got != 0 {
		t.Fatalf("outbox rows after delivery = %d, want 0", got)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM sent`); got != 2 {
		t.Fatalf("sent rows = %d, want 2", got)
	}
	audits := notifyNotificationAudits(t, db)
	if len(audits) != 2 || notifyCountAuditStatus(audits, "success") != 2 {
		t.Fatalf("audits = %+v, want two successes", audits)
	}

	// Same key inside cooldown is suppressed for both channels.
	if err := enqueue(db, cfg, account, "account_bad"); err != nil {
		t.Fatalf("enqueue within cooldown: %v", err)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox`); got != 0 {
		t.Fatalf("outbox rows inside cooldown = %d, want 0", got)
	}

	// A different account or event is cooled down independently.
	otherAccount := "c8d2e3f4a5b69788796a5b4c3d2e1f00"
	if err := enqueue(db, cfg, otherAccount, "account_bad"); err != nil {
		t.Fatalf("enqueue other account: %v", err)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox WHERE account=?`, otherAccount); got != 2 {
		t.Fatalf("other account outbox rows = %d, want 2", got)
	}
	if err := enqueue(db, cfg, account, "account_recovered"); err != nil {
		t.Fatalf("enqueue other event: %v", err)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox WHERE account=? AND event='account_recovered'`, account); got != 2 {
		t.Fatalf("other event outbox rows = %d, want 2", got)
	}

	// Cooldown is separate per channel: only webhook is marked sent here.
	channelAccount := "d9e3f4a5b6c798890a6b5c4d3e2f1a0b"
	if _, err := db.Exec(`INSERT INTO sent(account,event,channel,time) VALUES(?,?,?,?)`,
		channelAccount, "account_bad", "webhook", time.Now().Unix()); err != nil {
		t.Fatalf("seed sent webhook: %v", err)
	}
	if err := enqueue(db, cfg, channelAccount, "account_bad"); err != nil {
		t.Fatalf("enqueue channel cooldown: %v", err)
	}
	if got := notifyOutboxChannels(t, db, channelAccount, "account_bad"); strings.Join(got, ",") != "bark" {
		t.Fatalf("channels with only webhook sent = %v, want [bark]", got)
	}
}

func TestDeliverPersistsRetriesAndOnlySuccessStartsCooldown(t *testing.T) {
	db := newNotifyTestDB(t)
	server := newNotifyCaptureServer(t, func(req notifyRecordedRequest, pathAttempt int) int {
		switch req.Path {
		case "/webhook":
			if pathAttempt <= 2 {
				return http.StatusInternalServerError
			}
			return http.StatusOK
		case "/bark":
			return http.StatusBadGateway
		default:
			return http.StatusNotFound
		}
	})
	t.Setenv("CODEX_SENTINEL_WEBHOOK", server.URL+"/webhook?token=supersecret")
	t.Setenv("CODEX_SENTINEL_BARK", server.URL+"/bark?key=barksecret")
	t.Setenv("CODEX_SENTINEL_TELEGRAM_TOKEN", "")
	t.Setenv("CODEX_SENTINEL_TELEGRAM_CHAT", "")

	app := &App{db: db}
	cfg := Config{Action: "alert", Webhook: true, Bark: true, Cooldown: 60}
	account := "e1f2a3b4c5d69788796a5b4c3d2e1f09"
	if err := enqueue(db, cfg, account, "account_bad"); err != nil {
		t.Fatalf("enqueue: %v", err)
	}

	// First pass: both channels fail. Attempts are durable, due moves forward.
	if err := app.deliver(context.Background(), cfg); err != nil {
		t.Fatalf("deliver pass 1: %v", err)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox WHERE attempt=1 AND due>0`); got != 2 {
		t.Fatalf("outbox attempt=1 rows = %d, want 2", got)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM sent`); got != 0 {
		t.Fatalf("sent rows after failure = %d, want 0", got)
	}
	var due1 int64
	if err := db.QueryRow(`SELECT due FROM outbox WHERE channel='webhook'`).Scan(&due1); err != nil {
		t.Fatalf("read first due: %v", err)
	}
	if due1 <= time.Now().Unix() {
		t.Fatalf("failed outbox due=%d, want future reschedule", due1)
	}

	// Simulate time passing and retry again: attempts and backoff persist.
	if _, err := db.Exec(`UPDATE outbox SET due=0`); err != nil {
		t.Fatalf("reset due: %v", err)
	}
	if err := app.deliver(context.Background(), cfg); err != nil {
		t.Fatalf("deliver pass 2: %v", err)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox WHERE attempt=2`); got != 2 {
		t.Fatalf("outbox attempt=2 rows = %d, want 2", got)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM sent`); got != 0 {
		t.Fatalf("sent rows after second failure = %d, want 0", got)
	}
	var due2 int64
	if err := db.QueryRow(`SELECT due FROM outbox WHERE channel='webhook'`).Scan(&due2); err != nil {
		t.Fatalf("read second due: %v", err)
	}
	if due2 <= due1 {
		t.Fatalf("second failure due=%d, want later than first due=%d", due2, due1)
	}

	// Third pass: webhook succeeds, bark keeps failing.
	if _, err := db.Exec(`UPDATE outbox SET due=0`); err != nil {
		t.Fatalf("reset due: %v", err)
	}
	if err := app.deliver(context.Background(), cfg); err != nil {
		t.Fatalf("deliver pass 3: %v", err)
	}
	if got := notifyOutboxChannels(t, db, account, "account_bad"); strings.Join(got, ",") != "bark" {
		t.Fatalf("remaining outbox channels = %v, want [bark]", got)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM sent WHERE channel='webhook'`); got != 1 {
		t.Fatalf("sent webhook rows = %d, want 1", got)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM sent WHERE channel='bark'`); got != 0 {
		t.Fatalf("sent bark rows = %d, want 0", got)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox WHERE channel='bark' AND attempt=3`); got != 1 {
		t.Fatalf("bark attempt=3 rows = %d, want 1", got)
	}

	requests := server.Requests()
	if len(requests) != 6 {
		t.Fatalf("total requests = %d, want 6", len(requests))
	}
	webhookCount, barkCount := 0, 0
	for _, req := range requests {
		switch req.Path {
		case "/webhook":
			webhookCount++
		case "/bark":
			barkCount++
		}
	}
	if webhookCount != 3 || barkCount != 3 {
		t.Fatalf("requests webhook=%d bark=%d, want 3 each", webhookCount, barkCount)
	}

	audits := notifyNotificationAudits(t, db)
	if len(audits) != 6 {
		t.Fatalf("audit rows = %d, want 6", len(audits))
	}
	if got := notifyCountAuditStatus(audits, "success"); got != 1 {
		t.Fatalf("success audits = %d, want 1", got)
	}
	if got := notifyCountAuditStatus(audits, "failure"); got != 5 {
		t.Fatalf("failure audits = %d, want 5", got)
	}
	rows, err := db.Query(`SELECT detail FROM notifications`)
	if err != nil {
		t.Fatalf("query notification details: %v", err)
	}
	defer rows.Close()
	for rows.Next() {
		var detail string
		if err := rows.Scan(&detail); err != nil {
			t.Fatalf("scan detail: %v", err)
		}
		for _, secret := range []string{"supersecret", "barksecret", server.URL, "token=", "key="} {
			if strings.Contains(detail, secret) {
				t.Fatalf("notification audit leaked %q in %q", secret, detail)
			}
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read details: %v", err)
	}

	// Webhook success starts cooldown for webhook only. The failed bark row has
	// no sent record, so after its pending row is gone it can be enqueued again.
	if _, err := db.Exec(`DELETE FROM outbox`); err != nil {
		t.Fatalf("clear outbox: %v", err)
	}
	if err := enqueue(db, cfg, account, "account_bad"); err != nil {
		t.Fatalf("enqueue after partial success: %v", err)
	}
	if got := notifyOutboxChannels(t, db, account, "account_bad"); strings.Join(got, ",") != "bark" {
		t.Fatalf("enqueue channels after partial success = %v, want [bark]", got)
	}
}

func TestDeliverPurgesDisabledChannelAndAuditsUnconfiguredChannel(t *testing.T) {
	db := newNotifyTestDB(t)
	server := newNotifyCaptureServer(t, nil)
	t.Setenv("CODEX_SENTINEL_WEBHOOK", server.URL+"/webhook")
	t.Setenv("CODEX_SENTINEL_BARK", "")
	t.Setenv("CODEX_SENTINEL_TELEGRAM_TOKEN", "")
	t.Setenv("CODEX_SENTINEL_TELEGRAM_CHAT", "")

	app := &App{db: db}
	account := "f2a3b4c5d6e798890a6b5c4d3e2f1a0b"
	if err := enqueue(db, Config{Action: "alert", Webhook: true, Bark: true}, account, "account_bad"); err != nil {
		t.Fatalf("enqueue: %v", err)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox`); got != 2 {
		t.Fatalf("outbox rows before disable = %d, want 2", got)
	}
	if err := app.deliver(context.Background(), Config{Action: "alert", Webhook: true, Cooldown: 60}); err != nil {
		t.Fatalf("deliver with bark disabled: %v", err)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox`); got != 0 {
		t.Fatalf("outbox rows after disable purge = %d, want 0", got)
	}
	requests := server.Requests()
	if len(requests) != 1 || requests[0].Path != "/webhook" {
		t.Fatalf("requests after disable = %+v, want only webhook", requests)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM notifications WHERE detail LIKE '%"channel":"bark"%'`); got != 0 {
		t.Fatalf("bark audit rows = %d, want 0", got)
	}
	if _, err := db.Exec(`DELETE FROM notifications`); err != nil {
		t.Fatalf("clear notifications: %v", err)
	}

	// No credentials means a durable failure, not a crash or secret leak.
	missingAccount := "0a1b2c3d4e5f68797a6b5c4d3e2f1a9c"
	if err := enqueue(db, Config{Action: "alert", Telegram: true}, missingAccount, "account_recovered"); err != nil {
		t.Fatalf("enqueue telegram: %v", err)
	}
	if err := app.deliver(context.Background(), Config{Action: "alert", Telegram: true, Cooldown: 60}); err != nil {
		t.Fatalf("deliver unconfigured telegram: %v", err)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox WHERE account=? AND channel='telegram' AND attempt=1`, missingAccount); got != 1 {
		t.Fatalf("unconfigured telegram outbox rows = %d, want 1 retrying row", got)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM sent WHERE account=?`, missingAccount); got != 0 {
		t.Fatalf("sent rows for unconfigured channel = %d, want 0", got)
	}
	audits := notifyNotificationAudits(t, db)
	if len(audits) != 1 || audits[0].Channel != "telegram" || audits[0].Status != "failure" || audits[0].Error != "telegram: not_configured" {
		t.Fatalf("unconfigured audit = %+v", audits)
	}
}

func TestDeliverCancellationDoesNotConsumeAttempt(t *testing.T) {
	db := newNotifyTestDB(t)
	server := newNotifyCaptureServer(t, func(req notifyRecordedRequest, pathAttempt int) int {
		time.Sleep(500 * time.Millisecond)
		return http.StatusOK
	})
	t.Setenv("CODEX_SENTINEL_WEBHOOK", server.URL+"/webhook")
	t.Setenv("CODEX_SENTINEL_BARK", "")
	t.Setenv("CODEX_SENTINEL_TELEGRAM_TOKEN", "")
	t.Setenv("CODEX_SENTINEL_TELEGRAM_CHAT", "")

	app := &App{db: db}
	cfg := Config{Action: "alert", Webhook: true}
	account := "1a2b3c4d5e6f79889a6b5c4d3e2f1a0c"
	if err := enqueue(db, cfg, account, "account_bad"); err != nil {
		t.Fatalf("enqueue: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if err := app.deliver(ctx, cfg); err == nil {
		t.Fatalf("deliver with timed out context returned nil error")
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox WHERE attempt=0`); got != 1 {
		t.Fatalf("outbox attempt=0 rows after cancellation = %d, want 1", got)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM notifications`); got != 0 {
		t.Fatalf("notifications after cancellation = %d, want 0", got)
	}
}

func TestTestNotifyChannelsAgainstMockServer(t *testing.T) {
	db := newNotifyTestDB(t)
	server := newNotifyCaptureServer(t, nil)
	redirectNotifyClientTo(t, server.URL)
	t.Setenv("CODEX_SENTINEL_WEBHOOK", server.URL+"/webhook")
	t.Setenv("CODEX_SENTINEL_BARK", server.URL+"/bark")
	t.Setenv("CODEX_SENTINEL_TELEGRAM_TOKEN", "123:supersecret")
	t.Setenv("CODEX_SENTINEL_TELEGRAM_CHAT", "42")

	app := &App{db: db}
	for _, channel := range []string{"webhook", "bark", "telegram"} {
		if err := app.testNotify(context.Background(), channel); err != nil {
			t.Fatalf("testNotify(%s): %v", channel, err)
		}
	}
	if err := app.testNotify(context.Background(), "email"); err == nil {
		t.Fatalf("testNotify unknown channel succeeded")
	}

	requests := server.Requests()
	if len(requests) != 3 {
		t.Fatalf("testNotify requests = %d, want 3", len(requests))
	}
	byPath := map[string]notifyRecordedRequest{}
	for _, req := range requests {
		byPath[req.Path] = req
	}
	var hook webhookPayload
	if err := json.Unmarshal(byPath["/webhook"].Body, &hook); err != nil {
		t.Fatalf("decode webhook: %v", err)
	}
	if hook.Account != notifyTestAccount || hook.Event != notifyTestEvent || hook.Time <= 0 {
		t.Fatalf("unexpected test webhook payload: %+v", hook)
	}
	var bark barkPayload
	if err := json.Unmarshal(byPath["/bark"].Body, &bark); err != nil {
		t.Fatalf("decode bark: %v", err)
	}
	if !strings.Contains(bark.Body, notifyTestEvent) || !strings.Contains(bark.Body, notifyTestAccount) {
		t.Fatalf("unexpected test bark payload: %+v", bark)
	}
	tgReq, ok := byPath["/bot123:supersecret/sendMessage"]
	if !ok && len(byPath) == 3 {
		// PathEscape may keep or encode characters differently across Go versions.
		for path, req := range byPath {
			if strings.HasSuffix(path, "/sendMessage") {
				tgReq = req
				ok = true
			}
		}
	}
	if !ok {
		t.Fatalf("telegram request not found, paths = %v", byPath)
	}
	var tg telegramPayload
	if err := json.Unmarshal(tgReq.Body, &tg); err != nil {
		t.Fatalf("decode telegram: %v", err)
	}
	if tg.ChatID != "42" || !strings.Contains(tg.Text, notifyTestEvent) || !tg.DisableWebPagePreview {
		t.Fatalf("unexpected telegram payload: %+v", tg)
	}
	if strings.Contains(string(tgReq.Body), "supersecret") {
		t.Fatalf("telegram payload leaked token: %s", tgReq.Body)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM outbox`); got != 0 {
		t.Fatalf("testNotify touched outbox: %d rows", got)
	}
	if got := notifyCountRows(t, db, `SELECT COUNT(*) FROM notifications`); got != 0 {
		t.Fatalf("testNotify touched notifications: %d rows", got)
	}
}

func TestTestNotifyErrorsAndTimeoutDoNotLeakSecrets(t *testing.T) {
	server := newNotifyCaptureServer(t, func(req notifyRecordedRequest, pathAttempt int) int {
		if req.Path == "/slow" {
			time.Sleep(500 * time.Millisecond)
			return http.StatusOK
		}
		return http.StatusInternalServerError
	})
	redirectNotifyClientTo(t, server.URL)
	t.Setenv("CODEX_SENTINEL_WEBHOOK", server.URL+"/fail?token=supersecret")
	t.Setenv("CODEX_SENTINEL_BARK", server.URL+"/fail?key=barksecret")
	t.Setenv("CODEX_SENTINEL_TELEGRAM_TOKEN", "123:tgsecret")
	t.Setenv("CODEX_SENTINEL_TELEGRAM_CHAT", "999")

	app := &App{}
	for _, channel := range []string{"webhook", "bark", "telegram"} {
		err := app.testNotify(context.Background(), channel)
		if err == nil {
			t.Fatalf("testNotify(%s) on HTTP 500 returned nil", channel)
		}
		for _, secret := range []string{"supersecret", "barksecret", "tgsecret", "999", server.URL, "token=", "key="} {
			if strings.Contains(err.Error(), secret) {
				t.Fatalf("testNotify(%s) error leaked %q: %v", channel, secret, err)
			}
		}
	}

	t.Setenv("CODEX_SENTINEL_BARK", "")
	if err := app.testNotify(context.Background(), "bark"); err == nil || !strings.Contains(err.Error(), "not_configured") {
		t.Fatalf("testNotify(bark) missing env error = %v, want not_configured", err)
	}

	t.Setenv("CODEX_SENTINEL_WEBHOOK", server.URL+"/slow?token=slowsecret")
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	start := time.Now()
	err := app.testNotify(ctx, "webhook")
	if err == nil {
		t.Fatalf("testNotify timeout returned nil")
	}
	if time.Since(start) > 2*time.Second {
		t.Fatalf("testNotify timeout took %v, want prompt cancellation", time.Since(start))
	}
	if strings.Contains(err.Error(), "slowsecret") || strings.Contains(err.Error(), server.URL) {
		t.Fatalf("testNotify timeout leaked secret: %v", err)
	}
}
