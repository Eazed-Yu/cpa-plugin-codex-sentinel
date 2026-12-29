# Notifications

Notifications are durable outbox rows (`outbox`), successful-delivery cooldown records (`sent`), and safe delivery audit rows (`notifications`). They never store or expose channel secrets, raw account names, or HTTP response bodies.

## Configuration and secrets

Channel switches come from `Config`:

- `Webhook`, `Bark`, `Telegram` booleans enable the channel.
- `Action` `record` disables enqueueing entirely; other actions enqueue to every enabled channel.
- `Cooldown` is per `(account,event,channel)` in minutes and starts only after a successful delivery.

Endpoints and credentials come only from the process environment:

- `CODEX_SENTINEL_WEBHOOK`: complete generic webhook URL.
- `CODEX_SENTINEL_BARK`: complete Bark push URL including the device key (for example `https://api.day.app/<key>`), or a bare device key which uses `https://api.day.app/<key>`.
- `CODEX_SENTINEL_TELEGRAM_TOKEN` and `CODEX_SENTINEL_TELEGRAM_CHAT`: bot token and chat ID. The request goes to `https://api.telegram.org/bot<token>/sendMessage`.

Secrets are read from the environment at send time and are never written to SQLite, audit details, payloads, or returned error text.

## Identity and events

`account` is always the opaque account hash/id supplied by the caller. `event` is a snake_case event name. Notification payloads carry only these values plus a send time and a fixed human-readable message derived from them.

## `enqueue`

`enqueue(db, c, account, event)` inserts `(account,event,channel,attempt=0,due=now)` into `outbox` for each enabled channel. It does nothing when `Action == "record"`. The `outbox` primary key deduplicates pending notifications for the same account, event, and channel. When `Cooldown > 0`, a channel is skipped if `sent` has a successful delivery for that exact account/event/channel newer than the cooldown cutoff. A failed or still-pending delivery does not start a cooldown.

## `deliver`

`deliver(ctx, c)` is one synchronous pass intended to be called about every 5 seconds by a single caller. It:

1. Deletes pending `outbox` rows for channels disabled in `c`.
2. Loads due rows (`due <= now`) and closes the read cursor before any network I/O.
3. Sends each due row with a 10 second request timeout, outside any SQLite transaction.
4. On success, atomically upserts `sent(account,event,channel,time)`, deletes the `outbox` row, and inserts a success row into `notifications`.
5. On failure, atomically increments `outbox.attempt`, reschedules `due` with bounded exponential backoff (5 seconds doubling up to 30 minutes), and inserts a failure row into `notifications`. The row stays pending across restarts and keeps retrying.
6. Treats context cancellation as shutdown, not as a delivery failure, and stops without consuming an attempt.

Delivery is at-least-once: if the process stops after an HTTP success but before the success transaction commits, the same notification may be sent again.

## Audit format

Each `notifications` row uses the original `event` and opaque `account`. `detail` is JSON:

```json
{"channel":"webhook","status":"success"}
{"channel":"telegram","status":"failure","attempt":2,"error":"telegram: http status 500"}
```

The error field contains only a channel name and a fixed reason (`not_configured`, `timeout`, `canceled`, `request_failed`, `invalid_request`, `encode_failed`) or HTTP status code. It never includes URLs, tokens, chat IDs, or response bodies.

## Payloads

Generic webhook (`POST`, `Content-Type: application/json`):

```json
{"account":"<opaque-hash>","event":"account_bad","time":1700000000,"message":"CPA Codex Sentinel: account_bad (account <opaque-hash>)"}
```

Bark (`POST`, `Content-Type: application/json`):

```json
{"title":"CPA Codex Sentinel","body":"CPA Codex Sentinel: account_bad (account <opaque-hash>)"}
```

Telegram (`POST`, `Content-Type: application/json`):

```json
{"chat_id":"<chat>","text":"CPA Codex Sentinel: account_bad (account <opaque-hash>)","disable_web_page_preview":true}
```

## `testNotify`

`testNotify(ctx, channel)` validates the channel name (`webhook`, `bark`, `telegram`), reads the matching environment variables, and sends one immediate test message with event `test` and an opaque placeholder account hash. It does not use or modify `outbox`, `sent`, or `notifications`; unknown channels, missing configuration, timeouts, and non-2xx responses are returned as errors without exposing secrets.
