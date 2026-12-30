import { cn } from "cn"
import { ChevronRightIcon, PlayIcon, RotateCcwIcon, SearchIcon, UsersIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { HelpTip, TipWrapper } from "@/components/sentinel/HelpTip"
import {
  AccountResultBadge,
  EnumBadge,
  PriorityChip,
  ToneBadge,
  type HoverDetailRow,
} from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import { accountNameText, canCheckAccount, fmtTime, isAccountOwned } from "@/lib/format"
import { fmtMsg } from "@/lib/i18n"
import type { Account } from "@/types/api"

export function AccountStatusBadges({
  account,
  interactive = true,
  showObservationAction = false,
}: {
  account: Account
  interactive?: boolean
  showObservationAction?: boolean
}) {
  const { lang, msg, busy, toggleObservation, openHistoryWith } = useSentinel()
  const observingBusy = Boolean(busy[`observe:${account.id}`])

  const healthDetails: HoverDetailRow[] = []
  if (account.bad > 0) {
    healthDetails.push({
      label: msg.accounts.drawer.streak,
      value: fmtMsg(msg.accounts.streakBad, { n: account.bad }),
    })
  } else if (account.good > 0) {
    healthDetails.push({
      label: msg.accounts.drawer.streak,
      value: fmtMsg(msg.accounts.streakGood, { n: account.good }),
    })
  }
  if (account.first_bad > 0) {
    healthDetails.push({
      label: msg.accounts.drawer.firstBad,
      value: fmtTime(lang, account.first_bad),
    })
  }

  const routeDetails: HoverDetailRow[] = []
  if (account.original !== null) {
    routeDetails.push({
      label: msg.accounts.drawer.priority,
      value: `${account.original} → ${account.priority}`,
    })
  }
  if (account.changed > 0) {
    routeDetails.push({
      label: msg.accounts.drawer.changed,
      value: fmtTime(lang, account.changed),
    })
  }

  const jumpHistory = interactive
    ? () => openHistoryWith({ account: account.id })
    : undefined
  const jumpHint = interactive ? msg.app.actions.clickToHistory : undefined

  return (
    <div className="flex flex-wrap items-center gap-1">
      <EnumBadge
        kind="health"
        value={account.health || "unknown"}
        dot
        detailRows={healthDetails}
        actionHint={jumpHint}
        onClick={jumpHistory}
      />
      {account.route && account.route !== "unmanaged" && (
        <EnumBadge
          kind="route"
          value={account.route}
          dot
          detailRows={routeDetails}
          actionHint={jumpHint}
          onClick={jumpHistory}
        />
      )}
      {account.disabled && (
        <>
          <ToneBadge text={msg.labels.flags.disabled} tone="neutral" />
          <ToneBadge
            text={account.observing ? msg.isolation.observing : msg.isolation.resting}
            tone={account.observing ? "info" : "neutral"}
            help={account.observing ? msg.isolation.requirements : msg.isolation.restingTip}
          />
          {showObservationAction && (
            <>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={!account.isolation_key || observingBusy}
                onClick={() => void toggleObservation(account)}
              >
                {observingBusy && <Spinner data-icon="inline-start" />}
                {account.observing ? msg.isolation.leave : msg.isolation.join}
              </Button>
              {!account.isolation_key && <HelpTip text={msg.isolation.missingKey} />}
            </>
          )}
        </>
      )}
      {account.cooling && (
        <ToneBadge text={msg.labels.flags.cooling} tone="warning" />
      )}
    </div>
  )
}

interface AccountTableProps {
  mode: "overview" | "manual"
  accounts: Account[]
  totalAccounts: number
  selectedIds?: Set<string>
  onToggleSelect?: (id: string, checked: boolean) => void
}

export function AccountTable({
  mode,
  accounts,
  totalAccounts,
  selectedIds,
  onToggleSelect,
}: AccountTableProps) {
  const {
    msg,
    config,
    canPatch,
    busy,
    openAccountDrawer,
    openHistoryWith,
    restoreAccount,
    runTest,
  } = useSentinel()

  if (!totalAccounts) {
    return (
      <Empty className="py-10">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <UsersIcon />
          </EmptyMedia>
          <EmptyTitle>{msg.accounts.emptyTitle}</EmptyTitle>
          <EmptyDescription>{msg.accounts.emptyDesc}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  if (!accounts.length) {
    return (
      <Empty className="py-8">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SearchIcon />
          </EmptyMedia>
          <EmptyTitle>{msg.accounts.noMatch}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    )
  }

  const isManual = mode === "manual"

  return (
    <div>
      {/* Desktop table */}
      <div className="hidden md:block">
        <Table>
          <TableHeader className="bg-surface-subtle">
            <TableRow className="hover:bg-transparent">
              {isManual && <TableHead className="w-10 pl-4" />}
              <TableHead className={cn(!isManual && "pl-4")}>
                {msg.accounts.colAccount}
              </TableHead>
              <TableHead>{msg.accounts.colStatus}</TableHead>
              <TableHead>
                <span className="inline-flex items-center gap-1.5">
                  <span>{msg.accounts.colResult}</span>
                  <HelpTip text={msg.tips.latestResultNotProof} />
                </span>
              </TableHead>
              <TableHead>
                <span className="inline-flex items-center gap-1.5">
                  <span>{msg.accounts.colPriority}</span>
                  <HelpTip text={msg.tips.priorityHigherFirst} />
                </span>
              </TableHead>
              <TableHead className="pr-4 text-right">
                <span className="sr-only">{msg.app.actions.details}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.map((account) => {
              const selected = Boolean(isManual && selectedIds?.has(account.id))
              const name = accountNameText(account)
              const eligible = canCheckAccount(account, config)

              return (
                <TableRow
                  key={account.id}
                  data-state={selected ? "selected" : undefined}
                  className={cn(selected && "bg-info-soft/70 hover:bg-info-soft")}
                >
                  {isManual && (
                    <TableCell className="w-10 pl-4">
                      <Checkbox
                        checked={selected}
                        disabled={!eligible}
                        aria-label={name}
                        onCheckedChange={(checked) =>
                          onToggleSelect?.(account.id, checked === true)
                        }
                      />
                    </TableCell>
                  )}
                  <TableCell
                    className={cn("max-w-64 whitespace-normal", !isManual && "pl-4")}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        className="text-left text-[13px] font-semibold break-all text-foreground transition-colors hover:text-info-foreground hover:underline"
                        onClick={() => openAccountDrawer(account.id)}
                      >
                        {name}
                      </button>
                      {account.subscription && (
                        <ToneBadge
                          text={account.subscription}
                          tone="neutral"
                          className="h-4 px-1.5 text-[10px]"
                        />
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <AccountStatusBadges account={account} showObservationAction={isManual} />
                  </TableCell>
                  <TableCell>
                    <AccountResultBadge
                      account={account}
                      onClick={() => openHistoryWith({ account: account.id })}
                    />
                  </TableCell>
                  <TableCell>
                    <PriorityChip
                      priority={account.priority}
                      original={account.original}
                    />
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    <div className="flex items-center justify-end gap-1">
                      {isManual ? (
                        <TipWrapper text={msg.accounts.check}>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={!eligible || Boolean(busy.run)}
                            onClick={() => void runTest([account.id])}
                          >
                            <PlayIcon data-icon="inline-start" />
                            {msg.accounts.check}
                          </Button>
                        </TipWrapper>
                      ) : (
                        isAccountOwned(account) && (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={
                              !canPatch || Boolean(busy[`restore:${account.id}`])
                            }
                            onClick={() => void restoreAccount(account.id)}
                          >
                            <RotateCcwIcon data-icon="inline-start" />
                            {msg.accounts.restore}
                          </Button>
                        )
                      )}
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={msg.app.actions.details}
                        onClick={() => openAccountDrawer(account.id)}
                      >
                        <ChevronRightIcon />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      {/* Mobile list */}
      <div className="flex flex-col divide-y divide-border md:hidden">
        {accounts.map((account) => {
          const selected = Boolean(isManual && selectedIds?.has(account.id))
          const name = accountNameText(account)
          const eligible = canCheckAccount(account, config)

          return (
            <div
              key={account.id}
              className={cn(
                "flex items-start gap-2.5 px-3.5 py-3 text-xs",
                selected && "bg-info-soft/70"
              )}
            >
              {isManual && (
                <div className="pt-0.5">
                  <Checkbox
                    checked={selected}
                    disabled={!eligible}
                    aria-label={name}
                    onCheckedChange={(checked) =>
                      onToggleSelect?.(account.id, checked === true)
                    }
                  />
                </div>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      className="text-left text-[13px] font-semibold break-all hover:text-info-foreground hover:underline"
                      onClick={() => openAccountDrawer(account.id)}
                    >
                      {name}
                    </button>
                    {account.subscription && (
                      <ToneBadge
                        text={account.subscription}
                        tone="neutral"
                        className="h-4 px-1.5 text-[10px]"
                      />
                    )}
                  </div>
                  <PriorityChip
                    priority={account.priority}
                    original={account.original}
                  />
                </div>

                <AccountStatusBadges account={account} showObservationAction={isManual} />

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <AccountResultBadge
                    account={account}
                    onClick={() => openHistoryWith({ account: account.id })}
                  />
                  <div className="flex items-center gap-1">
                    {isManual ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={!eligible || Boolean(busy.run)}
                        onClick={() => void runTest([account.id])}
                      >
                        {msg.accounts.check}
                      </Button>
                    ) : (
                      isAccountOwned(account) && (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={
                            !canPatch || Boolean(busy[`restore:${account.id}`])
                          }
                          onClick={() => void restoreAccount(account.id)}
                        >
                          {msg.accounts.restore}
                        </Button>
                      )
                    )}
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={msg.app.actions.details}
                      onClick={() => openAccountDrawer(account.id)}
                    >
                      <ChevronRightIcon />
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
