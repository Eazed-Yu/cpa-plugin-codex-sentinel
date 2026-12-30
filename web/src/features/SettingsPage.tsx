import * as React from "react"
import { cn } from "cn"
import {
  AlertTriangleIcon,
  BellIcon,
  BotIcon,
  ChevronDownIcon,
  FileTextIcon,
  RefreshCwIcon,
  SendIcon,
  ShieldAlertIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  WrenchIcon,
} from "lucide-react"
import { toast } from "sonner"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { AccountPicker } from "@/components/sentinel/AccountPicker"
import { CollapsibleCard } from "@/components/sentinel/CollapsibleCard"
import { GuardBanner } from "@/components/sentinel/GuardBanner"
import { HelpTip } from "@/components/sentinel/HelpTip"
import {
  TestSetupFields,
  type EditableTest,
} from "@/components/sentinel/TestSetupFields"
import { useSentinel, type SettingsSection } from "@/context/sentinel-context"
import {
  arr,
  audioAllowed,
  buildConfigPayload,
  clone,
  currentSensitivity,
  matchesPatch,
  splitList,
  validateSettings,
  type SettingsDraft,
} from "@/lib/format"
import {
  ACTIONS,
  ISOLATION_MODES,
  SCENARIOS,
  SENSITIVITY,
  TEST_PRESETS,
  envHint,
  fmtMsg,
  friendlyError,
  labelOf,
  toneOf,
  type ScenarioDef,
} from "@/lib/i18n"
import type { ActionMode, Config, NotifyChannel, SensitivityKey } from "@/types/api"

const ACTION_ICONS: Record<
  ActionMode,
  React.ComponentType<{ className?: string }>
> = {
  record: FileTextIcon,
  alert: BellIcon,
  auto: BotIcon,
}

const CHANNELS: Array<{ key: NotifyChannel; name: string; envVar: string }> = [
  { key: "webhook", name: "Webhook", envVar: "CODEX_SENTINEL_WEBHOOK" },
  { key: "bark", name: "Bark", envVar: "CODEX_SENTINEL_BARK" },
  {
    key: "telegram",
    name: "Telegram",
    envVar: "CODEX_SENTINEL_TELEGRAM_TOKEN, CODEX_SENTINEL_TELEGRAM_CHAT",
  },
]

function SettingRow({
  id,
  label,
  help,
  children,
}: {
  id: string
  label: string
  help?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-2.5">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <label htmlFor={id} className="cursor-pointer text-[13px] font-medium">
          {label}
        </label>
        {help && <HelpTip text={help} />}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  )
}

