import * as React from "react"
import { cn } from "cn"
import {
  ActivityIcon,
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  HistoryIcon,
  InfinityIcon,
  PlayIcon,
  RotateCcwIcon,
  ScrollTextIcon,
  UsersIcon,
} from "lucide-react"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { ActionHoverCard } from "@/components/sentinel/ActionHoverCard"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { AccountTable } from "@/components/sentinel/AccountTable"
import { CollapsibleCard } from "@/components/sentinel/CollapsibleCard"
import { GuardBanner } from "@/components/sentinel/GuardBanner"
import { JobsPanel } from "@/components/sentinel/JobsPanel"
import {
  ConfidenceBar,
  ResultBadge,
  ToneBadge,
} from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import {
  attentionRank,
  fmtShortTime,
  fmtTime,
  isAccountOwned,
  isFlagged,
  num,
} from "@/lib/format"
import { eventLabel, fmtMsg, labelOf, toneOf } from "@/lib/i18n"
import type { BadgeTone, FeedKind } from "@/types/api"

type OverviewAccountFilter = "all" | "flagged" | "demoted" | "healthy"

const FEED_ORDER: FeedKind[] = ["updates", "audit", "notifications"]

function eventTone(event: string): BadgeTone {
  if (
    event.includes("failed") ||
    event.includes("error") ||
    event === "conflict"
  ) {
    return "danger"
  }
  if (
    event === "demoted" ||
    event === "demote_pending" ||
    event === "ratio_limit" ||
    event === "plan_skipped" ||
    event === "guard"
  ) {
    return "warning"
  }
  if (event === "restored" || event === "reconciled" || event === "updated") {
    return "success"
  }
  return "info"
}

