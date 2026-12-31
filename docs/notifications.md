# Notifications

Notifications are durable outbox rows (`outbox`), successful-delivery cooldown records (`sent`), and safe delivery audit rows (`notifications`). They never store or expose channel secrets, raw account names, or HTTP response bodies.

## Configuration and secrets

Use the following fields in `state.config` to control delivery.

- `webhook`, `bark`, `telegram` booleans enable the channel.
- `action` accepts `record` (default) or `alert`. Only `alert` queues anomaly notifications for enabled channels. Upgrading converts a saved `auto` to `alert`.
- `cooldown` is per `(account,event,channel)` in minutes and starts only after a successful delivery.

Set endpoints and credentials in the CPA process environment.

- `CODEX_SENTINEL_WEBHOOK` takes the complete generic webhook URL.
- `CODEX_SENTINEL_BARK` takes a complete Bark push URL including the device key (for example `https://api.day.app/<key>`), or a bare device key which uses `https://api.day.app/<key>`.
- `CODEX_SENTINEL_TELEGRAM_TOKEN` and `CODEX_SENTINEL_TELEGRAM_CHAT` supply the bot token and chat ID. The request goes to `https://api.telegram.org/bot<token>/sendMessage`.

The plugin reads the environment at send time and keeps delivery credentials out of SQLite, audit details and returned error text.

## Identity and events

The event `confirmed_anomaly` is queued for a complete, error-free inspection with verdict `model_mismatch`, `family_mismatch` or `audio_mismatch`. This applies to manual checks, retries and plans without a consecutive-result requirement. `audio_unsupported` is a separate capability notice. It does not trigger an alert. Q&A, version drift, partial evidence and errors also do not trigger alerts. Delivery never changes a credential.

`account` is always the opaque account hash/id supplied by the caller. `event` is a snake_case event name. The webhook includes the send time and a human-readable message. Bark and Telegram use the same message.

## `enqueue`

`enqueue(db, c, account, event)` inserts `(account,event,channel,attempt=0,due=now)` into `outbox` for each enabled channel. It does nothing when `Action == "record"`. The `outbox` primary key deduplicates pending notifications for the same account, event, and channel. When `Cooldown > 0`, a channel is skipped if `sent` has a successful delivery for that exact account/event/channel newer than the cooldown cutoff. A failed or still-pending delivery does not start a cooldown.

## `deliver`

A single worker runs `deliver(ctx, c)` about every 5 seconds. Each pass follows these steps.

1. Deletes pending `outbox` rows for disabled channels, or all pending rows when `action=record`.
2. Loads due rows (`due <= now`) and closes the read cursor before any network I/O.
3. Sends each due row with a 10 second request timeout, outside any SQLite transaction.
4. On success, atomically upserts `sent(account,event,channel,time)`, deletes the `outbox` row, and inserts a success row into `notifications`.
5. On failure, atomically increments `outbox.attempt`, reschedules `due` with bounded exponential backoff (5 seconds doubling up to 30 minutes), and inserts a failure row into `notifications`. The row stays pending across restarts and keeps retrying.
6. Stops on context cancellation without consuming an attempt.

Delivery is at least once. If the process stops after an HTTP success but before the success transaction commits, the same notification may be sent again.

## Audit format

Each `notifications` row uses the original `event` and opaque `account`. The `detail` string contains JSON describing success or failure.

```json
{"channel":"webhook","status":"success"}
```

```json
{"channel":"telegram","status":"failure","attempt":2,"error":"telegram: http status 500"}
```

The error field contains only a channel name and a fixed reason (`not_configured`, `timeout`, `canceled`, `request_failed`, `invalid_request`, `encode_failed`) or HTTP status code. It never includes URLs, tokens, chat IDs, or response bodies.

## Payloads

All channels use `POST` with `Content-Type: application/json`.

### Generic webhook

```json
{"account":"<opaque-hash>","event":"confirmed_anomaly","time":1700000000,"message":"CPA Codex Sentinel: confirmed_anomaly (account <opaque-hash>)"}
```

### Bark

```json
{"title":"CPA Codex Sentinel","body":"CPA Codex Sentinel: confirmed_anomaly (account <opaque-hash>)"}
```

### Telegram

```json
{"chat_id":"<chat>","text":"CPA Codex Sentinel: confirmed_anomaly (account <opaque-hash>)","disable_web_page_preview":true}
```

## `testNotify`

`testNotify(ctx, channel)` validates the channel name (`webhook`, `bark`, `telegram`), reads the matching environment variables, and sends one immediate test message with event `test` and an opaque placeholder account hash. It does not use or modify `outbox`, `sent`, or `notifications`. Unknown channels, missing configuration, timeouts, and non-2xx responses are returned as errors without exposing secrets.
