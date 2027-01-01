# Management API · 0.6.0

Send JSON to `POST /v8/management/plugin-routes/cpa-codex-sentinel/sentinel/api` with CPA management authentication and `X-CPA-Plugin-Generation` from the current plugin list. See [ABI and instance headers](abi.md). The plugin accepts requests up to 1 MiB. Command errors return HTTP 400 with `{error:string}`. Successful commands without a specific payload return `{ok:true}`. The shapes below use string IDs, snake_case keys and Unix seconds unless otherwise noted. Treat null arrays in responses as empty.

## State and progress

`{op:'state'}` returns the following fields.

```text
{
  accounts:Account[], config:Config, plans:Plan[], jobs:Job[],
  version:string, models:string[], updating:boolean, requests_today:number,
  can_patch:boolean, audit:Audit[], updates:Audit[], notifications:Audit[]
}
Account = {id,name,subscription,disabled,cooling,last_result}
Audit = {time,account,event,detail}
Job = {id,source,mode,status,total,done,started,finished,plan_id,failed,skipped,progress?}
```

- `version` and `models` refer to the fingerprint reference bank. `requests_today` counts plugin calls for the current UTC day. Each audit list holds up to 100 entries.
- `accounts[].name` is masked. `accounts[].last_result` is the latest inspection verdict, initially empty. Manual Q&A, cancellations and checks skipped before a call for lack of budget leave it unchanged.
- Only complete, error-free `model_mismatch`, `family_mismatch` and `audio_mismatch` verdicts count as clear anomalies. `audio_unsupported` is a separate capability notice. Version drift, routing failures, inconclusive results and request errors do not trigger anomaly alerts or the plan's `retest` interval.
- `can_patch` must be true for manual disabling. It reports local management configuration, without verifying connectivity or the key.
- `{op:'jobs'}` returns `{jobs:Job[],requests_today,concurrency}`. Both responses include the latest 30 jobs plus active jobs and the last finished batch. Job status is `running`, `completed`, `partial`, `skipped`, `cancelled`, `interrupted` or `failed`.
- Active jobs and the last finished batch can include `progress[]` with masked account details, stage, start time and elapsed time in milliseconds, audio status, sample metrics and rankings. Stages include `queued`, `waiting_budget`, `audio`, `fingerprint`, `question`, `scoring`, `done` and `cancelled`. Only persisted results have `result_id`. Counts are provisional and may exceed the target. `progress_ms` tracks the last payload. Polling omits prompts and answers.

## Manual checks

`{op:'run',ids?:string[],test:Test}` starts a job and returns `{id:string}`. Use account IDs from `state`. For example, replace `account-id` with one chosen ID.

```json
{
  "op": "run",
  "ids": ["account-id"],
  "test": {"mode":"adaptive","model":"gpt-6.3-astra","audio_model":"gpt-6.3-astra","audio_count":1,"rounds":1}
}
```

**Omitting `ids` selects all eligible enabled accounts.** Explicit `ids:[]` and `ids:null` are rejected. A selection with no eligible accounts never expands to the roster. Disabled accounts are skipped in manual jobs, plans and retries. `skip_cooling=true` also filters cooling accounts.

- `Test` uses `standard`, `adaptive`, `full`, `audio_only` or `fingerprint_only`. Send both model names, `audio_count` (1–10) and `rounds` (1–12). `model` is the fingerprint target. Each round needs three valid answers. One extra call per account can replace an invalid sample if the budget allows.
- `{op:'cancel',id:jobID}` requests cancellation. `{op:'retry',id:jobID}` returns the new job ID for unfinished or failed accounts still eligible. Retries that reached fingerprinting repeat that stage unless audio itself failed.
- For manual Q&A, send `test:{mode:'question',model:string}` and a top-level `question:{name,prompt,match,pattern,ignore_case}`. `match` is `contains`, `exact` or `regex` (Go RE2). `{op:'validate_question',question:...}` validates without calling a model. Q&A supports neither plans nor retries. `rule_match` and `rule_miss` are saved in history and do not affect alerts, screening counts or trends.

## Manual disabling

`{op:'disable',ids:string[]}` uses the **same plugin endpoint** and returns `{disabled:string[],failed:string[]}`. Require `state.can_patch=true` and send a nonempty list of explicit IDs. Omitted and empty lists are invalid. Missing local management configuration returns `management_not_configured`. Detection and alerts never initiate this operation.

```json
{"op":"disable","ids":["account-a","account-b"]}
```

A batch can partially succeed even with HTTP 200.

```json
{"disabled":["account-a"],"failed":["account-b"]}
```

The plugin deduplicates IDs and checks identity before asking CPA to disable each credential. Only confirmed changes go in `disabled`. Unknown or already disabled IDs, changed credentials and unconfirmed writes go in `failed`. Refresh `state` and check CPA before retrying a failed ID. Re-enable credentials in CPA.

## Plans

`{op:'plan',plan:Plan}` saves the complete plan and returns `{id:string}`. Omit `id` to create a new one. `{op:'start_plan',id:planID}` returns a job ID. `{op:'delete_plan',id:planID}` deletes a plan.

