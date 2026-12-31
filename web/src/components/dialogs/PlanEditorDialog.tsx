import * as React from "react"
import { cn } from "cn"
import { ChevronDownIcon } from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { AccountPicker } from "@/components/sentinel/AccountPicker"
import { HelpTip } from "@/components/sentinel/HelpTip"
import {
  TestSetupFields,
  type EditableTest,
} from "@/components/sentinel/TestSetupFields"
import { useSentinel } from "@/context/sentinel-context"
import { AuthError } from "@/lib/api"
import {
  arr,
  buildTest,
  int,
  localZone,
  normalizePlan,
  normalizeTest,
  planAccounts,
  uniqueValues,
  validatePlan,
} from "@/lib/format"
import {
  MISSED,
  PLAN_SCOPES,
  PLAN_TEMPLATES,
  TEST_PRESETS,
  ZONES,
  fmtMsg,
  friendlyError,
  labelOf,
} from "@/lib/i18n"
import type { MissedPolicy, Plan } from "@/types/api"

interface PlanDraft {
  id: string
  name: string
  enabled: boolean
  check_new_accounts: boolean
  scope: Plan["scope"]
  test: EditableTest
  include: string[]
  exclude: string[]
  subscription: string
  interval: number | ""
  retest: number | ""
  daily: string
  zone: string
  jitter: number | ""
  missed: MissedPolicy
  next: number
  last_success: number
}

