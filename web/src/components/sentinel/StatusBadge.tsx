import { Badge } from "@/components/ui/badge"
import { TipWrapper } from "@/components/sentinel/HelpTip"
import { useSentinel } from "@/context/sentinel-context"
import { fmtTime, inProgress, isScreened, toDate } from "@/lib/format"
import { checkError, labelOf, tipOf, toneOf, type LabelKind } from "@/lib/i18n"
import type { BadgeTone } from "@/types/api"

export function ToneBadge({
  text,
  tone = "neutral",
  help,
}: {
  text: string
  tone?: BadgeTone
  help?: string
}) {
  const badge = (
    <Badge
      variant={tone}
      className={help ? "cursor-help" : undefined}
    >
      {text}
    </Badge>
  )
  return <TipWrapper text={help}>{badge}</TipWrapper>
}

export function EnumBadge({
  kind,
  value,
}: {
  kind: LabelKind
  value: string | null | undefined
}) {
  const { lang } = useSentinel()
  const raw = value == null ? "" : String(value)
  if (!raw) return <span className="text-muted-foreground">—</span>
  return (
    <ToneBadge
      text={labelOf(lang, kind, raw)}
      tone={toneOf(kind, raw)}
      help={tipOf(lang, kind, raw)}
    />
  )
}

export function ResultBadge({
  result,
}: {
  result: {
    screened?: boolean
    reason?: string
    verdict?: string
    error?: string
    partial?: boolean
    top?: string
  }
}) {
  const { lang, t } = useSentinel()
  if (inProgress(result)) return <EnumBadge kind="jobStatus" value="running" />
  if (result.error === "budget") {
    return (
      <ToneBadge
        text={t("预算不足", "Low budget")}
        tone="warning"
        help={checkError(lang, result.error)}
      />
    )
  }
  if (result.partial && result.top) {
    return (
      <ToneBadge
        text={t("部分指纹", "Partial fingerprint")}
        tone="warning"
        help={t("仅供参考，不计入调权。", "For reference only. No priority vote.")}
      />
    )
  }
  if (result.error === "timeout") {
    return <ToneBadge text={t("超时", "Timed out")} tone="danger" />
  }
  return <EnumBadge kind="verdict" value={isScreened(result) ? "screened" : result.verdict} />
}

export function ResultValueBadge({ value }: { value: string | number | null | undefined }) {
  const { lang, t } = useSentinel()
  if (value === null || value === undefined || value === "") {
    return <span className="text-muted-foreground">—</span>
  }
  const text = String(value)
  if (typeof value === "number" || /^\d+$/.test(text)) {
    if (toDate(value)) return <span>{fmtTime(lang, value)}</span>
  }
  if (text === "matched") {
    return (
      <ToneBadge
        text={t("通过", "Passed")}
        tone="success"
        help={t(
          "可能仅通过音频初筛。请查看记录确认指纹。",
          "May include audio-only passes. See history for fingerprints."
        )}
      />
    )
  }
  return <EnumBadge kind="verdict" value={text} />
}
