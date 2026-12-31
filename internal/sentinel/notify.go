package sentinel

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

const (
	notifyChannelWebhook  = "webhook"
	notifyChannelBark     = "bark"
	notifyChannelTelegram = "telegram"

	notifyTimeout    = 10 * time.Second
	notifyRetryBase  = 5 * time.Second
	notifyRetryLimit = 30 * time.Minute

	// notifyTestAccount is sha256("test"), an opaque placeholder for test notifications.
	notifyTestAccount = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
	notifyTestEvent   = "test"
)

var (
	notifyHTTPClient = &http.Client{Timeout: notifyTimeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	notifyChannels   = []string{notifyChannelWebhook, notifyChannelBark, notifyChannelTelegram}
)

type outboxEntry struct {
	account string
	event   string
	channel string
	attempt int
}

type notifyMessage struct {
	Account string `json:"account"`
	Event   string `json:"event"`
	Time    int64  `json:"time"`
}

func (m notifyMessage) text() string {
	return fmt.Sprintf("CPA Codex Sentinel: %s (account %s)", m.Event, m.Account)
}

type webhookPayload struct {
	Account string `json:"account"`
	Event   string `json:"event"`
	Time    int64  `json:"time"`
	Message string `json:"message"`
}

type barkPayload struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

type telegramPayload struct {
	ChatID                string `json:"chat_id"`
	Text                  string `json:"text"`
	DisableWebPagePreview bool   `json:"disable_web_page_preview"`
}

type notificationAudit struct {
	Channel string `json:"channel"`
	Status  string `json:"status"`
	Attempt int    `json:"attempt,omitempty"`
	Error   string `json:"error,omitempty"`
}

type notifySendError struct {
	channel string
	reason  string
	status  int
}

func (e *notifySendError) Error() string {
	if e.status != 0 {
		return fmt.Sprintf("%s: http status %d", e.channel, e.status)
	}
	return fmt.Sprintf("%s: %s", e.channel, e.reason)
}

func enabledNotifyChannels(c Config) []string {
	var channels []string
	if c.Webhook {
		channels = append(channels, notifyChannelWebhook)
	}
	if c.Bark {
		channels = append(channels, notifyChannelBark)
	}
	if c.Telegram {
		channels = append(channels, notifyChannelTelegram)
	}
	return channels
}

// enqueue adds one pending notification per enabled channel. action=record
// never enqueues. account must be an opaque account hash and event snake_case.
// A pending row is deduplicated by (account,event,channel); cooldown is checked
// against successful sends only, independently per (account,event,channel).
func enqueue(db interface {
	Exec(string, ...any) (sql.Result, error)
}, c Config, account, event string) error {
	if db == nil {
		return errors.New("sentinel: database unavailable")
	}
	if c.Action != "alert" {
		return nil
	}
	if account == "" || event == "" {
		return errors.New("sentinel: notification account and event are required")
	}

	now := time.Now().Unix()
	for _, channel := range enabledNotifyChannels(c) {
		query := `INSERT OR IGNORE INTO outbox(account,event,channel,attempt,due) VALUES(?,?,?,0,?)`
		args := []any{account, event, channel, now}
		if c.Cooldown > 0 {
			cutoff := now - int64(c.Cooldown)*60
			query = `INSERT OR IGNORE INTO outbox(account,event,channel,attempt,due)
				SELECT ?,?,?,0,?
				WHERE NOT EXISTS (
					SELECT 1 FROM sent
					WHERE account=? AND event=? AND channel=? AND time > ?
				)`
			args = append(args, account, event, channel, cutoff)
		}
		if _, err := db.Exec(query, args...); err != nil {
			return fmt.Errorf("sentinel: enqueue %s notification: %w", channel, err)
		}
	}
	return nil
}

// deliver performs one synchronous notification pass. Pending rows for
// disabled channels are purged. Every due row is attempted once; success
// atomically records sent/cooldown and a success audit row, while failure
// atomically increments the durable attempt count, reschedules with backoff,
// and writes a failure audit row. Network calls happen outside transactions.
func (a *App) deliver(ctx context.Context, c Config) error {
	if a == nil || a.db == nil {
		return errors.New("sentinel: database unavailable")
	}
	if err := ctx.Err(); err != nil {
		return err
	}

	enabled := make(map[string]bool)
	for _, channel := range enabledNotifyChannels(c) {
		enabled[channel] = c.Action == "alert"
	}

	for _, channel := range notifyChannels {
		if enabled[channel] {
			continue
		}
		if _, err := a.db.ExecContext(ctx, `DELETE FROM outbox WHERE channel=?`, channel); err != nil {
			return fmt.Errorf("sentinel: purge %s outbox: %w", channel, err)
		}
	}

	now := time.Now().Unix()
	rows, err := a.db.QueryContext(ctx,
		`SELECT account,event,channel,attempt FROM outbox WHERE due<=? ORDER BY due,account,event,channel`,
		now)
	if err != nil {
		return fmt.Errorf("sentinel: load outbox: %w", err)
	}
	var entries []outboxEntry
	for rows.Next() {
		var entry outboxEntry
		if err := rows.Scan(&entry.account, &entry.event, &entry.channel, &entry.attempt); err != nil {
			rows.Close()
			return fmt.Errorf("sentinel: scan outbox: %w", err)
		}
		entries = append(entries, entry)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("sentinel: read outbox: %w", err)
	}
	rows.Close()

	var firstErr error
	setErr := func(err error) {
		if err != nil && firstErr == nil {
			firstErr = err
		}
	}

	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			setErr(err)
			break
		}
		if !enabled[entry.channel] {
			_, err := a.db.ExecContext(ctx,
				`DELETE FROM outbox WHERE account=? AND event=? AND channel=?`,
				entry.account, entry.event, entry.channel)
			setErr(err)
			continue
		}

		sentAt := time.Now().Unix()
		message := notifyMessage{Account: entry.account, Event: entry.event, Time: sentAt}
		sendErr := sendNotify(ctx, entry.channel, message)
		if sendErr != nil {
			if ctx.Err() != nil {
				setErr(ctx.Err())
				break
			}
			attempt := entry.attempt + 1
			due := sentAt + int64(retryDelay(attempt)/time.Second)
			setErr(a.recordFailure(ctx, entry, attempt, due, sendErr.Error()))
			continue
		}
		setErr(a.recordSuccess(ctx, entry, sentAt))
	}
	return firstErr
}