```text
Plan = {id?,name,enabled,check_new_accounts,test:Test,include:string[],exclude:string[],
        subscription,interval:120,retest:60,daily:'',zone:'UTC',jitter:10,missed:'skip'|'once',
        next?,last_success?,retired?}
```

- Plans target enabled accounts only. Omit `scope`. Empty `include` selects all, `exclude` takes precedence and a nonempty `subscription` requires an exact match. With `check_new_accounts=true`, saving marks current matching accounts as seen. Newly discovered matching accounts get a background check while the plan is enabled.
- `interval` and `retest` are minutes. Only an account with a clear anomaly uses `retest`. Otherwise `daily` (`HH:MM` in the IANA `zone`) replaces the regular interval when set. `jitter` sets the maximum random delay as a percentage of the wait (0–50%). The backend manages `next`, `last_success` and `retired`.
- Legacy disabled-only plans return `plans[].retired=true`, `enabled=false` and `next=0`. They cannot run, be edited or be re-enabled. Delete the retired plan and create a new one with a new ID if needed.

## Configuration

`{op:'config',config:Config}` saves the entire configuration. Start from `state.config` to preserve existing values. Fresh installations use these defaults.

```json
{
  "test": {"mode":"adaptive","model":"gpt-6.3-astra","audio_model":"gpt-6.3-astra","audio_count":1,"rounds":1},
  "concurrency":4, "budget":0, "timeout":120, "period":12, "skip_cooling":false,
  "on_start":false, "retention":90, "action":"record", "threshold":0.8, "min_samples":3,
  "audio_models":["gpt-6.3-astra"], "aliases":{}, "webhook":false, "bark":false,
  "telegram":false, "cooldown":60, "online":false
}
```

- `action` accepts `record` and `alert`. Migration converts stored `auto` to `alert`. The global fields `policy_model`, `exclude` and `allow_manual` were removed. The plan's own `exclude` list still filters targets.
- `budget` is the daily UTC request limit (0 unlimited). `timeout` is in seconds and `retention` in days. `period` counts successful audio screens independently of schedule timing. Adaptive mode adds fingerprints on the Nth pass (0 disables periodic checks). Changing the audio model starts the count over.
- `threshold` is the minimum leading relative probability and `min_samples` is the minimum valid fingerprint sample count across complete rounds. `audio_models` lists audio-capable targets and `aliases` maps model names to bank IDs.
- `{op:'concurrency',limit:4}` sets the global account limit (1–32) and returns `{concurrency:number}`. It fails with `already_running` while a job is active.
- `{op:'notify',channel:'webhook'|'bark'|'telegram'}` sends a test message. `cooldown` is in minutes. See [notifications](notifications.md) for channel secrets and delivery behavior.
- `{op:'update'}` requests a reference bank check. `{op:'licenses'}` returns `{text:string}` with embedded notices.

## History and evidence

- `{op:'history',from,to,account,job,offset:0,limit:100}` takes optional filters and returns `{rows:Result[],total:number}` newest first, up to 500 rows per page.
- `{op:'trend',from,to,account,job}` takes optional filters and returns hourly `{rows:[{time,total,bad,matched}]}` excluding Q&A. `bad` counts the three anomaly verdicts. `matched` counts fingerprint matches.
- `{op:'detail',id:resultID}` returns `{result:Result,previous:Result|null,samples:Sample[],candidates:[{model,score,probability}],config:Config,test:Test,question?}`. Only Q&A details expose the original `question` and verified `samples[].answer` for this mode. `match_range` gives the first match as zero-based, half-open Unicode code point offsets in the untrimmed answer. Equal offsets indicate a zero-width match. Records before 0.5.1 have no question snapshot.
- `{op:'clear',from,to}` requires both timestamps and clears results in that range for jobs no longer running.

```text
Result = {id,job,source,account,name,time,mode,preset?,model,actual,audio,verdict,reason,error,
          version,valid,top,probability,tokens,requests,ttfb,elapsed,threshold,screened?,partial?,
          planned_rounds?,rounds?}
Round = {round,valid,top?,probability?,error?}
Sample = {kind,model,actual,language,challenge,answer,outcome,ttfb,elapsed,tokens,error,round?,
          slot?,attempt?,expected_count?,numbers?,received_bytes?,progress_ms?,last_event?,
          stream_error?,match_range?}
```

For audio, `samples[].challenge` is a four-digit string (preserve leading zeros). `answer` stores only the normalized digits, `NO_AUDIO` or an empty string. Sample outcomes `correct` (exact) and `near` (one position off) pass. `partial` (two or more positions off) and `unheard` count against the screen. `unknown` counts toward the total but neither side. A strict majority determines the aggregate `audio` result; no majority gives `unknown`. Explicit `unsupported` stops sampling. Historical tone sequences remain unchanged.

`actual` is reported by the upstream. `screened` indicates audio success without a fingerprint. `partial` marks incomplete evidence. `top` is the leading candidate from the least confident scored round. `ttfb` and `elapsed` use milliseconds. Fingerprinting can stop with `fingerprint_stalled` after 30 seconds without a first number or 15 seconds without growth. After reaching the target, a missing terminal event after 30 seconds can yield a ranked sample with `stream_error=fingerprint_overrun`. See [configuration](configuration.md) for evidence limits.
