# Host integration smoke test

`scripts/host-smoke.py` boots a real CLIProxyAPI host binary against an isolated
temporary configuration and drives the `cpa-codex-sentinel` native plugin end to
end. It uses synthetic credentials and a local mock upstream only: no live
account is contacted and no request leaves `127.0.0.1`.

```sh
python3 scripts/host-smoke.py /tmp/research/cpa dist/cpa-codex-sentinel.so
```

Requirements: Python 3 (standard library only) and the `openssl` CLI. The plugin
id defaults to the shared-library file name; override with `--plugin-id` or
`CPA_SENTINEL_PLUGIN_ID`. Exit code `0` means every required check passed, `1`
means at least one failure (the workspace is kept for inspection), `2` means a
missing input file. `--keep` keeps the workspace on success, and
`CPA_SMOKE_TRACE=1` prints a Python traceback for unexpected exceptions.

To reproduce the scheduler check from an official CPA checkout, run:

```sh
(cd "$CPA_SRC/examples/plugin/scheduler/go" && go build -buildmode=c-shared -o /tmp/sentinel-test-scheduler.so .)
SENTINEL_TEST_SCHEDULER=/tmp/sentinel-test-scheduler.so python3 scripts/host-smoke.py "$CPA_BIN" dist/cpa-codex-sentinel.so
```

The test also saves an enabled schedule and restarts CPA. No UI call launches the new run. A local mock verifies the exact file and the test checks that exactly one scheduled result was persisted.

## Optional CPAMC browser regression

Build an unmodified CPAMC checkout at 98adea3 with Bun. Install playwright-core in a separate test directory and supply a compatible Chromium. The following uses a disposable test host with the plugin loaded, no live credentials and an isolated browser context. The official management.html is fulfilled locally by the test; every plugin resource and management request goes to the actual running host. The script does not issue model requests.

```sh
(cd "$CPAMC_SRC" && bun install --frozen-lockfile && bun run build)
npm install --prefix /tmp/sentinel-ui-check playwright-core
# Export SENTINEL_TEST_KEY and CHROME_BIN in the isolated test environment.
NODE_PATH=/tmp/sentinel-ui-check/node_modules node scripts/ui-smoke.cjs "$CPAMC_SRC/dist/index.html" http://127.0.0.1:8317 /tmp/sentinel-screenshots
```

The browser logs in through CPAMC's normal form, clicks the plugin menu, checks tab order, switches all three parent themes, reads the embedded licenses, switches to English and checks the five pages at a 390 px mobile viewport.

## Isolation

Everything lives in one `tempfile.mkdtemp("cpa-sentinel-smoke-")` workspace:

| Path | Purpose |
| --- | --- |
| `config.yaml` | v8 config: `server.host=127.0.0.1`, random free port, random management key, `plugins.enabled=true`, `plugins.dir`, `plugins.configs.cpa-codex-sentinel.enabled=true`, `oauth.auth-dir`, `routing.retry.request-retry=0` |
| `auths/` | four synthetic codex OAuth auth files, one with no `priority`, one with explicit `priority: 0` |
| `plugins/cpa-codex-sentinel.so` | copy of the plugin under test (the host computes `artifact_sha256` from it) |
| `sentinel-state/` | `CODEX_SENTINEL_DIR` |
| `host.log` | host stdout/stderr |
| `mock-cert.pem`, `mock-key.pem` | throwaway certificate for `chatgpt.com`, trusted only by the host child via `SSL_CERT_FILE` |

Host child environment adds `CODEX_SENTINEL_DIR`,
`CODEX_SENTINEL_MANAGEMENT_URL=http://127.0.0.1:<port>`,
`CODEX_SENTINEL_MANAGEMENT_KEY`, `CODEX_SENTINEL_WEBHOOK`, `SSL_CERT_FILE`, and
`HTTP_PROXY`/`HTTPS_PROXY` pointing at the local mock with
`NO_PROXY=127.0.0.1,localhost`. The host is started with `-local-model` so no
model catalog is fetched.

## Mock upstream

File-backed codex credentials cannot be redirected with a `base_url` field: the
host's `CodexExecutor` resolves the upstream only from `Attributes["base_url"]`,
and file auths never set that attribute (verified against the host binary).
The fixture therefore sets each auth file's official `proxy_url` to the local
mock. The mock accepts `CONNECT chatgpt.com:443`, terminates TLS with the
throwaway certificate, and serves the Codex Responses SSE stream locally; every
other CONNECT target is recorded and answered with `502` without dialling out,
which captures accidental traffic (for example the host's own
`antigravity-hub-auto-updater...` and `registry.npmjs.org` version checks) and
keeps it local.

The mock decodes the `input_audio.audio_url` WAV from each probe, recovers the
L/S beep sequence, and answers it, so a healthy account produces
`audio=correct` / `verdict=matched`. The `none` fixture answers `NO_AUDIO`, so
it produces `audio=unheard` / `verdict=audio_mismatch` and drives the anomaly,
notification, and auto-adjust paths. Mock requests are attributed by the
`Authorization` token (`tok-sentinel-*`), and `POST /webhook` records notification
callbacks.

## Fixture accounts