export function OverviewPage() {
  const {
    lang,
    msg,
    version,
    models,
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
    openHistoryWith,
    openManualWith,
    openSettingsSection,
    setConnDialogOpen,
    restoreAll,
  } = useSentinel()

  const [accountFilter, setAccountFilter] =
    React.useState<OverviewAccountFilter>("all")
  const [accountsOpen, setAccountsOpen] = React.useState(true)
  const [feed, setFeed] = React.useState<FeedKind>("updates")

  React.useEffect(() => {
    if (!overview.loaded && !overview.loading && !overview.error) {
      void loadOverview()
    }
  }, [overview.loaded, overview.loading, overview.error, loadOverview])

  const total = accounts.length
  const flaggedCount = accounts.filter(isFlagged).length
  const degradedCount = accounts.filter((a) => a.health === "degraded").length
  const suspectCount = accounts.filter((a) => a.health === "suspect").length
  const conflictCount = accounts.filter((a) => a.route === "conflict").length
  const knownCount = accounts.filter((a) => a.health && a.health !== "unknown").length
  const healthyCount = accounts.filter((a) => a.health === "healthy").length
  const demotedCount = accounts.filter((a) =>
    ["demoted", "recovery_pending"].includes(a.route)
  ).length
  const unknownCount = Math.max(0, total - healthyCount - flaggedCount)
  const activePlans = plans.filter((p) => p.enabled).length
  const hasOwned = accounts.some(isAccountOwned)

  const [heroTone, heroTitle] = !total
    ? (["neutral", msg.overview.noAccounts] as const)
    : flaggedCount
      ? (["danger", fmtMsg(msg.overview.needAttention, { count: flaggedCount })] as const)
      : !knownCount
        ? (["neutral", msg.overview.notChecked] as const)
        : knownCount < total
          ? (["success", msg.overview.checkedFine] as const)
          : (["success", msg.overview.allFine] as const)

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

  const filteredAccounts = React.useMemo(() => {
    if (accountFilter === "flagged") return sortedAccounts.filter(isFlagged)
    if (accountFilter === "demoted") {
      return sortedAccounts.filter((a) =>
        ["demoted", "recovery_pending"].includes(a.route)
      )
    }
    if (accountFilter === "healthy") {
      return sortedAccounts.filter((a) => a.health === "healthy")
    }
    return sortedAccounts
  }, [accountFilter, sortedAccounts])

  const feedItems = React.useMemo(() => {
    const raw =
      feed === "updates" ? updates : feed === "audit" ? audit : notifications
    return [...raw].sort((a, b) => num(b.time) - num(a.time))
  }, [audit, feed, notifications, updates])

  const totalFeedCount = updates.length + audit.length + notifications.length
  const budgetPct =
    config.budget > 0
      ? Math.min(100, Math.round((requestsToday / config.budget) * 100))
      : 0

  const healthyPct = total > 0 ? (healthyCount / total) * 100 : 0
  const flaggedPct = total > 0 ? (flaggedCount / total) * 100 : 0
  const unknownPct = total > 0 ? (unknownCount / total) * 100 : 0

  const showAccounts = (filter: "healthy" | "demoted") => {
    setAccountsOpen(true)
    setAccountFilter(filter)
    requestAnimationFrame(() => {
      document
        .getElementById("overview-accounts-card")
        ?.scrollIntoView({ behavior: "smooth", block: "start" })
    })
  }

  return (
    <div className="flex flex-col gap-3.5">
      <GuardBanner />

      {/* Compact visual status header */}
      <Card className="py-3.5">
        <CardContent className="flex flex-wrap items-center gap-3.5">
          <div
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-full border",
              heroTone === "success"
                ? "border-success-border bg-success-soft text-success-foreground"
                : heroTone === "danger"
                  ? "border-danger-border bg-danger-soft text-danger-foreground"
                  : "border-border bg-surface-subtle text-muted-foreground"
            )}
          >
            <HeroIcon className="size-5" />
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <h1 className="text-lg leading-tight font-bold tracking-tight">
              {heroTitle}
            </h1>
            <div className="flex flex-wrap items-center gap-1.5">
              <ToneBadge
                text={
                  labelOf(lang, "action", config.action) +
                  (config.action === "auto" && config.paused
                    ? ` · ${msg.overview.pausedTag}`
                    : "")
                }
                tone={
                  config.action === "auto" && config.paused
                    ? "warning"
                    : toneOf("action", config.action)
                }
                dot
                help={msg.settings.actionModes[config.action].desc}
                actionHint={msg.app.actions.clickToSettings}
                onClick={() => openSettingsSection("action")}
              />

              <ToneBadge
                text={
                  activePlans > 0
                    ? fmtMsg(msg.overview.plansActive, { count: activePlans })
                    : msg.overview.noActivePlan
                }
                tone={activePlans > 0 ? "info" : "neutral"}
                dot={activePlans > 0}
                actionHint={msg.app.actions.clickToSchedule}
                onClick={() => switchTab("schedule")}
              />

              {version && (
                <ToneBadge
                  text={`${version} · ${fmtMsg(msg.app.conn.modelsCount, { count: models.length })}`}
                  tone="neutral"
                  help={msg.app.conn.desc}
                  actionHint={msg.app.conn.title}
                  onClick={() => setConnDialogOpen(true)}
                  className="font-mono"
                />
              )}
            </div>
          </div>

          <Button onClick={() => switchTab("manual")}>
            <PlayIcon data-icon="inline-start" />
            {msg.overview.checkNow}
          </Button>
        </CardContent>
      </Card>

      {/* 4 Interactive Visual KPI Cards */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {/* Healthy + segmented distribution bar */}
        <ActionHoverCard
          side="bottom"
          actionLabel={msg.app.actions.filterHealthy}
          onAction={() => showAccounts("healthy")}
          trigger={
            <button
              type="button"
              className="text-left focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Card
                size="sm"
                className={cn(
                  "h-full py-3 transition-colors hover:border-input",
                  accountFilter === "healthy" && "border-info-border"
                )}
              >
                <CardContent className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      {msg.overview.metrics.healthy}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {total > 0 ? `${Math.round(healthyPct)}%` : "—"}
                      <ArrowUpRightIcon className="ml-1 inline size-3.5" />
                    </span>
                  </div>
                  <div className="font-mono text-xl leading-none font-bold">
                    {healthyCount}
                    <span className="text-xs font-medium text-muted-foreground">
                      {" "}
                      / {total}
                    </span>
                  </div>
                  <div
                    className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-raised"
                    aria-hidden="true"
                  >
                    {healthyPct > 0 && (
                      <div
                        className="h-full bg-viz-success transition-all"
                        style={{ width: `${healthyPct}%` }}
                      />
                    )}
                    {flaggedPct > 0 && (
                      <div
                        className="h-full bg-viz-failure transition-all"
                        style={{ width: `${flaggedPct}%` }}
                      />
                    )}
                    {unknownPct > 0 && (
                      <div
                        className="h-full bg-muted-foreground/25 transition-all"
                        style={{ width: `${unknownPct}%` }}
                      />
                    )}
                  </div>
                </CardContent>
              </Card>
            </button>
          }
        />

        {/* Needs attention — hover breakdown + click to Manual filtered */}
        <ActionHoverCard
          side="bottom"
          actionLabel={msg.app.actions.clickToFilterFlagged}
          onAction={() => openManualWith("flagged")}
          trigger={
            <button
              type="button"
              className="text-left focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Card
                size="sm"
                className={cn(
                  "h-full py-3 transition-colors hover:border-input",
                  flaggedCount > 0 && "border-danger-border"
                )}
              >
                <CardContent className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      {msg.overview.metrics.flagged}
                    </span>
                    <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
                  </div>
                  <div
                    className={cn(
                      "font-mono text-xl leading-none font-bold",
                      flaggedCount > 0 && "text-danger-foreground"
                    )}
                  >
                    {flaggedCount}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {degradedCount > 0 && (
                      <Badge
                        variant="danger"
                        className="h-4 px-1.5 text-[10px]"
                      >
                        {msg.labels.health.degraded} {degradedCount}
                      </Badge>
                    )}
                    {suspectCount > 0 && (
                      <Badge
                        variant="warning"
                        className="h-4 px-1.5 text-[10px]"
                      >
                        {msg.labels.health.suspect} {suspectCount}
                      </Badge>
                    )}
                    {conflictCount > 0 && (
                      <Badge
                        variant="danger"
                        className="h-4 px-1.5 text-[10px]"
                      >
                        {msg.labels.route.conflict} {conflictCount}
                      </Badge>
                    )}
                    {flaggedCount === 0 && (
                      <span className="text-[11px] text-muted-foreground">
                        —
                      </span>
                    )}
                  </div>
                </CardContent>
              </Card>
            </button>
          }
        >
          <div className="font-semibold">{msg.overview.metrics.flagged}</div>
          <p className="font-mono text-[11.5px] text-muted-foreground">
            {fmtMsg(msg.overview.metrics.degradedBreakdown, {
              degraded: degradedCount,
              suspect: suspectCount,
              conflict: conflictCount,
            })}
          </p>
        </ActionHoverCard>

        {/* Demoted — hover explanation + click to filter Accounts card */}
        <ActionHoverCard
          side="bottom"
          actionLabel={msg.app.actions.filterDemoted}
          onAction={() => showAccounts("demoted")}
          trigger={
            <button
              type="button"
              className="text-left focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Card
                size="sm"
                className={cn(
                  "h-full py-3 transition-colors hover:border-input",
                  accountFilter === "demoted" && "border-info-border"
                )}
              >
                <CardContent className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      {msg.overview.metrics.demoted}
                    </span>
                    <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
                  </div>
                  <div
                    className={cn(
                      "font-mono text-xl leading-none font-bold",
                      demotedCount > 0 && "text-warning-foreground"
                    )}
                  >
                    {demotedCount}
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    {config.action === "auto"
                      ? config.paused
                        ? msg.overview.pausedTag
                        : labelOf(lang, "action", "auto")
                      : labelOf(lang, "action", config.action)}
                  </span>
                </CardContent>
              </Card>
            </button>
          }
        >
          <p className="text-muted-foreground">{msg.tips.route.demoted}</p>
          <p className="text-muted-foreground">
            {msg.tips.priorityHigherFirst}
          </p>
        </ActionHoverCard>

        {/* Calls today — progress bar + click to Budget settings */}
        <ActionHoverCard
          side="bottom"
          align="end"
          actionLabel={msg.app.actions.clickToBudget}
          onAction={() => openSettingsSection("defaultCheck", "cfg-budget")}
          trigger={
            <button
              type="button"
              className="text-left focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Card
                size="sm"
                className="h-full py-3 transition-colors hover:border-input"
              >
                <CardContent className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      {msg.overview.metrics.callsToday}
                    </span>
                    <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
                  </div>
                  <div className="flex items-baseline gap-1 font-mono text-xl leading-none font-bold">
                    <span>{requestsToday}</span>
                    <span className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground">
                      /
                      {config.budget > 0 ? (
                        config.budget
                      ) : (
                        <InfinityIcon className="size-3.5" />
                      )}
                    </span>
                  </div>
                  {config.budget > 0 ? (
                    <Progress
                      value={budgetPct}
                      className={cn(
                        "h-1.5",
                        budgetPct >= 85 &&
                          "[&>[data-slot=progress-indicator]]:bg-warning"
                      )}
                    />
                  ) : (
                    <span className="text-[11px] text-muted-foreground">
                      {msg.overview.metrics.unlimited}
                    </span>
                  )}
                </CardContent>
              </Card>
            </button>
          }
        >
          <p className="text-muted-foreground">{msg.tips.budgetReset}</p>
        </ActionHoverCard>
      </section>

      <JobsPanel />

      {/* Collapsible Accounts Card */}
      <CollapsibleCard
        id="overview-accounts-card"
        className="scroll-mt-28"
        title={msg.overview.accountsTitle}
        icon={UsersIcon}
        open={accountsOpen}
        onOpenChange={setAccountsOpen}
        flush
        summary={
          <>
            <Badge variant="neutral" className="font-mono">
              {filteredAccounts.length === total
                ? total
                : `${filteredAccounts.length}/${total}`}
            </Badge>
            {flaggedCount > 0 && (
              <Badge variant="danger" className="font-mono">
                {msg.overview.filterFlagged} {flaggedCount}
              </Badge>
            )}
            {demotedCount > 0 && (
              <Badge variant="warning" className="font-mono">
                {msg.overview.filterDemoted} {demotedCount}
              </Badge>
            )}
          </>
        }
        action={
          <>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={accountFilter}
              onValueChange={(v) => {
                if (
                  v === "all" ||
                  v === "flagged" ||
                  v === "demoted" ||
                  v === "healthy"
                ) {
                  setAccountsOpen(true)
                  setAccountFilter(v)
                }
              }}
              aria-label={msg.overview.accountsTitle}
            >
              <ToggleGroupItem value="all">
                {msg.overview.filterAll}
              </ToggleGroupItem>
              <ToggleGroupItem value="flagged">
                {msg.overview.filterFlagged}
              </ToggleGroupItem>
              <ToggleGroupItem value="demoted">
                {msg.overview.filterDemoted}
              </ToggleGroupItem>
              <ToggleGroupItem value="healthy">
                {msg.overview.filterHealthy}
              </ToggleGroupItem>
            </ToggleGroup>

            {hasOwned && (
              <Button
                size="sm"
                variant="outline"
                disabled={!canPatch || Boolean(busy["restore-all"])}
                onClick={() => void restoreAll()}
              >
                {busy["restore-all"] ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <RotateCcwIcon data-icon="inline-start" />
                )}
                {msg.overview.restoreAll}
              </Button>
            )}
          </>
        }
      >
        <AccountTable
          mode="overview"
          accounts={filteredAccounts}
          totalAccounts={accounts.length}
        />
      </CollapsibleCard>

      {/* Collapsible Recent Checks Card */}
      <CollapsibleCard
        title={msg.overview.recentTitle}
        icon={ActivityIcon}
        summary={
          overview.loaded ? (
            <Badge variant="neutral" className="font-mono">
              {overview.total}
            </Badge>
          ) : null
        }
        action={
          <Button
            size="sm"
            variant="ghost"
            onClick={() => openHistoryWith({})}
          >
            {msg.app.actions.viewAll}
          </Button>
        }
      >
        {overview.loading && !overview.loaded ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
            <Spinner />
            <span>{msg.overview.loadingRecent}</span>
          </div>
        ) : overview.error ? (
          <Alert variant="destructive">
            <AlertCircleIcon />
            <AlertTitle>{msg.overview.recentError}</AlertTitle>
            <AlertDescription>{overview.error}</AlertDescription>
            <AlertAction>
              <Button
                size="xs"
                variant="outline"
                onClick={() => void loadOverview()}
              >
                {msg.app.actions.retry}
              </Button>
            </AlertAction>
          </Alert>
        ) : !overview.rows.length ? (
          <Empty className="py-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ActivityIcon />
              </EmptyMedia>
              <EmptyTitle>{msg.overview.noResults}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {overview.rows.map((r) => (
              <div
                key={r.id}
                role="button"
                tabIndex={0}
                onClick={() => openDetail(r.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    openDetail(r.id)
                  }
                }}
                className="grid cursor-pointer grid-cols-[78px_auto_minmax(0,1fr)_auto_16px] items-center gap-2.5 rounded-md px-1.5 py-2 text-xs transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="font-mono text-muted-foreground">
                  {fmtShortTime(lang, r.time)}
                </span>
                <ResultBadge result={r} onClick={() => openDetail(r.id)} />
                <span className="truncate font-semibold">
                  {r.name || acctLabel(r.account) || "—"}
                </span>
                <div className="hidden items-center gap-2 sm:flex">
                  {r.top && (
                    <Badge variant="neutral" className="max-w-36 truncate font-mono">
                      {r.top}
                    </Badge>
                  )}
                  <ConfidenceBar probability={r.probability} />
                </div>
                <ChevronRightIcon className="size-3.5 text-muted-foreground" />
              </div>
            ))}
          </div>
        )}
      </CollapsibleCard>

      {/* Collapsible Activity Log Card (collapsed by default) */}
      <CollapsibleCard
        title={msg.overview.activityTitle}
        icon={ScrollTextIcon}
        defaultOpen={false}
        summary={
          <Badge variant="neutral" className="font-mono">
            {totalFeedCount}
          </Badge>
        }
      >
        <div className="flex flex-col gap-3">
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={feed}
            onValueChange={(value) => {
              if (
                value === "updates" ||
                value === "audit" ||
                value === "notifications"
              ) {
                setFeed(value)
              }
            }}
            aria-label={msg.overview.activityTitle}
          >
            {FEED_ORDER.map((key) => {
              const count =
                key === "updates"
                  ? updates.length
                  : key === "audit"
                    ? audit.length
                    : notifications.length
              return (
                <ToggleGroupItem key={key} value={key} className="gap-1.5">
                  <span>{msg.overview.feeds[key]}</span>
                  <Badge variant="neutral" className="h-4 px-1.5 font-mono text-[10px]">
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
                <EmptyTitle>{msg.overview.noEntries}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <ScrollArea className="max-h-96 rounded-lg border border-border">
              <div className="flex flex-col divide-y divide-border">
                {feedItems.map((item, idx) => (
                  <div
                    key={`${item.time}-${idx}`}
                    className="grid grid-cols-1 gap-1.5 px-3 py-2 text-xs odd:bg-surface-subtle md:grid-cols-[142px_132px_auto_minmax(0,1fr)] md:items-center md:gap-2.5"
                  >
                    <span className="font-mono text-[11.5px] whitespace-nowrap text-muted-foreground">
                      {fmtTime(lang, item.time, true)}
                    </span>
                    <div className="min-w-0 truncate">
                      {item.account ? (
                        <button
                          type="button"
                          onClick={() => openHistoryWith({ account: item.account })}
                          className="truncate font-semibold text-foreground transition-colors hover:text-info-foreground"
                        >
                          {acctLabel(item.account)}
                        </button>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </div>
                    <div>
                      <ToneBadge
                        text={eventLabel(lang, item.event)}
                        tone={eventTone(item.event)}
                        help={item.detail || item.event}
                        detailRows={
                          item.event
                            ? [{ label: "event", value: item.event }]
                            : undefined
                        }
                      />
                    </div>
                    <span className="truncate text-muted-foreground">
                      {item.detail}
                    </span>
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}
        </div>
      </CollapsibleCard>
    </div>
  )
}
