import * as React from "react"
import { cn } from "cn"
import {
  CalendarIcon,
  ContrastIcon,
  GlobeIcon,
  HistoryIcon,
  LayoutGridIcon,
  MoonIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
  SunIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TipWrapper } from "@/components/sentinel/HelpTip"
import { BudgetPill } from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import { TABS, fmtMsg } from "@/lib/i18n"
import type { TabId } from "@/types/api"

const TAB_ICONS: Record<TabId, React.ComponentType> = {
  overview: LayoutGridIcon,
  manual: PlayIcon,
  schedule: CalendarIcon,
  history: HistoryIcon,
  settings: SlidersHorizontalIcon,
}

export function TopBar() {
  const {
    lang,
    msg,
    isEmbedded,
    themeMode,
    tab,
    switchTab,
    connected,
    connecting,
    needsAuth,
    refreshing,
    loading,
    updatedAt,
    guard,
    busy,
    config,
    requestsToday,
    runningJobCount,
    setConnDialogOpen,
    openSettingsSection,
    resumeGuard,
    refreshState,
    cycleTheme,
    toggleLang,
  } = useSentinel()

  const connText = connecting
    ? msg.app.conn.connecting
    : connected
      ? msg.app.conn.connected
      : needsAuth
        ? msg.app.conn.keyRequired
        : msg.app.conn.disconnected

  const themeLabel =
    themeMode === "auto"
      ? msg.app.actions.themeAuto
      : themeMode === "dark"
        ? msg.app.actions.themeDark
        : msg.app.actions.themeLight
  const themeTitle = fmtMsg(msg.app.actions.themeTip, { mode: themeLabel })
  const ThemeIcon =
    themeMode === "auto" ? ContrastIcon : themeMode === "dark" ? MoonIcon : SunIcon

  const guardReason =
    guard === "bank_changed" ? msg.app.guard.bankChanged : msg.app.guard.massAnomaly

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/88 backdrop-blur-md">
      <div
        className={cn(
          "mx-auto flex max-w-[1360px] flex-wrap items-center gap-2.5 px-3.5 py-2 sm:px-6",
          isEmbedded && "lg:pr-[210px]"
        )}
      >
        <Tabs
          value={tab}
          onValueChange={(value) => switchTab(value as TabId)}
          className="order-3 min-w-0 flex-1 basis-full md:order-none md:flex-initial md:basis-auto"
        >
          <TabsList className="no-scrollbar h-9 max-w-full justify-start overflow-x-auto overflow-y-hidden border border-border bg-surface-subtle p-[3px]">
            {TABS.map((id) => {
              const Icon = TAB_ICONS[id]
              return (
                <TabsTrigger
                  key={id}
                  value={id}
                  data-tab={id}
                  className="shrink-0 gap-1.5 px-2.5 text-[13px] after:hidden data-active:bg-card data-active:text-info-foreground"
                >
                  <Icon />
                  <span>{msg.app.tabs[id]}</span>
                  {id === "manual" && runningJobCount > 0 && (
                    <Badge variant="info" className="h-4 px-1.5 text-[10px]">
                      {runningJobCount}
                    </Badge>
                  )}
                </TabsTrigger>
              )
            })}
          </TabsList>
        </Tabs>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {connected && guard && (
            <HoverCard openDelay={120} closeDelay={100}>
              <HoverCardTrigger asChild>
                <Badge
                  variant="warning"
                  asChild
                  className="h-7 cursor-pointer gap-1 px-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => openSettingsSection("action")}
                  >
                    <PauseIcon className="size-3" />
                    <span className="hidden sm:inline">
                      {msg.app.guard.pausedBadge}
                    </span>
                  </button>
                </Badge>
              </HoverCardTrigger>
              <HoverCardContent side="bottom" align="end" className="flex flex-col gap-2">
                <div className="font-semibold text-warning-foreground">
                  {msg.app.guard.pausedTitle}
                </div>
                <p className="text-muted-foreground">{guardReason}</p>
                <div className="flex justify-end pt-1">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={Boolean(busy.resume)}
                    onClick={() => void resumeGuard()}
                  >
                    {busy.resume && <Spinner data-icon="inline-start" />}
                    {msg.app.guard.resume}
                  </Button>
                </div>
              </HoverCardContent>
            </HoverCard>
          )}

          {connected && (
            <div className="hidden sm:block">
              <BudgetPill
                used={requestsToday}
                limit={config.budget}
                onClick={() => openSettingsSection("defaultCheck", "cfg-budget")}
              />
            </div>
          )}

          <TipWrapper
            text={msg.app.conn.title + (updatedAt ? ` · ${updatedAt}` : "")}
          >
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-2 rounded-full bg-card px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
              onClick={() => setConnDialogOpen(true)}
              aria-label={msg.app.conn.title}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  connected
                    ? "bg-success ring-3 ring-success-soft"
                    : needsAuth
                      ? "bg-danger ring-3 ring-danger-soft"
                      : "bg-muted-foreground/60 ring-3 ring-muted"
                )}
              />
              <span className="hidden sm:inline">{connText}</span>
            </Button>
          </TipWrapper>

          {!isEmbedded && (
            <>
              <TipWrapper text={msg.app.actions.refresh}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={refreshing || loading}
                  onClick={() => void refreshState()}
                  aria-label={msg.app.actions.refresh}
                >
                  <RefreshCwIcon className={cn(refreshing && "animate-spin")} />
                </Button>
              </TipWrapper>

              <TipWrapper text={themeTitle}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={cycleTheme}
                  aria-label={themeTitle}
                >
                  <ThemeIcon />
                </Button>
              </TipWrapper>

              <TipWrapper text={msg.app.actions.switchLang}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={toggleLang}
                  aria-label={msg.app.actions.switchLang}
                >
                  <GlobeIcon data-icon="inline-start" />
                  <span>{lang === "en" ? "中文" : "EN"}</span>
                </Button>
              </TipWrapper>
            </>
          )}
        </div>
      </div>
    </header>
  )
}
