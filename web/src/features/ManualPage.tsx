import * as React from "react"
import {
  PlayIcon,
  RotateCcwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  UsersIcon,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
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
import { CollapsibleCard } from "@/components/sentinel/CollapsibleCard"
import { GuardBanner } from "@/components/sentinel/GuardBanner"
import { HelpTip } from "@/components/sentinel/HelpTip"
import { JobsPanel } from "@/components/sentinel/JobsPanel"
import {
  TestSetupFields,
  type EditableTest,
} from "@/components/sentinel/TestSetupFields"
import { useSentinel } from "@/context/sentinel-context"
import {
  canCheckAccount,
  isFlagged,
  matchesAccountQuery,
  testCalls,
  uniqueValues,
} from "@/lib/format"
import { fmtMsg, labelOf, toneOf } from "@/lib/i18n"

const ALL_SUBS_VALUE = "__all__"

export function ManualPage() {
  const {
    lang,
    msg,
    accounts,
    config,
    busy,
    parallelLocked,
    changeConcurrency,
    openSettingsSection,
    manualPreset,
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
  } = useSentinel()

  const [query, setQuery] = React.useState("")
  const [filterState, setFilterState] = React.useState<{
    value: string
    presetSeq: number
  }>({ value: "all", presetSeq: 0 })
  const [subscriptionFilter, setSubscriptionFilter] = React.useState("")
  const [forceCustom, setForceCustom] = React.useState(false)
  const [draftTest, setDraftTest] = React.useState<EditableTest>(manualTest)

  const statusFilter =
    manualPreset &&
    manualPreset.seq > filterState.presetSeq &&
    manualPreset.filter
      ? manualPreset.filter
      : filterState.value

  React.useEffect(() => {
    if (!manualPreset) return
    const frame = requestAnimationFrame(() => {
      document
        .getElementById("manual-accounts")
        ?.scrollIntoView({ behavior: "smooth", block: "start" })
    })
    return () => cancelAnimationFrame(frame)
  }, [manualPreset])

  const setStatusFilter = (value: string) => {
    setFilterState({ value, presetSeq: manualPreset?.seq ?? 0 })
  }

  const currentDraft: EditableTest = manualTestTouched ? draftTest : manualTest

  const subscriptions = React.useMemo(
    () => uniqueValues(accounts.map((a) => a.subscription)),
    [accounts]
  )

  const filteredAccounts = React.useMemo(() => {
    return accounts.filter((account) => {
      if (!matchesAccountQuery(account, query)) return false
      if (subscriptionFilter && subscriptionFilter !== account.subscription) {
        return false
      }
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
    if (next.mode === "question") setManualApply(false)
    setDraftTest(next)
    setManualTestTouched(true)
    setManualTest({
      mode: next.mode,
      question: next.question,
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
        if (canCheckAccount(account, config)) next.add(account.id)
      }
      return next
    })
  }

  const clearSelection = () => {
    setManualSelection(new Set())
  }

  const selectedCount = manualSelection.size
  const isolatedCount = accounts.filter((a) => a.disabled && manualSelection.has(a.id)).length
  const isolatedOnly = selectedCount > 0 && selectedCount === isolatedCount
  const countText =
    filteredAccounts.length === accounts.length
      ? String(filteredAccounts.length)
      : `${filteredAccounts.length}/${accounts.length}`

  const callsSummary = testCalls(manualTest, config.audio_models)

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold tracking-tight">{msg.manual.title}</h1>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1">
            <span className="text-xs text-muted-foreground">
              {msg.manual.parallel}
            </span>
            <Select
              value={String(config.concurrency)}
              disabled={parallelLocked}
              onValueChange={(v) => void changeConcurrency(Number(v))}
            >
              <SelectTrigger
                size="sm"
                className="h-6 w-14 border-0 bg-transparent px-1 font-mono shadow-none"
                aria-label={msg.manual.parallel}
              >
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
            <HelpTip text={msg.tips.parallelDesc} />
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
              {msg.manual.start}
              {selectedCount > 0 ? ` (${selectedCount})` : ""}
            </span>
          </Button>
        </div>
      </div>

      <GuardBanner />
      <JobsPanel />

      {/* Collapsible Method Card */}
      <CollapsibleCard
        title={msg.manual.methodTitle}
        icon={SlidersHorizontalIcon}
        summary={
          <>
            <Badge variant={toneOf("mode", manualTest.mode)}>
              {labelOf(lang, "mode", manualTest.mode)}
            </Badge>
            {manualTest.model && (
              <Badge variant="neutral" className="font-mono">
                {manualTest.model}
              </Badge>
            )}
            {callsSummary.base > 0 && (
              <Badge variant="neutral" className="font-mono">
                {callsSummary.base === callsSummary.max ? callsSummary.base : `${callsSummary.base}–${callsSummary.max}`}
              </Badge>
            )}
          </>
        }
        action={
          manualTestTouched ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setForceCustom(false)
                resetManualTest()
              }}
            >
              <RotateCcwIcon data-icon="inline-start" />
              {msg.manual.useDefaults}
            </Button>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-3">
          <TestSetupFields
            scope="manual"
            value={currentDraft}
            audioModels={config.audio_models}
            budgetLimit={config.budget}
            forceCustom={forceCustom}
            onForceCustomChange={setForceCustom}
            onChange={handleTestChange}
          />
          {config.allow_manual && manualTest.mode !== "question" && (
            <FieldGroup>
              <Field orientation="horizontal" data-disabled={isolatedOnly || undefined}>
                <Checkbox
                  id="manual-apply"
                  disabled={isolatedOnly}
                  checked={!isolatedOnly && manualApply}
                  onCheckedChange={(v) => setManualApply(v === true)}
                />
                <FieldLabel htmlFor="manual-apply">{msg.manual.countTowardStatus}</FieldLabel>
              </Field>
            </FieldGroup>
          )}
        </div>
      </CollapsibleCard>

      {/* Collapsible Accounts Picker Card */}
      <CollapsibleCard
        id="manual-accounts"
        className="scroll-mt-28"
        title={msg.manual.accountsTitle}
        icon={UsersIcon}
        flush
        summary={
          <>
            <Badge variant="neutral" className="font-mono">
              {countText}
            </Badge>
            {selectedCount > 0 && (
              <Badge variant="info" className="font-mono">
                {fmtMsg("{label} {n}", {
                  label: msg.manual.filters.selected,
                  n: selectedCount,
                })}
              </Badge>
            )}
            {isolatedCount > 0 && (
              <Badge variant="violet">
                {fmtMsg(msg.manual.isolatedCount, { count: isolatedCount })}
              </Badge>
            )}
            {selectedCount > 0 && callsSummary.max > 0 && (
              <Badge variant="neutral">
                {fmtMsg(msg.manual.maxCalls, { max: selectedCount * callsSummary.max })}
              </Badge>
            )}
          </>
        }
        action={
          <>
            <Button size="sm" variant="outline" onClick={selectVisible}>
              {msg.manual.selectAll}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={selectedCount === 0}
              onClick={clearSelection}
            >
              {msg.app.actions.clear}
            </Button>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-subtle px-4 py-2.5">
          <InputGroup className="w-full bg-card sm:w-56">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              placeholder={msg.manual.searchPlaceholder}
              aria-label={msg.manual.searchPlaceholder}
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
              <SelectTrigger
                size="sm"
                className="bg-card"
                aria-label={msg.manual.allPlans}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={ALL_SUBS_VALUE}>
                    {msg.manual.allPlans}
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
            <SelectTrigger
              size="sm"
              className="bg-card"
              aria-label={msg.manual.filters.all}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">{msg.manual.filters.all}</SelectItem>
                <SelectItem value="selected">
                  {msg.manual.filters.selected}
                </SelectItem>
                <SelectItem value="flagged">
                  {msg.manual.filters.flagged}
                </SelectItem>
                <SelectItem value="unknown">
                  {msg.manual.filters.unknown}
                </SelectItem>
                <SelectItem value="healthy">
                  {msg.manual.filters.healthy}
                </SelectItem>
                <SelectItem value="disabled">
                  {msg.manual.filters.disabled}
                </SelectItem>
                <SelectItem value="cooling">
                  {msg.manual.filters.cooling}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        {accounts.some((a) => a.disabled) && (
          <div className="px-4 py-2.5">
            <Alert variant="info">
              <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
                <span>{msg.isolation.title} · {msg.isolation.modes[config.isolation]}</span>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => openSettingsSection("defaultCheck", "cfg-isolation")}
                >
                  {msg.app.tabs.settings}
                </Button>
              </AlertTitle>
              <AlertDescription>
                {msg.isolation.restingTip} {msg.isolation.requirements}
                {isolatedCount > 0 && manualTest.mode === "adaptive" && msg.confirm.isolatedAdaptive}
              </AlertDescription>
            </Alert>
          </div>
        )}
        <AccountTable
          mode="manual"
          accounts={filteredAccounts}
          totalAccounts={accounts.length}
          selectedIds={manualSelection}
          onToggleSelect={handleToggleSelect}
        />
      </CollapsibleCard>
    </div>
  )
}
