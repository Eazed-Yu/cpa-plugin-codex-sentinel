import { cn } from "cn"
import { ChevronRightIcon, PlayIcon, SearchIcon, UsersIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  AccountName,
  DisableButton,
} from "@/components/sentinel/AccountActions"
import { HelpTip, TipWrapper } from "@/components/sentinel/HelpTip"
import { ResultValueBadge, ToneBadge } from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import { accountNameText, canCheckAccount } from "@/lib/format"
import type { Account } from "@/types/api"

export function AccountStatusBadges({ account }: { account: Account }) {
  const { msg } = useSentinel()
  return (
    <div className="flex flex-wrap items-center gap-1">
      <ToneBadge
        text={
          account.disabled
            ? msg.labels.flags.disabled
            : msg.labels.flags.enabled
        }
        tone={account.disabled ? "neutral" : "success"}
      />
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
  selectedIds: Set<string>
  onToggleSelect: (id: string, checked: boolean) => void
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
              <TableHead className="w-10 pl-4" />
              <TableHead>{msg.accounts.colAccount}</TableHead>
              <TableHead>{msg.accounts.colStatus}</TableHead>
              <TableHead>
                <span className="inline-flex items-center gap-1.5">
                  <span>{msg.accounts.colResult}</span>
                  <HelpTip text={msg.tips.latestResultNotProof} />
                </span>
              </TableHead>
              <TableHead className="pr-4 text-right">
                <span className="sr-only">{msg.app.actions.details}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.map((account) => {
              const selected = selectedIds.has(account.id)
              const name = accountNameText(account)
              const eligible = canCheckAccount(account, config)

              return (
                <TableRow
                  key={account.id}
                  data-state={selected ? "selected" : undefined}
                  className={cn(
                    selected && "bg-info-soft/70 hover:bg-info-soft"
                  )}
                >
                  <TableCell className="w-10 pl-4">
                    <Checkbox
                      checked={selected}
                      disabled={
                        isManual ? !eligible : !canPatch || account.disabled
                      }
                      aria-label={name}
                      onCheckedChange={(checked) =>
                        onToggleSelect(account.id, checked === true)
                      }
                    />
                  </TableCell>
                  <TableCell className="max-w-64 whitespace-normal">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <AccountName id={account.id} name={name} />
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
                    <AccountStatusBadges account={account} />
                  </TableCell>
                  <TableCell>
                    <ResultValueBadge
                      value={account.last_result}
                      onClick={() => openHistoryWith({ account: account.id })}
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
                        !account.disabled && <DisableButton id={account.id} />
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
          const selected = selectedIds.has(account.id)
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
              <div className="pt-0.5">
                <Checkbox
                  checked={selected}
                  disabled={
                    isManual ? !eligible : !canPatch || account.disabled
                  }
                  aria-label={name}
                  onCheckedChange={(checked) =>
                    onToggleSelect(account.id, checked === true)
                  }
                />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <AccountName id={account.id} name={name} />
                    {account.subscription && (
                      <ToneBadge
                        text={account.subscription}
                        tone="neutral"
                        className="h-4 px-1.5 text-[10px]"
                      />
                    )}
                  </div>
                </div>

                <AccountStatusBadges account={account} />

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <ResultValueBadge
                    value={account.last_result}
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
                      !account.disabled && <DisableButton id={account.id} />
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
