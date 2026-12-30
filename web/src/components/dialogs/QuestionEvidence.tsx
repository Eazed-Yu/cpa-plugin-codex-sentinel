import * as React from "react"
import { CopyIcon, LocateFixedIcon } from "lucide-react"
import { toast } from "sonner"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useSentinel } from "@/context/sentinel-context"
import { fmtMsg } from "@/lib/i18n"
import type { DetailResponse } from "@/types/api"

function CopyText({ label, value }: { label: string; value: string }) {
  const { msg } = useSentinel()
  const t = msg.detail.question
  const title = fmtMsg(t.copy, { label })
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(fmtMsg(t.copied, { label }))
    } catch {
      toast.error(t.copyFailed)
    }
  }
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={title}
      title={title}
      onClick={() => void copy()}
    >
      <CopyIcon />
    </Button>
  )
}

export function QuestionEvidence({ data }: { data: DetailResponse }) {
  const { msg } = useSentinel()
  const t = msg.detail.question
  const labels = msg.manual.question
  const { result, question } = data
  const sample = data.samples?.find((entry) => entry.kind === "question")
  const answer = sample?.answer ?? ""
  const mark = React.useRef<HTMLElement>(null)
  // Offsets come from the server's actual RE2 match, not the current preset.
  const chars = Array.from(answer)
  const [start, end] = sample?.match_range ?? [-1, -1]
  const hit =
    result.verdict === "rule_match" &&
    start >= 0 &&
    start <= end &&
    end <= chars.length
  const matched = hit ? chars.slice(start, end).join("") : ""
  return (
    <section
      className="flex min-w-0 flex-col gap-3 text-sm [overflow-wrap:anywhere]"
      aria-label={msg.labels.mode.question}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge variant="violet">{msg.labels.mode.question}</Badge>
        {result.preset && <strong>{result.preset}</strong>}
        <span className="text-muted-foreground">
          {msg.detail.target} · {result.model}
        </span>
        {result.actual && (
          <span className="text-muted-foreground">
            {msg.detail.reported} · {result.actual}
          </span>
        )}
      </div>
      {!question ? (
        <Alert>
          <AlertDescription>{t.legacy}</AlertDescription>
        </Alert>
      ) : (
        <>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-center gap-1">
              <h4 className="font-semibold">{t.prompt}</h4>
              <CopyText label={t.prompt} value={question.prompt} />
            </div>
            <p className="max-h-36 overflow-auto whitespace-pre-wrap">
              {question.prompt}
            </p>
          </div>
          <div className="flex min-w-0 flex-col gap-2 rounded-lg border bg-surface-subtle p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <h4 className="mr-1 font-semibold">{t.rule}</h4>
              <Badge variant="neutral">{labels[question.match]}</Badge>
              <Badge variant="outline">
                {question.ignore_case ? labels.ignoreCase : t.caseSensitive}
              </Badge>
              <CopyText label={t.rule} value={question.pattern} />
            </div>
            <code className="whitespace-pre-wrap" dir="ltr">
              {question.pattern}
            </code>
            <p className="text-xs text-muted-foreground">{t.trim}</p>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <h4 className="font-semibold">{t.answer}</h4>
              {answer && <CopyText label={t.answer} value={answer} />}
              {hit && (
                <Button
                  size="xs"
                  variant="outline"
                  className="ml-auto"
                  onClick={() =>
                    mark.current?.scrollIntoView({ block: "center" })
                  }
                >
                  <LocateFixedIcon data-icon="inline-start" />
                  {t.locate}
                </Button>
              )}
            </div>
            {hit && (
              <div className="flex min-w-0 items-center gap-1 text-xs text-success-foreground">
                <span className="shrink-0">{t.first}</span>
                <code className="truncate">
                  {matched ? JSON.stringify(matched) : t.zero}
                </code>
                {matched && <CopyText label={t.first} value={matched} />}
              </div>
            )}
            {result.verdict === "rule_miss" && (
              <p className="text-xs text-warning-foreground">{t.miss}</p>
            )}
            {answer ? (
              <div
                className="max-h-80 overflow-auto rounded-lg border p-3 leading-relaxed whitespace-pre-wrap"
                dir="auto"
              >
                {hit ? (
                  <>
                    {chars.slice(0, start).join("")}
                    <mark
                      ref={mark}
                      className="rounded-sm bg-success-soft font-semibold text-success-foreground underline decoration-success underline-offset-2"
                    >
                      {matched || "▏"}
                    </mark>
                    {chars.slice(end).join("")}
                  </>
                ) : (
                  answer
                )}
              </div>
            ) : (
              <p className="text-muted-foreground">{t.noAnswer}</p>
            )}
          </div>
        </>
      )}
    </section>
  )
}
