import * as React from "react"
import { cn } from "cn"
import { ArrowRightIcon, ArrowUpRightIcon, InfinityIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { Progress } from "@/components/ui/progress"
import { useSentinel } from "@/context/sentinel-context"
import {
  fingerprintLabel,
  fmtTime,
  inProgress,
  isScreened,
  pctValue,
  probabilityLabel,
  toDate,
} from "@/lib/format"
import { checkError, labelOf, tipOf, toneOf, type LabelKind } from "@/lib/i18n"
import type { Account, BadgeTone, Result } from "@/types/api"

const DOT_CLASS: Record<BadgeTone, string> = {
  neutral: "bg-muted-foreground/70",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
  violet: "bg-violet",
}

export interface HoverDetailRow {
  label: string
  value: React.ReactNode
}

export function ToneBadge({
  text,
  tone = "neutral",
  dot = false,
  help,
  detailRows,
  actionHint,
  onClick,
  className,
}: {
  text: string
  tone?: BadgeTone
  dot?: boolean
  help?: string
  detailRows?: HoverDetailRow[]
  actionHint?: string
  onClick?: () => void
  className?: string
}) {
  const interactive = Boolean(onClick)
  const hasPopover = Boolean(help || detailRows?.length || actionHint)

  const inner = (
    <>
      {dot && (
        <span
          aria-hidden="true"
          className={cn("size-1.5 shrink-0 rounded-full", DOT_CLASS[tone])}
        />
      )}
      <span>{text}</span>
    </>
  )

  const badgeEl = interactive ? (
    <Badge
      variant={tone}
      asChild
      className={cn(
        "cursor-pointer transition-opacity hover:opacity-85",
        className
      )}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          onClick?.()
        }}
      >
        {inner}
      </button>
    </Badge>
  ) : (
    <Badge
      variant={tone}
      className={cn(hasPopover && "cursor-help", className)}
    >
      {inner}
    </Badge>
  )

  if (!hasPopover) return badgeEl

  return (
    <HoverCard openDelay={140} closeDelay={80}>
      <HoverCardTrigger asChild>{badgeEl}</HoverCardTrigger>
      <HoverCardContent side="top" align="start" className="flex flex-col gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <span
            aria-hidden="true"
            className={cn("size-2 shrink-0 rounded-full", DOT_CLASS[tone])}
          />
          <span>{text}</span>
        </div>
        {help && (
          <p className="leading-relaxed text-muted-foreground">{help}</p>
        )}
        {detailRows && detailRows.length > 0 && (
          <dl className="grid gap-1 border-t border-border pt-2">
            {detailRows.map((row, i) => (
              <div key={i} className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">{row.label}</dt>
                <dd className="font-mono font-medium text-foreground">
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {actionHint && (
          <div className="flex items-center gap-1 border-t border-border pt-1.5 text-[11px] font-medium text-info-foreground">
            <ArrowUpRightIcon className="size-3 shrink-0" />
            <span>{actionHint}</span>
          </div>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}

export function EnumBadge({
  kind,
  value,
  dot = false,
  detailRows,
  actionHint,
  onClick,
}: {
  kind: LabelKind
  value: string | null | undefined
  dot?: boolean
  detailRows?: HoverDetailRow[]
  actionHint?: string
  onClick?: () => void
}) {
  const { lang } = useSentinel()
  const raw = value == null ? "" : String(value)
  if (!raw) return <span className="text-muted-foreground">—</span>
  return (
    <ToneBadge
      text={labelOf(lang, kind, raw)}
      tone={toneOf(kind, raw)}
      dot={dot}
      help={tipOf(lang, kind, raw)}
      detailRows={detailRows}
      actionHint={actionHint}
      onClick={onClick}
    />
  )
}

interface ResultBadgeProps {
  result: Partial<Result>
  onClick?: () => void
}

export function ResultBadge(props: ResultBadgeProps) {
  const { msg } = useSentinel()
  if (!props.result.isolated) return <VerdictBadge {...props} />
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <VerdictBadge {...props} />
      <ToneBadge
        text={msg.isolation.badge}
        tone="violet"
        help={msg.isolation.resultTip}
        onClick={props.onClick}
      />
    </span>
  )
}

function VerdictBadge({ result, onClick }: ResultBadgeProps) {
  const { lang, msg } = useSentinel()
  const actionHint = onClick ? msg.app.actions.clickToDetail : undefined

  const rows: HoverDetailRow[] = []
  if (result.model) rows.push({ label: msg.detail.target, value: result.model })
  if (result.top) {
    rows.push({
      label: msg.detail.fingerprint,
      value: fingerprintLabel(lang, result),
    })
  }
  if (result.error && !inProgress(result)) {
    rows.push({ label: msg.detail.reason, value: checkError(lang, result.error) })
  }

  if (inProgress(result)) {
    return (
      <EnumBadge
        kind="jobStatus"
        value="running"
        dot
        detailRows={rows}
        actionHint={actionHint}
        onClick={onClick}
      />
    )
  }
  if (result.error === "budget") {
    return (
      <ToneBadge
        text={msg.labels.flags.lowBudget}
        tone="warning"
        dot
        help={checkError(lang, result.error)}
        actionHint={actionHint}
        onClick={onClick}
      />
    )
  }
  if (result.partial && result.top) {
    return (
      <ToneBadge
        text={msg.labels.flags.partialFingerprint}
        tone="warning"
        dot
        help={msg.tips.partialRefOnly}
        detailRows={rows}
        actionHint={actionHint}
        onClick={onClick}
      />
    )
  }
  if (result.error === "timeout") {
    return (
      <ToneBadge
        text={msg.labels.flags.timedOut}
        tone="danger"
        dot
        help={checkError(lang, "timeout")}
        detailRows={rows}
        actionHint={actionHint}
        onClick={onClick}
      />
    )
  }

  return (
    <EnumBadge
      kind="verdict"
      value={isScreened(result) ? "screened" : result.verdict}
      dot
      detailRows={rows}
      actionHint={actionHint}
      onClick={onClick}
    />
  )
}

export function AccountResultBadge({
  account,
  onClick,
}: {
  account: Account
  onClick: () => void
}) {
  const { msg } = useSentinel()
  if (!account.disabled || !account.observing) {
    return <ResultValueBadge value={account.last_result} onClick={onClick} />
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {account.isolated_result ? (
        <EnumBadge
          kind="verdict"
          value={account.isolated_result}
          dot
          actionHint={msg.app.actions.clickToHistory}
          onClick={onClick}
        />
      ) : (
        <span className="text-muted-foreground">{msg.isolation.noResult}</span>
      )}
      <ToneBadge text={msg.isolation.badge} tone="violet" help={msg.isolation.resultTip} />
    </span>
  )
}

export function ResultValueBadge({
  value,
  onClick,
}: {
  value: string | number | null | undefined
  onClick?: () => void
}) {
  const { lang, msg } = useSentinel()
  if (value === null || value === undefined || value === "") {
    return <span className="text-muted-foreground">—</span>
  }
  const text = String(value)
  if (typeof value === "number" || /^\d+$/.test(text)) {
    if (toDate(value)) return <span className="font-mono text-xs">{fmtTime(lang, value)}</span>
  }
  if (text === "matched") {
    return (
      <ToneBadge
        text={msg.labels.flags.passed}
        tone="success"
        dot
        help={msg.tips.passedMayBeAudio}
        actionHint={onClick ? msg.app.actions.clickToHistory : undefined}
        onClick={onClick}
      />
    )
  }
  return (
    <EnumBadge
      kind="verdict"
      value={text}
      dot
      actionHint={onClick ? msg.app.actions.clickToHistory : undefined}
      onClick={onClick}
    />
  )
}

export function ConfidenceBar({
  probability,
  className,
}: {
  probability?: number | null
  className?: string
}) {
  const pct = pctValue(probability)
  if (pct === null || !probability || probability <= 0) {
    return <span className="font-mono text-xs text-muted-foreground">—</span>
  }
  const toneClass =
    probability >= 0.8
      ? "[&>[data-slot=progress-indicator]]:bg-viz-success"
      : probability >= 0.5
        ? "[&>[data-slot=progress-indicator]]:bg-warning"
        : "[&>[data-slot=progress-indicator]]:bg-viz-failure"

  return (
    <div className={cn("inline-flex items-center gap-1.5", className)}>
      <Progress value={pct} className={cn("h-1.5 w-12", toneClass)} />
      <span className="font-mono text-[11.5px] text-muted-foreground">
        {probabilityLabel(probability)}
      </span>
    </div>
  )
}

export function PriorityChip({
  priority,
  original,
}: {
  priority: number
  original: number | null
}) {
  const { msg } = useSentinel()
  const changed = original !== null && Number(original) !== Number(priority)

  return (
    <HoverCard openDelay={160} closeDelay={80}>
      <HoverCardTrigger asChild>
        <div className="inline-flex cursor-help items-center gap-1 font-mono text-xs">
          <Badge variant={changed ? "warning" : "neutral"} className="font-mono">
            {priority}
          </Badge>
          {changed && (
            <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground">
              <ArrowRightIcon className="size-2.5 rotate-180" />
              {original}
            </span>
          )}
        </div>
      </HoverCardTrigger>
      <HoverCardContent side="top" className="flex flex-col gap-1.5">
        <p className="text-muted-foreground">{msg.tips.priorityHigherFirst}</p>
        {changed && (
          <div className="flex items-center justify-between border-t border-border pt-1.5 font-mono">
            <span className="text-muted-foreground">{msg.accounts.drawer.priority}</span>
            <span>
              {original} → {priority}
            </span>
          </div>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}

export function BudgetPill({
  used,
  limit,
  onClick,
}: {
  used: number
  limit: number
  onClick?: () => void
}) {
  const { msg } = useSentinel()
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
  const nearCap = limit > 0 && pct >= 85

  const trigger = (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-8 items-center gap-2 rounded-full border border-border bg-card px-2.5 font-mono text-xs transition-colors hover:border-input",
        nearCap ? "border-warning-border text-warning-foreground" : "text-muted-foreground hover:text-foreground"
      )}
    >
      {limit > 0 ? (
        <>
          <Progress
            value={pct}
            className={cn(
              "h-1.5 w-10",
              nearCap && "[&>[data-slot=progress-indicator]]:bg-warning"
            )}
          />
          <span>
            {used}/{limit}
          </span>
        </>
      ) : (
        <>
          <span>{used}</span>
          <span className="text-muted-foreground/60">/</span>
          <InfinityIcon className="size-3.5" />
        </>
      )}
    </button>
  )

  return (
    <HoverCard openDelay={140} closeDelay={80}>
      <HoverCardTrigger asChild>{trigger}</HoverCardTrigger>
      <HoverCardContent side="bottom" align="end" className="flex flex-col gap-2">
        <div className="flex items-center justify-between font-semibold">
          <span>{msg.overview.metrics.callsToday}</span>
          <span className="font-mono">
            {used} / {limit || msg.overview.metrics.unlimited}
          </span>
        </div>
        {limit > 0 && <Progress value={pct} className="h-1.5" />}
        <p className="text-muted-foreground">{msg.tips.budgetReset}</p>
        {onClick && (
          <div className="flex items-center gap-1 border-t border-border pt-1.5 text-[11px] font-medium text-info-foreground">
            <ArrowUpRightIcon className="size-3" />
            <span>{msg.app.actions.clickToBudget}</span>
          </div>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}
