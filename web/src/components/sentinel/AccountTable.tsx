import { cn } from "cn"
import { ChevronRightIcon, SearchIcon, UsersIcon } from "lucide-react"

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
import { HelpTip } from "@/components/sentinel/HelpTip"
import { EnumBadge, ResultValueBadge, ToneBadge } from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import { accountNameText, isAccountOwned } from "@/lib/format"
import type { Account } from "@/types/api"

export function AccountStatusBadges({ account }: { account: Account }) {
  const { t } = useSentinel()
  return (
    <div className="flex flex-wrap items-center gap-1">
      <EnumBadge kind="health" value={account.health || "unknown"} />
      {account.route && account.route !== "unmanaged" && (
        <EnumBadge kind="route" value={account.route} />
      )}
      {account.disabled && <ToneBadge text={t("已停用", "Disabled")} />}
      {account.cooling && <ToneBadge text={t("冷却中", "Cooling")} />}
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
  const { canPatch, busy, openAccountDrawer, restoreAccount, runTest, t } =
    useSentinel()

  if (!totalAccounts) {
    return (
      <Empty className="py-10">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <UsersIcon />
          </EmptyMedia>
          <EmptyTitle>{t("还没有 Codex 账号", "No Codex accounts yet")}</EmptyTitle>
          <EmptyDescription>
            {t(
              "在 CPA 添加认证文件后会自动出现。",
              "They appear once you add auth files in CPA."
            )}
          </EmptyDescription>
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
          <EmptyTitle>{t("没有匹配的账号", "No matching accounts")}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    )
  }

  const isManual = mode === "manual"

  return (
    <div className="border-t border-border">
      {/* Desktop table */}
      <div className="hidden md:block">
        <Table>
          <TableHeader className="bg-surface-subtle">
            <TableRow className="hover:bg-transparent">
              {isManual && <TableHead className="w-10 pl-4" />}
              <TableHead className={cn(!isManual && "pl-4")}>
                {t("账号", "Account")}
              </TableHead>
              <TableHead>{t("状态", "Status")}</TableHead>
              <TableHead>
                <span className="inline-flex items-center gap-1.5">
                  <span>{t("最近结果", "Latest result")}</span>
                  <HelpTip
                    text={t(
                      "只表示像不像目标模型，不能证明真实身份。",
                      "Shows similarity to the target model, not proof of identity."
                    )}
                  />
                </span>
              </TableHead>
              <TableHead>
                <span className="inline-flex items-center gap-1.5">
                  <span>{t("优先级", "Priority")}</span>
                  <HelpTip
                    text={t(
                      "CPA 先用数字大的账号。",
                      "CPA uses higher numbers first."
                    )}
                  />
                </span>
              </TableHead>
              <TableHead className="pr-4 text-right">
                <span className="sr-only">{t("操作", "Actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.map((account) => {
              const selected = Boolean(isManual && selectedIds?.has(account.id))
              const name = accountNameText(account)
              const prioChanged =
                account.original !== null &&
                Number(account.original) !== Number(account.priority)

              return (
                <TableRow
                  key={account.id}
                  data-state={selected ? "selected" : undefined}
                  className={cn(selected && "bg-info-soft hover:bg-info-soft")}
                >
                  {isManual && (
                    <TableCell className="w-10 pl-4">
                      <Checkbox
                        checked={selected}
                        aria-label={t("选择 ", "Select ") + name}
                        onCheckedChange={(checked) =>
                          onToggleSelect?.(account.id, checked === true)
                        }
                      />
                    </TableCell>
                  )}
                  <TableCell className={cn("max-w-64 whitespace-normal", !isManual && "pl-4")}>
                    <button
                      type="button"
                      className="text-left text-[13px] font-semibold break-all text-foreground transition-colors hover:text-info-foreground hover:underline"
                      onClick={() => openAccountDrawer(account.id)}
                    >
                      {name}
                    </button>
                    {account.subscription && (
                      <div className="text-xs text-muted-foreground">
                        {account.subscription}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <AccountStatusBadges account={account} />
                  </TableCell>
                  <TableCell>
                    <ResultValueBadge value={account.last_result} />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-mono font-semibold">{account.priority}</span>
                      {prioChanged && (
                        <span className="text-[11px] text-muted-foreground">
                          {t("原来是 ", "was ")}
                          {account.original}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    <div className="flex items-center justify-end gap-1">
                      {isManual ? (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={Boolean(busy.run)}
                          onClick={() => void runTest([account.id])}
                        >
                          {t("检测", "Check")}
                        </Button>
                      ) : (
                        isAccountOwned(account) && (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={!canPatch || Boolean(busy[`restore:${account.id}`])}
                            onClick={() => void restoreAccount(account.id)}
                          >
                            {t("恢复优先级", "Restore priority")}
                          </Button>
                        )
                      )}
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t("查看详情", "View details")}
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

      {/* Mobile card list */}
      <div className="flex flex-col divide-y divide-border md:hidden">
        {accounts.map((account) => {
          const selected = Boolean(isManual && selectedIds?.has(account.id))
          const name = accountNameText(account)
          const prioChanged =
            account.original !== null &&
            Number(account.original) !== Number(account.priority)

          return (
            <div
              key={account.id}
              className={cn(
                "flex items-start gap-2.5 px-3.5 py-3 text-xs",
                selected && "bg-info-soft"
              )}
            >
              {isManual && (
                <div className="pt-0.5">
                  <Checkbox
                    checked={selected}
                    aria-label={t("选择 ", "Select ") + name}
                    onCheckedChange={(checked) =>
                      onToggleSelect?.(account.id, checked === true)
                    }
                  />
                </div>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <button
                      type="button"
                      className="text-left text-[13px] font-semibold break-all hover:text-info-foreground hover:underline"
                      onClick={() => openAccountDrawer(account.id)}
                    >
                      {name}
                    </button>
                    {account.subscription && (
                      <div className="text-[11px] text-muted-foreground">
                        {account.subscription}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end font-mono">
                    <span className="font-semibold">{account.priority}</span>
                    {prioChanged && (
                      <span className="text-[10.5px] text-muted-foreground">
                        {t("原来是 ", "was ")}
                        {account.original}
                      </span>
                    )}
                  </div>
                </div>

                <AccountStatusBadges account={account} />

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div>
                    <ResultValueBadge value={account.last_result} />
                  </div>
                  <div className="flex items-center gap-1">
                    {isManual ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={Boolean(busy.run)}
                        onClick={() => void runTest([account.id])}
                      >
                        {t("检测", "Check")}
                      </Button>
                    ) : (
                      isAccountOwned(account) && (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={!canPatch || Boolean(busy[`restore:${account.id}`])}
                          onClick={() => void restoreAccount(account.id)}
                        >
                          {t("恢复优先级", "Restore priority")}
                        </Button>
                      )
                    )}
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={t("查看详情", "View details")}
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
