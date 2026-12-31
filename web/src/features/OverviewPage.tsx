import * as React from "react"
import { cn } from "cn"
import {
  ActivityIcon,
  AlertCircleIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  HistoryIcon,
  InfinityIcon,
  PlayIcon,
  BanIcon,
  ScrollTextIcon,
  UsersIcon,
} from "lucide-react"

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert"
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
import {
  AccountName,
  DisableButton,
} from "@/components/sentinel/AccountActions"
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
  isFlagged,
  isMismatch,
  num,
} from "@/lib/format"
import { eventLabel, fmtMsg, labelOf, toneOf } from "@/lib/i18n"
import type { BadgeTone, FeedKind } from "@/types/api"

type OverviewAccountFilter = "all" | "flagged" | "unsupported" | "enabled"

const FEED_ORDER: FeedKind[] = ["updates", "audit", "notifications"]

function eventTone(event: string): BadgeTone {
  if (event.includes("failed") || event.includes("error")) return "danger"
  if (event === "disabled" || event === "plan_skipped") return "warning"
  if (event === "updated") return "success"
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
    disableAccounts,
  } = useSentinel()

  const [accountFilter, setAccountFilter] =
    React.useState<OverviewAccountFilter>("all")
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set())
  const [accountsOpen, setAccountsOpen] = React.useState(true)
  const [feed, setFeed] = React.useState<FeedKind>("updates")

  React.useEffect(() => {
    if (!overview.loaded && !overview.loading && !overview.error) {
      void loadOverview()
    }
  }, [overview.loaded, overview.loading, overview.error, loadOverview])

  const total = accounts.length
  const flaggedCount = accounts.filter(isFlagged).length
  const enabled = accounts.filter((a) => !a.disabled)
  const unsupportedCount = enabled.filter(
    (a) => a.last_result === "audio_unsupported"
  ).length
  const knownCount = enabled.filter((a) => a.last_result).length
  const activePlans = plans.filter((p) => p.enabled && !p.retired).length

  const heroTitle = !total
    ? msg.overview.noAccounts
    : flaggedCount
      ? fmtMsg(msg.overview.needAttention, { count: flaggedCount })
      : !enabled.length
        ? msg.overview.noEnabled
        : !knownCount
          ? msg.overview.notChecked
          : msg.overview.noMismatch

  const HeroIcon = flaggedCount ? AlertCircleIcon : ActivityIcon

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
    if (accountFilter === "unsupported")
      return sortedAccounts.filter(
        (a) => !a.disabled && a.last_result === "audio_unsupported"
      )
    if (accountFilter === "enabled")
      return sortedAccounts.filter((a) => !a.disabled)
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

  const selectedIds = new Set(
    filteredAccounts
      .filter((a) => !a.disabled && selected.has(a.id))
      .map((a) => a.id)
  )
  const metrics = [
    {
      filter: "flagged",
      label: msg.overview.filterFlagged,
      count: flaggedCount,
    },
    {
      filter: "unsupported",
      label: msg.labels.verdict.audio_unsupported,
      count: unsupportedCount,
    },
    {
      filter: "enabled",
      label: msg.labels.flags.enabled,
      count: enabled.length,
    },
  ] as const

  const showAccounts = (filter: OverviewAccountFilter) => {
    setAccountsOpen(true)
    setSelected(new Set())
    setAccountFilter(filter)
    requestAnimationFrame(() => {
      document
        .getElementById("overview-accounts-card")
        ?.scrollIntoView({ behavior: "smooth", block: "start" })
    })
  }

  return (
    <div className="flex flex-col gap-3.5">
      {/* Compact visual status header */}
      <Card className="py-3.5">
        <CardContent className="flex flex-wrap items-center gap-3.5">
          <div
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-full border",
              flaggedCount > 0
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
                text={labelOf(lang, "action", config.action)}
                tone={toneOf("action", config.action)}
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
        {metrics.map(({ filter, label, count }) => (
          <ActionHoverCard
            key={filter}
            side="bottom"
            actionLabel={label}
            onAction={() => showAccounts(filter)}
            trigger={
              <button
                type="button"
                className="text-left focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Card
                  size="sm"
                  className={cn(
                    "h-full py-3 transition-colors hover:border-input",
                    filter === "flagged" && count > 0 && "border-danger-border"
                  )}
                >
                  <CardContent className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      {label}
                      <ArrowUpRightIcon className="size-3.5" />
                    </div>
                    <div
                      className={cn(
                        "font-mono text-xl leading-none font-bold",
                        filter === "flagged" &&
                          count > 0 &&
                          "text-danger-foreground"
                      )}
                    >
                      {count}
                      <span className="text-xs text-muted-foreground">
                        {" "}
                        / {filter === "enabled" ? total : enabled.length}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              </button>
            }
          >
            <p>
              {filter === "unsupported"
                ? msg.tips.verdict.audio_unsupported
                : filter === "flagged"
                  ? msg.overview.flaggedHint
                  : msg.schedule.enabledOnly}
            </p>
          </ActionHoverCard>
        ))}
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
            {unsupportedCount > 0 && (
              <Badge variant="warning">
                {msg.labels.verdict.audio_unsupported} {unsupportedCount}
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
              className="flex-wrap"
              value={accountFilter}
              onValueChange={(v) => {
                if (
                  v === "all" ||
                  v === "flagged" ||
                  v === "unsupported" ||
                  v === "enabled"
                )
                  showAccounts(v)
              }}
              aria-label={msg.overview.accountsTitle}
            >
              <ToggleGroupItem value="all">
                {msg.overview.filterAll}
              </ToggleGroupItem>
              <ToggleGroupItem value="flagged">
                {msg.overview.filterFlagged}
              </ToggleGroupItem>
              <ToggleGroupItem value="unsupported">
                {msg.labels.verdict.audio_unsupported}
              </ToggleGroupItem>
              <ToggleGroupItem value="enabled">
                {msg.labels.flags.enabled}
              </ToggleGroupItem>
            </ToggleGroup>

            {flaggedCount > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => openManualWith("flagged")}
              >
                <PlayIcon data-icon="inline-start" />
                {msg.overview.recheck}
              </Button>
            )}
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2 px-4 py-2">
          <span className="mr-auto min-w-0 text-xs wrap-anywhere text-muted-foreground">
            {canPatch ? msg.overview.disableHint : msg.tips.envRequired}
          </span>
          {canPatch && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={!filteredAccounts.some(isFlagged)}
                onClick={() =>
                  setSelected(
                    new Set(filteredAccounts.filter(isFlagged).map((a) => a.id))
                  )
                }
              >
                {msg.overview.selectFlagged}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={!selectedIds.size}
                onClick={() => setSelected(new Set())}
              >
                {msg.app.actions.clear}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={!selectedIds.size || Boolean(busy.disable)}
                onClick={() => void disableAccounts([...selectedIds])}
              >
                {busy.disable ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <BanIcon data-icon="inline-start" />
                )}
                {fmtMsg(msg.overview.disableSelected, {
                  count: selectedIds.size,
                })}
              </Button>
            </>
          )}
        </div>
        <AccountTable
          selectedIds={selectedIds}
          onToggleSelect={(id, checked) => {
            const next = new Set(selectedIds)
            if (checked) next.add(id)
            else next.delete(id)
            setSelected(next)
          }}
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
          <Button size="sm" variant="ghost" onClick={() => openHistoryWith({})}>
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
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 rounded-md px-1.5 py-2 text-xs hover:bg-muted sm:grid-cols-[78px_auto_minmax(0,1fr)_auto_auto]"
              >
                <span className="col-span-full font-mono text-muted-foreground sm:col-span-1">
                  {fmtShortTime(lang, r.time)}
                </span>
                <ResultBadge result={r} onClick={() => openDetail(r.id)} />
                <div className="min-w-0 truncate">
                  <AccountName id={r.account} name={r.name} />
                </div>
                <div className="hidden items-center gap-2 sm:flex">
                  {r.top && (
                    <Badge
                      variant="neutral"
                      className="max-w-36 truncate font-mono"
                    >
                      {r.top}
                    </Badge>
                  )}
                  <ConfidenceBar probability={r.probability} />
                </div>
                <div className="flex items-center gap-1">
                  {!r.partial && !r.error && isMismatch(r.verdict) && (
                    <DisableButton id={r.account} />
                  )}
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={msg.app.actions.details}
                    onClick={() => openDetail(r.id)}
                  >
                    <ChevronRightIcon />
                  </Button>
                </div>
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
                  <Badge
                    variant="neutral"
                    className="h-4 px-1.5 font-mono text-[10px]"
                  >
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
                          onClick={() =>
                            openHistoryWith({ account: item.account })
                          }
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
