import * as React from "react"
import { PlayIcon, SearchIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { AccountTable } from "@/components/sentinel/AccountTable"
import { GuardBanner } from "@/components/sentinel/GuardBanner"
import { HelpTip } from "@/components/sentinel/HelpTip"
import { JobsPanel } from "@/components/sentinel/JobsPanel"
import { TestSetupFields, type EditableTest } from "@/components/sentinel/TestSetupFields"
import { useSentinel } from "@/context/sentinel-context"
import { isFlagged, matchesAccountQuery, uniqueValues } from "@/lib/format"

const ALL_SUBS_VALUE = "__all__"

export function ManualPage() {
  const {
    accounts,
    config,
    busy,
    parallelLocked,
    changeConcurrency,
    manualTest,
    setManualTest,
    manualTestTouched,
    setManualTestTouched,
    manualApply,
    setManualApply,
    manualSelection,
    setManualSelection,
    resetManualTest,
    runTest,
    t,
  } = useSentinel()

  const [query, setQuery] = React.useState("")
  const [statusFilter, setStatusFilter] = React.useState("all")
  const [subscriptionFilter, setSubscriptionFilter] = React.useState("")
  const [forceCustom, setForceCustom] = React.useState(false)
  const [draftTest, setDraftTest] = React.useState<EditableTest>(manualTest)

  const currentDraft: EditableTest = manualTestTouched ? draftTest : manualTest

  const subscriptions = React.useMemo(
    () => uniqueValues(accounts.map((a) => a.subscription)),
    [accounts]
  )

  const filteredAccounts = React.useMemo(() => {
    return accounts.filter((account) => {
      if (!matchesAccountQuery(account, query)) return false
      if (subscriptionFilter && subscriptionFilter !== account.subscription) return false
      if (statusFilter === "selected") return manualSelection.has(account.id)
      if (statusFilter === "flagged") return isFlagged(account)
      if (statusFilter === "disabled") return account.disabled
      if (statusFilter === "cooling") return account.cooling
      if (statusFilter === "healthy" || statusFilter === "unknown") {
        return (account.health || "unknown") === statusFilter
      }
      return true
    })
  }, [accounts, manualSelection, query, statusFilter, subscriptionFilter])

  const handleTestChange = (next: EditableTest) => {
    setDraftTest(next)
    setManualTestTouched(true)
    setManualTest({
      mode: next.mode,
      audio_model: next.audio_model,
      model: next.model,
      audio_count: next.audio_count === "" ? 1 : Number(next.audio_count),
      rounds: next.rounds === "" ? 1 : Number(next.rounds),
    })
  }

  const handleToggleSelect = (id: string, checked: boolean) => {
    setManualSelection((prev) => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const selectVisible = () => {
    setManualSelection((prev) => {
      const next = new Set(prev)
      for (const account of filteredAccounts) {
        if (
          (account.disabled && config.skip_disabled) ||
          (account.cooling && config.skip_cooling)
        ) {
          continue
        }
        next.add(account.id)
      }
      return next
    })
  }

  const clearSelection = () => {
    setManualSelection(new Set())
  }

  const selectedCount = manualSelection.size
  const countText =
    filteredAccounts.length === accounts.length
      ? String(filteredAccounts.length)
      : `${filteredAccounts.length} / ${accounts.length}`

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-bold tracking-tight">
          {t("检测", "Check")}
        </h1>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {t("并发账号", "Parallel accounts")}
            </span>
            <Select
              value={String(config.concurrency)}
              disabled={parallelLocked}
              onValueChange={(v) => void changeConcurrency(Number(v))}
            >
              <SelectTrigger size="sm" className="w-18 bg-card" aria-label={t("并发账号", "Parallel accounts")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {Array.from({ length: 32 }, (_, idx) => (
                    <SelectItem key={idx + 1} value={String(idx + 1)}>
                      {idx + 1}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <HelpTip
              text={t(
                "手动和计划共用此上限，选择后立即保存。任务运行或设置里有未保存的并发修改时不可更改。同一账号的请求按顺序执行。",
                "Shared by manual and scheduled jobs. Saves immediately when idle and no parallelism change is pending in Settings. Samples within each account run in order."
              )}
            />
          </div>

          <Button
            disabled={!selectedCount || Boolean(busy.run) || Boolean(busy.parallel)}
            onClick={() => void runTest(Array.from(manualSelection))}
          >
            {busy.run ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <PlayIcon data-icon="inline-start" />
            )}
            <span>
              {t("开始检测", "Start")}
              {selectedCount > 0 ? ` (${selectedCount})` : ""}
            </span>
          </Button>
        </div>
      </div>

      <GuardBanner />
      <JobsPanel />

      <Card>
        <CardHeader className="items-center">
          <CardTitle className="text-[15px]">{t("怎么查", "Method")}</CardTitle>
          {manualTestTouched && (
            <CardAction>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setForceCustom(false)
                  resetManualTest()
                }}
              >
                {t("恢复默认", "Use defaults")}
              </Button>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <TestSetupFields
            scope="manual"
            value={currentDraft}
            audioModels={config.audio_models}
            budgetLimit={config.budget}
            forceCustom={forceCustom}
            onForceCustomChange={setForceCustom}
            onChange={handleTestChange}
          />
          {config.allow_manual && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <Checkbox
                checked={manualApply}
                onCheckedChange={(v) => setManualApply(v === true)}
              />
              <span>
                {t("把结果计入账号状态", "Count results toward account status")}
              </span>
            </label>
          )}
        </CardContent>
      </Card>

      <Card className="pb-0">
        <CardHeader className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <CardTitle className="text-[15px]">
              {t("选择账号", "Choose accounts")}
            </CardTitle>
            <span className="font-mono text-xs text-muted-foreground">
              {countText}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="w-full bg-card sm:w-52">
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                placeholder={t("搜索账号", "Search accounts")}
                aria-label={t("搜索账号", "Search accounts")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </InputGroup>

            {subscriptions.length > 1 && (
              <Select
                value={subscriptionFilter || ALL_SUBS_VALUE}
                onValueChange={(v) =>
                  setSubscriptionFilter(v === ALL_SUBS_VALUE ? "" : v)
                }
              >
                <SelectTrigger size="sm" className="bg-card" aria-label={t("订阅类型", "Plan")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={ALL_SUBS_VALUE}>
                      {t("全部订阅", "All plans")}
                    </SelectItem>
                    {subscriptions.map((sub) => (
                      <SelectItem key={sub} value={sub}>
                        {sub}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger size="sm" className="bg-card" aria-label={t("筛选账号", "Filter accounts")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">{t("全部状态", "Any status")}</SelectItem>
                  <SelectItem value="selected">{t("已选", "Selected")}</SelectItem>
                  <SelectItem value="flagged">{t("需要关注", "Needs attention")}</SelectItem>
                  <SelectItem value="unknown">{t("尚未确认", "Unconfirmed")}</SelectItem>
                  <SelectItem value="healthy">{t("正常", "Healthy")}</SelectItem>
                  <SelectItem value="disabled">{t("已停用", "Disabled")}</SelectItem>
                  <SelectItem value="cooling">{t("冷却中", "Cooling")}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>

            <Button size="sm" variant="outline" onClick={selectVisible}>
              {t("全选", "Select all")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={selectedCount === 0}
              onClick={clearSelection}
            >
              {t("清空", "Clear")}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="px-0">
          <AccountTable
            mode="manual"
            accounts={filteredAccounts}
            totalAccounts={accounts.length}
            selectedIds={manualSelection}
            onToggleSelect={handleToggleSelect}
          />
        </CardContent>
      </Card>
    </div>
  )
}