function PlanEditorForm({
  initialPlan,
  isNew,
}: {
  initialPlan: Plan
  isNew: boolean
}) {
  const {
    lang,
    msg,
    closePlanEditor,
    accounts,
    config,
    savePlan,
    handleAuthLost,
  } = useSentinel()

  const ed = msg.schedule.editor

  const [draft, setDraft] = React.useState<PlanDraft>(initialPlan)
  const [timing, setTiming] = React.useState<string>(() =>
    initialPlan.daily
      ? "daily"
      : [120, 360, 720].includes(initialPlan.interval)
        ? String(initialPlan.interval)
        : "custom"
  )
  const [pickMode, setPickMode] = React.useState<"all" | "some">(() =>
    initialPlan.include.length ? "some" : "all"
  )
  const [forceCustomTest, setForceCustomTest] = React.useState(false)
  const [moreOpen, setMoreOpen] = React.useState(false)
  const [error, setError] = React.useState("")
  const [saving, setSaving] = React.useState(false)

  const subscriptions = React.useMemo(
    () => uniqueValues(accounts.map((a) => a.subscription)),
    [accounts]
  )

  const selection = {
    scope: draft.scope,
    include: pickMode === "some" ? uniqueValues(arr(draft.include)) : [],
    exclude: uniqueValues(arr(draft.exclude)),
    subscription: draft.subscription.trim(),
  }
  const targets = planAccounts(accounts, config, selection)

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (saving) return

    const plan: Plan = {
      id: isNew ? "" : initialPlan.id,
      name: draft.name.trim(),
      enabled: Boolean(draft.enabled),
      check_new_accounts: Boolean(draft.check_new_accounts),
      test: buildTest({
        ...draft.test,
        rounds: int(draft.test.rounds, 0),
        audio_count: int(draft.test.audio_count, 0),
      }),
      ...selection,
      interval: int(draft.interval, 0),
      retest: int(draft.retest, 0),
      daily: draft.daily.trim(),
      zone: draft.zone.trim() || "UTC",
      jitter: int(draft.jitter, 0),
      missed: MISSED.includes(draft.missed) ? draft.missed : "skip",
      next: int(draft.next, 0),
      last_success: int(draft.last_success, 0),
    }

    const issue = validatePlan(lang, plan, pickMode, timing)
    if (issue.message) {
      setError(issue.message)
      if (
        ["plan-retest", "plan-jitter", "plan-missed", "plan-subscription"].includes(
          issue.field
        )
      ) {
        setMoreOpen(true)
      }
      requestAnimationFrame(() => document.getElementById(issue.field)?.focus())
      return
    }

    setError("")
    setSaving(true)
    try {
      const payload: Omit<Plan, "id"> & { id?: string } = { ...plan }
      if (isNew) delete payload.id
      await savePlan(payload)
    } catch (err) {
      if (err instanceof AuthError) {
        handleAuthLost(err.message)
        return
      }
      setError(friendlyError(lang, err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      onSubmit={(ev) => void handleSubmit(ev)}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      noValidate
    >
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-5 px-5 py-4">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="plan-name">{ed.name}</FieldLabel>
              <Input
                id="plan-name"
                maxLength={150}
                autoFocus
                placeholder={ed.namePlaceholder}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </Field>
          </FieldGroup>

          <Separator />

          <section className="flex flex-col gap-3">
            <h3 className="text-[13px] font-semibold">{ed.howOften}</h3>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={timing}
              onValueChange={(value) => {
                if (!value) return
                setTiming(value)
                setDraft((prev) => {
                  const nextDaily = value === "daily" ? prev.daily || "09:00" : ""
                  const nextInterval = Number(value)
                    ? Number(value)
                    : prev.interval
                  return { ...prev, daily: nextDaily, interval: nextInterval }
                })
              }}
              aria-label={ed.howOften}
            >
              <ToggleGroupItem value="daily">{ed.daily}</ToggleGroupItem>
              <ToggleGroupItem value="120">{ed.h2}</ToggleGroupItem>
              <ToggleGroupItem value="360">{ed.h6}</ToggleGroupItem>
              <ToggleGroupItem value="720">{ed.h12}</ToggleGroupItem>
              <ToggleGroupItem value="custom">{ed.custom}</ToggleGroupItem>
            </ToggleGroup>

            {timing === "daily" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="plan-daily">{ed.time}</FieldLabel>
                  <Input
                    id="plan-daily"
                    type="time"
                    value={draft.daily}
                    onChange={(e) =>
                      setDraft({ ...draft, daily: e.target.value })
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="plan-zone">{ed.zone}</FieldLabel>
                  <Input
                    id="plan-zone"
                    list="dl-zones"
                    autoComplete="off"
                    value={draft.zone}
                    onChange={(e) =>
                      setDraft({ ...draft, zone: e.target.value })
                    }
                  />
                </Field>
              </div>
            )}

            {timing === "custom" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="plan-interval">
                    {ed.intervalMin}
                  </FieldLabel>
                  <Input
                    id="plan-interval"
                    type="number"
                    min={1}
                    step={1}
                    value={draft.interval}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        interval:
                          e.target.value === "" ? "" : Number(e.target.value),
                      })
                    }
                  />
                </Field>
              </div>
            )}
          </section>

          <Separator />

          <FieldGroup className="gap-3">
            <Field>
              <FieldTitle id="plan-scope">{ed.scope}</FieldTitle>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                className="flex-wrap"
                value={draft.scope}
                aria-labelledby="plan-scope"
                aria-describedby="plan-scope-help"
                onValueChange={(value) => {
                  const scope = PLAN_SCOPES.find((item) => item === value)
                  if (scope) setDraft({ ...draft, scope })
                }}
              >
                {PLAN_SCOPES.map((scope) => (
                  <ToggleGroupItem
                    key={scope}
                    value={scope}
                    disabled={scope !== "enabled" && config.isolation !== "all"}
                  >
                    {msg.schedule.scopes[scope]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <FieldDescription id="plan-scope-help">
                {config.isolation !== "all"
                  ? msg.schedule.isolationOff
                  : `${msg.isolation.requirements} ${msg.isolation.notifications}`}
              </FieldDescription>
            </Field>
            <Field>
              <FieldTitle>{ed.accounts}</FieldTitle>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={pickMode}
                onValueChange={(value) => {
                  if (value === "all" || value === "some") setPickMode(value)
                }}
                aria-label={ed.accounts}
              >
                <ToggleGroupItem value="all">{ed.all}</ToggleGroupItem>
                <ToggleGroupItem value="some">{ed.choose}</ToggleGroupItem>
              </ToggleGroup>
              {pickMode === "some" && (
                <AccountPicker
                  id="picker-plan-include-search"
                  label={ed.chooseAccounts}
                  selected={draft.include}
                  onChange={(include) => setDraft({ ...draft, include })}
                />
              )}
              <FieldDescription aria-live="polite">
                {fmtMsg(ed.eligible, {
                  count: pickMode === "some" && !selection.include.length ? 0 : targets.length,
                })}
              </FieldDescription>
            </Field>
          </FieldGroup>

          <Separator />

          <section className="flex flex-col gap-3">
            <h3 className="text-[13px] font-semibold">{ed.method}</h3>
            <TestSetupFields
              scope="plan"
              value={draft.test}
              audioModels={config.audio_models}
              budgetLimit={config.budget}
              forceCustom={forceCustomTest}
              onForceCustomChange={setForceCustomTest}
              onChange={(test) => setDraft({ ...draft, test })}
            />
          </section>

          <Separator />

          <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="flex w-full items-center justify-between py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
              >
                <span>{ed.moreOptions}</span>
                <ChevronDownIcon
                  className={cn(
                    "size-4 transition-transform",
                    moreOpen && "rotate-180"
                  )}
                />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-4 pt-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="plan-retest">
                    <span>{ed.retest}</span>
                    <HelpTip text={ed.retestTip} />
                  </FieldLabel>
                  <Input
                    id="plan-retest"
                    type="number"
                    min={1}
                    step={1}
                    value={draft.retest}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        retest:
                          e.target.value === "" ? "" : Number(e.target.value),
                      })
                    }
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="plan-jitter">
                    <span>{ed.jitter}</span>
                    <HelpTip text={ed.jitterTip} />
                  </FieldLabel>
                  <Input
                    id="plan-jitter"
                    type="number"
                    min={0}
                    max={50}
                    step={1}
                    value={draft.jitter}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        jitter:
                          e.target.value === "" ? "" : Number(e.target.value),
                      })
                    }
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="plan-missed">
                    <span>{ed.missed}</span>
                    <HelpTip text={ed.missedTip} />
                  </FieldLabel>
                  <Select
                    value={draft.missed}
                    onValueChange={(v) =>
                      setDraft({ ...draft, missed: v as MissedPolicy })
                    }
                  >
                    <SelectTrigger id="plan-missed" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {MISSED.map((m) => (
                          <SelectItem key={m} value={m}>
                            {labelOf(lang, "missed", m)}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>

                <Field>
                  <FieldLabel htmlFor="plan-subscription">
                    {ed.subscription}
                  </FieldLabel>
                  <Input
                    id="plan-subscription"
                    list="dl-subscriptions"
                    autoComplete="off"
                    placeholder={ed.any}
                    value={draft.subscription}
                    onChange={(e) =>
                      setDraft({ ...draft, subscription: e.target.value })
                    }
                  />
                </Field>
              </div>

              <Field orientation="horizontal" className="items-start">
                <Switch
                  id="plan-check-new-accounts"
                  checked={draft.check_new_accounts}
                  onCheckedChange={(checked) =>
                    setDraft({ ...draft, check_new_accounts: checked })
                  }
                />
                <div className="flex flex-col gap-1">
                  <FieldLabel htmlFor="plan-check-new-accounts">
                    {ed.checkNewAccounts}
                  </FieldLabel>
                  <FieldDescription>
                    {ed.checkNewAccountsTip}
                  </FieldDescription>
                </div>
              </Field>

              <AccountPicker
                id="picker-plan-exclude-search"
                label={ed.excludeAccounts}
                selected={draft.exclude}
                onChange={(exclude) => setDraft({ ...draft, exclude })}
              />
            </CollapsibleContent>
          </Collapsible>

          <datalist id="dl-subscriptions">
            {subscriptions.map((sub) => (
              <option key={sub} value={sub} />
            ))}
          </datalist>
          <datalist id="dl-zones">
            {ZONES.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </div>
      </ScrollArea>

      <DialogFooter className="mx-0 mb-0 flex-row flex-wrap items-center justify-between gap-3 rounded-none px-5 py-3">
        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
          <Switch
            id="plan-enabled"
            checked={draft.enabled}
            onCheckedChange={(checked) =>
              setDraft({ ...draft, enabled: checked })
            }
          />
          <span>{ed.enableAfterSave}</span>
        </label>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" onClick={closePlanEditor}>
            {msg.app.actions.cancel}
          </Button>
          <Button type="submit" disabled={saving}>
            {saving && <Spinner data-icon="inline-start" />}
            {saving ? msg.app.actions.saving : msg.app.actions.save}
          </Button>
        </div>
      </DialogFooter>
    </form>
  )
}

export function PlanEditorDialog() {
  const { msg, planEditor, closePlanEditor, plans, config } = useSentinel()

  const resolvedPlan = React.useMemo<Plan | null>(() => {
    if (!planEditor.open) return null
    if (planEditor.planId) {
      const existing = plans.find((p) => p.id === planEditor.planId)
      return existing ? normalizePlan(existing) : null
    }
    let next: Plan = {
      id: "",
      name: "",
      enabled: false,
      check_new_accounts: false,
      scope: "enabled",
      test: normalizeTest(config.test),
      include: [],
      exclude: [],
      subscription: "",
      interval: 120,
      retest: 60,
      daily: "",
      zone: localZone(),
      jitter: 10,
      missed: "skip",
      next: 0,
      last_success: 0,
    }
    const tpl = planEditor.templateKey
      ? PLAN_TEMPLATES[planEditor.templateKey]
      : undefined
    if (tpl) {
      next = {
        ...next,
        ...tpl.plan,
        name: msg.schedule.templates[tpl.key].title,
        enabled: true,
        test: { ...next.test, ...TEST_PRESETS[tpl.preset] },
      }
    }
    return next
  }, [
    planEditor.open,
    planEditor.planId,
    planEditor.templateKey,
    plans,
    config.test,
    msg.schedule.templates,
  ])

  const isNew = !planEditor.planId
  const editorKey = `${planEditor.planId || "new"}-${planEditor.templateKey || "blank"}`

  return (
    <Dialog
      open={Boolean(planEditor.open && resolvedPlan)}
      onOpenChange={(open) => {
        if (!open) closePlanEditor()
      }}
    >
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle>
            {isNew ? msg.schedule.editor.newTitle : msg.schedule.editor.editTitle}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {msg.schedule.templatesTip}
          </DialogDescription>
        </DialogHeader>

        {resolvedPlan && (
          <PlanEditorForm
            key={editorKey}
            initialPlan={resolvedPlan}
            isNew={isNew}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
