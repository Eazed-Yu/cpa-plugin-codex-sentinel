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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TipWrapper } from "@/components/sentinel/HelpTip"
import { useSentinel } from "@/context/sentinel-context"
import { TABS, TAB_META } from "@/lib/i18n"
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
    runningJobCount,
    setConnDialogOpen,
    refreshState,
    cycleTheme,
    toggleLang,
    t,
  } = useSentinel()

  const connText = connecting
    ? t("正在连接…", "Connecting…")
    : connected
      ? t("已连接", "Connected")
      : needsAuth
        ? t("需要管理密钥", "Key required")
        : t("未连接", "Not connected")

  const themeLabel =
    themeMode === "auto"
      ? t("自动", "Auto")
      : themeMode === "dark"
        ? t("深色", "Dark")
        : t("浅色", "Light")
  const themeTitle = `${t("主题：", "Theme: ")}${themeLabel}${t("（点击切换）", " (click to cycle)")}`
  const ThemeIcon =
    themeMode === "auto" ? ContrastIcon : themeMode === "dark" ? MoonIcon : SunIcon

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/92 backdrop-blur-md">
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
          <TabsList className="h-9 max-w-full overflow-x-auto border border-border bg-surface-subtle p-[3px]">
            {TABS.map((id) => {
              const Icon = TAB_ICONS[id]
              const meta = TAB_META[id]
              return (
                <TabsTrigger
                  key={id}
                  value={id}
                  data-tab={id}
                  className="shrink-0 gap-1.5 px-2.5 text-[13px] data-active:bg-card data-active:text-info-foreground"
                >
                  <Icon />
                  <span>{t(meta.zh, meta.en)}</span>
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
          <TipWrapper
            text={
              t("连接设置", "Connection") + (updatedAt ? ` · ${updatedAt}` : "")
            }
          >
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-2 rounded-full bg-card px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
              onClick={() => setConnDialogOpen(true)}
              aria-label={t("连接设置", "Connection")}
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
              {guard && (
                <PauseIcon className="size-3 text-warning-foreground" aria-hidden="true" />
              )}
            </Button>
          </TipWrapper>

          {!isEmbedded && (
            <>
              <TipWrapper text={t("刷新数据", "Refresh data")}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={refreshing || loading}
                  onClick={() => void refreshState()}
                  aria-label={t("刷新数据", "Refresh data")}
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

              <TipWrapper text={t("切换语言", "Switch language")}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={toggleLang}
                  aria-label={t("切换语言", "Switch language")}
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
