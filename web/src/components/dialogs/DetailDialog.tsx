import * as React from "react"
import { AlertCircleIcon, ChevronDownIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { HelpTip } from "@/components/sentinel/HelpTip"
import { EnumBadge, ResultBadge, ToneBadge } from "@/components/sentinel/StatusBadge"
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
import { checkError, labelOf } from "@/lib/i18n"
import type { Candidate, DetailResponse, Result, RoundResult, Sample } from "@/types/api"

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
  const { t } = useSentinel()
  if (!candidates.length) {
    return (
      <p className="text-xs text-muted-foreground">
        {t("没有候选排名。", "No candidate ranking.")}
      </p>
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
            <Progress value={width} className="h-2" />
            <span className="text-right font-mono">
              {probabilityLabel(cand.probability)}
            </span>
            <span
              className="hidden text-right font-mono text-[11px] text-muted-foreground sm:inline"
              title={t("分数", "Score")}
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
  group,
}: {
  sample: Sample
  position: string
  group?: RoundResult
}) {
  const { lang, t } = useSentinel()
  const [qaOpen, setQaOpen] = React.useState(false)
  const kind = String(sample.kind || "")
  const outcome = String(sample.outcome || "")

  return (
    <article className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-subtle p-3 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <EnumBadge kind="kind" value={kind} />
        <strong className="font-semibold">{position}</strong>
        {sample.language && <ToneBadge text={sample.language} tone="neutral" />}
        {outcome === "accepted" ? (
          <ToneBadge text={t("有效", "Valid")} tone="success" />
        ) : outcome === "invalid" ? (
          <ToneBadge text={t("无效", "Invalid")} tone="warning" />
        ) : outcome ? (
          <EnumBadge kind="audio" value={outcome} />
        ) : null}
      </div>

      {kind === "fingerprint" && (
        <div>
          {sample.outcome !== "accepted" ? (
            <span className="text-muted-foreground">
              {t("此样本未参与指纹评分。", "This sample was not scored.")}
            </span>
          ) : !group?.top ? (
            <span className="text-muted-foreground">
              {t(
                "本轮暂无排名。单个样本不能独立判定模型。",
                "No round ranking. One sample alone cannot identify a model."
              )}
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <strong className="font-semibold">
                {t("本轮指纹首选（3 个样本合评）", "Round fingerprint (3 samples)")}
              </strong>
              <strong className="font-mono">{fingerprintLabel(lang, group)}</strong>
              {sample.actual && sample.actual !== group.top && (
                <ToneBadge
                  text={t("与上游声明不同", "Differs from reported name")}
                  tone="warning"
                />
              )}
            </div>
          )}
        </div>
      )}

      {(sample.model || sample.actual) && (
        <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-[11.5px] text-muted-foreground">
          {sample.model && (
            <span>
              {t("请求名：", "Requested: ")}
              {sample.model}
            </span>
          )}
          {sample.actual && (
            <span>
              {t("上游自报（非指纹）：", "Reported, not inferred: ")}
              {sample.actual}
            </span>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-x-3.5 gap-y-1 font-mono text-[11.5px] text-muted-foreground">
        {Boolean(sample.expected_count) && (
          <span>
            {t("数字个数 ", "Numbers ")}
            {sample.numbers || 0}/{sample.expected_count}
          </span>
        )}
        {num(sample.ttfb) > 0 && (
          <span>
            {t("首包 ", "TTFB ")}
            {msLabel(sample.ttfb)}
          </span>
        )}
        {Boolean(sample.received_bytes) && (
          <span>
            {t("收到 ", "Received ")}
            {fmtCount(lang, sample.received_bytes)} B
          </span>
        )}
        {sample.last_event && (
          <span>
            {t("末事件 ", "Last event ")}
            {sample.last_event}
          </span>
        )}
        {Boolean(sample.progress_ms) && (
          <span>
            {t("最后收包 ", "Last payload at ")}
            {msLabel(sample.progress_ms)}
          </span>
        )}
        {sample.elapsed !== undefined && sample.elapsed !== null && (
          <span>
            {t("耗时", "Elapsed")}: {msLabel(sample.elapsed)}
          </span>
        )}
        {sample.tokens !== undefined && sample.tokens !== null && (
          <span>Tokens: {fmtCount(lang, sample.tokens)}</span>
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

      {(sample.challenge || sample.answer) && (
        <Collapsible open={qaOpen} onOpenChange={setQaOpen}>
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs font-medium text-info-foreground hover:underline"
            >
              <span>{t("查看题目与回答", "Show challenge & answer")}</span>
              <ChevronDownIcon
                className={`size-3.5 transition-transform ${qaOpen ? "rotate-180" : ""}`}
              />
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-2 pt-2">
            {sample.challenge && (
              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-muted-foreground">
                  {t("题目", "Challenge")}
                </span>
                <pre className="max-h-56 overflow-auto rounded-md border border-border bg-card p-2.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words">
                  {sample.challenge}
                </pre>
              </div>
            )}
            {sample.answer && (
              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-muted-foreground">
                  {t("回答", "Answer")}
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

function DetailBody({ data }: { data: DetailResponse }) {
  const { lang, acctLabel, t } = useSentinel()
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

  const delta =
    previous &&
    !previous.partial &&
    !result.partial &&
    previous.top &&
    result.top &&
    previous.version === result.version &&
    previous.top === result.top &&
    previous.probability &&
    result.probability
      ? ` (${((result.probability - previous.probability) * 100).toFixed(1)}${t(" 个百分点", " pp")})`
      : ""

  const preparedSamples = prepareSamples(samples, rankedMap, t)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ResultBadge result={result} />
          <h3 className="text-[15px] font-semibold break-all">
            {result.name || acctLabel(result.account) || "—"}
          </h3>
        </div>
        <span className="text-xs text-muted-foreground">
          {fmtTime(lang, result.time, true)}
          {result.source ? ` · ${labelOf(lang, "source", result.source)}` : ""}
        </span>
      </div>

      {result.error && !inProgress(result) && (
        <Alert variant={result.partial || result.error === "budget" ? "warning" : "destructive"}>
          <AlertCircleIcon />
          <AlertDescription>{checkError(lang, result.error)}</AlertDescription>
        </Alert>
      )}

      {inProgress(result) ? (
        <p className="text-xs text-muted-foreground">
          {t(
            "正在采集后续轮次。以下为当前进度。",
            "Collecting more rounds. These results are preliminary."
          )}
        </p>
      ) : result.partial ? (
        <p className="text-xs text-muted-foreground">
          {t(
            "本次证据不完整，已评分的轮次仅供参考，不计入调权。",
            "Incomplete evidence. Scored rounds are for reference only and do not affect priority."
          )}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <KV label={t("指纹首选", "Top fingerprint")}>
          <span className="font-mono">{fingerprintLabel(lang, result)}</span>
        </KV>
        <KV label={t("目标模型", "Target model")}>
          {result.model ? <span className="font-mono">{result.model}</span> : null}
        </KV>
        <KV label={t("上游自报（非指纹）", "Reported, not inferred")}>
          {result.actual ? <span className="font-mono">{result.actual}</span> : null}
        </KV>
        <KV label={t("音频", "Audio")}>
          {result.audio ? <EnumBadge kind="audio" value={result.audio} /> : null}
        </KV>
        <KV label={t("账号状态", "Account status")}>
          {result.health ? <EnumBadge kind="health" value={result.health} /> : null}
        </KV>
        <KV label={t("优先级", "Priority")}>
          <span className="font-mono">
            {changed
              ? `${result.priority_before} → ${result.priority_after}`
              : String(result.priority_after)}
          </span>
        </KV>
      </div>

      {rounds.length > 0 && (
        <>
          <Separator />
          <section className="flex flex-col gap-2">
            <h4 className="text-[12.5px] font-semibold">
              {t("指纹轮次 · 已评分 ", "Fingerprint rounds · scored ")}
              {rounds.filter((r) => r.top).length} / {result.planned_rounds || rounds.length}
            </h4>
            <div className="flex flex-col divide-y divide-border">
              {rounds.map((r) => (
                <div
                  key={r.round}
                  className="grid grid-cols-[84px_auto_minmax(0,1fr)] items-center gap-2.5 py-2 text-xs"
                >
                  <span>{t(`第 ${r.round} 轮`, `Round ${r.round}`)}</span>
                  <ToneBadge
                    text={`${t("有效 ", "Valid ")}${r.valid}/3`}
                    tone={r.top ? "info" : "neutral"}
                  />
                  <span className="font-mono break-words">
                    {r.error ? checkError(lang, r.error) : fingerprintLabel(lang, r)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {previous && (
        <>
          <Separator />
          <section className="flex flex-col gap-1.5 text-xs">
            <h4 className="text-[12.5px] font-semibold">
              {t("和上次相比", "Compared with last time")}
            </h4>
            <div className="flex flex-wrap items-center gap-1.5">
              <span>{fmtTime(lang, previous.time, true)} ·</span>
              <ResultBadge result={previous} />
              <span>→</span>
              <ResultBadge result={result} />
            </div>
            <p className="font-mono break-words">
              {fingerprintLabel(lang, previous)} → {fingerprintLabel(lang, result)}
              {delta}
            </p>
            {previous.version !== result.version && (
              <p className="text-muted-foreground">
                {t(
                  "参考库版本不同，不比较概率。",
                  "Different reference versions; probabilities are not compared."
                )}
              </p>
            )}
          </section>
        </>
      )}

      {candidates.length > 0 && (
        <>
          <Separator />
          <section className="flex flex-col gap-2">
            <h4 className="flex items-center gap-1.5 text-[12.5px] font-semibold">
              <span>{t("指纹候选", "Fingerprint candidates")}</span>
              <HelpTip
                text={t(
                  "参考库内的相对概率，不能证明真实身份。多轮时显示首位概率最低的已评分轮次。",
                  "Relative probability within this bank only. Shows the scored round with the lowest top probability."
                )}
              />
            </h4>
            <CandidatesList candidates={candidates} />
          </section>
        </>
      )}

      <Separator />

      <Collapsible open={samplesOpen} onOpenChange={setSamplesOpen}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center justify-between py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            <span>
              {t(`回答样本（${samples.length}）`, `Samples (${samples.length})`)}
            </span>
            <ChevronDownIcon
              className={`size-4 transition-transform ${samplesOpen ? "rotate-180" : ""}`}
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          {!preparedSamples.length ? (
            <p className="text-xs text-muted-foreground">
              {t("没有记录样本。", "No samples recorded.")}
            </p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {preparedSamples.map((item, idx) => (
                <SampleCard
                  key={idx}
                  sample={item.sample}
                  position={item.position}
                  group={item.group}
                />
              ))}
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>

      <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center justify-between py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            <span>{t("更多信息", "More")}</span>
            <ChevronDownIcon
              className={`size-4 transition-transform ${moreOpen ? "rotate-180" : ""}`}
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-3 pt-2">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <KV label={t("方式", "Method")}>
              {result.mode ? <EnumBadge kind="mode" value={result.mode} /> : null}
            </KV>
            <KV label={t("有效回答", "Valid answers")}>{String(result.valid ?? 0)}</KV>
            <KV label={t("最低相似度", "Minimum similarity")}>
              {fmtPercent(result.threshold)}
            </KV>
            <KV label="Tokens">{fmtCount(lang, result.tokens)}</KV>
            <KV label={t("调用次数", "Calls")}>{fmtCount(lang, result.requests)}</KV>
            <KV label={t("首包延迟", "TTFB")}>
              {result.ttfb > 0 ? msLabel(result.ttfb) : null}
            </KV>
            <KV label={t("耗时", "Elapsed")}>{msLabel(result.elapsed)}</KV>
            <KV label={t("原因代码", "Reason code")}>
              {result.reason ? <span className="font-mono">{result.reason}</span> : null}
            </KV>
            <KV label={t("参考库版本", "Bank version")}>
              {result.version ? <span className="font-mono">{result.version}</span> : null}
            </KV>
            <KV label={t("账号 ID", "Account ID")}>
              <span className="font-mono">{result.account}</span>
            </KV>
            <KV label={t("结果 ID", "Result ID")}>
              <span className="font-mono">{result.id}</span>
            </KV>
            <KV label={t("任务 ID", "Job ID")}>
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
                  <span>{t("当时的设置", "Settings used")}</span>
                  <ChevronDownIcon
                    className={`size-3.5 transition-transform ${settingsOpen ? "rotate-180" : ""}`}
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

function prepareSamples(
  samples: Sample[],
  rankedMap: Map<number, RoundResult>,
  t: (zh: string, en: string) => string
) {
  let fingerprintIdx = 0
  let audioIdx = 0
  return samples.map((sample) => {
    const kind = String(sample.kind || "")
    let position = ""
    let group: RoundResult | undefined
    if (kind === "fingerprint") {
      const round = sample.round || Math.floor(fingerprintIdx / 3) + 1
      const slot = sample.slot || (fingerprintIdx % 3) + 1
      group = rankedMap.get(round)
      if (!(num(sample.attempt) > 1)) fingerprintIdx += 1
      position = t(
        `第 ${round} 轮 · 样本 ${slot}/3`,
        `Round ${round} · Sample ${slot}/3`
      )
      if (num(sample.attempt) > 1) position += t(" · 补采", " · Replacement")
    } else if (kind === "audio") {
      audioIdx += 1
      position = t(`初筛 ${audioIdx}`, `Screen ${audioIdx}`)
    }
    return { sample, position, group }
  })
}

export function DetailDialog() {
  const {
    detailId,
    closeDetail,
    detailRefreshSeq,
    apiCall,
    handleAuthLost,
    t,
  } = useSentinel()

  const [state, setState] = React.useState<{
    loadedId: string
    error: string
    data: DetailResponse | null
  }>({ loadedId: "", error: "", data: null })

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
          error:
            err instanceof Error
              ? err.message
              : t("加载详情失败。", "Failed to load details."),
          data: null,
        })
      })
    return () => {
      active = false
    }
  }, [detailId, detailRefreshSeq, apiCall, closeDetail, handleAuthLost, t])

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
          <DialogTitle>{t("检测详情", "Result details")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("查看检测结果、候选排名与样本详情", "View check result, candidate rankings and samples")}
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="min-h-0 flex-1">
          <div className="px-5 py-4">
            {isLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                <Spinner />
                <span>{t("正在加载详情…", "Loading details…")}</span>
              </div>
            ) : currentError ? (
              <Alert variant="destructive">
                <AlertCircleIcon />
                <AlertTitle>{t("无法加载详情", "Could not load details")}</AlertTitle>
                <AlertDescription>{currentError}</AlertDescription>
              </Alert>
            ) : currentData ? (
              <DetailBody data={currentData} />
            ) : null}
          </div>
        </ScrollArea>

        <DialogFooter className="mx-0 mb-0 rounded-none px-5 py-3">
          <Button variant="outline" onClick={closeDetail}>
            {t("关闭", "Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
