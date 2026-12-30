import * as React from "react"
import { cn } from "cn"
import {
  AlertCircleIcon,
  ArrowRightIcon,
  ChevronDownIcon,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { QuestionEvidence } from "@/components/dialogs/QuestionEvidence"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { HelpTip } from "@/components/sentinel/HelpTip"
import { LangTag } from "@/components/sentinel/LangTag"
import {
  ConfidenceBar,
  EnumBadge,
  ResultBadge,
  ToneBadge,
} from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import { AuthError } from "@/lib/api"
import {
  arr,
  fingerprintLabel,
  fmtCount,
  fmtPercent,
  fmtScore,
  fmtTime,
  inProgress,
  msLabel,
  num,
  pctValue,
  probabilityLabel,
} from "@/lib/format"
import { checkError, fmtMsg, type Messages } from "@/lib/i18n"
import type {
  Candidate,
  DetailResponse,
  Result,
  RoundResult,
  Sample,
} from "@/types/api"

function KV({ label, children }: { label: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === "") return null
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <div className="min-w-0 text-[12.5px] break-all">{children}</div>
    </div>
  )
}

function CandidatesList({ candidates }: { candidates: Candidate[] }) {
  const { msg } = useSentinel()
  if (!candidates.length) {
    return (
      <p className="text-xs text-muted-foreground">{msg.detail.noCandidates}</p>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {candidates.map((cand, idx) => {
        const pct = pctValue(cand.probability)
        const width = pct === null ? 0 : Math.max(0, Math.min(100, pct))
        return (
          <div
            key={`${cand.model}-${idx}`}
            className="grid grid-cols-[minmax(0,1.3fr)_minmax(60px,1.5fr)_62px] items-center gap-2.5 text-xs sm:grid-cols-[minmax(120px,1.4fr)_minmax(90px,2fr)_64px_70px]"
          >
            <span className="truncate font-mono" title={cand.model}>
              {cand.model || "—"}
            </span>
            <Progress
              value={width}
              className={cn(
                "h-2",
                idx === 0 && "[&>[data-slot=progress-indicator]]:bg-viz-success"
              )}
            />
            <span className="text-right font-mono">
              {probabilityLabel(cand.probability)}
            </span>
            <span
              className="hidden text-right font-mono text-[11px] text-muted-foreground sm:inline"
              title={msg.detail.score}
            >
              {fmtScore(cand.score)}
            </span>
          </div>
        )
      })}
    </div>
  )
}

function SampleCard({
  sample,
  position,
  isReplacement,
  group,
}: {
  sample: Sample
  position: string
  isReplacement: boolean
  group?: RoundResult
}) {
  const { lang, msg } = useSentinel()
  const [qaOpen, setQaOpen] = React.useState(false)
  const kind = String(sample.kind || "")
  const outcome = String(sample.outcome || "")

  return (
    <article className="flex flex-col gap-2 rounded-lg border border-border bg-surface-subtle p-3 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <EnumBadge kind="kind" value={kind} />
        <strong className="font-mono font-semibold">{position}</strong>
        {isReplacement && (
          <Badge variant="warning" className="h-4.5 px-1.5 text-[10px]">
            {msg.labels.flags.replacement}
          </Badge>
        )}
        <LangTag code={sample.language} />
        {outcome === "accepted" ? (
          <ToneBadge text={msg.labels.flags.valid} tone="success" dot />
        ) : outcome === "invalid" ? (
          <ToneBadge text={msg.labels.flags.invalid} tone="warning" dot />
        ) : outcome ? (
          <EnumBadge kind={kind === "question" ? "verdict" : "audio"} value={outcome} dot />
        ) : null}
      </div>

      {kind === "fingerprint" && (
        <div>
          {sample.outcome !== "accepted" ? (
            <span className="text-muted-foreground">
              {msg.detail.sampleNotScored}
            </span>
          ) : !group?.top ? (
            <span className="text-muted-foreground">
              {msg.detail.sampleNoRank}
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">
                {msg.detail.sampleRoundTop}
              </span>
              <Badge variant="info" className="font-mono">
                {group.top}
              </Badge>
              <ConfidenceBar probability={group.probability} />
              {sample.actual && sample.actual !== group.top && (
                <ToneBadge text={msg.detail.reportedDiff} tone="warning" />
              )}
            </div>
          )}
        </div>
      )}

      {/* Compact metric badges */}
      <div className="flex flex-wrap items-center gap-1.5">
        {sample.model && (
          <Badge variant="neutral" className="font-mono text-[11px]">
            {msg.detail.requested} {sample.model}
          </Badge>
        )}
        {sample.actual && (
          <Badge
            variant={
              group?.top && sample.actual !== group.top ? "warning" : "neutral"
            }
            className="font-mono text-[11px]"
          >
            {msg.detail.reported} {sample.actual}
          </Badge>
        )}
        {Boolean(sample.expected_count) && (
          <Badge variant="neutral" className="font-mono text-[11px]">
            {fmtMsg(msg.detail.numbers, {
              got: sample.numbers || 0,
              exp: sample.expected_count ?? 0,
            })}
          </Badge>
        )}
        {num(sample.ttfb) > 0 && (
          <Badge variant="neutral" className="font-mono text-[11px]">
            {msg.detail.ttfb} {msLabel(sample.ttfb)}
          </Badge>
        )}
        {sample.elapsed !== undefined && sample.elapsed !== null && (
          <Badge variant="neutral" className="font-mono text-[11px]">
            {msg.detail.elapsed} {msLabel(sample.elapsed)}
          </Badge>
        )}
        {sample.tokens !== undefined && sample.tokens !== null && (
          <Badge variant="neutral" className="font-mono text-[11px]">
            {fmtCount(lang, sample.tokens)} tok
          </Badge>
        )}
        {Boolean(sample.received_bytes) && (
          <Badge variant="neutral" className="font-mono text-[11px]">
            {fmtCount(lang, sample.received_bytes)} B
          </Badge>
        )}
        {sample.last_event && (
          <Badge variant="neutral" className="font-mono text-[11px]">
            {msg.detail.lastEvent} {sample.last_event}
          </Badge>
        )}
        {Boolean(sample.progress_ms) && (
          <Badge variant="neutral" className="font-mono text-[11px]">
            {msg.detail.lastPayload} {msLabel(sample.progress_ms)}
          </Badge>
        )}
      </div>

      {(sample.error || (sample.stream_error && outcome !== "unsupported")) && (
        <Alert variant="destructive" className="py-1.5 text-xs">
          <AlertCircleIcon />
          <AlertDescription>
            {[
              checkError(lang, sample.error),
              sample.stream_error !== sample.error && sample.stream_error,
            ]
              .filter(Boolean)
              .join(" · ")}
          </AlertDescription>
        </Alert>
      )}

      {kind !== "question" && (sample.challenge || sample.answer) && (
        <Collapsible open={qaOpen} onOpenChange={setQaOpen}>
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs font-medium text-info-foreground hover:underline"
            >
              <span>{msg.detail.showQA}</span>
              <ChevronDownIcon
                className={cn(
                  "size-3.5 transition-transform",
                  qaOpen && "rotate-180"
                )}
              />
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-2 pt-2">
            {sample.challenge && (
              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-muted-foreground">
                  {msg.detail.challenge}
                </span>
                <pre className="max-h-56 overflow-auto rounded-md border border-border bg-card p-2.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words">
                  {sample.challenge}
                </pre>
              </div>
            )}
            {sample.answer && (
              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-muted-foreground">
                  {msg.detail.answer}
                </span>
                <pre className="max-h-56 overflow-auto rounded-md border border-border bg-card p-2.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words">
                  {sample.answer}
                </pre>
              </div>
            )}
          </CollapsibleContent>
        </Collapsible>
      )}
    </article>
  )
}

function prepareSamples(
  samples: Sample[],
  rankedMap: Map<number, RoundResult>,
  msg: Messages
) {
  const out: Array<{
    sample: Sample
    position: string
    isReplacement: boolean
    group?: RoundResult
  }> = []
  let fingerprintIdx = 0
  let audioIdx = 0
  for (const sample of samples) {
    const kind = String(sample.kind || "")
    let position = ""
    let isReplacement = false
    let group: RoundResult | undefined
    if (kind === "fingerprint") {
      const round = sample.round || Math.floor(fingerprintIdx / 3) + 1
      const slot = sample.slot || (fingerprintIdx % 3) + 1
      group = rankedMap.get(round)
      isReplacement = num(sample.attempt) > 1
      if (!isReplacement) fingerprintIdx += 1
      position = fmtMsg(msg.detail.samplePosFp, { round, slot })
    } else if (kind === "audio") {
      audioIdx += 1
      position = fmtMsg(msg.detail.samplePosAudio, { n: audioIdx })
    }
    out.push({ sample, position, isReplacement, group })
  }
  return out
}

function DetailBody({ data }: { data: DetailResponse }) {
  const { lang, msg, acctLabel, closeDetail, openHistoryWith } = useSentinel()
  const [samplesOpen, setSamplesOpen] = React.useState(false)
  const [moreOpen, setMoreOpen] = React.useState(false)
  const [settingsOpen, setSettingsOpen] = React.useState(false)

  const result = (data.result || {}) as Result
  const samples = arr(data.samples)
  const candidates = arr(data.candidates)
  const rounds = arr(result.rounds)
  const rankedMap = new Map(rounds.map((r) => [r.round, r]))
  const changed = Number(result.priority_before) !== Number(result.priority_after)
  const previous = data.previous

  const deltaNum =
    previous &&
    !previous.partial &&
    !result.partial &&
    previous.top &&
    result.top &&
    previous.version === result.version &&
    previous.top === result.top &&
    previous.probability &&
    result.probability
      ? (result.probability - previous.probability) * 100
      : null

  const preparedSamples = prepareSamples(samples, rankedMap, msg)
  const reportedMismatch = Boolean(
    result.actual && result.top && result.actual !== result.top
  )

  return (
    <div className="flex flex-col gap-4">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ResultBadge result={result} />
          <h3 className="text-[15px] font-semibold break-all">
            {result.name || acctLabel(result.account) || "—"}
          </h3>
          {result.source && <EnumBadge kind="source" value={result.source} />}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-mono">{fmtTime(lang, result.time, true)}</span>
          {result.job && (
            <ToneBadge
              text={result.job}
              tone="violet"
              actionHint={msg.app.actions.clickToJobHistory}
              className="font-mono"
              onClick={() => {
                closeDetail()
                openHistoryWith({ job: result.job })
              }}
            />
          )}
        </div>
      </div>

      {result.error && !inProgress(result) && (
        <Alert
          variant={
            result.partial || result.error === "budget"
              ? "warning"
              : "destructive"
          }
        >
          <AlertCircleIcon />
          <AlertDescription>{checkError(lang, result.error)}</AlertDescription>
        </Alert>
      )}

      {inProgress(result) ? (
        <p className="text-xs text-muted-foreground">{msg.detail.preliminary}</p>
      ) : result.partial ? (
        <p className="text-xs text-muted-foreground">{msg.detail.partialHint}</p>
      ) : null}

      {result.mode === "question" ? (
        <QuestionEvidence data={data} />
      ) : (
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-subtle p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] text-muted-foreground">
              {msg.detail.target}
            </span>
            <Badge variant="neutral" className="font-mono">
              {result.model || "—"}
            </Badge>
          </div>
          <ArrowRightIcon className="mt-3.5 size-3.5 text-muted-foreground" />
          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] text-muted-foreground">
              {msg.detail.fingerprint}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant={result.top ? "info" : "neutral"}
                className="font-mono"
              >
                {result.top || fingerprintLabel(lang, result)}
              </Badge>
              {result.probability ? (
                <ConfidenceBar probability={result.probability} />
              ) : null}
            </div>
          </div>

          {result.actual && (
            <div className="flex flex-col gap-0.5 sm:ml-auto">
              <span className="text-[10.5px] text-muted-foreground">
                {msg.detail.reported}
              </span>
              <div className="flex items-center gap-1.5">
                <Badge
                  variant={reportedMismatch ? "warning" : "neutral"}
                  className="font-mono"
                >
                  {result.actual}
                </Badge>
                {reportedMismatch && (
                  <ToneBadge text={msg.detail.reportedDiff} tone="warning" />
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2.5 text-xs">
          {result.audio && (
            <div className="inline-flex items-center gap-1.5">
              <span className="text-muted-foreground">{msg.detail.audio}</span>
              <EnumBadge kind="audio" value={result.audio} dot />
            </div>
          )}
          {!result.isolated && result.health && (
            <div className="inline-flex items-center gap-1.5">
              <span className="text-muted-foreground">{msg.detail.health}</span>
              <EnumBadge kind="health" value={result.health} dot />
            </div>
          )}
          {result.isolated ? (
            <span className="text-muted-foreground">{msg.isolation.resultTip}</span>
          ) : (
            <div className="inline-flex items-center gap-1.5">
              <span className="text-muted-foreground">{msg.detail.priority}</span>
              <Badge
                variant={changed ? "warning" : "neutral"}
                className="font-mono"
              >
                {changed
                  ? `${result.priority_before} → ${result.priority_after}`
                  : String(result.priority_after)}
              </Badge>
            </div>
          )}
          {result.mode && (
            <div className="inline-flex items-center gap-1.5 sm:ml-auto">
              <EnumBadge kind="mode" value={result.mode} />
            </div>
          )}
        </div>
      </div>
      )}

      {/* Fingerprint rounds */}
      {rounds.length > 0 && (
        <>
          <Separator />
          <section className="flex flex-col gap-2">
            <h4 className="text-[12.5px] font-semibold">
              {fmtMsg(msg.detail.roundsTitle, {
                scored: rounds.filter((r) => r.top).length,
                planned: result.planned_rounds || rounds.length,
              })}
            </h4>
            <div className="flex flex-col divide-y divide-border">
              {rounds.map((r) => (
                <div
                  key={r.round}
                  className="grid grid-cols-[72px_auto_minmax(0,1fr)] items-center gap-2.5 py-2 text-xs"
                >
                  <span className="font-medium">
                    {fmtMsg(msg.detail.roundN, { n: r.round })}
                  </span>
                  <ToneBadge
                    text={fmtMsg(msg.jobs.validProgress, { valid: r.valid })}
                    tone={r.top ? "info" : "neutral"}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    {r.error ? (
                      <ToneBadge text={checkError(lang, r.error)} tone="danger" />
                    ) : r.top ? (
                      <>
                        <span className="font-mono">{r.top}</span>
                        <ConfidenceBar probability={r.probability} />
                      </>
                    ) : (
                      <span className="font-mono text-muted-foreground">
                        {fingerprintLabel(lang, r)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {/* Compared with previous */}
      {previous && (
        <>
          <Separator />
          <section className="flex flex-col gap-1.5 text-xs">
            <h4 className="text-[12.5px] font-semibold">
              {msg.detail.compareTitle}
            </h4>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-muted-foreground">
                {fmtTime(lang, previous.time, true)}
              </span>
              <ResultBadge result={previous} />
              <ArrowRightIcon className="size-3 text-muted-foreground" />
              <ResultBadge result={result} />
              {deltaNum !== null && (
                <Badge
                  variant={
                    deltaNum >= 0 ? "success" : "warning"
                  }
                  className="font-mono"
                >
                  {deltaNum >= 0 ? "+" : ""}
                  {deltaNum.toFixed(1)}
                  {msg.detail.ppUnit}
                </Badge>
              )}
            </div>
            <p className="font-mono text-muted-foreground break-words">
              {fingerprintLabel(lang, previous)} → {fingerprintLabel(lang, result)}
            </p>
            {previous.version !== result.version && (
              <p className="text-muted-foreground">{msg.detail.bankDiffHint}</p>
            )}
          </section>
        </>
      )}

      {/* Candidates ranking */}
      {candidates.length > 0 && (
        <>
          <Separator />
          <section className="flex flex-col gap-2">
            <h4 className="flex items-center gap-1.5 text-[12.5px] font-semibold">
              <span>{msg.detail.candidatesTitle}</span>
              <HelpTip text={msg.tips.candidateRank} />
            </h4>
            <CandidatesList candidates={candidates} />
          </section>
        </>
      )}

      <Separator />

      {/* Samples collapsible */}
      <Collapsible open={samplesOpen} onOpenChange={setSamplesOpen}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center justify-between py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            <span>
              {result.mode === "question" ? msg.detail.question.transport : fmtMsg(msg.detail.samplesTitle, { count: samples.length })}
            </span>
            <ChevronDownIcon
              className={cn(
                "size-4 transition-transform",
                samplesOpen && "rotate-180"
              )}
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          {!preparedSamples.length ? (
            <p className="text-xs text-muted-foreground">
              {msg.detail.noSamples}
            </p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {preparedSamples.map((item, idx) => (
                <SampleCard
                  key={idx}
                  sample={item.sample}
                  position={item.position}
                  isReplacement={item.isReplacement}
                  group={item.group}
                />
              ))}
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>

      {/* Technical metadata collapsible */}
      <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center justify-between py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            <span>{msg.detail.moreTitle}</span>
            <ChevronDownIcon
              className={cn(
                "size-4 transition-transform",
                moreOpen && "rotate-180"
              )}
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-3 pt-2">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <KV label={msg.detail.method}>
              {result.mode ? <EnumBadge kind="mode" value={result.mode} /> : null}
            </KV>
            {result.mode !== "question" && (
              <>
                <KV label={msg.detail.validAnswers}>
                  <span className="font-mono">{String(result.valid ?? 0)}</span>
                </KV>
                <KV label={msg.detail.threshold}>
                  <span className="font-mono">{fmtPercent(result.threshold)}</span>
                </KV>
              </>
            )}
            <KV label="Tokens">
              <span className="font-mono">{fmtCount(lang, result.tokens)}</span>
            </KV>
            <KV label={msg.detail.calls}>
              <span className="font-mono">
                {fmtCount(lang, result.requests)}
              </span>
            </KV>
            <KV label={msg.detail.ttfb}>
              {result.ttfb > 0 ? (
                <span className="font-mono">{msLabel(result.ttfb)}</span>
              ) : null}
            </KV>
            <KV label={msg.detail.elapsed}>
              <span className="font-mono">{msLabel(result.elapsed)}</span>
            </KV>
            <KV label={msg.detail.reason}>
              {result.reason ? (
                <span className="font-mono">{result.reason}</span>
              ) : null}
            </KV>
            <KV label={msg.detail.bankVer}>
              {result.version ? (
                <span className="font-mono">{result.version}</span>
              ) : null}
            </KV>
            <KV label={msg.history.colAccount}>
              <span className="font-mono">{result.account}</span>
            </KV>
            <KV label="Result ID">
              <span className="font-mono">{result.id}</span>
            </KV>
            <KV label={msg.history.jobId}>
              <span className="font-mono">{result.job}</span>
            </KV>
          </div>

          {(data.test || data.config) && (
            <Collapsible open={settingsOpen} onOpenChange={setSettingsOpen}>
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <span>{msg.detail.settingsUsed}</span>
                  <ChevronDownIcon
                    className={cn(
                      "size-3.5 transition-transform",
                      settingsOpen && "rotate-180"
                    )}
                  />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <pre className="max-h-60 overflow-auto rounded-md border border-border bg-surface-subtle p-2.5 font-mono text-[11px] leading-relaxed">
                  {JSON.stringify(
                    { test: data.test || null, config: data.config || null },
                    null,
                    2
                  )}
                </pre>
              </CollapsibleContent>
            </Collapsible>
          )}
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

export function DetailDialog() {
  const {
    msg,
    detailId,
    closeDetail,
    detailRefreshSeq,
    apiCall,
    handleAuthLost,
  } = useSentinel()

  const [state, setState] = React.useState<{
    loadedId: string
    error: string
    data: DetailResponse | null
  }>({ loadedId: "", error: "", data: null })

  const loadFailedText = msg.detail.loadFailed

  React.useEffect(() => {
    if (!detailId) return
    let active = true
    apiCall<DetailResponse>("detail", { id: detailId })
      .then((data) => {
        if (!active) return
        setState({ loadedId: detailId, error: "", data })
      })
      .catch((err) => {
        if (!active) return
        if (err instanceof AuthError) {
          closeDetail()
          handleAuthLost(err.message)
          return
        }
        setState({
          loadedId: detailId,
          error: err instanceof Error ? err.message : loadFailedText,
          data: null,
        })
      })
    return () => {
      active = false
    }
  }, [detailId, detailRefreshSeq, apiCall, closeDetail, handleAuthLost, loadFailedText])

  const isLoading = Boolean(detailId) && state.loadedId !== detailId
  const currentData = state.loadedId === detailId ? state.data : null
  const currentError = state.loadedId === detailId ? state.error : ""

  return (
    <Dialog
      open={Boolean(detailId)}
      onOpenChange={(open) => {
        if (!open) closeDetail()
      }}
    >
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle>{currentData?.result.mode === "question" ? msg.detail.question.title : msg.detail.title}</DialogTitle>
          <DialogDescription className="sr-only">
            {msg.detail.title}
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="min-h-0 flex-1">
          <div className="px-5 py-4">
            {isLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                <Spinner />
                <span>{msg.detail.loading}</span>
              </div>
            ) : currentError ? (
              <Alert variant="destructive">
                <AlertCircleIcon />
                <AlertTitle>{msg.detail.loadFailed}</AlertTitle>
                <AlertDescription>{currentError}</AlertDescription>
              </Alert>
            ) : currentData ? (
              <DetailBody data={currentData} />
            ) : null}
          </div>
        </ScrollArea>

        <DialogFooter className="mx-0 mb-0 rounded-none px-5 py-3">
          <Button variant="outline" onClick={closeDetail}>
            {msg.app.actions.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