func (a *App) recordSuccess(ctx context.Context, entry outboxEntry, sentAt int64) error {
	detail, err := json.Marshal(notificationAudit{
		Channel: entry.channel,
		Status:  "success",
	})
	if err != nil {
		return fmt.Errorf("sentinel: encode notification audit: %w", err)
	}
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("sentinel: begin notification success: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO sent(account,event,channel,time) VALUES(?,?,?,?)
		 ON CONFLICT(account,event,channel) DO UPDATE SET time=excluded.time`,
		entry.account, entry.event, entry.channel, sentAt); err != nil {
		return fmt.Errorf("sentinel: record sent notification: %w", err)
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM outbox WHERE account=? AND event=? AND channel=?`,
		entry.account, entry.event, entry.channel); err != nil {
		return fmt.Errorf("sentinel: remove outbox notification: %w", err)
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO notifications(time,account,event,detail) VALUES(?,?,?,?)`,
		sentAt, entry.account, entry.event, string(detail)); err != nil {
		return fmt.Errorf("sentinel: audit notification success: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("sentinel: commit notification success: %w", err)
	}
	return nil
}

func (a *App) recordFailure(ctx context.Context, entry outboxEntry, attempt int, due int64, reason string) error {
	detail, err := json.Marshal(notificationAudit{
		Channel: entry.channel,
		Status:  "failure",
		Attempt: attempt,
		Error:   reason,
	})
	if err != nil {
		return fmt.Errorf("sentinel: encode notification audit: %w", err)
	}
	now := time.Now().Unix()
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("sentinel: begin notification failure: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx,
		`UPDATE outbox SET attempt=?,due=? WHERE account=? AND event=? AND channel=?`,
		attempt, due, entry.account, entry.event, entry.channel); err != nil {
		return fmt.Errorf("sentinel: reschedule outbox notification: %w", err)
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO notifications(time,account,event,detail) VALUES(?,?,?,?)`,
		now, entry.account, entry.event, string(detail)); err != nil {
		return fmt.Errorf("sentinel: audit notification failure: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("sentinel: commit notification failure: %w", err)
	}
	return nil
}

func retryDelay(attempt int) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	delay := notifyRetryBase
	for i := 1; i < attempt && delay < notifyRetryLimit; i++ {
		delay *= 2
	}
	if delay > notifyRetryLimit {
		delay = notifyRetryLimit
	}
	return delay
}

