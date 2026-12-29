import * as React from "react"
import { cn } from "cn"
import {
  ActivityIcon,
  AlertCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  HistoryIcon,
  PlayIcon,
} from "lucide-react"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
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
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { AccountTable } from "@/components/sentinel/AccountTable"
import { GuardBanner } from "@/components/sentinel/GuardBanner"
import { HelpTip } from "@/components/sentinel/HelpTip"
import { JobsPanel } from "@/components/sentinel/JobsPanel"
import { ResultBadge } from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import {
  attentionRank,
  fingerprintLabel,
  fmtShortTime,
  fmtTime,
  isAccountOwned,
  isFlagged,
  num,
} from "@/lib/format"
import { EVENT_TEXT, FEEDS, labelOf } from "@/lib/i18n"
import type { FeedKind } from "@/types/api"

export function OverviewPage() {
  const {
    lang,
    accounts,
    config,
    plans,
    requestsToday,
    canPatch,
    busy,
    overview,
    loadOverview,
    updates,
    audit,
    notifications,
    acctLabel,
    switchTab,
    openDetail,
    restoreAll,
    t,
  } = useSentinel()

  const [feed, setFeed] = React.useState<FeedKind>("updates")
  const [feedsOpen, setFeedsOpen] = React.useState(false)

  React.useEffect(() => {
    if (!overview.loaded && !overview.loading && !overview.error) {
      void loadOverview()
    }
  }, [overview.loaded, overview.loading, overview.error, loadOverview])

  const total = accounts.length
  const flaggedCount = accounts.filter(isFlagged).length
  const knownCount = accounts.filter((a) => a.health && a.health !== "unknown").length
  const healthyCount = accounts.filter((a) => a.health === "healthy").length
  const demotedCount = accounts.filter((a) =>
    ["demoted", "recovery_pending"].includes(a.route)
  ).length
  const activePlans = plans.filter((p) => p.enabled).length
  const hasOwned = accounts.some(isAccountOwned)

  const [heroTone, heroTitle] = !total
    ? (["neutral", t("还没有 Codex 账号", "No Codex accounts yet")] as const)
    : flaggedCount
      ? (["danger", t(`${flaggedCount} 个账号需要关注`, `${flaggedCount} need attention`)] as const)
      : !knownCount
        ? (["neutral", t("还没有检测过", "Not checked yet")] as const)
        : knownCount < total
          ? (["success", t("已检测的账号都正常", "All checked accounts look fine")] as const)
          : (["success", t("所有账号正常", "All accounts look fine")] as const)

  const HeroIcon = flaggedCount
    ? AlertCircleIcon
    : knownCount
      ? CheckCircle2Icon
      : ActivityIcon

  const sortedAccounts = React.useMemo(
    () =>
      [...accounts].sort(
        (a, b) =>
          attentionRank(a) - attentionRank(b) ||
          String(a.name).localeCompare(String(b.name))
      ),
    [accounts]
  )

  const feedItems = React.useMemo(() => {
    const raw =
      feed === "updates" ? updates : feed === "audit" ? audit : notifications
    return [...raw].sort((a, b) => num(b.time) - num(a.time))
  }, [audit, feed, notifications, updates])

  return (
    <div className="flex flex-col gap-3.5">
      <GuardBanner />

      {/* Hero status card */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3.5 py-1">
          <div
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-full",
              heroTone === "success"
                ? "bg-success-soft text-success-foreground"
                : heroTone === "danger"
                  ? "bg-danger-soft text-danger-foreground"
                  : "bg-surface-subtle text-muted-foreground"
            )}
          >
            <HeroIcon className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl leading-snug font-bold tracking-tight">
              {heroTitle}
            </h1>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs font-medium text-info-foreground"
                onClick={() => switchTab("settings")}
              >
                {t("发现异常后：", "When wrong: ")}
                {labelOf(lang, "action", config.action)}
                {config.action === "auto" && config.paused
                  ? t("（已暂停）", " (paused)")
                  : ""}
              </Button>
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs font-medium text-info-foreground"
                onClick={() => switchTab("schedule")}
              >
                {activePlans
                  ? t(`${activePlans} 个计划在运行`, `${activePlans} plans active`)
                  : t("还没有启用计划", "No active plan")}
              </Button>
            </div>
          </div>
          <Button onClick={() => switchTab("manual")}>
            <PlayIcon data-icon="inline-start" />
            {t("去检测", "Check now")}
          </Button>
        </CardContent>
      </Card>

      {/* Metrics */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card size="sm">
          <CardContent className="flex flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">
              {t("正常", "Healthy")}
            </span>
            <div className="font-mono text-xl font-bold">
              {healthyCount}
              <span className="text-xs font-medium text-muted-foreground">
                {" "}
                / {total}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardContent className="flex flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">
              {t("需要关注", "Needs attention")}
            </span>
            <div
              className={cn(
                "font-mono text-xl font-bold",
                flaggedCount > 0 && "text-danger-foreground"
              )}
            >
              {flaggedCount}
            </div>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardContent className="flex flex-col gap-0.5">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>{t("已调低优先级", "Lowered priority")}</span>
              <HelpTip
                text={t(
                  "CPA 会尽量少用这些账号，恢复后自动还原。",
                  "CPA uses these last. Restored automatically after recovery."
                )}
              />
            </span>
            <div className="font-mono text-xl font-bold">{demotedCount}</div>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardContent className="flex flex-col gap-0.5">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>{t("今日调用", "Calls today")}</span>
              <HelpTip
                text={t(
                  "检测用掉的模型调用次数，UTC 零点重新计算。",
                  "Model calls used by checks. Resets at midnight UTC."
                )}
              />
            </span>
            <div className="font-mono text-xl font-bold">
              {requestsToday}
              <span className="text-xs font-medium text-muted-foreground">
                {" "}
                / {config.budget || t("不限", "no limit")}
              </span>
            </div>
          </CardContent>
        </Card>
      </section>

      <JobsPanel />

      {/* Accounts panel */}
      <Card className="pb-0">
        <CardHeader className="items-center">
          <CardTitle className="text-[15px]">{t("账号", "Accounts")}</CardTitle>
          {hasOwned && (
            <CardAction>
              <Button
                size="sm"
                variant="outline"
                disabled={!canPatch || Boolean(busy["restore-all"])}
                onClick={() => void restoreAll()}
              >
                {busy["restore-all"] && <Spinner data-icon="inline-start" />}
                {t("全部恢复优先级", "Restore all priorities")}
              </Button>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="px-0">
          <AccountTable
            mode="overview"
            accounts={sortedAccounts}
            totalAccounts={accounts.length}
          />
        </CardContent>
      </Card>

      {/* Recent checks */}
      <Card>
        <CardHeader className="items-center">
          <CardTitle className="text-[15px]">
            {t("最近检测", "Recent checks")}
          </CardTitle>
          <CardAction>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => switchTab("history")}
            >
              {t("查看全部", "View all")}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {overview.loading && !overview.loaded ? (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
              <Spinner />
              <span>{t("正在加载最新结果…", "Loading latest results…")}</span>
            </div>
          ) : overview.error ? (
            <Alert variant="destructive">
              <AlertCircleIcon />
              <AlertTitle>{t("加载最新结果失败", "Could not load latest results")}</AlertTitle>
              <AlertDescription>{overview.error}</AlertDescription>
              <AlertAction>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void loadOverview()}
                >
                  {t("重试", "Retry")}
                </Button>
              </AlertAction>
            </Alert>
          ) : !overview.rows.length ? (
            <Empty className="py-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ActivityIcon />
                </EmptyMedia>
                <EmptyTitle>{t("还没有检测结果", "No results yet")}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="flex flex-col divide-y divide-border">
              {overview.rows.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className="grid grid-cols-[84px_auto_minmax(0,1fr)_auto_16px] items-center gap-2.5 px-1 py-2 text-left text-xs transition-colors hover:bg-muted"
                  onClick={() => openDetail(r.id)}
                >
                  <span className="font-mono text-muted-foreground">
                    {fmtShortTime(lang, r.time)}
                  </span>
                  <ResultBadge result={r} />
                  <span className="truncate font-semibold">
                    {r.name || acctLabel(r.account) || "—"}
                  </span>
                  <span className="hidden truncate font-mono text-muted-foreground sm:inline">
                    {fingerprintLabel(lang, r)}
                  </span>
                  <ChevronRightIcon className="size-3.5 text-muted-foreground" />
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Activity feeds */}
      <Card>
        <Collapsible open={feedsOpen} onOpenChange={setFeedsOpen}>
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="flex w-full items-center justify-between px-4 py-1 text-left text-[15px] font-medium hover:text-info-foreground"
            >
              <span>{t("操作记录", "Activity")}</span>
              <ChevronDownIcon
                className={cn(
                  "size-4 text-muted-foreground transition-transform",
                  feedsOpen && "rotate-180"
                )}
              />
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CardContent className="flex flex-col gap-3 pt-3">
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={feed}
                onValueChange={(value) => {
                  if (value === "updates" || value === "audit" || value === "notifications") {
                    setFeed(value)
                  }
                }}
                aria-label={t("记录类型", "Activity type")}
              >
                {(Object.keys(FEEDS) as FeedKind[]).map((key) => {
                  const count =
                    key === "updates"
                      ? updates.length
                      : key === "audit"
                        ? audit.length
                        : notifications.length
                  return (
                    <ToggleGroupItem key={key} value={key} className="gap-1.5">
                      <span>{t(FEEDS[key].zh, FEEDS[key].en)}</span>
                      <Badge variant="neutral" className="h-4 px-1.5 text-[10px]">
                        {count}
                      </Badge>
                    </ToggleGroupItem>
                  )
                })}
              </ToggleGroup>

              {!feedItems.length ? (
                <Empty className="py-6">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <HistoryIcon />
                    </EmptyMedia>
                    <EmptyTitle>{t("暂无记录", "No entries yet")}</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : (
                <ScrollArea className="max-h-96 rounded-lg border border-border">
                  <div className="flex flex-col divide-y divide-border">
                    {feedItems.map((item, idx) => (
                      <div
                        key={`${item.time}-${idx}`}
                        className="grid grid-cols-1 gap-1 px-3 py-2 text-xs odd:bg-surface-subtle md:grid-cols-[150px_130px_170px_minmax(0,1fr)] md:items-baseline md:gap-2.5"
                      >
                        <span className="font-mono text-[11.5px] whitespace-nowrap text-muted-foreground">
                          {fmtTime(lang, item.time, true)}
                        </span>
                        <span className="truncate font-semibold">
                          {item.account ? (
                            acctLabel(item.account)
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </span>
                        <span
                          className="text-[11.5px] break-words text-info-foreground"
                          title={item.event}
                        >
                          {EVENT_TEXT[item.event]
                            ? t(EVENT_TEXT[item.event][0], EVENT_TEXT[item.event][1])
                            : item.event}
                        </span>
                        <span className="break-words text-muted-foreground">
                          {item.detail}
                        </span>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              )}
            </CardContent>
          </CollapsibleContent>
        </Collapsible>
      </Card>
    </div>
  )
}
