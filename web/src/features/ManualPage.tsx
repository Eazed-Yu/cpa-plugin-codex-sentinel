import * as React from "react"
import {
  PlayIcon,
  RotateCcwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  UsersIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
import { fmtMsg, toneOf } from "@/lib/i18n"

const ALL_SUBS_VALUE = "__all__"

export function ManualPage() {
  const {
    msg,
    accounts,
    config,
    busy,
    parallelLocked,
    changeConcurrency,
    manualPreset,
    manualTest,
    setManualTest,
    manualTestTouched,
    setManualTestTouched,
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
      if (statusFilter === "enabled") return !account.disabled
      if (statusFilter === "disabled") return account.disabled
      if (statusFilter === "cooling") return account.cooling
      return true
    })
  }, [accounts, manualSelection, query, statusFilter, subscriptionFilter])

  const handleTestChange = (next: EditableTest) => {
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
  const countText =
    filteredAccounts.length === accounts.length
      ? String(filteredAccounts.length)
      : `${filteredAccounts.length}/${accounts.length}`

  const callsSummary = testCalls(manualTest, config.audio_models)
  const methodLabel =
    manualTest.mode === "full" &&
    manualTest.audio_count === 1 &&
    manualTest.rounds === 1
      ? msg.manual.manualPreset.standard.title
      : manualTest.mode === "audio_only"
        ? msg.manual.manualPreset.audio_only.title
        : manualTest.mode === "fingerprint_only" && manualTest.rounds === 1
          ? msg.manual.manualPreset.fingerprint_only.title
          : manualTest.mode === "question"
            ? msg.manual.preset.question.title
            : msg.manual.manualPreset.custom.title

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

      <JobsPanel />

      {/* Collapsible Method Card */}
      <CollapsibleCard
        title={msg.manual.methodTitle}
        icon={SlidersHorizontalIcon}
        summary={
          <>
            <Badge variant={toneOf("mode", manualTest.mode)}>
              {methodLabel}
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
                <SelectItem value="enabled">{msg.labels.flags.enabled}</SelectItem>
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
