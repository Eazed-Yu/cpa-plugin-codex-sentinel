# Codex Sentinel

[简体中文](README.md) · [MIT](LICENSE) · [Limitations](docs/limitations.md) · [Host test](docs/host-test.md)

A native Linux c-shared plugin for CLIProxyAPI **v8.1.40**. It adds **Codex 智能巡检** to the official management center. The embedded page supports English and Chinese. Inspect Codex files individually or in batches, schedule checks, compare historical model evidence, send alerts, and optionally lower and restore native credential priority. No external worker, JS runtime, Python service or database server is required.

### Install

[Latest release and checksums](https://github.com/Eazed-Yu/cpa-plugin-codex-sentinel/releases/latest) · [Build status](https://github.com/Eazed-Yu/cpa-plugin-codex-sentinel/actions)

Verify the platform ZIP against checksums.txt. Extract `cpa-codex-sentinel.so` to a trusted plugin directory. Merge this into CPA's v8 config; keep your management credentials, existing plugins and routing untouched.

```yaml
config-version: 8
plugins:
  enabled: true
  dir: /opt/cliproxy/plugins
  configs:
    cpa-codex-sentinel:
      enabled: true
```

Set `CODEX_SENTINEL_DIR=/var/lib/codex-sentinel` in the CPA process environment and give the service user read/write access to this private directory. Restart CPA and open the menu. For Docker, mount the plugin directory read-only and a separate writable volume at the data directory. Use a single instance per database. See [deployment](docs/deployment.md).

Use same-origin CPAMC. If CPAMC has not remembered the management key, enter it in the iframe for this session. Management requests require host authentication and v8 instance identity headers. The public page is static and contains no credentials.

### Disabled accounts

Disabled files rest by default: no Sentinel probes, including retries. This does not disable the host's OAuth refresh. Choose manual or manual + scheduled isolation in Settings, then explicitly enroll each disabled file on the inspection page. Existing plans select enabled accounts only. Re-enroll after file changes. Stopping observation cancels in-flight checks but cannot retract requests already sent.

Isolated probes use the host HTTP transport and the file's current Codex access token, not the business scheduler. They spend real quota and cannot vote, change priority or enable an account. With alerts configured, three consecutive fingerprint matches in the same plan prompt human review.

### Safe rollout

Start with one account and **Record only**. No schedules, notifications, network bank updates or automatic writes are enabled by default. Checks spend real quota. Review the target model and **Model supports audio** in Settings. **Common situations** fills in suggested combinations; nothing applies until you save. New installations check up to four accounts concurrently. The inspection page shows the per-account queue, audio result, live fingerprint counts and scores. Open completed results while the remaining accounts run. Only verified complete responses are scored.

**Manual Q&A**: under Check, select Q&A, enter a prompt (up to 2000 characters) and match the trimmed answer by literal substring, exact text or Go RE2 pattern (up to 256 characters), optionally ignoring case. For “Reply only with OK”, try `^OK[.!]?$`. Empty, incomplete, misrouted or oversized (>16 KiB) responses are not scored. Save named presets as plain text in this browser only. Saving validates the rule without calling a model. Since 0.5.1, View Q&A shows the original question and rule, the verified answer even on a miss, and the first match highlighted in context. These are retained as plain text with history and may appear in backups. Failed or cancelled checks retain no answer. Earlier records cannot be backfilled. Do not use sensitive data. Each run uses one request per account under the normal budget and isolation rules. No schedules, default mode, job retries, health, priority, notification streak or fingerprint trend updates.

When creating a plan, you can enable **Check new accounts**. Existing accounts in the plan scope are marked as seen when saved, and a newly discovered matching account starts one check in the background.

 Smart starts with audio and adds one group of three when needed. Full uses audio and three groups of three. One invalid answer per account can be replaced if the daily budget allows it. Completed groups remain visible after interruption. Partial evidence cannot change priority. Existing plans keep their configured group count. Adaptive mode starts with audio, falls back to fingerprints for unsupported or anomalous audio and rechecks periodically. The distribution is **relative to the reference bank, not a probability of identity or degradation**. Invalid samples, ambiguous routing, cancellation and quota errors never confirm a demotion.

Automatic adjustment requires an explicit policy, a matching policy model and confirmation thresholds. Also set `CODEX_SENTINEL_MANAGEMENT_URL=http://127.0.0.1:8317` (the actual loopback CPA origin without an API suffix) and `CODEX_SENTINEL_MANAGEMENT_KEY`. The authenticated v8 fields API patches priority only. No full credential writes, scheduler registration, disabled writes or changes to business affinity. A missing original priority may be restored as JSON null, which has the same runtime default on the tested host. The host does not support compare-and-swap; avoid concurrent edits. Run **Restore all priorities** and review conflicts before uninstalling. Remove the configuration and shared object after stopping CPA. Retain the database until recovery is verified.

Notification channels use environment secrets, documented in [notifications](docs/notifications.md). [Configuration](docs/configuration.md) · [API](docs/ui-api.md) · [ABI](docs/abi.md) · [Third-party notices](docs/third-party.md).

### Build and test

Linux, Go 1.26.6+, Node.js 22+ & pnpm (when modifying the `web/` frontend), cgo, make, Python 3 for packaging/host tests, openssl for local TLS fixtures. The official host requires Go 1.26.10; use GOTOOLCHAIN=auto.

```sh
make tools
make web-install && make web
export PATH="$HOME/.local/bin:$PATH"
go test ./...
go test -race ./...
go vet ./...
make dist VERSION=0.5.2
(cd dist && sha256sum -c checksums.txt)
python3 scripts/host-smoke.py /path/to/CLIProxyAPI dist/cpa-codex-sentinel.so
```

The release workflow builds Linux amd64 and arm64 glibc archives. Tagged releases use the official store layout. The repository does not include a preconfigured GitHub owner or auto-enroll in the plugin store.