| File | Host `priority` | Plugin `priority` | `priority_present` | Mock answer |
| --- | --- | --- | --- | --- |
| `codex-high.json` | `7` | `7` | `true` | correct sequence |
| `codex-low.json` | `-5` | `-5` | `true` | correct sequence |
| `codex-zero.json` | `0` | `0` | `true` | correct sequence |
| `codex-none.json` | absent | `0` | `false` | `NO_AUDIO` |

## Checks

1. **Registration** – plugin registered/enabled/not fused, `artifact_sha256`
   matches the copied library, `runtime_generation` is positive, menu resource
   `/v0/resource/plugins/<id>/index.html` is listed and reachable without a
   management key, and `management_routes` contains `POST /v0/management/sentinel/api`.
2. **Authenticated command access** – management and plugin routes reject
   missing/wrong keys (`401`), `X-Management-Key` is accepted, the v8 route
   requires `X-CPA-Plugin-Generation` (`400 missing_plugin_generation`), rejects a
   wrong optional `X-CPA-Plugin-SHA256` (`409 plugin_artifact_mismatch`), and
   accepts a request without the SHA header.
3. **Priority fields** – host `/v8/management/credentials` keeps explicit `7`,
   `-5`, `0` and omits the absent key (not `null`, not `0`). Plugin `state`
   accounts use opaque sha256 ids (recomputed by the script from
   `host.auth.list`/`host.auth.get` values) and masked names (`xx*** · <id[:6]>`),
   report `priority`/`priority_present`, and keep ownership `original=null` /
   `present=false` while `route=unmanaged`.
4. **Config** – `{op:'config'}` accepts a complete config (`action=alert`,
   `audio_models=[gpt-6.3-astra]`, `policy_model`, manual/audio flags, webhook
   channel, `bad_count=1`, `gap=0`) and `state` reflects it.
5. **Pinned audio run** – `{op:'run', ids:[low], test:{mode:'audio_only',...}}`
   completes, the mock is hit by the `codex-low.json` credential only (the high
   priority credential is untouched), the probe carries `input_audio.audio_url`,
   the result is `matched`/`correct` with `priority_before=priority_after=-5`, and
   only `chatgpt.com` is connected through the local mock.
6. **Absent priority probe** – the `none` credential returns `audio_mismatch` /
   `unheard` and reports `priority_before=priority_after=0`.
7. **Background callbacks** – an applied bad run reaches `health=degraded` and the
   outbox delivers `confirmed_anomaly` to the mock webhook; `state.notifications`
   records it; `{op:'notify',channel:'webhook'}` posts the immediate `test`
   sample with the opaque test account hash.
8. **Auto adjustment and restore** – with `action=auto` the plugin PATCHes
   `priority=-100` into the host and the auth file; every other auth-file field
   (`access_token`, `refresh_token`, `id_token`, `email`, `plan_type`,
   `account_id`, `expired`, `proxy_url`, `type`, `disabled`) stays unchanged; the
   account becomes `route=demoted`, `original=null`, `present=false`,
   `priority_present=true`, and a `demoted` webhook is delivered. `{op:'restore'}`
   clears the priority again (host omits it, the file holds `priority: null`),
   leaves every other field unchanged, and reports `priority=0`,
   `priority_present=false`, `route=restored`.
9. **Cancel** – with a slow mock, `{op:'cancel'}` accepts the running job, the
   job reaches `cancelled`, and an unknown job id is rejected. If the job
   finishes before cancellation lands the check is reported as a warning.
10. **Reload** – restarting the host re-registers the plugin with a new
    `runtime_generation`; accounts, saved config, result history, and the
    notification audit survive in `CODEX_SENTINEL_DIR`.
11. **Traffic audit** – every served upstream request carries a fixture token
    and a mock host; non-mock CONNECT targets are listed (host background version
    checks only) and were refused locally, never forwarded.

## Host contract findings

- The v8 plugin endpoint is `POST /v8/management/plugin-routes/<id>/sentinel/api`; it
  requires `X-CPA-Plugin-Generation` from `GET /v8/management/plugins` and accepts
  `X-CPA-Plugin-SHA256` (`artifact_sha256`). `/v8/management/plugins/<id>/api` is
  a 404, and `POST /v0/management/sentinel/api` is the deprecated v0 mirror.
- `GET /v8/management/credentials` reports `priority` as an integer and omits the
  key when absent; an explicit `priority: 0` is kept. `host.auth.list` returns
  `priority` as a plain `int` with `omitempty`, so a plugin callback sees `0` for
  both absent and explicit zero; only the raw `host.auth.get` JSON distinguishes
  them (`priority_present`). `original`/`present` are ownership fields and stay
  `null`/`false` until a demotion.
- Host codex execution pins each attempt to `auth_id` and validates runtime
  accounting (`auth.Success` must increase); the mock SSE response increments it.
- Set `SENTINEL_TEST_SCHEDULER=/absolute/path/to/scheduler.so` to load the official example Scheduler configured to prefer the high-priority credential. The test requires that plugin to be registered and keeps session affinity on.

## Limits

- Cancel depends on the mock's per-request delay; a very fast plugin run can
  finish first, which is reported as a warning rather than a failure.
- The real-host run exercises optional co-loading of the official Scheduler, not any third-party quota plugin. Ratio limits, plan overlap and mass-anomaly protection are covered by Go tests.
- Cleartext `CODEX_SENTINEL_WEBHOOK` traffic is local; Bark and Telegram channels
  are not exercised because they resolve public endpoints.