export function SettingsPage() {
  const {
    lang,
    msg,
    accounts,
    savedConfig,
    models,
    version,
    canPatch,
    updatingBank,
    busy,
    apiCall,
    saveConfig,
    updateBank,
    sendTestNotification,
    setSettingsConcurrencyDirty,
    settingsFocus,
  } = useSentinel()

  const [localDraft, setLocalDraft] = React.useState<SettingsDraft>(() =>
    clone(savedConfig)
  )
  const [localAliasesText, setLocalAliasesText] = React.useState(() =>
    JSON.stringify(savedConfig.aliases || {}, null, 2)
  )
  const [localAudioModelsText, setLocalAudioModelsText] = React.useState(() =>
    arr(savedConfig.audio_models).join(", ")
  )
  const [dirty, setDirty] = React.useState(false)
  const [forceCustomTest, setForceCustomTest] = React.useState(false)
  const [aliasesError, setAliasesError] = React.useState("")
  const [licensesOpen, setLicensesOpen] = React.useState(false)
  const [licensesText, setLicensesText] = React.useState("")
  const [licensesLoading, setLicensesLoading] = React.useState(false)

  const [sectionState, setSectionState] = React.useState<{
    open: Record<SettingsSection, boolean>
    focusSeq: number
  }>(() => ({
    open: {
      action: true,
      defaultCheck: true,
      scenarios: false,
      advanced: false,
      ...(settingsFocus ? { [settingsFocus.section]: true } : {}),
    },
    focusSeq: settingsFocus?.seq ?? 0,
  }))

  const openSections: Record<SettingsSection, boolean> =
    settingsFocus && settingsFocus.seq > sectionState.focusSeq
      ? { ...sectionState.open, [settingsFocus.section]: true }
      : sectionState.open

  const setSectionOpen = (section: SettingsSection, nextOpen: boolean) => {
    setSectionState({
      open: { ...openSections, [section]: nextOpen },
      focusSeq: settingsFocus?.seq ?? 0,
    })
  }

  React.useEffect(() => {
    if (!settingsFocus) return
    const { section, field } = settingsFocus
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(field ?? `settings-card-${section}`)
      target?.scrollIntoView({ behavior: "smooth", block: field ? "center" : "start" })
      if (field) target?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [settingsFocus])

  const draft: SettingsDraft = dirty ? localDraft : savedConfig
  const aliasesText = dirty
    ? localAliasesText
    : JSON.stringify(savedConfig.aliases || {}, null, 2)
  const audioModelsText = dirty
    ? localAudioModelsText
    : arr(savedConfig.audio_models).join(", ")

  React.useEffect(() => {
    setSettingsConcurrencyDirty(
      dirty && draft.concurrency !== savedConfig.concurrency
    )
    return () => setSettingsConcurrencyDirty(false)
  }, [dirty, draft.concurrency, savedConfig.concurrency, setSettingsConcurrencyDirty])

  const audioOn = audioAllowed(draft.audio_models, draft.test.audio_model)
  const bankBusy = Boolean(busy.update || updatingBank)

  const syncAudioModelsFor = (
    currentDraft: SettingsDraft,
    nextOn: boolean,
    previousAudioModel: string
  ): string[] => {
    const name = String(currentDraft.test.audio_model || "").trim()
    const saved = arr(savedConfig.audio_models)
    const filtered = arr(currentDraft.audio_models).filter(
      (model) =>
        model !== name && (model !== previousAudioModel || saved.includes(model))
    )
    if (nextOn && name) filtered.push(name)
    return filtered
  }

  const patchDraft = (updater: (prev: SettingsDraft) => SettingsDraft) => {
    if (!dirty) {
      setLocalAliasesText(JSON.stringify(savedConfig.aliases || {}, null, 2))
      setLocalAudioModelsText(arr(savedConfig.audio_models).join(", "))
    }
    setLocalDraft((prev) => updater(dirty ? prev : clone(savedConfig)))
    setDirty(true)
  }

  const handleTestChange = (nextTest: EditableTest, changedField: string) => {
    const base = dirty ? localDraft : clone(savedConfig)
    const oldModel = base.test.model
    const oldAudio = base.test.audio_model
    const next: SettingsDraft = { ...base, test: nextTest }
    if (changedField === "model" && base.policy_model === oldModel) {
      next.policy_model = nextTest.model
    }
    let nextAudioText = audioModelsText
    if (nextTest.audio_model !== oldAudio) {
      const wasOn = audioAllowed(base.audio_models, oldAudio)
      const updatedList = syncAudioModelsFor(next, wasOn, oldAudio)
      next.audio_models = updatedList
      nextAudioText = updatedList.join(", ")
    }
    if (!dirty) {
      setLocalAliasesText(JSON.stringify(savedConfig.aliases || {}, null, 2))
    }
    setLocalAudioModelsText(nextAudioText)
    setLocalDraft(next)
    setDirty(true)
  }

  const handleAudioOnToggle = (checked: boolean) => {
    const base = dirty ? localDraft : clone(savedConfig)
    const updatedList = syncAudioModelsFor(base, checked, "")
    if (!dirty) {
      setLocalAliasesText(JSON.stringify(savedConfig.aliases || {}, null, 2))
    }
    setLocalAudioModelsText(updatedList.join(", "))
    setLocalDraft({ ...base, audio_models: updatedList })
    setDirty(true)
  }

  const handleAudioListInput = (text: string) => {
    patchDraft((prev) => ({ ...prev, audio_models: splitList(text) }))
    setLocalAudioModelsText(text)
  }

  const applyScenario = (item: ScenarioDef) => {
    patchDraft((prev) => {
      const next: SettingsDraft = {
        ...prev,
        ...(item.patch as Partial<SettingsDraft>),
      }
      if (item.preset) {
        next.test = { ...prev.test, ...TEST_PRESETS[item.preset] }
        setForceCustomTest(false)
      }
      return next
    })
    toast.info(msg.settings.scenarioApplied)
  }

  const handleDiscard = () => {
    setLocalDraft(clone(savedConfig))
    setLocalAliasesText(JSON.stringify(savedConfig.aliases || {}, null, 2))
    setLocalAudioModelsText(arr(savedConfig.audio_models).join(", "))
    setAliasesError("")
    setForceCustomTest(false)
    setDirty(false)
  }

  const handleSave = async () => {
    if (busy.config) return
    const issue = validateSettings(lang, draft, aliasesText, canPatch)
    if (issue.message) {
      setAliasesError(issue.alias ? issue.message : "")
      toast.error(issue.message)
      if (
        issue.field &&
        !["settings-model", "cfg-action-auto", "cfg-budget", "cfg-cooldown"].includes(
          issue.field
        )
      ) {
        setSectionOpen("advanced", true)
      }
      requestAnimationFrame(() => document.getElementById(issue.field)?.focus())
      return
    }
    setAliasesError("")
    const payload = buildConfigPayload(lang, draft, aliasesText)
    const ok = await saveConfig(payload)
    if (ok) setDirty(false)
  }

  const handleLicensesOpenChange = async (open: boolean) => {
    setLicensesOpen(open)
    if (!open || licensesText || licensesLoading) return
    setLicensesLoading(true)
    try {
      const res = await apiCall<{ text?: string }>("licenses")
      setLicensesText(String(res.text || ""))
    } catch (err) {
      toast.error(friendlyError(lang, err))
    } finally {
      setLicensesLoading(false)
    }
  }

  const sensitivityValue: SensitivityKey = currentSensitivity({
    ...savedConfig,
    threshold: Number(draft.threshold),
    bad_count: Number(draft.bad_count),
    good_count: Number(draft.good_count),
    gap: Number(draft.gap),
  })

  const totalAccounts = accounts.length
  const isAuto = draft.action === "auto"
  let actionWarning = ""
  if (isAuto && !canPatch) {
    actionWarning = msg.settings.warnNoPatch
  } else if (
    isAuto &&
    totalAccounts &&
    totalAccounts * Number(draft.max_percent) < 100
  ) {
    actionWarning = msg.settings.warnMaxPercent
  }

  const enabledChannelsCount = CHANNELS.filter((ch) => Boolean(draft[ch.key])).length

  const numField = (
    key: keyof SettingsDraft,
    id: string,
    label: string,
    help: string,
    unit: string,
    min: number,
    max: number,
    step = 1
  ) => (
    <SettingRow id={id} label={label} help={help}>
      <div className="flex items-center gap-1.5">
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          className="w-24 font-mono"
          value={draft[key] as number | ""}
          onChange={(e) =>
            patchDraft((prev) => ({
              ...prev,
              [key]: e.target.value === "" ? "" : Number(e.target.value),
            }))
          }
        />
        {unit && (
          <span className="text-xs whitespace-nowrap text-muted-foreground">
            {unit}
          </span>
        )}
      </div>
    </SettingRow>
  )

  const switchField = (
    key: keyof Config,
    id: string,
    label: string,
    help?: string
  ) => (
    <SettingRow id={id} label={label} help={help}>
      <Switch
        id={id}
        checked={Boolean(draft[key])}
        onCheckedChange={(checked) =>
          patchDraft((prev) => ({ ...prev, [key]: checked }))
        }
      />
    </SettingRow>
  )

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold tracking-tight">
          {msg.settings.title}
        </h1>
        {dirty && (
          <Badge variant="warning" className="font-medium">
            {msg.settings.unsaved}
          </Badge>
        )}
      </div>

      <GuardBanner />

      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-3.5">
        {/* Card 1: Anomaly Policy */}
        <CollapsibleCard
          id="settings-card-action"
          className="scroll-mt-28"
          title={msg.settings.actionCard}
          icon={ShieldAlertIcon}
          open={openSections.action}
          onOpenChange={(v) => setSectionOpen("action", v)}
          summary={
            <>
              <Badge variant={toneOf("action", draft.action)}>
                {labelOf(lang, "action", draft.action)}
              </Badge>
              <Badge variant="neutral">
                {msg.settings.levels[sensitivityValue]}
              </Badge>
              {isAuto && draft.paused && (
                <Badge variant="warning">{msg.overview.pausedTag}</Badge>
              )}
              {draft.action !== "record" && enabledChannelsCount > 0 && (
                <Badge variant="info" className="font-mono">
                  {msg.settings.channels} {enabledChannelsCount}
                </Badge>
              )}
            </>
          }
        >
          <div className="flex flex-col gap-3.5">
            <RadioGroup
              value={draft.action}
              onValueChange={(value) =>
                patchDraft((prev) => ({ ...prev, action: value as ActionMode }))
              }
              aria-label={msg.settings.actionCard}
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
            >
              {ACTIONS.map((value) => {
                const Icon = ACTION_ICONS[value]
                const modeCopy = msg.settings.actionModes[value]
                const disabled = value === "auto" && !canPatch && !isAuto
                const help =
                  value === "auto"
                    ? canPatch
                      ? msg.settings.autoTip
                      : envHint(lang)
                    : ""
                const itemId = `cfg-action-${value}`
                return (
                  <FieldLabel
                    key={value}
                    htmlFor={itemId}
                    className={cn(
                      disabled ? "cursor-not-allowed" : "cursor-pointer"
                    )}
                  >
                    <Field
                      orientation="horizontal"
                      data-disabled={disabled || undefined}
                      className="items-start"
                    >
                      <FieldContent>
                        <FieldTitle className="flex items-center gap-1.5 text-[13px] font-semibold">
                          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                          <span>{modeCopy.title}</span>
                          {help && <HelpTip text={help} />}
                        </FieldTitle>
                        <FieldDescription className="text-xs">
                          {modeCopy.desc}
                        </FieldDescription>
                      </FieldContent>
                      <RadioGroupItem
                        id={itemId}
                        value={value}
                        disabled={disabled}
                      />
                    </Field>
                  </FieldLabel>
                )
              })}
            </RadioGroup>

            {actionWarning && (
              <Alert variant="warning">
                <AlertTriangleIcon />
                <AlertDescription>{actionWarning}</AlertDescription>
              </Alert>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
              <div className="flex items-center gap-1.5 text-[13px] font-medium">
                <span>{msg.settings.sensitivity}</span>
                <HelpTip text={msg.settings.sensitivityTip} />
              </div>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={sensitivityValue}
                onValueChange={(value) => {
                  if (value === "custom" || (!value && sensitivityValue === "custom")) {
                    setSectionOpen("advanced", true)
                    requestAnimationFrame(() =>
                      document.getElementById("cfg-threshold")?.focus()
                    )
                    return
                  }
                  const preset =
                    SENSITIVITY[value as Exclude<SensitivityKey, "custom">]
                  if (preset) patchDraft((prev) => ({ ...prev, ...preset }))
                }}
                aria-label={msg.settings.sensitivity}
              >
                <ToggleGroupItem value="careful">
                  {msg.settings.levels.careful}
                </ToggleGroupItem>
                <ToggleGroupItem value="balanced">
                  {msg.settings.levels.balanced}
                </ToggleGroupItem>
                <ToggleGroupItem value="eager">
                  {msg.settings.levels.eager}
                </ToggleGroupItem>
                <ToggleGroupItem value="custom">
                  {msg.settings.levels.custom}
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            {isAuto && (
              <>
                <Separator />
                {switchField(
                  "paused",
                  "cfg-paused",
                  msg.settings.pauseAuto,
                  msg.settings.pauseAutoTip
                )}
              </>
            )}

            {draft.action !== "record" && (
              <>
                <Separator />
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold">
                      {msg.settings.channels}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {CHANNELS.map(({ key, name, envVar }) => {
                      const enabled = Boolean(draft[key])
                      return (
                        <div
                          key={key}
                          className={cn(
                            "flex flex-col gap-2 rounded-lg border p-2.5 transition-colors",
                            enabled
                              ? "border-info-border bg-info-soft/45"
                              : "border-border bg-surface-subtle"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "size-2 shrink-0 rounded-full",
                                  enabled
                                    ? "bg-success"
                                    : "bg-muted-foreground/35"
                                )}
                              />
                              <label
                                htmlFor={`cfg-${key}`}
                                className="cursor-pointer text-xs font-semibold"
                              >
                                {name}
                              </label>
                              <HelpTip
                                text={fmtMsg(msg.settings.channelEnvTip, {
                                  env: envVar,
                                })}
                              />
                            </div>
                            <Switch
                              id={`cfg-${key}`}
                              checked={enabled}
                              onCheckedChange={(checked) =>
                                patchDraft((prev) => ({
                                  ...prev,
                                  [key]: checked,
                                }))
                              }
                            />
                          </div>
                          {enabled && (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              className="w-full"
                              disabled={Boolean(busy[`notify:${key}`])}
                              onClick={() => void sendTestNotification(key)}
                            >
                              {busy[`notify:${key}`] ? (
                                <Spinner data-icon="inline-start" />
                              ) : (
                                <SendIcon data-icon="inline-start" />
                              )}
                              {msg.settings.testSend}
                            </Button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                  {numField(
                    "cooldown",
                    "cfg-cooldown",
                    msg.settings.cooldown,
                    msg.settings.cooldownTip,
                    msg.settings.units.min,
                    0,
                    43200
                  )}
                </div>
              </>
            )}
          </div>
        </CollapsibleCard>

        {/* Card 2: Default Check */}
        <CollapsibleCard
          id="settings-card-defaultCheck"
          title={msg.settings.defaultCheckCard}
          icon={SlidersHorizontalIcon}
          help={msg.settings.defaultCheckTip}
          open={openSections.defaultCheck}
          onOpenChange={(v) => setSectionOpen("defaultCheck", v)}
          summary={
            <>
              <Badge variant={toneOf("mode", draft.test.mode)}>
                {labelOf(lang, "mode", draft.test.mode)}
              </Badge>
              {draft.test.model && (
                <Badge variant="neutral" className="font-mono">
                  {draft.test.model}
                </Badge>
              )}
              <Badge variant={audioOn ? "success" : "neutral"}>
                {msg.labels.kind.audio} {audioOn ? "ON" : "OFF"}
              </Badge>
              <Badge variant="neutral" className="font-mono">
                {Number(draft.budget) > 0
                  ? `${draft.budget}/${msg.settings.units.days}`
                  : msg.overview.metrics.unlimited}
              </Badge>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <TestSetupFields
              scope="settings"
              value={draft.test}
              audioModels={draft.audio_models}
              budgetLimit={Number(draft.budget) || 0}
              forceCustom={forceCustomTest}
              onForceCustomChange={setForceCustomTest}
              onChange={handleTestChange}
            />

            <div className="flex flex-col divide-y divide-border border-t border-border">
              <SettingRow
                id="cfg-audio-on"
                label={msg.settings.audioOn}
                help={msg.settings.audioOnTip}
              >
                <Switch
                  id="cfg-audio-on"
                  checked={audioOn}
                  onCheckedChange={handleAudioOnToggle}
                />
              </SettingRow>
              {numField(
                "budget",
                "cfg-budget",
                msg.settings.budget,
                msg.tips.budgetReset,
                msg.settings.units.calls,
                0,
                10000000
              )}
              <FieldGroup className="py-2.5">
                <Field orientation="responsive">
                  <FieldContent>
                    <FieldTitle id="cfg-isolation">{msg.isolation.title}</FieldTitle>
                    <FieldDescription id="cfg-isolation-help">
                      {msg.isolation.requirements}
                      {draft.isolation === "all" && ` ${msg.isolation.notifications}`}
                    </FieldDescription>
                  </FieldContent>
                  <ToggleGroup
                    type="single"
                    size="sm"
                    variant="outline"
                    className="flex-wrap"
                    value={draft.isolation}
                    aria-labelledby="cfg-isolation"
                    aria-describedby="cfg-isolation-help"
                    onValueChange={(value) => {
                      const isolation = ISOLATION_MODES.find((mode) => mode === value)
                      if (isolation) patchDraft((prev) => ({ ...prev, isolation }))
                    }}
                  >
                    {ISOLATION_MODES.map((mode) => (
                      <ToggleGroupItem key={mode} value={mode}>
                        {msg.isolation.modes[mode]}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </Field>
              </FieldGroup>
              {switchField(
                "skip_cooling",
                "cfg-skip-cooling",
                msg.settings.skipCooling
              )}
            </div>
          </div>
        </CollapsibleCard>

        {/* Card 3: Quick Presets / Scenarios */}
        <CollapsibleCard
          id="settings-card-scenarios"
          title={msg.settings.scenariosCard}
          icon={SparklesIcon}
          help={msg.settings.scenariosTip}
          open={openSections.scenarios}
          onOpenChange={(v) => setSectionOpen("scenarios", v)}
          summary={
            <Badge variant="neutral" className="font-mono">
              {SCENARIOS.filter((s) => !s.only || s.only === draft.action).length}
            </Badge>
          }
        >
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {SCENARIOS.map((item) => {
              if (item.only && item.only !== draft.action) return null
              const copy = msg.settings.scenarios[item.index]
              const active =
                matchesPatch(draft as unknown as Config, item.patch) &&
                (!item.preset ||
                  matchesPatch(
                    {
                      mode: draft.test.mode,
                      rounds: Number(draft.test.rounds),
                      audio_count: Number(draft.test.audio_count),
                    },
                    TEST_PRESETS[item.preset]
                  ))
              const blocked = Boolean(item.auto && !canPatch)
              return (
                <li
                  key={item.index}
                  className={cn(
                    "flex items-center justify-between gap-2.5 rounded-lg border p-3",
                    active
                      ? "border-info-border bg-info-soft/45"
                      : "border-border bg-surface-subtle"
                  )}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <strong className="text-[13px] font-semibold">
                      {copy.title}
                    </strong>
                    <div className="flex flex-wrap gap-1">
                      {copy.tags.map((tag, i) => (
                        <Badge
                          key={i}
                          variant={active ? "info" : "neutral"}
                          className="h-4.5 px-1.5 text-[10.5px]"
                        >
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {blocked && <HelpTip text={envHint(lang)} />}
                    <Button
                      type="button"
                      size="xs"
                      variant={active ? "secondary" : "outline"}
                      disabled={active || blocked}
                      onClick={() => applyScenario(item)}
                    >
                      {active ? msg.app.actions.inUse : msg.app.actions.apply}
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        </CollapsibleCard>

        {/* Card 4: Advanced */}
        <CollapsibleCard
          id="settings-card-advanced"
          title={msg.settings.advancedCard}
          icon={WrenchIcon}
          open={openSections.advanced}
          onOpenChange={(v) => setSectionOpen("advanced", v)}
          summary={
            <>
              <Badge variant="neutral" className="font-mono">
                ≥ {draft.threshold || "—"}
              </Badge>
              <Badge variant="neutral" className="font-mono">
                {draft.concurrency || "—"}×
              </Badge>
              {version && (
                <Badge variant="neutral" className="font-mono">
                  {version}
                </Badge>
              )}
            </>
          }
        >
          <div className="flex flex-col gap-5">
            {/* Judgement */}
            <section className="flex flex-col divide-y divide-border">
              <h3 className="pb-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                {msg.settings.secJudgement}
              </h3>
              {numField(
                "threshold",
                "cfg-threshold",
                msg.settings.threshold,
                msg.settings.thresholdTip,
                "",
                0,
                1,
                0.01
              )}
              {numField(
                "min_samples",
                "cfg-min-samples",
                msg.settings.minSamples,
                msg.settings.minSamplesTip,
                msg.settings.units.items,
                1,
                1000
              )}
              {numField(
                "bad_count",
                "cfg-bad-count",
                msg.settings.badCount,
                msg.settings.badCountTip,
                msg.settings.units.times,
                1,
                100
              )}
              {numField(
                "good_count",
                "cfg-good-count",
                msg.settings.goodCount,
                msg.settings.goodCountTip,
                msg.settings.units.times,
                1,
                100
              )}
              {numField(
                "gap",
                "cfg-gap",
                msg.settings.gap,
                msg.settings.gapTip,
                msg.settings.units.min,
                0,
                43200
              )}
              <SettingRow
                id="cfg-policy-model"
                label={msg.settings.policyModel}
                help={msg.settings.policyModelTip}
              >
                <Input
                  id="cfg-policy-model"
                  className="w-56 font-mono sm:w-64"
                  list="dl-models-settings"
                  autoComplete="off"
                  value={draft.policy_model}
                  onChange={(e) =>
                    patchDraft((prev) => ({
                      ...prev,
                      policy_model: e.target.value,
                    }))
                  }
                />
              </SettingRow>
              {switchField(
                "allow_audio",
                "cfg-allow-audio",
                msg.settings.allowAudio,
                msg.settings.allowAudioTip
              )}
              {switchField(
                "allow_version",
                "cfg-allow-version",
                msg.settings.allowVersion,
                msg.settings.allowVersionTip
              )}
              {switchField(
                "allow_manual",
                "cfg-allow-manual",
                msg.settings.allowManual,
                msg.settings.allowManualTip
              )}
            </section>

            {/* Automatic handling */}
            <section className="flex flex-col divide-y divide-border">
              <h3 className="pb-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                {msg.settings.secAuto}
              </h3>
              {numField(
                "priority",
                "cfg-priority",
                msg.settings.priority,
                msg.settings.priorityTip,
                "",
                -1000000,
                1000000
              )}
              {numField(
                "max_percent",
                "cfg-max-percent",
                msg.settings.maxPercent,
                msg.settings.maxPercentTip,
                msg.settings.units.percent,
                0,
                100
              )}
              <div className="pt-3">
                <AccountPicker
                  id="picker-config-exclude-search"
                  label={msg.settings.excludeAuto}
                  selected={draft.exclude}
                  onChange={(exclude) =>
                    patchDraft((prev) => ({ ...prev, exclude }))
                  }
                />
              </div>
            </section>

            {/* Running */}
            <section className="flex flex-col divide-y divide-border">
              <h3 className="pb-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                {msg.settings.secRunning}
              </h3>
              {numField(
                "period",
                "cfg-period",
                msg.settings.period,
                msg.settings.periodTip,
                msg.settings.units.passes,
                0,
                10000
              )}
              {numField(
                "concurrency",
                "cfg-concurrency",
                msg.settings.concurrency,
                msg.settings.concurrencyTip,
                msg.settings.units.accounts,
                1,
                32
              )}
              {numField(
                "timeout",
                "cfg-timeout",
                msg.settings.timeout,
                msg.settings.timeoutTip,
                msg.settings.units.sec,
                1,
                900
              )}
              {numField(
                "retention",
                "cfg-retention",
                msg.settings.retention,
                msg.settings.retentionTip,
                msg.settings.units.days,
                1,
                3650
              )}
              {switchField(
                "on_start",
                "cfg-on-start",
                msg.settings.onStart,
                msg.settings.onStartTip
              )}
            </section>

            {/* Bank & Aliases */}
            <section className="flex flex-col divide-y divide-border">
              <h3 className="pb-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                {msg.settings.secBank}
              </h3>
              <SettingRow
                id="bank-update"
                label={msg.settings.bank}
                help={msg.settings.bankTip}
              >
                {version && (
                  <Badge variant="neutral" className="font-mono">
                    {version}
                  </Badge>
                )}
                <Badge variant="neutral" className="font-mono">
                  {fmtMsg(msg.app.conn.modelsCount, { count: models.length })}
                </Badge>
                <Button
                  id="bank-update"
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={bankBusy}
                  onClick={() => void updateBank()}
                >
                  <RefreshCwIcon
                    data-icon="inline-start"
                    className={cn(bankBusy && "animate-spin")}
                  />
                  {msg.settings.checkUpdate}
                </Button>
              </SettingRow>
              {switchField(
                "online",
                "cfg-online",
                msg.settings.onlineUpdate,
                msg.settings.onlineUpdateTip
              )}
              <SettingRow
                id="cfg-audio-models"
                label={msg.settings.audioModels}
                help={msg.settings.audioModelsTip}
              >
                <Input
                  id="cfg-audio-models"
                  className="w-56 font-mono sm:w-64"
                  autoComplete="off"
                  value={audioModelsText}
                  onChange={(e) => handleAudioListInput(e.target.value)}
                />
              </SettingRow>
              <div className="pt-3">
                <Field data-invalid={Boolean(aliasesError) || undefined}>
                  <FieldLabel
                    htmlFor="cfg-aliases"
                    className="text-[13px] font-medium"
                  >
                    <span>{msg.settings.aliases}</span>
                    <HelpTip text={msg.settings.aliasesTip} />
                  </FieldLabel>
                  <Textarea
                    id="cfg-aliases"
                    rows={4}
                    spellCheck={false}
                    className="font-mono text-xs"
                    value={aliasesText}
                    aria-invalid={Boolean(aliasesError) || undefined}
                    onChange={(e) => {
                      if (!dirty) {
                        setLocalDraft(clone(savedConfig))
                        setLocalAudioModelsText(
                          arr(savedConfig.audio_models).join(", ")
                        )
                      }
                      setLocalAliasesText(e.target.value)
                      setAliasesError("")
                      setDirty(true)
                    }}
                  />
                  <FieldError>{aliasesError}</FieldError>
                </Field>
              </div>
            </section>
          </div>
        </CollapsibleCard>

        {/* Open source licenses */}
        <Collapsible
          open={licensesOpen}
          onOpenChange={(open) => void handleLicensesOpenChange(open)}
          className="px-1 py-1 text-xs text-muted-foreground"
        >
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 hover:text-foreground"
            >
              <ChevronDownIcon
                className={cn(
                  "size-3.5 transition-transform",
                  licensesOpen && "rotate-180"
                )}
              />
              <span>{msg.settings.licenses}</span>
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            {licensesLoading ? (
              <div className="flex items-center gap-2 py-2">
                <Spinner />
                <span>{msg.detail.loading}</span>
              </div>
            ) : (
              <pre className="max-h-80 overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-foreground">
                {licensesText}
              </pre>
            )}
          </CollapsibleContent>
        </Collapsible>

        {/* Sticky save bar */}
        {dirty && (
          <div className="sticky bottom-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning-border bg-popover/95 px-4 py-2.5 shadow-[var(--shadow-float)] backdrop-blur-md">
            <span className="flex items-center gap-2 text-xs font-medium text-warning-foreground">
              <span
                aria-hidden="true"
                className="size-2 rounded-full bg-warning"
              />
              {msg.settings.unsaved}
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleDiscard}
              >
                {msg.app.actions.discard}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={Boolean(busy.config)}
                onClick={() => void handleSave()}
              >
                {busy.config && <Spinner data-icon="inline-start" />}
                {msg.app.actions.save}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
