import * as React from "react"
import { cn } from "cn"
import { AlertTriangleIcon, ChevronDownIcon, RefreshCwIcon } from "lucide-react"
import { toast } from "sonner"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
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
import { GuardBanner } from "@/components/sentinel/GuardBanner"
import { HelpTip } from "@/components/sentinel/HelpTip"
import { TestSetupFields, type EditableTest } from "@/components/sentinel/TestSetupFields"
import { useSentinel } from "@/context/sentinel-context"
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
  SCENARIOS,
  SENSITIVITY,
  TEST_PRESETS,
  envHint,
  friendlyError,
  type ScenarioDef,
} from "@/lib/i18n"
import type { ActionMode, Config, NotifyChannel, SensitivityKey } from "@/types/api"

function SettingRow({
  id,
  label,
  help,
  inlineHelp,
  children,
}: {
  id: string
  label: string
  help?: string
  inlineHelp?: boolean
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <label htmlFor={id} className="cursor-pointer text-[13px] font-semibold">
            {label}
          </label>
          {help && !inlineHelp && <HelpTip text={help} />}
        </div>
        {help && inlineHelp && (
          <p className="mt-0.5 text-xs text-muted-foreground">{help}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  )
}

export function SettingsPage() {
  const {
    lang,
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
    t,
  } = useSentinel()

  const [localDraft, setLocalDraft] = React.useState<SettingsDraft>(() => clone(savedConfig))
  const [localAliasesText, setLocalAliasesText] = React.useState(() =>
    JSON.stringify(savedConfig.aliases || {}, null, 2)
  )
  const [localAudioModelsText, setLocalAudioModelsText] = React.useState(() =>
    arr(savedConfig.audio_models).join(", ")
  )
  const [dirty, setDirty] = React.useState(false)
  const [forceCustomTest, setForceCustomTest] = React.useState(false)
  const [advancedOpen, setAdvancedOpen] = React.useState(false)
  const [aliasesError, setAliasesError] = React.useState("")
  const [licensesOpen, setLicensesOpen] = React.useState(false)
  const [licensesText, setLicensesText] = React.useState("")
  const [licensesLoading, setLicensesLoading] = React.useState(false)

  const draft: SettingsDraft = dirty ? localDraft : savedConfig
  const aliasesText = dirty
    ? localAliasesText
    : JSON.stringify(savedConfig.aliases || {}, null, 2)
  const audioModelsText = dirty
    ? localAudioModelsText
    : arr(savedConfig.audio_models).join(", ")

  // Notify context when draft has an unsaved concurrency change (locks Manual tab dropdown)
  React.useEffect(() => {
    setSettingsConcurrencyDirty(dirty && draft.concurrency !== savedConfig.concurrency)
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
    toast.info(t("已填好，保存后生效", "Filled in. Save to apply."))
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
        setAdvancedOpen(true)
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
    actionWarning = t(
      "还缺少连接配置，暂时不会调整账号。",
      "Connection settings are missing, so nothing is adjusted yet."
    )
  } else if (isAuto && totalAccounts && totalAccounts * Number(draft.max_percent) < 100) {
    actionWarning = t(
      "账号太少，按“最多处理比例”不会调整任何账号。",
      "With so few accounts, the limit under Advanced prevents any change."
    )
  }

  const actionMeta: Record<ActionMode, [string, string, string]> = {
    record: [t("只记录", "Record only"), t("在这里看结果", "See results here"), ""],
    alert: [t("通知我", "Notify me"), t("发消息，不改账号", "Send a message, change nothing"), ""],
    auto: [
      t("自动处理", "Handle automatically"),
      t("少用异常账号，恢复后还原", "Use bad accounts less, restore later"),
      canPatch
        ? t(
            "确认异常后调低账号在 CPA 的优先级，也会发通知。不会停用或删除账号。",
            "Lowers the account priority in CPA once confirmed, and notifies. Never disables or deletes accounts."
          )
        : envHint(lang),
    ],
  }

  const numField = (
    key: keyof SettingsDraft,
    id: string,
    label: string,
    help: string,
    unitZh: string,
    unitEn: string,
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
        {(unitZh || unitEn) && (
          <span className="text-xs whitespace-nowrap text-muted-foreground">
            {t(unitZh, unitEn)}
          </span>
        )}
      </div>
    </SettingRow>
  )

  const switchField = (key: keyof Config, id: string, label: string, help: string) => (
    <SettingRow id={id} label={label} help={help} inlineHelp>
      <Switch
        id={id}
        checked={Boolean(draft[key])}
        onCheckedChange={(checked) =>
          patchDraft((prev) => ({ ...prev, [key]: checked }))
        }
      />
    </SettingRow>
  )

  const channelRow = (key: NotifyChannel, name: string, envVar: string) => {
    const enabled = Boolean(draft[key])
    return (
      <SettingRow
        key={key}
        id={`cfg-${key}`}
        label={name}
        help={
          t("地址或密钥写在 CPA 的环境变量里：", "Set the address or key in the CPA environment: ") +
          envVar
        }
      >
        {enabled && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={Boolean(busy[`notify:${key}`])}
            onClick={() => void sendTestNotification(key)}
          >
            {busy[`notify:${key}`] && <Spinner data-icon="inline-start" />}
            {t("发送测试", "Send test")}
          </Button>
        )}
        <Switch
          id={`cfg-${key}`}
          checked={enabled}
          onCheckedChange={(checked) =>
            patchDraft((prev) => ({ ...prev, [key]: checked }))
          }
        />
      </SettingRow>
    )
  }

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center justify-between">
        <h1 className="text-[22px] font-bold tracking-tight">
          {t("设置", "Settings")}
        </h1>
      </div>

      <GuardBanner />

      <div className="mx-auto flex w-full max-w-[940px] flex-col gap-3.5">
        {/* Card 1: When something is wrong */}
        <Card>
          <CardHeader>
            <CardTitle className="text-[15px]">
              {t("发现异常后", "When something is wrong")}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <RadioGroup
              value={draft.action}
              onValueChange={(value) =>
                patchDraft((prev) => ({ ...prev, action: value as ActionMode }))
              }
              aria-label={t("发现异常后", "When something is wrong")}
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
            >
              {ACTIONS.map((value) => {
                const [title, desc, help] = actionMeta[value]
                const disabled = value === "auto" && !canPatch && !isAuto
                const itemId = `cfg-action-${value}`
                return (
                  <FieldLabel
                    key={value}
                    htmlFor={itemId}
                    className={cn(disabled ? "cursor-not-allowed" : "cursor-pointer")}
                  >
                    <Field orientation="horizontal" data-disabled={disabled || undefined} className="items-start">
                      <FieldContent>
                        <FieldTitle className="flex items-center gap-1.5 text-[13px] font-semibold">
                          <span>{title}</span>
                          {help && <HelpTip text={help} />}
                        </FieldTitle>
                        <FieldDescription className="text-xs">{desc}</FieldDescription>
                      </FieldContent>
                      <RadioGroupItem id={itemId} value={value} disabled={disabled} />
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

            <div className="flex flex-wrap items-center justify-between gap-3 py-1">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold">
                <span>{t("判断灵敏度", "Sensitivity")}</span>
                <HelpTip
                  text={t(
                    "谨慎：连续 3 次异常才算。均衡：连续 2 次。灵敏：1 次就算，可能误判。",
                    "Careful: 3 abnormal checks in a row. Balanced: 2. Eager: 1, with more false alarms."
                  )}
                />
              </div>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={sensitivityValue}
                onValueChange={(value) => {
                  if (!value) return
                  if (value === "custom") {
                    setAdvancedOpen(true)
                    requestAnimationFrame(() =>
                      document.getElementById("cfg-threshold")?.focus()
                    )
                    return
                  }
                  const preset = SENSITIVITY[value as Exclude<SensitivityKey, "custom">]
                  if (preset) patchDraft((prev) => ({ ...prev, ...preset }))
                }}
                aria-label={t("判断灵敏度", "Sensitivity")}
              >
                <ToggleGroupItem value="careful">{t("谨慎", "Careful")}</ToggleGroupItem>
                <ToggleGroupItem value="balanced">
                  {t("均衡（推荐）", "Balanced (recommended)")}
                </ToggleGroupItem>
                <ToggleGroupItem value="eager">{t("灵敏", "Eager")}</ToggleGroupItem>
                <ToggleGroupItem value="custom">{t("自定义", "Custom")}</ToggleGroupItem>
              </ToggleGroup>
            </div>

            {isAuto && (
              <>
                <Separator />
                {switchField(
                  "paused",
                  "cfg-paused",
                  t("暂停自动处理", "Pause automatic handling"),
                  t("检测继续，但不改优先级", "Checks continue, priorities stay")
                )}
              </>
            )}

            {draft.action !== "record" && (
              <>
                <Separator />
                <div className="flex flex-col divide-y divide-border">
                  <h3 className="pb-1 text-[13px] font-semibold">
                    {t("通知渠道", "Channels")}
                  </h3>
                  {channelRow("webhook", "Webhook", "CODEX_SENTINEL_WEBHOOK")}
                  {channelRow("bark", "Bark", "CODEX_SENTINEL_BARK")}
                  {channelRow(
                    "telegram",
                    "Telegram",
                    "CODEX_SENTINEL_TELEGRAM_TOKEN, CODEX_SENTINEL_TELEGRAM_CHAT"
                  )}
                  {numField(
                    "cooldown",
                    "cfg-cooldown",
                    t("重复提醒间隔", "Repeat after"),
                    t(
                      "同一账号的同一问题，这段时间内只提醒一次。",
                      "The same issue on an account is reported once in this period."
                    ),
                    "分钟",
                    "min",
                    0,
                    43200
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Card 2: Default check */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5 text-[15px]">
              <span>{t("默认检测方式", "Default check")}</span>
              <HelpTip
                text={t(
                  "用于手动检测和新计划，已有计划不受影响。",
                  "Used for manual checks and new plans. Existing plans are not changed."
                )}
              />
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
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
                label={t("模型支持音频", "Model supports audio")}
                help={t(
                  "关闭后只查指纹，调用会多一些",
                  "When off, only fingerprints are used, with more calls"
                )}
                inlineHelp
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
                t("每天最多调用", "Daily call limit"),
                t(
                  "所有检测合计，0 表示不限。每天 UTC 零点重新计算。",
                  "Across all checks. 0 means no limit. Resets at midnight UTC."
                ),
                "次",
                "calls",
                0,
                10000000
              )}
              {switchField(
                "skip_disabled",
                "cfg-skip-disabled",
                t("跳过停用的账号", "Skip disabled accounts"),
                t("CPA 里已停用的不检测", "Not checked while disabled in CPA")
              )}
              {switchField(
                "skip_cooling",
                "cfg-skip-cooling",
                t("跳过冷却中的账号", "Skip cooling accounts"),
                t("等冷却结束再检测", "Checked after the cooldown ends")
              )}
            </div>
          </CardContent>
        </Card>

        {/* Card 3: Common situations */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5 text-[15px]">
              <span>{t("常见情况", "Common situations")}</span>
              <HelpTip
                text={t(
                  "“套用”只会填好选项，保存后才生效。",
                  "Apply only fills in the options. Nothing changes until you save."
                )}
              />
            </CardTitle>
            <CardDescription className="sr-only">
              {t("常见配置组合快捷套用", "Quick presets for common situations")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {SCENARIOS.map((item, idx) => {
                if (item.only && item.only !== draft.action) return null
                const text = lang === "en" ? item.en : item.zh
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
                    key={idx}
                    className="flex items-center justify-between gap-2.5 rounded-lg border border-border p-3"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <strong className="text-[13px] font-semibold">
                        {text[0]}
                      </strong>
                      <span className="text-xs text-muted-foreground">
                        {text[1]}
                      </span>
                    </div>
                    {blocked && <HelpTip text={envHint(lang)} />}
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={active || blocked}
                      onClick={() => applyScenario(item)}
                    >
                      {active ? t("已选用", "In use") : t("套用", "Apply")}
                    </Button>
                  </li>
                )
              })}
            </ul>
          </CardContent>
        </Card>

        {/* Card 4: Advanced */}
        <Card>
          <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="flex w-full items-center justify-between px-4 py-1 text-left text-[15px] font-medium hover:text-info-foreground"
              >
                <span>{t("高级设置", "Advanced")}</span>
                <ChevronDownIcon
                  className={cn(
                    "size-4 text-muted-foreground transition-transform",
                    advancedOpen && "rotate-180"
                  )}
                />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <CardContent className="flex flex-col gap-5 pt-3">
                {/* Judgement */}
                <section className="flex flex-col divide-y divide-border">
                  <h3 className="pb-1.5 text-[13px] font-semibold">
                    {t("判断标准", "Judgement")}
                  </h3>
                  {numField(
                    "threshold",
                    "cfg-threshold",
                    t("最低相似度", "Minimum similarity"),
                    t("达到这个值才算有效结果，0–1。", "A result counts only at or above this, 0–1."),
                    "",
                    "",
                    0,
                    1,
                    0.01
                  )}
                  {numField(
                    "min_samples",
                    "cfg-min-samples",
                    t("最少有效回答", "Minimum answers"),
                    t("一次检测至少要有这么多有效回答。每轮 3 个。", "Valid answers needed per check. Each round gives 3."),
                    "个",
                    "",
                    1,
                    1000
                  )}
                  {numField(
                    "bad_count",
                    "cfg-bad-count",
                    t("几次异常算确认", "Abnormal checks to confirm"),
                    t("需要连续出现。", "Must be in a row."),
                    "次",
                    "times",
                    1,
                    100
                  )}
                  {numField(
                    "good_count",
                    "cfg-good-count",
                    t("几次正常算恢复", "Normal checks to recover"),
                    t("需要连续出现。", "Must be in a row."),
                    "次",
                    "times",
                    1,
                    100
                  )}
                  {numField(
                    "gap",
                    "cfg-gap",
                    t("两次确认至少间隔", "Minimum gap"),
                    t("避免短时间内重复计数。", "Avoids counting the same moment twice."),
                    "分钟",
                    "min",
                    0,
                    43200
                  )}
                  <SettingRow
                    id="cfg-policy-model"
                    label={t("以哪个模型为准", "Judge on model")}
                    help={t(
                      "只有检测这个模型的结果才计入账号状态。一般和目标模型相同。",
                      "Only checks of this model affect account status. Usually the target model."
                    )}
                  >
                    <Input
                      id="cfg-policy-model"
                      className="w-56 font-mono sm:w-64"
                      list="dl-models-settings"
                      autoComplete="off"
                      value={draft.policy_model}
                      onChange={(e) =>
                        patchDraft((prev) => ({ ...prev, policy_model: e.target.value }))
                      }
                    />
                  </SettingRow>
                  {switchField(
                    "allow_audio",
                    "cfg-allow-audio",
                    t("音频结果单独计入", "Count audio on its own"),
                    t("不等指纹确认，误判会多一些", "Without fingerprint confirmation, less accurate")
                  )}
                  {switchField(
                    "allow_version",
                    "cfg-allow-version",
                    t("版本不同也算异常", "Treat other versions as abnormal"),
                    t("例如日期版本不一致", "For example a different dated release")
                  )}
                  {switchField(
                    "allow_manual",
                    "cfg-allow-manual",
                    t("手动检测可计入状态", "Let manual checks count"),
                    t("每次检测时再决定是否计入", "You choose for each check")
                  )}
                </section>

                {/* Automatic handling */}
                <section className="flex flex-col divide-y divide-border">
                  <h3 className="pb-1.5 text-[13px] font-semibold">
                    {t("自动处理", "Automatic handling")}
                  </h3>
                  {numField(
                    "priority",
                    "cfg-priority",
                    t("异常账号的优先级", "Priority for abnormal accounts"),
                    t("比其他账号低就行，恢复后会改回原值。", "Just keep it below other accounts. The original value is restored later."),
                    "",
                    "",
                    -1000000,
                    1000000
                  )}
                  {numField(
                    "max_percent",
                    "cfg-max-percent",
                    t("最多处理比例", "Limit"),
                    t("最多调低多少账号，避免可用账号不够。", "The largest share of accounts to lower, so enough stay available."),
                    "%",
                    "%",
                    0,
                    100
                  )}
                  <div className="pt-3">
                    <AccountPicker
                      id="picker-config-exclude-search"
                      label={t("不自动处理的账号", "Never handle automatically")}
                      selected={draft.exclude}
                      onChange={(exclude) =>
                        patchDraft((prev) => ({ ...prev, exclude }))
                      }
                    />
                  </div>
                </section>

                {/* Running */}
                <section className="flex flex-col divide-y divide-border">
                  <h3 className="pb-1.5 text-[13px] font-semibold">
                    {t("运行", "Running")}
                  </h3>
                  {numField(
                    "period",
                    "cfg-period",
                    t("定期细查", "Periodic deep check"),
                    t("智能检测连续通过这么多次音频后，做一次指纹。0 表示不做。", "Smart checks run a fingerprint after this many audio passes. 0 turns it off."),
                    "次",
                    "passes",
                    0,
                    10000
                  )}
                  {numField(
                    "concurrency",
                    "cfg-concurrency",
                    t("同时检测", "Parallel checks"),
                    t("最多同时检测几个账号，1–32。", "Accounts checked at once, 1–32."),
                    "个",
                    "accounts",
                    1,
                    32
                  )}
                  {numField(
                    "timeout",
                    "cfg-timeout",
                    t("单次超时", "Request timeout"),
                    t("每次请求从发起到接收完整响应的时间上限，1–900 秒。", "1–900 seconds per request, including the full stream."),
                    "秒",
                    "sec",
                    1,
                    900
                  )}
                  {numField(
                    "retention",
                    "cfg-retention",
                    t("记录保留", "Keep history"),
                    t("更早的记录会自动删除。", "Older records are deleted automatically."),
                    "天",
                    "days",
                    1,
                    3650
                  )}
                  {switchField(
                    "on_start",
                    "cfg-on-start",
                    t("启动后运行计划", "Run plans on startup"),
                    t("CPA 启动后先查一次", "Check once after CPA starts")
                  )}
                </section>

                {/* Models & reference bank */}
                <section className="flex flex-col divide-y divide-border">
                  <h3 className="pb-1.5 text-[13px] font-semibold">
                    {t("模型与参考库", "Models and reference bank")}
                  </h3>
                  <SettingRow
                    id="bank-update"
                    label={t("参考库", "Reference bank")}
                    help={t(
                      "用来比较的模型特征数据。更新后会暂停自动处理，等你确认。",
                      "Model data used for comparison. An update pauses automatic handling until you confirm."
                    )}
                  >
                    <span className="text-xs text-muted-foreground">
                      {t(`${models.length} 个模型`, `${models.length} models`)}
                    </span>
                    <Button
                      id="bank-update"
                      type="button"
                      size="xs"
                      variant="outline"
                      title={version}
                      disabled={bankBusy}
                      onClick={() => void updateBank()}
                    >
                      <RefreshCwIcon
                        data-icon="inline-start"
                        className={cn(bankBusy && "animate-spin")}
                      />
                      {t("检查更新", "Check for updates")}
                    </Button>
                  </SettingRow>
                  {switchField(
                    "online",
                    "cfg-online",
                    t("每天检查更新", "Check daily"),
                    t("需要访问外网", "Needs internet access")
                  )}
                  <SettingRow
                    id="cfg-audio-models"
                    label={t("支持音频的模型", "Models with audio")}
                    help={t(
                      "多个用逗号分隔。不在这里的模型不做音频检测。",
                      "Comma separated. Other models skip audio checks."
                    )}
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
                      <FieldLabel htmlFor="cfg-aliases" className="text-[13px] font-semibold">
                        <span>{t("模型别名", "Model aliases")}</span>
                        <HelpTip
                          text={t(
                            'CPA 里的名称和参考库不一致时填写，格式：{"CPA 名称": "参考库名称"}。',
                            'Use when CPA names differ from the bank: {"CPA name": "bank name"}.'
                          )}
                        />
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
                            setLocalAudioModelsText(arr(savedConfig.audio_models).join(", "))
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
              </CardContent>
            </CollapsibleContent>
          </Collapsible>
        </Card>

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
              <span>{t("开源许可", "Open source licenses")}</span>
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            {licensesLoading ? (
              <div className="flex items-center gap-2 py-2">
                <Spinner />
                <span>{t("加载中…", "Loading…")}</span>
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
          <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning-border bg-card/95 px-4 py-2.5 shadow-lg backdrop-blur-md">
            <span className="text-xs font-medium text-warning-foreground">
              {t("有未保存的更改", "Unsaved changes")}
            </span>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={handleDiscard}>
                {t("放弃更改", "Discard")}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={Boolean(busy.config)}
                onClick={() => void handleSave()}
              >
                {busy.config && <Spinner data-icon="inline-start" />}
                {t("保存", "Save")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
