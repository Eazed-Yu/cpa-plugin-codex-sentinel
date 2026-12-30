import * as React from "react"
import { cn } from "cn"
import {
  ChevronDownIcon,
  HistoryIcon,
  PlayIcon,
  RotateCcwIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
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
import {
  AccountResultBadge,
  ConfidenceBar,
  PriorityChip,
  ResultBadge,
  ResultValueBadge,
  ToneBadge,
} from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import { AuthError } from "@/lib/api"
import {
  accountNameText,
  arr,
  canCheckAccount,
  fingerprintLabel,
  fmtShortTime,
  fmtTime,
  isAccountOwned,
} from "@/lib/format"
import { fmtMsg } from "@/lib/i18n"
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
    <div className="flex min-w-0 flex-col gap-1">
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
    msg,
    closeAccountDrawer,
    config,
    canPatch,
    busy,
    apiCall,
    handleAuthLost,
    runTest,
    restoreAccount,
    releaseAccount,
    openDetail,
    openHistoryWith,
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
  const canRelease = [
    "demoted",
    "recovery_pending",
    "restored",
    "conflict",
  ].includes(account.route)
  const abnormalEnd =
    account.recovered > account.first_bad
      ? account.recovered
      : account.health === "healthy"
        ? account.changed
        : openedAtSec

  const jumpToAccountHistory = () => {
    closeAccountDrawer()
    openHistoryWith({ account: account.id })
  }

  return (
    <>
      <SheetHeader className="border-b border-border pr-10">
        <SheetTitle className="break-all">{name}</SheetTitle>
        <SheetDescription className="sr-only">
          {msg.accounts.drawer.title}
        </SheetDescription>
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <AccountStatusBadges account={account} />
          {account.subscription && (
            <Badge variant="neutral">{account.subscription}</Badge>
          )}
        </div>
      </SheetHeader>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-4 p-4">
          <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface-subtle p-3">
            <KV label={msg.accounts.drawer.latest}>
              <AccountResultBadge account={account} onClick={jumpToAccountHistory} />
            </KV>
            <KV
              label={msg.accounts.drawer.latestValid}
              help={msg.accounts.drawer.latestValidTip}
            >
              <ResultValueBadge
                value={account.last_valid}
                onClick={jumpToAccountHistory}
              />
            </KV>
            <KV label={msg.accounts.drawer.priority}>
              <PriorityChip
                priority={account.priority}
                original={account.original}
              />
            </KV>
            <KV label={msg.accounts.drawer.streak}>
              {account.bad > 0 ? (
                <Badge variant="danger" className="font-mono">
                  {fmtMsg(msg.accounts.streakBad, { n: account.bad })}
                </Badge>
              ) : account.good > 0 ? (
                <Badge variant="success" className="font-mono">
                  {fmtMsg(msg.accounts.streakGood, { n: account.good })}
                </Badge>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </KV>
            {account.first_bad > 0 && (
              <>
                <KV label={msg.accounts.drawer.firstBad}>
                  <span className="font-mono text-xs">
                    {fmtTime(lang, account.first_bad)}
                  </span>
                </KV>
                <KV label={msg.accounts.drawer.abnormalFor}>
                  <Badge variant="warning" className="font-mono">
                    {fmtMsg(msg.accounts.drawer.minutes, {
                      n: Math.max(
                        0,
                        Math.floor((abnormalEnd - account.first_bad) / 60)
                      ),
                    })}
                  </Badge>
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
                <span>{msg.app.actions.more}</span>
                <ChevronDownIcon
                  className={cn(
                    "size-4 transition-transform",
                    moreOpen && "rotate-180"
                  )}
                />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-2">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <KV label="ID">
                  <span className="font-mono">{account.id}</span>
                </KV>
                <KV label={msg.accounts.drawer.changed}>
                  <span className="font-mono">
                    {fmtTime(lang, account.changed)}
                  </span>
                </KV>
                <KV label={msg.accounts.drawer.recovered}>
                  <span className="font-mono">
                    {fmtTime(lang, account.recovered)}
                  </span>
                </KV>
                <KV label={msg.accounts.drawer.lastVote}>
                  <span className="font-mono">
                    {fmtTime(lang, account.last_vote)}
                  </span>
                </KV>
                {account.policy && (
                  <KV label={msg.accounts.drawer.policyModel}>
                    <Badge variant="neutral" className="font-mono">
                      {account.policy}
                    </Badge>
                  </KV>
                )}
                {Boolean(account.failures) && (
                  <KV label={msg.accounts.drawer.failures}>
                    <Badge variant="danger" className="font-mono">
                      {account.failures}
                    </Badge>
                  </KV>
                )}
                {Boolean(account.streak) && (
                  <KV label={msg.accounts.drawer.audioStreak}>
                    <Badge variant="info" className="font-mono">
                      {account.streak}
                    </Badge>
                  </KV>
                )}
                {account.intent && (
                  <KV label={msg.accounts.drawer.intent}>
                    <Badge variant="warning">{account.intent}</Badge>
                  </KV>
                )}
                {account.last_job && (
                  <KV label={msg.accounts.drawer.lastJob}>
                    <ToneBadge
                      text={account.last_job}
                      tone="violet"
                      actionHint={msg.app.actions.clickToJobHistory}
                      className="font-mono"
                      onClick={() => {
                        closeAccountDrawer()
                        openHistoryWith({ job: account.last_job })
                      }}
                    />
                  </KV>
                )}
              </div>
            </CollapsibleContent>
          </Collapsible>

          <Separator />

          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-[12.5px] font-semibold">
                {msg.accounts.drawer.recentChecks}
              </h4>
              <Button
                size="xs"
                variant="ghost"
                onClick={jumpToAccountHistory}
              >
                <HistoryIcon data-icon="inline-start" />
                {msg.accounts.drawer.allHistory}
              </Button>
            </div>
            {timelineLoading ? (
              <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
                <Spinner />
                <span>{msg.detail.loading}</span>
              </div>
            ) : timeline.error ? (
              <p className="text-xs text-danger-foreground">
                {msg.accounts.drawer.loadFailed}
              </p>
            ) : !timeline.rows.length ? (
              <p className="text-xs text-muted-foreground">
                {msg.accounts.drawer.noChecks}
              </p>
            ) : (
              <div className="flex flex-col divide-y divide-border">
                {timeline.rows.map((r) => (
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
                    className="grid cursor-pointer grid-cols-[74px_auto_minmax(0,1fr)] items-center gap-2 rounded-md px-1 py-2 text-xs transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span className="font-mono text-muted-foreground">
                      {fmtShortTime(lang, r.time)}
                    </span>
                    <ResultBadge result={r} onClick={() => openDetail(r.id)} />
                    <div className="flex min-w-0 items-center justify-end gap-1.5">
                      <span className="truncate font-mono text-muted-foreground">
                        {r.top || fingerprintLabel(lang, r)}
                      </span>
                      {r.probability ? (
                        <ConfidenceBar probability={r.probability} />
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </ScrollArea>

      <SheetFooter className="flex-row flex-wrap items-center justify-start gap-2 border-t border-border bg-surface-subtle">
        <Button
          size="sm"
          disabled={!canCheckAccount(account, config) || Boolean(busy.run)}
          onClick={() => {
            closeAccountDrawer()
            void runTest([account.id])
          }}
        >
          <PlayIcon data-icon="inline-start" />
          {msg.accounts.check}
        </Button>
        {isAccountOwned(account) && (
          <Button
            size="sm"
            variant="outline"
            disabled={!canPatch || Boolean(busy[`restore:${account.id}`])}
            onClick={() => void restoreAccount(account.id)}
          >
            <RotateCcwIcon data-icon="inline-start" />
            {msg.accounts.restore}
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
              {msg.accounts.drawer.manageByHand}
            </Button>
            <HelpTip text={msg.accounts.drawer.manageByHandTip} />
          </div>
        )}
      </SheetFooter>
    </>
  )
}

export function AccountDrawer() {
  const { msg, accountDrawerId, closeAccountDrawer, acctById } = useSentinel()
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
              {msg.accounts.drawer.title}
            </SheetTitle>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  )
}
