import { useSentinel } from "@/context/sentinel-context"
import { fmtCount, fmtShortTime, fmtTime, num, trendTotals } from "@/lib/format"
import type { TrendRow } from "@/types/api"

export function TrendChart({ rows }: { rows: TrendRow[] }) {
  const { lang, t } = useSentinel()
  const sorted = [...rows].sort((a, b) => num(a.time) - num(b.time))
  const stats = trendTotals(sorted)

  const W = 760
  const H = 190
  const padL = 38
  const padR = 12
  const padT = 12
  const padB = 26
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const maxTotal = Math.max(1, ...sorted.map((row) => num(row.total)))
  const step = plotW / sorted.length
  const barW = Math.max(2, Math.min(26, step - (sorted.length > 48 ? 1 : 2)))

  const labelCount = Math.min(5, sorted.length)
  const labelIndices = Array.from(
    new Set(
      Array.from({ length: labelCount }, (_, i) =>
        labelCount === 1
          ? 0
          : Math.round((i * (sorted.length - 1)) / (labelCount - 1))
      )
    )
  )

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <div className="flex flex-col text-xs text-muted-foreground">
          <span>{t("总数", "Total")}</span>
          <strong className="font-mono text-base text-foreground">
            {fmtCount(lang, stats.total)}
          </strong>
        </div>
        <div className="flex flex-col text-xs text-muted-foreground">
          <span>{t("指纹符合", "Fingerprint matches")}</span>
          <strong className="font-mono text-base text-success-foreground">
            {fmtCount(lang, stats.matched)}
          </strong>
        </div>
        <div className="flex flex-col text-xs text-muted-foreground">
          <span>{t("异常", "Bad")}</span>
          <strong className="font-mono text-base text-danger-foreground">
            {fmtCount(lang, stats.bad)}
          </strong>
        </div>
        <div className="flex flex-col text-xs text-muted-foreground">
          <span>{t("异常率", "Bad rate")}</span>
          <strong className="font-mono text-base text-foreground">
            {stats.total
              ? `${Math.round((stats.bad / stats.total) * 1000) / 10}%`
              : "—"}
          </strong>
        </div>
      </div>

      <div className="overflow-x-auto">
        <svg
          className="block h-auto w-full min-w-0 md:min-w-[560px]"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={t("检测趋势图", "Test trend chart")}
        >
          {[0, 0.5, 1].map((ratio) => {
            const y = padT + plotH - ratio * plotH
            return (
              <g key={ratio}>
                <line
                  className="stroke-border"
                  strokeWidth={1}
                  strokeDasharray="3 4"
                  x1={padL}
                  x2={W - padR}
                  y1={y}
                  y2={y}
                />
                <text
                  className="fill-muted-foreground font-mono text-[11px]"
                  x={padL - 6}
                  y={y + 3}
                  textAnchor="end"
                >
                  {Math.round(maxTotal * ratio)}
                </text>
              </g>
            )
          })}

          {sorted.map((row, i) => {
            const rawTotal = Math.max(0, num(row.total))
            const rawBad = Math.min(rawTotal, Math.max(0, num(row.bad)))
            const rawMatched = Math.min(rawTotal - rawBad, Math.max(0, num(row.matched)))
            const rawOther = Math.max(0, rawTotal - rawBad - rawMatched)
            const x = padL + i * step + (step - barW) / 2
            const titleText = `${fmtTime(lang, row.time)} · ${t("总数", "total")} ${rawTotal} · ${t("异常", "bad")} ${rawBad} · ${t("指纹符合", "fingerprint matches")} ${rawMatched}`

            let y = padT + plotH
            const segments: Array<{ key: string; value: number; className: string }> = [
              { key: "matched", value: rawMatched, className: "fill-success" },
              { key: "bad", value: rawBad, className: "fill-danger" },
              { key: "other", value: rawOther, className: "fill-muted-foreground/55" },
            ]

            return (
              <g key={row.time}>
                {segments.map((seg) => {
                  if (seg.value <= 0) return null
                  const h = (seg.value / maxTotal) * plotH
                  y -= h
                  return (
                    <rect
                      key={seg.key}
                      className={seg.className}
                      x={x}
                      y={y}
                      width={barW}
                      height={Math.max(0.5, h)}
                      rx={1}
                    >
                      <title>{titleText}</title>
                    </rect>
                  )
                })}
              </g>
            )
          })}

          {labelIndices.map((idx) => {
            const x = padL + idx * step + step / 2
            const anchor =
              idx === 0 ? "start" : idx === sorted.length - 1 ? "end" : "middle"
            return (
              <text
                key={idx}
                className="fill-muted-foreground font-mono text-[11px]"
                x={x}
                y={H - 8}
                textAnchor={anchor}
              >
                {fmtShortTime(lang, sorted[idx].time)}
              </text>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
