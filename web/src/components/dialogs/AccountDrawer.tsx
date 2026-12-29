import * as React from "react"
import { ChevronDownIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { AccountStatusBadges } from "@/components/sentinel/AccountTable"
import { HelpTip } from "@/components/sentinel/HelpTip"
import { ResultBadge, ResultValueBadge, ToneBadge } from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import { AuthError } from "@/lib/api"
import {
  accountNameText,
  arr,
  fingerprintLabel,
  fmtShortTime,
  fmtTime,
  isAccountOwned,
} from "@/lib/format"
import type { Account, HistoryResponse, Result } from "@/types/api"

function KV({
  label,
  help,
  children,
}: {
  label: string
  help?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
        <span>{label}</span>
        {help && <HelpTip text={help} />}
      </span>
      <div className="min-w-0 text-[12.5px] break-all">{children}</div>
    </div>
  )
}

function AccountDrawerInner({ account }: { account: Account }) {
  const {
    lang,
    closeAccountDrawer,
    canPatch,
    busy,
    apiCall,
    handleAuthLost,
    runTest,
    restoreAccount,
    releaseAccount,
    openDetail,
    t,
  } = useSentinel()

  const [moreOpen, setMoreOpen] = React.useState(false)
  const [openedAtSec] = React.useState(() => Date.now() / 1000)
  const [timeline, setTimeline] = React.useState<{
    accountId: string
    error: boolean
    rows: Result[]
  }>({ accountId: "", error: false, rows: [] })

  const accountId = account.id

  React.useEffect(() => {
    let active = true
    apiCall<HistoryResponse>("history", { account: accountId, limit: 12 })
      .then((res) => {
        if (!active) return
        setTimeline({ accountId, error: false, rows: arr(res.rows) })
      })
      .catch((err) => {
        if (!active) return
        if (err instanceof AuthError) {
          handleAuthLost(err.message)
          return
        }
        setTimeline({ accountId, error: true, rows: [] })
      })
    return () => {
      active = false
    }
  }, [accountId, apiCall, handleAuthLost])

  const timelineLoading = timeline.accountId !== accountId
  const name = accountNameText(account)
  const canRelease = ["demoted", "recovery_pending", "restored", "conflict"].includes(
    account.route
  )
  const abnormalEnd =
    account.recovered > account.first_bad
      ? account.recovered
      : account.health === "healthy"
        ? account.changed
        : openedAtSec

  return (
    <>
      <SheetHeader className="border-b border-border pr-10">
        <SheetTitle className="break-all">{name}</SheetTitle>
        <SheetDescription className="sr-only">
          {t("账号状态、优先级与最近检测记录", "Account status, priority and recent checks")}
        </SheetDescription>
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <AccountStatusBadges account={account} />
          {account.subscription && (
            <ToneBadge text={account.subscription} tone="neutral" />
          )}
        </div>
      </SheetHeader>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-4 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <KV label={t("最近结果", "Latest result")}>
              <ResultValueBadge value={account.last_result} />
            </KV>
            <KV
              label={t("最近有效结果", "Latest valid result")}
              help={t(
                "不含出错和无法判断的检测。",
                "Excludes errors and inconclusive checks."
              )}
            >
              <ResultValueBadge value={account.last_valid} />
            </KV>
            <KV label={t("优先级", "Priority")}>
              <span className="font-mono font-semibold">{account.priority}</span>
              {account.original !== null && account.original !== account.priority && (
                <span className="ml-1.5 text-muted-foreground">
                  {t("原来是 ", "was ")}
                  {account.original}
                </span>
              )}
            </KV>
            <KV label={t("连续确认", "Streak")}>
              {account.bad ? (
                t(`${account.bad} 次异常`, `${account.bad} abnormal`)
              ) : account.good ? (
                t(`${account.good} 次正常`, `${account.good} normal`)
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </KV>
            {account.first_bad > 0 && (
              <>
                <KV label={t("首次异常", "First abnormal")}>
                  {fmtTime(lang, account.first_bad)}
                </KV>
                <KV label={t("异常持续", "Abnormal for")}>
                  {Math.max(0, Math.floor((abnormalEnd - account.first_bad) / 60))}
                  {t(" 分钟", " min")}
                </KV>
              </>
            )}
          </div>

          <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="flex w-full items-center justify-between py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
              >
                <span>{t("更多信息", "More")}</span>
                <ChevronDownIcon
                  className={`size-4 transition-transform ${moreOpen ? "rotate-180" : ""}`}
                />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-2">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <KV label="ID">
                  <span className="font-mono">{account.id}</span>
                </KV>
                <KV label={t("状态变化", "Status changed")}>
                  {fmtTime(lang, account.changed)}
                </KV>
                <KV label={t("最近恢复", "Last recovered")}>
                  {fmtTime(lang, account.recovered)}
                </KV>
                <KV label={t("最近计入判断", "Last counted")}>
                  {fmtTime(lang, account.last_vote)}
                </KV>
                {account.policy && (
                  <KV label={t("判断依据模型", "Judged on model")}>
                    <span className="font-mono">{account.policy}</span>
                  </KV>
                )}
                {Boolean(account.failures) && (
                  <KV label={t("连续出错", "Failures")}>{account.failures}</KV>
                )}
                {Boolean(account.streak) && (
                  <KV label={t("连续通过音频", "Audio passes")}>{account.streak}</KV>
                )}
                {account.intent && (
                  <KV label={t("待核对操作", "Pending change")}>{account.intent}</KV>
                )}
                {account.last_job && (
                  <KV label={t("最近任务", "Last job")}>
                    <span className="font-mono">{account.last_job}</span>
                  </KV>
                )}
              </div>
            </CollapsibleContent>
          </Collapsible>

          <Separator />

          <section className="flex flex-col gap-2">
            <h4 className="text-[12.5px] font-semibold">
              {t("最近检测", "Recent checks")}
            </h4>
            {timelineLoading ? (
              <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
                <Spinner />
                <span>{t("加载中…", "Loading…")}</span>
              </div>
            ) : timeline.error ? (
              <p className="text-xs text-danger-foreground">
                {t("加载失败", "Load failed")}
              </p>
            ) : !timeline.rows.length ? (
              <p className="text-xs text-muted-foreground">
                {t("还没有检测过", "Not checked yet")}
              </p>
            ) : (
              <div className="flex flex-col divide-y divide-border">
                {timeline.rows.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className="grid grid-cols-[84px_auto_minmax(0,1fr)] items-center gap-2.5 py-2 text-left text-xs transition-colors hover:bg-muted"
                    onClick={() => openDetail(r.id)}
                  >
                    <span className="font-mono text-muted-foreground">
                      {fmtShortTime(lang, r.time)}
                    </span>
                    <ResultBadge result={r} />
                    <span className="truncate font-mono">
                      {fingerprintLabel(lang, r)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </ScrollArea>

      <SheetFooter className="flex-row flex-wrap items-center justify-start gap-2 border-t border-border bg-surface-subtle">
        <Button
          size="sm"
          disabled={Boolean(busy.run)}
          onClick={() => {
            closeAccountDrawer()
            void runTest([account.id])
          }}
        >
          {t("检测", "Check")}
        </Button>
        {isAccountOwned(account) && (
          <Button
            size="sm"
            variant="outline"
            disabled={!canPatch || Boolean(busy[`restore:${account.id}`])}
            onClick={() => void restoreAccount(account.id)}
          >
            {t("恢复优先级", "Restore priority")}
          </Button>
        )}
        {canRelease && (
          <div className="inline-flex items-center gap-1">
            <Button
              size="sm"
              variant="outline"
              disabled={Boolean(busy[`release:${account.id}`])}
              onClick={() => void releaseAccount(account.id)}
            >
              {t("改为手动管理", "Manage by hand")}
            </Button>
            <HelpTip
              text={t(
                "保持现在的优先级，插件以后不再自动调整它。",
                "Keeps the current priority. The plugin stops adjusting it."
              )}
            />
          </div>
        )}
      </SheetFooter>
    </>
  )
}

export function AccountDrawer() {
  const { accountDrawerId, closeAccountDrawer, acctById, t } = useSentinel()
  const account = accountDrawerId ? acctById(accountDrawerId) : null

  return (
    <Sheet
      open={Boolean(account)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) closeAccountDrawer()
      }}
    >
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md">
        {account ? (
          <AccountDrawerInner key={account.id} account={account} />
        ) : (
          <SheetHeader>
            <SheetTitle className="sr-only">
              {t("账号详情", "Account details")}
            </SheetTitle>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  )
}
