import * as React from "react"
import { cn } from "cn"
import {
  ActivityIcon,
  AlertCircleIcon,
  BarChart3Icon,
  ChevronDownIcon,
  DownloadIcon,
  FilterIcon,
  HistoryIcon,
  ListIcon,
  RotateCcwIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { CollapsibleCard } from "@/components/sentinel/CollapsibleCard"
import {
  ConfidenceBar,
  EnumBadge,
  ResultBadge,
  ToneBadge,
} from "@/components/sentinel/StatusBadge"
import { useSentinel, type HistoryPreset } from "@/context/sentinel-context"
import { TrendChart } from "@/components/sentinel/TrendChart"
import { AuthError } from "@/lib/api"
import {
  CSV_COLUMNS,
  accountNameText,
  arr,
  csvCell,
  downloadFile,
  exportStamp,
  fingerprintLabel,
  fmtPercent,
  fmtTime,
  inProgress,
  int,
  isScreened,
  parseDateTimeInput,
  trendTotals,
} from "@/lib/format"
import { checkError, fmtMsg } from "@/lib/i18n"
import type { HistoryResponse, Result, TrendResponse, TrendRow } from "@/types/api"

const ALL_ACCOUNTS_VALUE = "__all__"

interface FilterState {
  from: string
  to: string
  account: string
  job: string
  limit: number
  offset: number
}

function presetToFilters(preset: HistoryPreset, limit: number): FilterState {
  return {
    from: "",
    to: "",
    account: preset.account || "",
    job: preset.job || "",
    limit,
    offset: 0,
  }
}

export function HistoryPage() {
  const {
    lang,
    msg,
    accounts,
    acctLabel,
    apiCall,
    handleAuthLost,
    confirm,
    loadState,
    openAccountDrawer,
    openDetail,
    historyEpoch,
    historyPreset,
  } = useSentinel()

  const [filterRecord, setFilterRecord] = React.useState<{
    state: FilterState
    presetSeq: number
  }>(() => ({
    state: historyPreset
      ? presetToFilters(historyPreset, 100)
      : { from: "", to: "", account: "", job: "", limit: 100, offset: 0 },
    presetSeq: historyPreset?.seq ?? 0,
  }))

  const filters: FilterState =
    historyPreset && historyPreset.seq > filterRecord.presetSeq
      ? presetToFilters(historyPreset, filterRecord.state.limit)
      : filterRecord.state

  const [moreOpen, setMoreOpen] = React.useState(false)
  const [rows, setRows] = React.useState<Result[]>([])
  const [total, setTotal] = React.useState(0)
  const [trend, setTrend] = React.useState<TrendRow[]>([])
  const [loaded, setLoaded] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState("")
  const [trendError, setTrendError] = React.useState("")
  const [exporting, setExporting] = React.useState(false)
  const [clearing, setClearing] = React.useState(false)

  const latestQuery = React.useRef<symbol | null>(null)
  const filtersRef = React.useRef(filters)
  const historyPresetRef = React.useRef(historyPreset)
  React.useEffect(() => {
    filtersRef.current = filters
    historyPresetRef.current = historyPreset
  })

  const setFilters = React.useCallback(
    (updater: FilterState | ((prev: FilterState) => FilterState)) => {
      const activeSeq = historyPresetRef.current?.seq ?? 0
      setFilterRecord((prev) => {
        const base =
          historyPresetRef.current &&
          historyPresetRef.current.seq > prev.presetSeq
            ? presetToFilters(historyPresetRef.current, prev.state.limit)
            : prev.state
        const next = typeof updater === "function" ? updater(base) : updater
        return { state: next, presetSeq: activeSeq }
      })
    },
    []
  )

  const buildPayload = React.useCallback(
    (f: FilterState, includePaging: boolean): Record<string, unknown> => {
      const from = parseDateTimeInput(f.from)
      const to = parseDateTimeInput(f.to)
      if (Number.isNaN(from) || Number.isNaN(to)) {
        throw new Error(msg.validation.invalidTimeFormat)
      }
      if (from && to && from > to) {
        throw new Error(msg.validation.fromAfterTo)
      }
      const payload: Record<string, unknown> = {}
      if (from) payload.from = from
      if (to) payload.to = to
      if (f.account.trim()) payload.account = f.account.trim()
      if (f.job.trim()) payload.job = f.job.trim()
      if (includePaging) {
        payload.offset = Math.max(0, int(f.offset, 0))
        payload.limit = Math.min(500, Math.max(1, int(f.limit, 100)))
      }
      return payload
    },
    [msg.validation.fromAfterTo, msg.validation.invalidTimeFormat]
  )

  const query = React.useCallback(
    async (override?: FilterState) => {
      const request = Symbol()
      latestQuery.current = request
      const execute = async (f: FilterState) => {
        let payload: Record<string, unknown>
        try {
          payload = buildPayload(f, true)
        } catch (err) {
          setLoading(false)
          setError(err instanceof Error ? err.message : String(err))
          return
        }
        const trendPayload = { ...payload }
        delete trendPayload.offset
        delete trendPayload.limit

        setLoading(true)
        setError("")
        setTrendError("")

        const [histRes, trendRes] = await Promise.allSettled([
          apiCall<HistoryResponse>("history", payload),
          apiCall<TrendResponse>("trend", trendPayload),
        ])

        // A later account/job jump takes precedence over a slower previous query.
        if (latestQuery.current !== request) return
        setLoading(false)

        if (histRes.status === "fulfilled") {
          const nextRows = arr(histRes.value.rows)
          const nextTotal = Math.max(0, int(histRes.value.total, nextRows.length))
          if (f.offset > 0 && nextTotal > 0 && nextRows.length === 0) {
            const resetPage = { ...f, offset: 0 }
            setFilters(resetPage)
            await execute(resetPage)
            return
          }
          setRows(nextRows)
          setTotal(nextTotal)
          setLoaded(true)
        } else {
          const err = histRes.reason
          if (err instanceof AuthError) {
            handleAuthLost(err.message)
            return
          }
          setError(err instanceof Error ? err.message : msg.history.loadFailed)
        }

        if (trendRes.status === "fulfilled") {
          setTrend(arr(trendRes.value.rows))
        } else {
          const err = trendRes.reason
          if (err instanceof AuthError) {
            handleAuthLost(err.message)
            return
          }
          setTrendError(err instanceof Error ? err.message : msg.history.loadFailed)
        }
      }

      await execute(override ?? filtersRef.current)
    },
    [apiCall, buildPayload, handleAuthLost, msg.history.loadFailed, setFilters]
  )

  // Query on mount, job completion, or incoming deep-link preset
  const presetSeq = historyPreset?.seq ?? 0
  React.useEffect(() => {
    void query()
    return () => {
      latestQuery.current = null
    }
  }, [historyEpoch, presetSeq, query])

  const applyQuickRange = React.useCallback(
    (days: number) => {
      const start = new Date(Date.now() - days * 86_400_000)
      const localIso = new Date(start.getTime() - start.getTimezoneOffset() * 60_000)
        .toISOString()
        .slice(0, 16)
      const next: FilterState = {
        ...filtersRef.current,
        from: localIso,
        to: "",
        offset: 0,
      }
      setFilters(next)
      void query(next)
    },
    [query, setFilters]
  )

  const patchAndQuery = (patch: Partial<FilterState>) => {
    const next: FilterState = { ...filters, ...patch, offset: 0 }
    setFilters(next)
    void query(next)
  }

  const handleReset = () => {
    const next: FilterState = {
      from: "",
      to: "",
      account: "",
      job: "",
      limit: 100,
      offset: 0,
    }
    setFilters(next)
    void query(next)
  }

  const handlePage = (delta: number) => {
    const limit = Math.min(500, Math.max(1, int(filters.limit, 100)))
    const nextOffset = filters.offset + delta * limit
    if (nextOffset < 0) return
    const next = { ...filters, offset: nextOffset }
    setFilters(next)
    void query(next)
  }

  const handleExport = async (kind: "csv" | "json") => {
    if (exporting) return
    let base: Record<string, unknown>
    try {
      base = buildPayload(filters, false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
      return
    }
    setExporting(true)
    try {
      const collected: Result[] = []
      const limit = 500
      let offset = 0
      let grandTotal = Infinity
      let pages = 0
      while (offset < grandTotal && pages < 100) {
        pages += 1
        const res = await apiCall<HistoryResponse>("history", {
          ...base,
          offset,
          limit,
        })
        const page = arr(res.rows)
        grandTotal = Math.max(0, int(res.total, collected.length + page.length))
        if (!page.length) break
        for (const row of page) {
          collected.push({
            ...row,
            screened: isScreened(row),
            partial: Boolean(row.partial),
          })
        }
        offset += page.length
        if (collected.length >= grandTotal || page.length < limit) break
      }

      if (kind === "json") {
        const payload = {
          exported_at: new Date().toISOString(),
          filters: base,
          total: collected.length,
          rows: collected,
        }
        downloadFile(
          `codex-sentinel-history-${exportStamp()}.json`,
          JSON.stringify(payload, null, 2) + "\n",
          "application/json;charset=utf-8"
        )
      } else {
        const lines = [CSV_COLUMNS.join(",")]
        for (const row of collected) {
          lines.push(CSV_COLUMNS.map((key) => csvCell(row[key])).join(","))
        }
        downloadFile(
          `codex-sentinel-history-${exportStamp()}.csv`,
          "\ufeff" + lines.join("\r\n") + "\r\n",
          "text/csv;charset=utf-8"
        )
      }
      toast.success(fmtMsg(msg.history.exported, { count: collected.length }))
    } catch (err) {
      if (err instanceof AuthError) {
        handleAuthLost(err.message)
        return
      }
      toast.error(err instanceof Error ? err.message : msg.history.exportFailed)
    } finally {
      setExporting(false)
    }
  }

  const handleClear = async () => {
    if (clearing) return
    if (!filters.from || !filters.to) {
      setMoreOpen(true)
      toast.error(msg.history.clearNeedRange)
      requestAnimationFrame(() =>
        document.getElementById(!filters.from ? "hist-from" : "hist-to")?.focus()
      )
      return
    }
    const from = parseDateTimeInput(filters.from)
    const to = parseDateTimeInput(filters.to)
    if (Number.isNaN(from) || Number.isNaN(to)) {
      toast.error(msg.validation.invalidTimeFormat)
      return
    }
    if (from > to) {
      toast.error(msg.validation.fromAfterTo)
      return
    }
    const ok = await confirm({
      title: msg.history.clearTitle,
      message: fmtMsg(msg.history.clearConfirm, {
        from: fmtTime(lang, from),
        to: fmtTime(lang, to),
      }),
      confirmLabel: msg.history.clearBtn,
      danger: true,
    })
    if (!ok) return
    setClearing(true)
    try {
      await apiCall("clear", { from, to })
      const resetOffset = { ...filters, offset: 0 }
      setFilters(resetOffset)
      await loadState({ silent: true })
      toast.success(msg.history.cleared)
      await query(resetOffset)
    } catch (err) {
      if (err instanceof AuthError) {
        handleAuthLost(err.message)
        return
      }
      toast.error(err instanceof Error ? err.message : msg.history.clearFailed)
    } finally {
      setClearing(false)
    }
  }

  const start = filters.offset + 1
  const end = filters.offset + rows.length
  const hasPrev = filters.offset > 0
  const hasNext = filters.offset + rows.length < total
  const unknownAccountSelected =
    Boolean(filters.account) && !accounts.some((a) => a.id === filters.account)
  const hasActiveFilters = Boolean(
    filters.account || filters.job || filters.from || filters.to
  )

  const stats = React.useMemo(() => trendTotals(trend), [trend])
  const badRate = stats.total > 0 ? stats.bad / stats.total : 0

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-bold tracking-tight">
            {msg.history.title}
          </h1>
          {loaded && (
            <Badge variant="neutral" className="font-mono">
              {total}
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={exporting}
            onClick={() => void handleExport("csv")}
          >
            <DownloadIcon data-icon="inline-start" />
            {msg.history.exportCsv}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={exporting}
            onClick={() => void handleExport("json")}
          >
            <DownloadIcon data-icon="inline-start" />
            {msg.history.exportJson}
          </Button>
        </div>
      </div>

      {/* Collapsible Filters Card with removable active filter chips */}
      <CollapsibleCard
        title={msg.history.filterTitle}
        icon={FilterIcon}
        summary={
          hasActiveFilters ? (
            <>
              {filters.account && (
                <Badge variant="info" className="gap-1 pr-1">
                  <span>
                    {fmtMsg(msg.history.chipAccount, {
                      name: acctLabel(filters.account),
                    })}
                  </span>
                  <button
                    type="button"
                    aria-label={msg.app.actions.clear}
                    onClick={() => patchAndQuery({ account: "" })}
                    className="rounded-full p-0.5 hover:bg-background/30"
                  >
                    <XIcon className="size-3" />
                  </button>
                </Badge>
              )}
              {filters.job && (
                <Badge variant="violet" className="gap-1 pr-1 font-mono">
                  <span>{fmtMsg(msg.history.chipJob, { id: filters.job })}</span>
                  <button
                    type="button"
                    aria-label={msg.app.actions.clear}
                    onClick={() => patchAndQuery({ job: "" })}
                    className="rounded-full p-0.5 hover:bg-background/30"
                  >
                    <XIcon className="size-3" />
                  </button>
                </Badge>
              )}
              {filters.from && (
                <Badge variant="neutral" className="gap-1 pr-1 font-mono">
                  <span>
                    {fmtMsg(msg.history.chipFrom, {
                      time: filters.from.replace("T", " "),
                    })}
                  </span>
                  <button
                    type="button"
                    aria-label={msg.app.actions.clear}
                    onClick={() => patchAndQuery({ from: "" })}
                    className="rounded-full p-0.5 hover:bg-background/30"
                  >
                    <XIcon className="size-3" />
                  </button>
                </Badge>
              )}
              {filters.to && (
                <Badge variant="neutral" className="gap-1 pr-1 font-mono">
                  <span>
                    {fmtMsg(msg.history.chipTo, {
                      time: filters.to.replace("T", " "),
                    })}
                  </span>
                  <button
                    type="button"
                    aria-label={msg.app.actions.clear}
                    onClick={() => patchAndQuery({ to: "" })}
                    className="rounded-full p-0.5 hover:bg-background/30"
                  >
                    <XIcon className="size-3" />
                  </button>
                </Badge>
              )}
            </>
          ) : null
        }
        action={
          hasActiveFilters ? (
            <Button size="sm" variant="ghost" onClick={handleReset}>
              <RotateCcwIcon data-icon="inline-start" />
              {msg.app.actions.reset}
            </Button>
          ) : undefined
        }
      >
        <form
          onSubmit={(ev) => {
            ev.preventDefault()
            const next = { ...filters, offset: 0 }
            setFilters(next)
            void query(next)
          }}
          className="flex flex-col gap-3"
          noValidate
        >
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                [1, msg.history.range24h],
                [7, msg.history.range7d],
                [30, msg.history.range30d],
              ] as const
            ).map(([days, label]) => (
              <Button
                key={days}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => applyQuickRange(days)}
              >
                {label}
              </Button>
            ))}

            <Select
              value={filters.account || ALL_ACCOUNTS_VALUE}
              onValueChange={(v) =>
                patchAndQuery({ account: v === ALL_ACCOUNTS_VALUE ? "" : v })
              }
            >
              <SelectTrigger
                size="sm"
                className="max-w-full bg-card sm:max-w-72"
                aria-label={msg.history.colAccount}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={ALL_ACCOUNTS_VALUE}>
                    {msg.history.allAccounts}
                  </SelectItem>
                  {accounts
                    .filter((account) => Boolean(account.id))
                    .map((account) => (
                      <SelectItem key={account.id} value={account.id}>
                        {accountNameText(account)} · {account.id}
                      </SelectItem>
                    ))}
                  {unknownAccountSelected && (
                    <SelectItem value={filters.account}>
                      {acctLabel(filters.account)} · {filters.account}
                    </SelectItem>
                  )}
                </SelectGroup>
              </SelectContent>
            </Select>

            <Button type="submit" size="sm" variant="secondary">
              <SearchIcon data-icon="inline-start" />
              {msg.app.actions.search}
            </Button>
          </div>

          <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="flex w-full items-center justify-between py-0.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
              >
                <span>{msg.history.moreFilters}</span>
                <ChevronDownIcon
                  className={cn(
                    "size-4 transition-transform",
                    moreOpen && "rotate-180"
                  )}
                />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-3 pt-2.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field>
                  <FieldLabel
                    htmlFor="hist-from"
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    {msg.history.from}
                  </FieldLabel>
                  <Input
                    id="hist-from"
                    type="datetime-local"
                    value={filters.from}
                    onChange={(e) =>
                      setFilters({ ...filters, from: e.target.value })
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel
                    htmlFor="hist-to"
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    {msg.history.to}
                  </FieldLabel>
                  <Input
                    id="hist-to"
                    type="datetime-local"
                    value={filters.to}
                    onChange={(e) =>
                      setFilters({ ...filters, to: e.target.value })
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel
                    htmlFor="hist-job"
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    {msg.history.jobId}
                  </FieldLabel>
                  <Input
                    id="hist-job"
                    className="font-mono"
                    autoComplete="off"
                    value={filters.job}
                    onChange={(e) =>
                      setFilters({ ...filters, job: e.target.value })
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel
                    htmlFor="hist-limit"
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    {msg.history.pageSize}
                  </FieldLabel>
                  <Select
                    value={String(filters.limit)}
                    onValueChange={(v) =>
                      setFilters({ ...filters, limit: Number(v) })
                    }
                  >
                    <SelectTrigger id="hist-limit" className="w-full bg-card">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {[50, 100, 200, 500].map((n) => (
                          <SelectItem key={n} value={String(n)}>
                            {n}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm">
                  {msg.app.actions.search}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={handleReset}
                >
                  {msg.app.actions.reset}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="sm:ml-auto"
                  disabled={clearing}
                  onClick={() => void handleClear()}
                >
                  {clearing ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <Trash2Icon data-icon="inline-start" />
                  )}
                  {msg.history.deleteRange}
                </Button>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </form>
      </CollapsibleCard>

      {/* Collapsible Trend Card with inline summary KPIs */}
      <CollapsibleCard
        title={msg.history.trendTitle}
        icon={BarChart3Icon}
        summary={
          stats.total > 0 ? (
            <>
              <Badge variant="neutral" className="font-mono">
                {msg.history.statTotal} {stats.total}
              </Badge>
              <Badge variant="success" className="font-mono">
                {msg.history.statMatched} {stats.matched}
              </Badge>
              <Badge
                variant={stats.bad > 0 ? "danger" : "neutral"}
                className="font-mono"
              >
                {msg.history.statBad} {stats.bad}
              </Badge>
              <Badge
                variant={
                  badRate >= 0.2 ? "danger" : badRate > 0 ? "warning" : "neutral"
                }
                className="font-mono"
              >
                {msg.history.statRate} {fmtPercent(badRate)}
              </Badge>
            </>
          ) : null
        }
        action={
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-[3px] bg-viz-success"
                aria-hidden="true"
              />
              {msg.history.legendMatched}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-[3px] bg-viz-failure"
                aria-hidden="true"
              />
              {msg.history.legendBad}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-[3px] bg-muted-foreground/45"
                aria-hidden="true"
              />
              {msg.history.legendOther}
            </span>
          </div>
        }
      >
        {loading && !loaded ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
            <Spinner />
            <span>{msg.history.loadingTrend}</span>
          </div>
        ) : trendError ? (
          <Alert variant="destructive">
            <AlertCircleIcon />
            <AlertDescription>{trendError}</AlertDescription>
          </Alert>
        ) : !trend.length ? (
          <Empty className="py-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ActivityIcon />
              </EmptyMedia>
              <EmptyTitle>{msg.history.noTrend}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <TrendChart rows={trend} />
        )}
      </CollapsibleCard>

      {/* Collapsible Results Card */}
      <CollapsibleCard
        title={msg.history.resultsTitle}
        icon={ListIcon}
        flush
        summary={
          loaded ? (
            <Badge variant="neutral" className="font-mono">
              {total}
            </Badge>
          ) : null
        }
      >
        {loading && !loaded ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
            <Spinner />
            <span>{msg.history.loadingResults}</span>
          </div>
        ) : error ? (
          <div className="p-4">
            <Alert variant="destructive">
              <AlertCircleIcon />
              <AlertTitle>{msg.history.loadFailed}</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
              <AlertAction>
                <Button size="xs" variant="outline" onClick={() => void query()}>
                  {msg.app.actions.retry}
                </Button>
              </AlertAction>
            </Alert>
          </div>
        ) : !loaded ? (
          <div className="p-4">
            <Empty className="py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <HistoryIcon />
                </EmptyMedia>
                <EmptyTitle>{msg.history.notLoaded}</EmptyTitle>
                <EmptyDescription>{msg.history.notLoadedDesc}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          </div>
        ) : !rows.length ? (
          <div className="p-4">
            <Empty className="py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <HistoryIcon />
                </EmptyMedia>
                <EmptyTitle>{msg.history.emptyTitle}</EmptyTitle>
                <EmptyDescription>{msg.history.emptyDesc}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          </div>
        ) : (
          <>
            <Table className="min-w-[780px] text-xs">
              <TableHeader className="bg-surface-subtle">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">{msg.history.colTime}</TableHead>
                  <TableHead>{msg.history.colAccount}</TableHead>
                  <TableHead>{msg.history.colResult}</TableHead>
                  <TableHead>{msg.history.colModel}</TableHead>
                  <TableHead>{msg.history.colFingerprint}</TableHead>
                  <TableHead>{msg.history.colSource}</TableHead>
                  <TableHead className="pr-4 text-right">
                    <span className="sr-only">{msg.app.actions.details}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const changed =
                    !r.isolated && Number(r.priority_before) !== Number(r.priority_after)
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="pl-4 font-mono whitespace-nowrap text-muted-foreground">
                        {fmtTime(lang, r.time)}
                      </TableCell>
                      <TableCell
                        className="font-semibold break-all whitespace-normal"
                        title={r.account}
                      >
                        <button
                          type="button"
                          onClick={() => openAccountDrawer(r.account)}
                          className="text-left transition-colors hover:text-info-foreground"
                        >
                          {r.name || acctLabel(r.account) || "—"}
                        </button>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <div className="flex flex-wrap items-center gap-1">
                          <ResultBadge
                            result={r}
                            onClick={() => openDetail(r.id)}
                          />
                          {r.error && r.partial && r.top && !inProgress(r) && (
                            <ToneBadge
                              text={checkError(lang, r.error)}
                              tone="neutral"
                            />
                          )}
                          {changed && (
                            <ToneBadge
                              text={`${r.priority_before} → ${r.priority_after}`}
                              tone="warning"
                              help={msg.tips.priorityHigherFirst}
                              className="font-mono"
                            />
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        {r.model ? (
                          <Badge variant="neutral" className="font-mono">
                            {r.model}
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {r.mode === "question" ? (
                          <Button size="xs" variant="outline" onClick={() => openDetail(r.id)}>
                            <span className="max-w-48 truncate">{r.preset || msg.labels.mode.question}</span>
                          </Button>
                        ) : r.top ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono">{r.top}</span>
                            <ConfidenceBar probability={r.probability} />
                          </div>
                        ) : (
                          <span className="font-mono text-muted-foreground">
                            {fingerprintLabel(lang, r)}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {r.source ? (
                          <EnumBadge kind="source" value={r.source} />
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => openDetail(r.id)}
                        >
                          {r.mode === "question" ? msg.detail.question.view : msg.app.actions.details}
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-subtle px-4 py-2.5 text-xs">
              <span className="font-mono text-muted-foreground">
                {fmtMsg(msg.history.pager, { start, end, total })}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!hasPrev || loading}
                  onClick={() => handlePage(-1)}
                >
                  {msg.history.prev}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!hasNext || loading}
                  onClick={() => handlePage(1)}
                >
                  {msg.history.next}
                </Button>
              </div>
            </div>
          </>
        )}
      </CollapsibleCard>
    </div>
  )
}
