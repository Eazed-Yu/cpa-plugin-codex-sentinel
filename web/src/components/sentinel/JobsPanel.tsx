import { cn } from "cn"

import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Separator } from "@/components/ui/separator"
import { HelpTip, TipWrapper } from "@/components/sentinel/HelpTip"
import { EnumBadge, ResultBadge, ToneBadge } from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import {
  arr,
  clampInt,
  fingerprintLabel,
  fmtCount,
  fmtShortTime,
  isScreened,
  msLabel,
  num,
} from "@/lib/format"
import { checkError, labelOf } from "@/lib/i18n"
import type { AccountProgress, Job, Sample } from "@/types/api"

function isActiveAccount(p: AccountProgress): boolean {
  return ["audio", "fingerprint", "scoring"].includes(p.stage)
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
  const { lang, t } = useSentinel()
  const s = sample || ({} as Sample)
  const active = s.outcome === "running"
  const pct =
    s.expected_count && s.expected_count > 0
      ? clampInt((100 * num(s.numbers)) / s.expected_count, 0, 100, 0)
      : 0

  let tone: "neutral" | "danger" | "success" | "warning" | "info" = "neutral"
  let label = ended ? t("未执行", "Not run") : t("待采集", "Pending")
  if (sample) {
    if (s.error || s.outcome === "error") {
      tone = "danger"
      label = t("失败", "Failed")
    } else if (s.outcome === "accepted") {
      tone = "success"
      label = t("有效", "Valid")
    } else if (s.outcome === "invalid") {
      tone = "warning"
      label = t("无效", "Invalid")
    } else {
      tone = "info"
      label =
        num(s.ttfb) > 0 || num(s.received_bytes) > 0
          ? t("接收中", "Receiving")
          : t("等首包", "Waiting")
    }
  }

  const meta = [
    num(s.attempt) > 1 ? t("补采", "Replacement") : "",
    s.language?.toUpperCase(),
    num(s.ttfb) > 0 ? t("首包 ", "TTFB ") + msLabel(s.ttfb) : "",
    active && num(s.received_bytes) > 0 ? `${fmtCount(lang, s.received_bytes)} B` : "",
    active && num(s.progress_ms) > 0 && num(s.elapsed) - num(s.progress_ms) >= 5000
      ? t("已等待 ", "No data for ") + msLabel(num(s.elapsed) - num(s.progress_ms))
      : "",
  ].filter(Boolean)

  const toneTextClass =
    tone === "danger"
      ? "text-danger-foreground"
      : tone === "warning"
        ? "text-warning-foreground"
        : tone === "success"
          ? "text-success-foreground"
          : tone === "info"
            ? "text-info-foreground"
            : "text-muted-foreground"

  const indicatorClass =
    tone === "success"
      ? "[&>[data-slot=progress-indicator]]:bg-success"
      : tone === "danger" || tone === "warning"
        ? "[&>[data-slot=progress-indicator]]:bg-warning"
        : undefined

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-md border p-2 text-[11.5px]",
        tone === "info"
          ? "border-info-border bg-card"
          : "border-border bg-surface-subtle",
        toneTextClass
      )}
    >
      <div className="flex items-center justify-between gap-1 text-[11px] text-muted-foreground">
        <span>{t("样本 ", "Sample ") + slot}</span>
        <span className="font-mono">{s.elapsed ? msLabel(s.elapsed) : ""}</span>
      </div>
      <Progress value={pct} className={cn("h-1", indicatorClass)} />
      <div className="font-medium">
        <span>{label}</span>
        {s.expected_count ? (
          <span className="font-mono">
            {" "}
            · {num(s.numbers)}/{s.expected_count}
          </span>
        ) : null}
      </div>
      {meta.length > 0 && (
        <span className="text-[11px] text-muted-foreground">{meta.join(" · ")}</span>
      )}
      {(s.error || s.stream_error) && (
        <span className="text-[11px] text-danger-foreground">
          {checkError(lang, s.error || s.stream_error)}
        </span>
      )}
    </div>
  )
}