// testNotify sends an immediate test message through one configured channel.
// It does not touch the outbox, cooldown, or audit tables.
func (a *App) testNotify(ctx context.Context, channel string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	switch channel {
	case notifyChannelWebhook, notifyChannelBark, notifyChannelTelegram:
	default:
		return fmt.Errorf("sentinel: unknown notification channel %q", channel)
	}
	message := notifyMessage{
		Account: notifyTestAccount,
		Event:   notifyTestEvent,
		Time:    time.Now().Unix(),
	}
	return sendNotify(ctx, channel, message)
}

func sendNotify(ctx context.Context, channel string, message notifyMessage) error {
	var (
		endpoint string
		body     []byte
	)
	reqCtx, cancel := context.WithTimeout(ctx, notifyTimeout)
	defer cancel()

	switch channel {
	case notifyChannelWebhook:
		endpoint = strings.TrimSpace(os.Getenv("CODEX_SENTINEL_WEBHOOK"))
		if endpoint == "" {
			return &notifySendError{channel: channel, reason: "not_configured"}
		}
		payload, err := json.Marshal(webhookPayload{
			Account: message.Account,
			Event:   message.Event,
			Time:    message.Time,
			Message: message.text(),
		})
		if err != nil {
			return &notifySendError{channel: channel, reason: "encode_failed"}
		}
		body = payload
	case notifyChannelBark:
		var err error
		endpoint, err = barkEndpoint()
		if err != nil {
			return err
		}
		payload, err := json.Marshal(barkPayload{
			Title: "CPA Codex Sentinel",
			Body:  message.text(),
		})
		if err != nil {
			return &notifySendError{channel: channel, reason: "encode_failed"}
		}
		body = payload
	case notifyChannelTelegram:
		token := strings.TrimSpace(os.Getenv("CODEX_SENTINEL_TELEGRAM_TOKEN"))
		chat := strings.TrimSpace(os.Getenv("CODEX_SENTINEL_TELEGRAM_CHAT"))
		if token == "" || chat == "" {
			return &notifySendError{channel: channel, reason: "not_configured"}
		}
		endpoint = "https://api.telegram.org/bot" + url.PathEscape(token) + "/sendMessage"
		payload, err := json.Marshal(telegramPayload{
			ChatID:                chat,
			Text:                  message.text(),
			DisableWebPagePreview: true,
		})
		if err != nil {
			return &notifySendError{channel: channel, reason: "encode_failed"}
		}
		body = payload
	default:
		return fmt.Errorf("sentinel: unknown notification channel %q", channel)
	}

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return &notifySendError{channel: channel, reason: "invalid_request"}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := notifyHTTPClient.Do(req)
	if err != nil {
		switch {
		case errors.Is(reqCtx.Err(), context.DeadlineExceeded), errors.Is(err, context.DeadlineExceeded):
			return &notifySendError{channel: channel, reason: "timeout"}
		case errors.Is(reqCtx.Err(), context.Canceled), errors.Is(err, context.Canceled):
			return &notifySendError{channel: channel, reason: "canceled"}
		default:
			return &notifySendError{channel: channel, reason: "request_failed"}
		}
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return &notifySendError{channel: channel, status: resp.StatusCode}
	}
	return nil
}

func barkEndpoint() (string, error) {
	value := strings.TrimSpace(os.Getenv("CODEX_SENTINEL_BARK"))
	if value == "" {
		return "", &notifySendError{channel: notifyChannelBark, reason: "not_configured"}
	}
	if strings.HasPrefix(value, "http://") || strings.HasPrefix(value, "https://") {
		return value, nil
	}
	return "https://api.day.app/" + url.PathEscape(value), nil
}
