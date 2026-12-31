import { cn } from "cn"
import {
  ActivityIcon,
  CheckIcon,
  ExternalLinkIcon,
  FingerprintIcon,
  RotateCcwIcon,
  SquareIcon,
  Volume2Icon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { Progress } from "@/components/ui/progress"
import { Separator } from "@/components/ui/separator"
import { AccountName, DisableButton } from "@/components/sentinel/AccountActions"
import { ActionHoverCard } from "@/components/sentinel/ActionHoverCard"
import { CollapsibleCard } from "@/components/sentinel/CollapsibleCard"
import { TipWrapper } from "@/components/sentinel/HelpTip"
import { LangTag } from "@/components/sentinel/LangTag"
import {
  ConfidenceBar,
  EnumBadge,
  ResultBadge,
  ToneBadge,
} from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import {
  arr,
  clampInt,
  fmtCount,
  fmtShortTime,
  isMismatch,
  isScreened,
  msLabel,
  num,
} from "@/lib/format"
import { checkError, fmtMsg, labelOf } from "@/lib/i18n"
import type { AccountProgress, BadgeTone, Job, Sample } from "@/types/api"

function isActiveAccount(p: AccountProgress): boolean {
  return ["audio", "fingerprint", "scoring", "question"].includes(p.stage)
}

function LiveSlotTile({
  sample,
  slot,
  ended,
}: {
  sample: Sample | null
  slot: number
  ended: boolean
}) {
  const { lang, msg } = useSentinel()
  const s = sample || ({} as Sample)
  const active = s.outcome === "running"
  const pct =
    s.expected_count && s.expected_count > 0
      ? clampInt((100 * num(s.numbers)) / s.expected_count, 0, 100, 0)
      : 0

  let tone: BadgeTone = "neutral"
  let label = ended ? msg.labels.flags.notRun : msg.labels.flags.pending
  if (sample) {
    if (s.error || s.outcome === "error") {
      tone = "danger"
      label = msg.labels.flags.failed
    } else if (s.outcome === "accepted") {
      tone = "success"
      label = msg.labels.flags.valid
    } else if (s.outcome === "invalid") {
      tone = "warning"
      label = msg.labels.flags.invalid
    } else {
      tone = "info"
      label =
        num(s.ttfb) > 0 || num(s.received_bytes) > 0
          ? msg.labels.flags.receiving
          : msg.labels.flags.waiting
    }
  }

  const indicatorClass =
    tone === "success"
      ? "[&>[data-slot=progress-indicator]]:bg-viz-success"
      : tone === "danger"
        ? "[&>[data-slot=progress-indicator]]:bg-viz-failure"
        : tone === "warning"
          ? "[&>[data-slot=progress-indicator]]:bg-warning"
          : undefined

  const stallMs =
    active && num(s.progress_ms) > 0 ? num(s.elapsed) - num(s.progress_ms) : 0
  const errMsg = s.error || s.stream_error ? checkError(lang, s.error || s.stream_error) : ""

  const tile = (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1.5 rounded-lg border p-2 text-[11px] transition-colors",
        tone === "info"
          ? "border-info-border bg-card"
          : tone === "danger"
            ? "border-danger-border bg-danger-soft/40"
            : "border-border bg-surface-subtle",
        sample && "cursor-help"
      )}
    >
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1">
          <span className="font-mono font-semibold text-muted-foreground">
            {fmtMsg(msg.jobs.sampleSlot, { slot })}
          </span>
          {s.language && <LangTag code={s.language} />}
          {num(s.attempt) > 1 && (
            <Badge variant="warning" className="h-4 px-1 text-[9.5px]">
              {msg.labels.flags.replacement}
            </Badge>
          )}
        </div>
        {num(s.elapsed) > 0 && (
          <span className="font-mono text-[10.5px] text-muted-foreground">
            {msLabel(s.elapsed)}
          </span>
        )}
      </div>

      <Progress value={pct} className={cn("h-1", indicatorClass)} />

      <div className="flex items-center justify-between gap-1">
        <ToneBadge text={label} tone={tone} dot className="h-4 px-1.5 text-[10px]" />
        <span className="font-mono text-[10.5px] text-muted-foreground">
          {s.expected_count ? `${num(s.numbers)}/${s.expected_count}` : ""}
          {!s.expected_count && num(s.ttfb) > 0 ? msLabel(s.ttfb) : ""}
        </span>
      </div>
    </div>
  )

  if (!sample) return tile

  return (
    <HoverCard openDelay={150} closeDelay={80}>
      <HoverCardTrigger asChild>{tile}</HoverCardTrigger>
      <HoverCardContent side="top" className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold">
            <span>{fmtMsg(msg.jobs.sampleSlot, { slot })}</span>
            {s.language && <LangTag code={s.language} />}
          </div>
          <ToneBadge text={label} tone={tone} dot />
        </div>
        <dl className="grid gap-1 border-t border-border pt-1.5 font-mono text-[11px]">
          {Boolean(s.expected_count) && (
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">{msg.detail.numbers.split(" ")[0]}</dt>
              <dd>
                {num(s.numbers)}/{s.expected_count}
              </dd>
            </div>
          )}
          {num(s.ttfb) > 0 && (
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">{msg.detail.ttfb}</dt>
              <dd>{msLabel(s.ttfb)}</dd>
            </div>
          )}
          {num(s.elapsed) > 0 && (
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">{msg.detail.elapsed}</dt>
              <dd>{msLabel(s.elapsed)}</dd>
            </div>
          )}
          {num(s.received_bytes) > 0 && (
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Bytes</dt>
              <dd>{fmtCount(lang, s.received_bytes)} B</dd>
            </div>
          )}
          {stallMs >= 5000 && (
            <div className="flex justify-between gap-2 text-warning-foreground">
              <dt>{msg.jobs.stalled.split(" ")[0]}</dt>
              <dd>{msLabel(stallMs)}</dd>
            </div>
          )}
        </dl>
        {errMsg && (
          <p className="border-t border-border pt-1.5 text-[11px] text-danger-foreground">
            {errMsg}
          </p>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}

function StagePills({ p, showPrints }: { p: AccountProgress; showPrints: boolean }) {
  const { lang, msg } = useSentinel()
  const samples = arr(p.samples)
  if (p.mode === "question") {
    return <Badge variant="neutral">{p.preset || msg.labels.mode.question}</Badge>
  }
  const audioSamples = samples.filter((s) => s.kind === "audio")
  const hasAudio =
    p.mode !== "fingerprint_only" && (p.stage === "audio" || Boolean(p.audio) || audioSamples.length > 0)

  const audioDone = Boolean(p.audio) && p.stage !== "audio"
  const audioActive = p.stage === "audio"
  const fpDone = p.stage === "done" && showPrints
  const fpActive = p.stage === "fingerprint" || p.stage === "scoring"

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {hasAudio ? (
        <Badge
          variant={
            audioActive
              ? "info"
              : audioDone
                ? p.audio === "correct"
                  ? "success"
                  : p.audio === "unsupported"
                    ? "neutral"
                    : "warning"
                : "neutral"
          }
          className="h-5 gap-1 text-[10.5px]"
        >
          {audioDone ? (
            <CheckIcon className="size-2.5" />
          ) : (
            <Volume2Icon className="size-2.5" />
          )}
          <span>
            {audioDone
              ? labelOf(lang, "audio", p.audio)
              : msg.jobs.stage.audio}
          </span>
        </Badge>
      ) : (
        <Badge variant="neutral" className="h-5 text-[10.5px]">
          {msg.jobs.fpOnly}
        </Badge>
      )}

      {showPrints && (
        <Badge
          variant={fpActive ? "info" : fpDone ? "success" : "neutral"}
          className="h-5 gap-1 font-mono text-[10.5px]"
        >
          <FingerprintIcon className="size-2.5" />
          <span>
            {num(p.valid)}/{3 * Math.max(1, num(p.planned_rounds))}
          </span>
        </Badge>
      )}

      {!showPrints && isScreened(p) && (
        <Badge variant="info" className="h-5 text-[10.5px]">
          {msg.jobs.screenPassed}
        </Badge>
      )}

      {p.stage === "done" && p.top && (
        <div className="inline-flex items-center gap-1.5">
          <Badge variant="outline" className="h-5 font-mono text-[10.5px]">
            {p.top}
          </Badge>
          <ConfidenceBar probability={p.probability} />
        </div>
      )}
    </div>
  )
}

function LiveAccountCard({ p }: { p: AccountProgress }) {
  const { lang, msg, openDetail } = useSentinel()
  const samples = arr(p.samples)
  const prints = samples.filter((s) => s.kind === "fingerprint")
  const rounds = arr(p.rounds)
  const showPrints =
    prints.length > 0 || rounds.length > 0 || ["fingerprint", "scoring"].includes(p.stage)

  const stageMap = msg.jobs.stage as Record<string, string>
  const roundCount = Math.max(rounds.length, ...prints.map((s) => num(s.round)), 1)
  const ended = p.stage === "done" || p.stage === "cancelled"
  const canOpenDetail = Boolean(p.result_id && ended)

  return (
    <article
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-xl border p-3 text-xs transition-colors",
        isActiveAccount(p)
          ? "border-info-border bg-info-soft/50"
          : "border-border bg-card"
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 truncate">
          <AccountName id={p.account} name={p.name} />
        </div>
        {p.stage === "done" ? (
          <ResultBadge
            result={p}
            onClick={canOpenDetail ? () => openDetail(p.result_id!) : undefined}
          />
        ) : (
          <ToneBadge
            text={stageMap[p.stage] || p.stage}
            tone={isActiveAccount(p) ? "info" : "neutral"}
            dot
          />
        )}

        {num(p.elapsed) > 0 && (
          <span className="font-mono text-[11px] text-muted-foreground">
            {msLabel(p.elapsed)}
          </span>
        )}

        {p.stage === "done" && !p.partial && !p.error && isMismatch(p.verdict) && (
          <DisableButton id={p.account} />
        )}
        {canOpenDetail && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => openDetail(p.result_id!)}
          >
            {msg.app.actions.details}
          </Button>
        )}
      </div>

      <StagePills p={p} showPrints={showPrints} />

      {showPrints &&
        Array.from({ length: roundCount }, (_, idx) => {
          const n = idx + 1
          const group = rounds.find((g) => g.round === n)
          const batch = prints.filter((s) => s.round === n)
          const valid = batch.filter((s) => s.outcome === "accepted").length

          return (
            <div key={n} className="flex flex-col gap-1.5 pt-0.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-muted-foreground">
                  {fmtMsg(msg.jobs.roundTitle, {
                    n,
                    total: Math.max(roundCount, num(p.planned_rounds)),
                  })}
                </span>
                {group?.top ? (
                  <div className="inline-flex items-center gap-1.5">
                    <span className="font-mono font-medium">{group.top}</span>
                    <ConfidenceBar probability={group.probability} />
                  </div>
                ) : group?.error ? (
                  <ToneBadge
                    text={checkError(lang, group.error)}
                    tone="warning"
                    className="h-4 text-[10px]"
                  />
                ) : (
                  <span className="font-mono text-muted-foreground">
                    {fmtMsg(msg.jobs.validProgress, { valid })}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                {[1, 2, 3].flatMap((slot) => {
                  const attempts = batch.filter((s) => s.slot === slot)
                  if (!attempts.length) {
                    return [
                      <LiveSlotTile
                        key={`${slot}-empty`}
                        sample={null}
                        slot={slot}
                        ended={ended}
                      />,
                    ]
                  }
                  return attempts.map((sample, attemptIdx) => (
                    <LiveSlotTile
                      key={`${slot}-${attemptIdx}`}
                      sample={sample}
                      slot={slot}
                      ended={ended}
                    />
                  ))
                })}
              </div>
            </div>
          )
        })}

      {p.error && (
        <ToneBadge
          text={checkError(lang, p.error)}
          tone="danger"
          dot
          className="w-fit"
        />
      )}
    </article>
  )
}

function JobRow({ job }: { job: Job }) {
  const {
    lang,
    msg,
    plans,
    busy,
    jobExpanded,
    toggleJobExpanded,
    cancelJob,
    retryJob,
    openHistoryWith,
  } = useSentinel()

  const total = Math.max(0, num(job.total))
  const done = Math.min(total, Math.max(0, num(job.done)))
  const running = job.status === "running"
  const canRetry =
    job.mode !== "question" && !running &&
    (job.failed + job.skipped > 0 ||
      ["partial", "failed", "interrupted"].includes(job.status))
  const isBusy = Boolean(busy[`job:${job.id}`])
  const plan = plans.find((p) => p.id === job.plan_id)
  const expanded = job.progress.length > 0 && (jobExpanded[job.id] ?? running)

  return (
    <div className="flex flex-col gap-2.5 py-2.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 text-xs">
        <EnumBadge
          kind="jobStatus"
          value={job.status}
          dot
          actionHint={msg.app.actions.clickToJobHistory}
          onClick={() => openHistoryWith({ job: job.id })}
        />
        <span className="min-w-20 flex-1 truncate font-semibold" title={job.id}>
          {plan ? plan.name : labelOf(lang, "source", job.source)}
        </span>

        {running && (
          <Progress
            value={total ? Math.round((done / total) * 100) : 0}
            className="h-1.5 min-w-20 flex-1"
            aria-label={msg.jobs.progressBtn}
          />
        )}

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
          <Badge variant="neutral" className="h-5 font-mono">
            {running
              ? `${done}/${total}`
              : fmtMsg(msg.jobs.accountsCount, { count: total })}
          </Badge>
          {job.failed > 0 && (
            <Badge variant="danger" className="h-5 font-mono">
              {fmtMsg(msg.jobs.unfinished, { count: job.failed })}
            </Badge>
          )}
          {job.skipped > 0 && (
            <Badge variant="warning" className="h-5 font-mono">
              {fmtMsg(msg.jobs.skipped, { count: job.skipped })}
            </Badge>
          )}
          <span className="text-muted-foreground">
            {fmtShortTime(lang, job.started)}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {job.progress.length > 0 && (
            <Button
              size="xs"
              variant="outline"
              disabled={isBusy}
              aria-expanded={expanded}
              onClick={() => toggleJobExpanded(job.id, expanded)}
            >
              {expanded ? msg.jobs.collapseBtn : msg.jobs.progressBtn}
            </Button>
          )}
          <ActionHoverCard
            actionLabel={msg.app.actions.clickToJobHistory}
            onAction={() => openHistoryWith({ job: job.id })}
            align="end"
            trigger={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={msg.app.actions.viewHistory}
              >
                <ExternalLinkIcon />
              </Button>
            }
          />
          {running && (
            <TipWrapper text={msg.jobs.cancelBtn}>
              <Button
                size="icon-xs"
                variant="outline"
                disabled={isBusy}
                aria-label={msg.jobs.cancelBtn}
                onClick={() => void cancelJob(job.id)}
              >
                <SquareIcon />
              </Button>
            </TipWrapper>
          )}
          {canRetry && (
            <TipWrapper text={msg.tips.retryUnfinished}>
              <Button
                size="xs"
                variant="outline"
                disabled={isBusy}
                onClick={() => void retryJob(job.id)}
              >
                <RotateCcwIcon data-icon="inline-start" />
                {msg.jobs.retryBtn}
              </Button>
            </TipWrapper>
          )}
        </div>
      </div>

      {expanded && (
        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
          {job.progress.map((p, i) => (
            <LiveAccountCard key={p.account || String(i)} p={p} />
          ))}
        </div>
      )}
    </div>
  )
}

export function JobsPanel() {
  const { msg, jobs, config, jobsStale, tab, jobsAll, setJobsAll } = useSentinel()

  if (!jobs.length) return null

  const sorted = [...jobs].sort((a, b) => {
    const ar = a.status === "running"
    const br = b.status === "running"
    if (ar !== br) return ar ? -1 : 1
    return num(b.started) - num(a.started)
  })

  const visible =
    jobsAll && tab === "manual"
      ? sorted
      : sorted.filter((j) => j.status === "running" || j.progress.length > 0)
  if (!visible.length && sorted.length) visible.push(sorted[0])

  const runningRows = jobs
    .filter((j) => j.status === "running")
    .flatMap((j) => j.progress)
  const activeCount = runningRows.filter(isActiveAccount).length
  const waitingCount = runningRows.filter(
    (p) => p.stage === "queued" || p.stage === "waiting_budget"
  ).length

  return (
    <CollapsibleCard
      title={msg.jobs.title}
      icon={ActivityIcon}
      help={msg.tips.jobsBackground}
      summary={
        <>
          <Badge
            variant={activeCount > 0 ? "info" : "neutral"}
            className="font-mono"
          >
            {fmtMsg(msg.jobs.active, {
              running: activeCount,
              limit: config.concurrency,
            })}
          </Badge>
          {waitingCount > 0 && (
            <Badge variant="neutral" className="font-mono">
              {fmtMsg(msg.jobs.waiting, { count: waitingCount })}
            </Badge>
          )}
          {jobsStale && <ToneBadge text={msg.jobs.stale} tone="warning" dot />}
        </>
      }
      action={
        tab === "manual" && (jobsAll || sorted.length > visible.length) ? (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setJobsAll((prev) => !prev)}
          >
            {jobsAll
              ? msg.jobs.showLess
              : fmtMsg(msg.jobs.showAll, { count: sorted.length })}
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col">
        {visible.map((job, idx) => (
          <div key={job.id}>
            {idx > 0 && <Separator />}
            <JobRow job={job} />
          </div>
        ))}
      </div>
    </CollapsibleCard>
  )
}
