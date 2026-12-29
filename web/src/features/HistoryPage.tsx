import * as React from "react"
import { cn } from "cn"
import {
  ActivityIcon,
  AlertCircleIcon,
  ChevronDownIcon,
  DownloadIcon,
  HistoryIcon,
} from "lucide-react"
import { toast } from "sonner"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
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
import { ResultBadge, ToneBadge } from "@/components/sentinel/StatusBadge"
import { TrendChart } from "@/components/sentinel/TrendChart"
import { useSentinel } from "@/context/sentinel-context"
import { AuthError } from "@/lib/api"
import {
  CSV_COLUMNS,
  accountNameText,
  arr,
  csvCell,
  downloadFile,
  exportStamp,
  fingerprintLabel,
  fmtTime,
  inProgress,
  int,
  isScreened,
  parseDateTimeInput,
} from "@/lib/format"
import { checkError, labelOf } from "@/lib/i18n"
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

export function HistoryPage() {
  const {
    lang,
    accounts,
    acctLabel,
    apiCall,
    handleAuthLost,
    confirm,
    loadState,
    openDetail,
    historyEpoch,
    t,
  } = useSentinel()

  const [filters, setFilters] = React.useState<FilterState>({
    from: "",
    to: "",
    account: "",
    job: "",
    limit: 100,
    offset: 0,
  })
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

  const filtersRef = React.useRef(filters)
  React.useEffect(() => {
    filtersRef.current = filters
  }, [filters])

  const buildPayload = React.useCallback(
    (f: FilterState, includePaging: boolean): Record<string, unknown> => {
      const from = parseDateTimeInput(f.from)
      const to = parseDateTimeInput(f.to)
      if (Number.isNaN(from) || Number.isNaN(to)) {
        throw new Error(
          t("时间格式无效，请重新选择时间。", "Invalid time format. Pick the times again.")
        )
      }
      if (from && to && from > to) {
        throw new Error(
          t("开始时间不能晚于结束时间。", "From cannot be later than To.")
        )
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
    [t]
  )

  const query = React.useCallback(
    async (override?: FilterState) => {
      const execute = async (f: FilterState) => {
        let payload: Record<string, unknown>
        try {
          payload = buildPayload(f, true)
        } catch (err) {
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
          setError(
            err instanceof Error
              ? err.message
              : t("加载历史失败。", "Failed to load history.")
          )
        }

        if (trendRes.status === "fulfilled") {
          setTrend(arr(trendRes.value.rows))
        } else {
          const err = trendRes.reason
          if (err instanceof AuthError) {
            handleAuthLost(err.message)
            return
          }
          setTrendError(
            err instanceof Error
              ? err.message
              : t("加载趋势失败。", "Failed to load trend.")
          )
        }
      }

      await execute(override ?? filtersRef.current)
    },
    [apiCall, buildPayload, handleAuthLost, t]
  )

  // Load on mount and when jobs complete (historyEpoch bumps)
  React.useEffect(() => {
    void query()
  }, [historyEpoch, query])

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
    [query]
  )

  const handleAccountSelect = (value: string) => {
    const next: FilterState = {
      ...filters,
      account: value === ALL_ACCOUNTS_VALUE ? "" : value,
      offset: 0,
    }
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
      toast.success(
        t(`已导出 ${collected.length} 条记录`, `Exported ${collected.length} results`)
      )
    } catch (err) {
      if (err instanceof AuthError) {
        handleAuthLost(err.message)
        return
      }
      toast.error(err instanceof Error ? err.message : t("导出失败", "Export failed"))
    } finally {
      setExporting(false)
    }
  }

  const handleClear = async () => {
    if (clearing) return
    if (!filters.from || !filters.to) {
      setMoreOpen(true)
      toast.error(
        t("请先选好开始时间和结束时间。", "Clearing requires both From and To.")
      )
      requestAnimationFrame(() =>
        document.getElementById(!filters.from ? "hist-from" : "hist-to")?.focus()
      )
      return
    }
    const from = parseDateTimeInput(filters.from)
    const to = parseDateTimeInput(filters.to)
    if (Number.isNaN(from) || Number.isNaN(to)) {
      toast.error(t("时间格式无效。", "Invalid time format."))
      return
    }
    if (from > to) {
      toast.error(t("开始时间不能晚于结束时间。", "From cannot be later than To."))
      return
    }
    const ok = await confirm({
      title: t("清空历史范围", "Clear history range"),
      message: t(
        `将永久删除 ${fmtTime(lang, from)} 至 ${fmtTime(lang, to)} 之间的检测结果与样本，无法撤销。`,
        `Permanently delete every result and sample between ${fmtTime(lang, from)} and ${fmtTime(lang, to)}. This cannot be undone.`
      ),
      confirmLabel: t("确认清空", "Clear"),
      danger: true,
    })
    if (!ok) return
    setClearing(true)
    try {
      await apiCall("clear", { from, to })
      const resetOffset = { ...filters, offset: 0 }
      setFilters(resetOffset)
      await loadState({ silent: true })
      toast.success(
        t("已清空指定范围的历史记录", "History cleared for the selected range")
      )
      await query(resetOffset)
    } catch (err) {
      if (err instanceof AuthError) {
        handleAuthLost(err.message)
        return
      }
      toast.error(err instanceof Error ? err.message : t("清空失败", "Clear failed"))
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

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-bold tracking-tight">
          {t("记录", "History")}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            disabled={exporting}
            onClick={() => void handleExport("csv")}
          >
            <DownloadIcon data-icon="inline-start" />
            {t("导出 CSV", "Export CSV")}
          </Button>
          <Button
            variant="outline"
            disabled={exporting}
            onClick={() => void handleExport("json")}
          >
            <DownloadIcon data-icon="inline-start" />
            {t("导出 JSON", "Export JSON")}
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent>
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
              {([
                [1, t("24 小时", "24 hours")],
                [7, t("7 天", "7 days")],
                [30, t("30 天", "30 days")],
              ] as const).map(([days, label]) => (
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
                onValueChange={handleAccountSelect}
              >
                <SelectTrigger
                  size="sm"
                  className="max-w-full bg-card sm:max-w-72"
                  aria-label={t("账号", "Account")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={ALL_ACCOUNTS_VALUE}>
                      {t("全部账号", "All accounts")}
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
            </div>

            <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex w-full items-center justify-between py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
                >
                  <span>{t("更多筛选", "More filters")}</span>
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
                    <FieldLabel htmlFor="hist-from" className="text-xs font-semibold text-muted-foreground">
                      {t("开始时间", "From")}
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
                    <FieldLabel htmlFor="hist-to" className="text-xs font-semibold text-muted-foreground">
                      {t("结束时间", "To")}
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
                    <FieldLabel htmlFor="hist-job" className="text-xs font-semibold text-muted-foreground">
                      {t("任务 ID", "Job ID")}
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
                    <FieldLabel htmlFor="hist-limit" className="text-xs font-semibold text-muted-foreground">
                      {t("每页条数", "Page size")}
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
                    {t("查询", "Search")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={handleReset}
                  >
                    {t("重置", "Reset")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    className="sm:ml-auto"
                    disabled={clearing}
                    onClick={() => void handleClear()}
                  >
                    {clearing && <Spinner data-icon="inline-start" />}
                    {t("删除这段时间的记录", "Delete records in this range")}
                  </Button>
                </div>
              </CollapsibleContent>
            </Collapsible>
          </form>
        </CardContent>
      </Card>

      {/* Trend */}
      <Card>
        <CardHeader className="items-center">
          <CardTitle className="text-[15px]">{t("趋势", "Trend")}</CardTitle>
          <CardAction>
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-[3px] bg-success" aria-hidden="true" />
                {t("指纹符合", "Fingerprint matches")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-[3px] bg-danger" aria-hidden="true" />
                {t("异常", "Bad")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-[3px] bg-muted-foreground/55" aria-hidden="true" />
                {t("其他", "Other")}
              </span>
            </div>
          </CardAction>
        </CardHeader>
        <CardContent>
          {loading && !loaded ? (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
              <Spinner />
              <span>{t("正在加载趋势…", "Loading trend…")}</span>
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
                <EmptyTitle>{t("暂无趋势数据", "No trend data")}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <TrendChart rows={trend} />
          )}
        </CardContent>
      </Card>

      {/* Results table */}
      {loading && !loaded ? (
        <Card>
          <CardContent className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
            <Spinner />
            <span>{t("正在加载历史记录…", "Loading history…")}</span>
          </CardContent>
        </Card>
      ) : error ? (
        <Card>
          <CardContent>
            <Alert variant="destructive">
              <AlertCircleIcon />
              <AlertTitle>{t("加载失败", "Load failed")}</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
              <AlertAction>
                <Button size="xs" variant="outline" onClick={() => void query()}>
                  {t("重试", "Retry")}
                </Button>
              </AlertAction>
            </Alert>
          </CardContent>
        </Card>
      ) : !loaded ? (
        <Card>
          <CardContent>
            <Empty className="py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <HistoryIcon />
                </EmptyMedia>
                <EmptyTitle>{t("尚未查询", "Nothing loaded yet")}</EmptyTitle>
                <EmptyDescription>
                  {t("点击「查询」加载检测记录。", "Click Search to load results.")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </CardContent>
        </Card>
      ) : !rows.length ? (
        <Card>
          <CardContent>
            <Empty className="py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <HistoryIcon />
                </EmptyMedia>
                <EmptyTitle>
                  {t("没有符合条件的记录", "No matching results")}
                </EmptyTitle>
                <EmptyDescription>
                  {t("换个时间范围或账号试试。", "Try another time range or account.")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </CardContent>
        </Card>
      ) : (
        <Card className="pb-0">
          <CardHeader>
            <CardTitle className="text-[15px]">
              {t("检测结果", "Results")}
            </CardTitle>
          </CardHeader>
          <CardContent className="border-t border-border px-0">
            <Table className="min-w-[760px] text-xs">
              <TableHeader className="bg-surface-subtle">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">{t("时间", "Time")}</TableHead>
                  <TableHead>{t("账号", "Account")}</TableHead>
                  <TableHead>{t("结果", "Result")}</TableHead>
                  <TableHead>{t("目标模型", "Target model")}</TableHead>
                  <TableHead>{t("指纹首选", "Top fingerprint")}</TableHead>
                  <TableHead>{t("来源", "Source")}</TableHead>
                  <TableHead className="pr-4 text-right">
                    <span className="sr-only">{t("操作", "Actions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const changed =
                    Number(r.priority_before) !== Number(r.priority_after)
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="pl-4 font-mono whitespace-nowrap">
                        {fmtTime(lang, r.time)}
                      </TableCell>
                      <TableCell className="font-semibold break-all whitespace-normal" title={r.account}>
                        {r.name || acctLabel(r.account) || "—"}
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <div className="flex flex-wrap items-center gap-1">
                          <ResultBadge result={r} />
                          {r.error && r.partial && r.top && !inProgress(r) && (
                            <ToneBadge text={checkError(lang, r.error)} tone="neutral" />
                          )}
                          {changed && (
                            <ToneBadge
                              text={`${t("优先级 ", "Priority ")}${r.priority_before} → ${r.priority_after}`}
                              tone="warning"
                            />
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono">
                        {r.model || "—"}
                      </TableCell>
                      <TableCell className="font-mono">
                        {fingerprintLabel(lang, r)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {r.source ? labelOf(lang, "source", r.source) : "—"}
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => openDetail(r.id)}
                        >
                          {t("详情", "Details")}
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </CardContent>
          <CardFooter className="flex-wrap justify-between gap-2 text-xs">
            <span className="text-muted-foreground">
              {t(`第 ${start}–${end} 条 / 共 ${total} 条`, `${start}–${end} of ${total}`)}
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={!hasPrev || loading}
                onClick={() => handlePage(-1)}
              >
                {t("上一页", "Previous")}
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={!hasNext || loading}
                onClick={() => handlePage(1)}
              >
                {t("下一页", "Next")}
              </Button>
            </div>
          </CardFooter>
        </Card>
      )}
    </div>
  )
}
