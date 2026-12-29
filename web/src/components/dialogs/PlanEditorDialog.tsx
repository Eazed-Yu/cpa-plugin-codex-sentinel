import * as React from "react"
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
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
import { TestSetupFields, type EditableTest } from "@/components/sentinel/TestSetupFields"
import { useSentinel } from "@/context/sentinel-context"
import { AuthError } from "@/lib/api"
import {
  arr,
  buildTest,
  int,
  localZone,
  normalizePlan,
  normalizeTest,
  uniqueValues,
  validatePlan,
} from "@/lib/format"
import {
  MISSED,
  PLAN_TEMPLATES,
  TEST_PRESETS,
  ZONES,
  friendlyError,
  labelOf,
} from "@/lib/i18n"
import type { MissedPolicy, Plan } from "@/types/api"

interface PlanDraft {
  id: string
  name: string
  enabled: boolean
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

function PlanEditorForm({ initialPlan, isNew }: { initialPlan: Plan; isNew: boolean }) {
  const {
    lang,
    closePlanEditor,
    accounts,
    config,
    savePlan,
    handleAuthLost,
    t,
  } = useSentinel()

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

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (saving) return

    const plan: Plan = {
      id: isNew ? "" : initialPlan.id,
      name: draft.name.trim(),
      enabled: Boolean(draft.enabled),
      test: buildTest({
        ...draft.test,
        rounds: int(draft.test.rounds, 0),
        audio_count: int(draft.test.audio_count, 0),
      }),
      include: pickMode === "some" ? uniqueValues(arr(draft.include)) : [],
      exclude: uniqueValues(arr(draft.exclude)),
      subscription: draft.subscription.trim(),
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
              <FieldLabel htmlFor="plan-name">{t("名称", "Name")}</FieldLabel>
              <Input
                id="plan-name"
                maxLength={150}
                autoFocus
                placeholder={t("例如：每日体检", "e.g. Daily check")}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </Field>
          </FieldGroup>

          <Separator />

          <section className="flex flex-col gap-3">
            <h3 className="text-[13px] font-semibold">
              {t("多久查一次", "How often")}
            </h3>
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
                  const nextInterval = Number(value) ? Number(value) : prev.interval
                  return { ...prev, daily: nextDaily, interval: nextInterval }
                })
              }}
              aria-label={t("多久查一次", "How often")}
            >
              <ToggleGroupItem value="daily">{t("每天定时", "Daily")}</ToggleGroupItem>
              <ToggleGroupItem value="120">{t("2 小时", "2 h")}</ToggleGroupItem>
              <ToggleGroupItem value="360">{t("6 小时", "6 h")}</ToggleGroupItem>
              <ToggleGroupItem value="720">{t("12 小时", "12 h")}</ToggleGroupItem>
              <ToggleGroupItem value="custom">{t("自定义", "Custom")}</ToggleGroupItem>
            </ToggleGroup>

            {timing === "daily" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="plan-daily">{t("时间", "Time")}</FieldLabel>
                  <Input
                    id="plan-daily"
                    type="time"
                    value={draft.daily}
                    onChange={(e) => setDraft({ ...draft, daily: e.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="plan-zone">{t("时区", "Time zone")}</FieldLabel>
                  <Input
                    id="plan-zone"
                    list="dl-zones"
                    autoComplete="off"
                    value={draft.zone}
                    onChange={(e) => setDraft({ ...draft, zone: e.target.value })}
                  />
                </Field>
              </div>
            )}

            {timing === "custom" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="plan-interval">
                    {t("间隔（分钟）", "Interval (min)")}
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
                        interval: e.target.value === "" ? "" : Number(e.target.value),
                      })
                    }
                  />
                </Field>
              </div>
            )}
          </section>

          <Separator />

          <section className="flex flex-col gap-3">
            <h3 className="text-[13px] font-semibold">
              {t("查哪些账号", "Accounts")}
            </h3>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={pickMode}
              onValueChange={(value) => {
                if (value === "all" || value === "some") setPickMode(value)
              }}
              aria-label={t("查哪些账号", "Accounts")}
            >
              <ToggleGroupItem value="all">{t("全部", "All")}</ToggleGroupItem>
              <ToggleGroupItem value="some">{t("指定账号", "Choose")}</ToggleGroupItem>
            </ToggleGroup>

            {pickMode === "some" && (
              <AccountPicker
                id="picker-plan-include-search"
                label={t("选择账号", "Choose accounts")}
                selected={draft.include}
                onChange={(include) => setDraft({ ...draft, include })}
              />
            )}
          </section>

          <Separator />

          <section className="flex flex-col gap-3">
            <h3 className="text-[13px] font-semibold">{t("怎么查", "Method")}</h3>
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
                <span>{t("更多选项", "More options")}</span>
                <ChevronDownIcon
                  className={`size-4 transition-transform ${moreOpen ? "rotate-180" : ""}`}
                />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-4 pt-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="plan-retest">
                    <span>
                      {t("异常账号复查间隔（分钟）", "Recheck abnormal after (min)")}
                    </span>
                    <HelpTip
                      text={t(
                        "异常的账号会更勤地复查，好尽快确认或恢复。",
                        "Abnormal accounts are rechecked sooner to confirm or recover."
                      )}
                    />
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
                        retest: e.target.value === "" ? "" : Number(e.target.value),
                      })
                    }
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="plan-jitter">
                    <span>{t("随机推迟（%）", "Random delay (%)")}</span>
                    <HelpTip
                      text={t(
                        "让每次时间不完全一样，0–50。",
                        "Varies the start time a little, 0–50."
                      )}
                    />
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
                        jitter: e.target.value === "" ? "" : Number(e.target.value),
                      })
                    }
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="plan-missed">
                    <span>{t("错过时", "If missed")}</span>
                    <HelpTip
                      text={t(
                        "例如当时 CPA 没有运行。",
                        "For example when CPA was not running."
                      )}
                    />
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
                    {t("只查这种订阅", "Only this plan type")}
                  </FieldLabel>
                  <Input
                    id="plan-subscription"
                    list="dl-subscriptions"
                    autoComplete="off"
                    placeholder={t("不限", "Any")}
                    value={draft.subscription}
                    onChange={(e) =>
                      setDraft({ ...draft, subscription: e.target.value })
                    }
                  />
                </Field>
              </div>

              <AccountPicker
                id="picker-plan-exclude-search"
                label={t("不检查的账号", "Never check")}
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
            onCheckedChange={(checked) => setDraft({ ...draft, enabled: checked })}
          />
          <span>{t("保存后启用", "Enable after saving")}</span>
        </label>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" onClick={closePlanEditor}>
            {t("取消", "Cancel")}
          </Button>
          <Button type="submit" disabled={saving}>
            {saving && <Spinner data-icon="inline-start" />}
            {saving ? t("保存中…", "Saving…") : t("保存", "Save")}
          </Button>
        </div>
      </DialogFooter>
    </form>
  )
}

export function PlanEditorDialog() {
  const { lang, planEditor, closePlanEditor, plans, config, t } = useSentinel()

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
        name: lang === "en" ? tpl.en[0] : tpl.zh[0],
        enabled: true,
        test: { ...next.test, ...TEST_PRESETS[tpl.preset] },
      }
    }
    return next
  }, [planEditor.open, planEditor.planId, planEditor.templateKey, plans, config.test, lang])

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
            {isNew ? t("新建计划", "New plan") : t("编辑计划", "Edit plan")}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t(
              "配置定时巡检计划的频率、账号范围和检测方式",
              "Configure schedule timing, accounts and check method"
            )}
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
