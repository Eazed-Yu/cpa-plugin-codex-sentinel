import * as React from "react"
import { HistoryIcon, PlayIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
import { DisableButton } from "@/components/sentinel/AccountActions"
import { AccountStatusBadges } from "@/components/sentinel/AccountTable"
import {
  ResultValueBadge,
  ConfidenceBar,
  ResultBadge,
} from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import { AuthError } from "@/lib/api"
import {
  accountNameText,
  arr,
  canCheckAccount,
  fingerprintLabel,
  fmtShortTime,
} from "@/lib/format"
import type { Account, HistoryResponse, Result } from "@/types/api"

function KV({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
        <span>{label}</span>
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
    busy,
    apiCall,
    handleAuthLost,
    runTest,
    openDetail,
    openHistoryWith,
  } = useSentinel()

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
              <ResultValueBadge
                value={account.last_result}
                onClick={jumpToAccountHistory}
              />
            </KV>
            <KV label="ID">
              <span className="font-mono">{account.id}</span>
            </KV>
          </div>

          <Separator />

          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-[12.5px] font-semibold">
                {msg.accounts.drawer.recentChecks}
              </h4>
              <Button size="xs" variant="ghost" onClick={jumpToAccountHistory}>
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
        {!account.disabled && <DisableButton id={account.id} />}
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
