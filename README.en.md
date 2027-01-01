# Codex Sentinel

[简体中文](README.md) · [Deployment](docs/deployment.md) · [Configuration](docs/configuration.md) · [Management API](docs/ui-api.md) · [Limitations](docs/limitations.md) · [MIT](LICENSE)

A native Linux plugin for **CLIProxyAPI v8.1.40**. Open **Codex 智能巡检** in the official management center to check enabled Codex credentials with randomized audio, Dubias multilingual fingerprints or manual Q&A. The embedded console supports English and Chinese. Schedules run inside CPA even when the page is closed. No external worker, database server or cron job is required.

**Before upgrading to 0.6.0**, pause old plans and automatic adjustments. If the old plugin ever changed credential priorities, review and restore each original `priority` in the old version and resolve conflicts. Stop CPA and back up the credentials and entire plugin data directory before replacing the library. The new version cannot adjust or restore priorities. Legacy `auto` becomes `alert`. Disabled-only plans are locked off and can only be deleted and recreated. See [deployment](docs/deployment.md).

## Install

[Download 0.6.4 and checksums](https://github.com/Eazed-Yu/cpa-plugin-codex-sentinel/releases/tag/0.6.4) · [Build status](https://github.com/Eazed-Yu/cpa-plugin-codex-sentinel/actions)

Verify `cpa-codex-sentinel_0.6.4_linux_amd64.zip` or `cpa-codex-sentinel_0.6.4_linux_arm64.zip` against `checksums.txt`. Extract `cpa-codex-sentinel.so` into a trusted plugin directory separate from your credentials. Merge the following into CPA's configuration, preserving management authentication, existing plugins and routing.

```yaml
config-version: 8
plugins:
  enabled: true
  dir: /opt/cliproxy/plugins
  configs:
    cpa-codex-sentinel:
      enabled: true
```

Set `CODEX_SENTINEL_DIR=/var/lib/codex-sentinel` in the CPA process environment, grant the service user read/write access and restart CPA. Use one instance per data directory. For Docker, mount the plugin directory read-only and a separate writable data volume. Use same-origin CPAMC. If the management key has not been remembered, enter it in the embedded page for this session.

## Checks and schedules

**Checks spend real quota.** Review the target models, audio support list and daily budget before selecting an account. A fresh installation records results only, with no schedules, notifications or automatic reference updates. Manual checks, retries and plans skip disabled credentials. The default concurrency is four accounts. Enable `skip_cooling` to skip cooling accounts as well. It defaults to `false` on new installations.

| Mode | Behavior |
|---|---|
| `standard` | Screen with audio, then fingerprint if the screen is inconclusive, mismatched or unsupported. |
| `adaptive` (default) | As above, plus a fingerprint check on every 12th successful screen. Set `period=0` to disable the periodic check. |
| `audio_only` | Screen with audio without fingerprint checks. |
| `fingerprint_only` | Run 1–12 rounds of three numeric challenges each. |
| `full` | Collect audio and fingerprint evidence. The Full preset uses one audio call and three rounds. |

Audio screening asks the model to transcribe four random digits spoken in English. A complete answer passes if at least three digits are in the correct positions. Multiple samples require a strict majority. Unparseable replies do not count as missing audio or trigger an alert on their own.

Open completed results while the remaining accounts run. One invalid sample per account can be replaced if the budget allows. All rounds must be complete and agree on the leading candidate. The default `threshold` is 0.8 and `min_samples` is 3. **Relative probabilities describe the candidates in the [reference bank](docs/fingerprint.md) only. They cannot establish a model's identity or prove degradation.**

- `accounts[].last_result` shows the latest inspection verdict. Only `model_mismatch`, `family_mismatch` and `audio_mismatch` count as clear anomalies.
- `audio_unsupported` is a separate capability notice. It does not trigger an anomaly alert or early retest. Neither do version drift, incomplete evidence or request errors.
- A plan uses `retest` (default 60 minutes) for each account with a clear anomaly and the normal interval or daily time otherwise. With **Check new accounts** enabled, saving marks current matching accounts as seen. Newly discovered eligible accounts get a background check.

## Notifications and manual disabling

The default `record` action only saves results. Choose `alert` to also send [notifications](docs/notifications.md) for clear anomalies. Neither option automatically disables credentials. To enable manual disabling, set `CODEX_SENTINEL_MANAGEMENT_URL` to the CPA loopback origin (for example `http://127.0.0.1:8317`) and supply `CODEX_SENTINEL_MANAGEMENT_KEY` in the CPA process environment. Check that `state.can_patch=true`. Checks and alerts work without these variables. Review each account after a batch operation. Re-enable credentials in CPA itself.

For [API clients](docs/ui-api.md), omitting `ids` from a manual `run` selects all eligible enabled accounts. Explicit `[]` and `null` are rejected. `disable` always requires a nonempty list of account IDs.

## Manual Q&A

Under Check, select Q&A, enter a prompt (up to 2000 characters) and match the trimmed answer by literal substring, exact text or Go RE2 pattern (up to 256 characters), optionally ignoring case. For “Reply only with OK”, try `^OK[.!]?$`. Empty, incomplete, misrouted or oversized (>16 KiB) answers are unscored. Each account uses one request under the normal budget and concurrency limits. Q&A cannot be scheduled, made the default or retried as a job. It leaves inspection verdicts, periodic counts, alerts and fingerprint trends unchanged.

Named presets are stored in plain text in this browser. Saving validates the rule without a model call. The prompt goes upstream. In history, View Q&A shows the prompt, rule, verified answer and first match in context. Failed or cancelled checks retain no answer. History and backups may contain plain text. Avoid sensitive input.

## Build and release

Use Linux, Go 1.26.6+, Node.js 22+, pnpm, make and cgo. Packaging uses Zig 0.14.1 for cross-compilation and Python 3 for the packaging script.

```sh
make tools
export PATH="$HOME/.local/bin:$PATH"
make web-install && make web
go test ./... && go test -race ./... && go vet ./...
make dist VERSION=0.6.4
(cd dist && sha256sum -c checksums.txt)
```

The release tag is `0.6.4` without a `v` prefix. Release assets include Linux amd64 and arm64 ZIPs plus `checksums.txt`. Publishing does not automatically submit the plugin to the store.

[Architecture](docs/architecture.md) · [ABI](docs/abi.md) · [Compatibility](docs/compatibility.md) · [Third-party notices](docs/third-party.md)