function LiveAccountCard({ p }: { p: AccountProgress }) {
  const { lang, acctLabel, openDetail, t } = useSentinel()
  const samples = arr(p.samples)
  const audio = samples.filter((s) => s.kind === "audio")
  const prints = samples.filter((s) => s.kind === "fingerprint")
  const rounds = arr(p.rounds)
  const showPrints =
    prints.length > 0 || rounds.length > 0 || ["fingerprint", "scoring"].includes(p.stage)

  const stageLabels: Record<string, string> = {
    queued: t("排队中", "Queued"),
    waiting_budget: t("等待预算释放", "Waiting for budget"),
    audio: t("音频初筛中", "Screening audio"),
    fingerprint: t("采集指纹中", "Collecting fingerprints"),
    scoring: t("评分中", "Scoring"),
    cancelled: t("已取消", "Cancelled"),
  }

  const steps: string[] = []
  if (p.stage === "audio") {
    const last = audio[audio.length - 1]
    steps.push(
      t("初筛 ", "Screen ") +
        (audio.length || 1) +
        " · " +
        (last?.ttfb ? t("首包 ", "TTFB ") + msLabel(last.ttfb) : t("等待首包", "Waiting for first byte"))
    )
  } else if (p.audio) {
    steps.push(`${t("音频", "Audio")} · ${labelOf(lang, "audio", p.audio)}`)
  } else if (p.mode === "fingerprint_only") {
    steps.push(t("仅指纹", "Fingerprint only"))
  }

  if (showPrints) {
    steps.push(
      `${t("有效指纹样本 ", "Valid fingerprints ")}${num(p.valid)}/${3 * Math.max(1, num(p.planned_rounds))}`
    )
  } else if (isScreened(p)) {
    steps.push(t("初筛结束，未查指纹", "Finished without fingerprinting"))
  }
  if (p.stage === "done" && p.top) {
    steps.push(fingerprintLabel(lang, p))
  }

  const roundCount = Math.max(rounds.length, ...prints.map((s) => num(s.round)), 1)
  const ended = p.stage === "done" || p.stage === "cancelled"

  return (
    <article
      className={cn(
        "flex min-w-0 flex-col gap-1.5 rounded-lg border p-3 text-xs leading-relaxed break-words",
        isActiveAccount(p)
          ? "border-info-border bg-info-soft"
          : "border-border bg-card"
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <strong className="min-w-0 flex-1 text-[13px] font-semibold">
          {p.name || acctLabel(p.account) || "—"}
        </strong>
        {p.stage === "done" ? (
          <ResultBadge result={p} />
        ) : (
          <ToneBadge
            text={stageLabels[p.stage] || p.stage}
            tone={isActiveAccount(p) ? "info" : "neutral"}
          />
        )}
        {num(p.elapsed) > 0 && (
          <span className="font-mono text-muted-foreground">{msLabel(p.elapsed)}</span>
        )}
        {p.result_id && ended && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => openDetail(p.result_id!)}
          >
            {t("详情", "Details")}
          </Button>
        )}
      </div>

      {steps.length > 0 && (
        <div className="text-muted-foreground">{steps.join(" → ")}</div>
      )}

      {showPrints &&
        Array.from({ length: roundCount }, (_, idx) => {
          const n = idx + 1
          const group = rounds.find((g) => g.round === n)
          const batch = prints.filter((s) => s.round === n)
          const valid = batch.filter((s) => s.outcome === "accepted").length
          const roundLabel = group?.top
            ? t("本轮指纹首选 ", "Round fingerprint: ") + fingerprintLabel(lang, group)
            : group?.error
              ? checkError(lang, group.error)
              : `${t("有效 ", "Valid ")}${valid}/3`

          return (
            <div key={n} className="mt-1 flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {t("指纹 ", "Fingerprint ")}
                  {n}/{Math.max(roundCount, num(p.planned_rounds))}
                </span>
                <span className="font-mono text-[11.5px] text-muted-foreground">
                  {roundLabel}
                </span>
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
        <p className="mt-1 text-danger-foreground">{checkError(lang, p.error)}</p>
      )}
    </article>
  )
}

function JobRow({ job }: { job: Job }) {
  const {
    lang,
    plans,
    busy,
    jobExpanded,
    toggleJobExpanded,
    cancelJob,
    retryJob,
    t,
  } = useSentinel()

  const total = Math.max(0, num(job.total))
  const done = Math.min(total, Math.max(0, num(job.done)))
  const running = job.status === "running"
  const canRetry =
    !running &&
    (job.failed + job.skipped > 0 ||
      ["partial", "failed", "interrupted"].includes(job.status))
  const isBusy = Boolean(busy[`job:${job.id}`])
  const plan = plans.find((p) => p.id === job.plan_id)
  const expanded =
    job.progress.length > 0 && (jobExpanded[job.id] ?? running)

  return (
    <div className="flex flex-col gap-2.5 py-2.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[12.5px]">
        <EnumBadge kind="jobStatus" value={job.status} />
        <span className="min-w-24 flex-1 font-semibold break-words" title={job.id}>
          {plan ? plan.name : labelOf(lang, "source", job.source)}
        </span>
        {running && (
          <Progress
            value={total ? Math.round((done / total) * 100) : 0}
            className="h-1.5 min-w-20 flex-1"
            aria-label={t("进度", "Progress")}
          />
        )}
        <span className="font-mono text-xs whitespace-nowrap text-muted-foreground">
          {running
            ? `${done} / ${total}`
            : t(`${total} 个账号`, `${total} accounts`)}
          {job.failed > 0 && (
            <span className="text-danger-foreground">
              {" "}
              · {t(`${job.failed} 个未完成`, `${job.failed} unfinished`)}
            </span>
          )}
          {job.skipped > 0 && (
            <span>
              {" "}
              · {t(`预算跳过 ${job.skipped}`, `skipped for budget ${job.skipped}`)}
            </span>
          )}
        </span>
        <span className="text-xs whitespace-nowrap text-muted-foreground">
          {fmtShortTime(lang, job.started)}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {job.progress.length > 0 && (
            <Button
              size="xs"
              variant="outline"
              disabled={isBusy}
              aria-expanded={expanded}
              onClick={() => toggleJobExpanded(job.id, expanded)}
            >
              {expanded ? t("收起进度", "Collapse") : t("账号进度", "Progress")}
            </Button>
          )}
          {running && (
            <Button
              size="xs"
              variant="outline"
              disabled={isBusy}
              onClick={() => void cancelJob(job.id)}
            >
              {t("取消", "Cancel")}
            </Button>
          )}
          {canRetry && (
            <TipWrapper
              text={t(
                "指纹出错的账号会重新查指纹。重试不计入调权。",
                "Failed fingerprints restart at the fingerprint stage. Retries do not affect priority."
              )}
            >
              <Button
                size="xs"
                variant="outline"
                disabled={isBusy}
                onClick={() => void retryJob(job.id)}
              >
                {t("重试未完成项", "Retry unfinished")}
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
  const { jobs, config, requestsToday, jobsStale, tab, jobsAll, setJobsAll, t } =
    useSentinel()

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
    <Card>
      <CardHeader className="items-center">
        <CardTitle className="flex items-center gap-1.5 text-[15px]">
          <span>{t("任务进度", "Job progress")}</span>
          <HelpTip
            text={t(
              "关闭页面后任务仍会继续。",
              "Jobs keep running after you close this page."
            )}
          />
        </CardTitle>
        <CardAction>
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground"
            aria-live="polite"
          >
            {jobsStale && (
              <ToneBadge
                text={t("刷新失败，正在重试", "Refresh failed, retrying")}
                tone="warning"
              />
            )}
            <strong className="font-semibold text-info-foreground">
              {t(
                `检测中 ${activeCount} / ${config.concurrency}`,
                `Active ${activeCount} / ${config.concurrency}`
              )}
            </strong>
            {waitingCount > 0 && (
              <span>
                {t(`等待 ${waitingCount}`, `Waiting ${waitingCount}`)}
              </span>
            )}
            <span>
              {t("今日调用 ", "Calls today ")}
              {requestsToday} / {config.budget || t("不限", "Unlimited")}
            </span>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col">
        {visible.map((job, idx) => (
          <div key={job.id}>
            {idx > 0 && <Separator />}
            <JobRow job={job} />
          </div>
        ))}
        {tab === "manual" && (jobsAll || sorted.length > visible.length) && (
          <div className="mt-2">
            <Button
              variant="link"
              size="sm"
              className="h-auto px-0 text-xs"
              onClick={() => setJobsAll((prev) => !prev)}
            >
              {jobsAll
                ? t("收起", "Show less")
                : t(`查看全部 ${sorted.length} 个`, `Show all ${sorted.length}`)}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
