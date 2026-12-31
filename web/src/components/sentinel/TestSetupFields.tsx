import * as React from "react"
import {
  FingerprintIcon,
  LayersIcon,
  SaveIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  Volume2Icon,
} from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldContent,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { QuestionFields, emptyQuestion } from "@/components/sentinel/QuestionFields"
import { HelpTip, TipWrapper } from "@/components/sentinel/HelpTip"
import { ToneBadge } from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import { AuthError } from "@/lib/api"
import {
  audioAllowed,
  testCalls,
  testPreset,
  uniqueValues,
} from "@/lib/format"
import { friendlyError } from "@/lib/i18n"
import { MODES, TEST_PRESETS, fmtMsg } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import type { PresetKey, Question, TestConfig, TestMode } from "@/types/api"

export interface EditableTest {
  question?: TestConfig["question"]
  mode: TestMode
  audio_model: string
  model: string
  audio_count: number | ""
  rounds: number | ""
}

type ManualBuiltinPreset = "standard" | "audio_only" | "fingerprint_only" | "custom"
type SetupPreset = PresetKey | ManualBuiltinPreset | `saved:${string}`

interface SavedManualPreset {
  name: string
  test: TestConfig
}

const MANUAL_STORAGE_KEY = "cpa-codex-sentinel:manual-presets:v1"
const LEGACY_QUESTION_STORAGE_KEY = "cpa-codex-sentinel:questions:v1"
const METHODS = ["contains", "exact", "regex"] as const
const MANUAL_PRESETS: Array<{
  key: Exclude<ManualBuiltinPreset, "custom">
  icon: React.ComponentType<{ className?: string }>
  patch: Pick<TestConfig, "mode" | "rounds" | "audio_count">
}> = [
  {
    key: "standard",
    icon: LayersIcon,
    patch: { mode: "full", audio_count: 1, rounds: 1 },
  },
  {
    key: "audio_only",
    icon: Volume2Icon,
    patch: { mode: "audio_only", audio_count: 1, rounds: 1 },
  },
  {
    key: "fingerprint_only",
    icon: FingerprintIcon,
    patch: { mode: "fingerprint_only", audio_count: 1, rounds: 1 },
  },
]

function readQuestion(raw: unknown): Question | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const item = raw as Record<string, unknown>
  if (
    typeof item.name !== "string" ||
    typeof item.prompt !== "string" ||
    typeof item.pattern !== "string" ||
    !METHODS.includes(item.match as (typeof METHODS)[number]) ||
    typeof item.ignore_case !== "boolean"
  ) {
    return undefined
  }
  return {
    name: item.name,
    prompt: item.prompt,
    match: item.match as Question["match"],
    pattern: item.pattern,
    ignore_case: item.ignore_case,
  }
}

function readSavedTest(raw: unknown): TestConfig | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const item = raw as Record<string, unknown>
  const modes: TestMode[] = [...MODES, "question"]
  if (!modes.includes(item.mode as TestMode)) return undefined
  if (typeof item.model !== "string" || typeof item.audio_model !== "string") {
    return undefined
  }
  const audioCount = Number(item.audio_count)
  const rounds = Number(item.rounds)
  if (!Number.isInteger(audioCount) || audioCount < 1 || audioCount > 10) {
    return undefined
  }
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 12) return undefined
  const question = readQuestion(item.question)
  if (item.mode === "question" && !question) return undefined
  return {
    mode: item.mode as TestMode,
    model: item.model,
    audio_model: item.audio_model,
    audio_count: audioCount,
    rounds,
    ...(question ? { question } : {}),
  }
}

function readManualPresets(): SavedManualPreset[] {
  const result = new Map<string, SavedManualPreset>()
  try {
    const current = JSON.parse(localStorage.getItem(MANUAL_STORAGE_KEY) || "[]")
    if (Array.isArray(current)) {
      for (const raw of current) {
        if (!raw || typeof raw !== "object") continue
        const item = raw as Record<string, unknown>
        const name = typeof item.name === "string" ? item.name.trim() : ""
        const test = readSavedTest(item.test)
        if (name && test) result.set(name, { name, test })
      }
    }

    const legacy = JSON.parse(
      localStorage.getItem(LEGACY_QUESTION_STORAGE_KEY) || "[]"
    )
    if (Array.isArray(legacy)) {
      for (const raw of legacy) {
        const question = readQuestion(raw)
        const name = question?.name.trim() || ""
        if (!name || result.has(name)) continue
        result.set(name, {
          name,
          test: {
            mode: "question",
            model: "",
            audio_model: "",
            audio_count: 1,
            rounds: 1,
            question,
          },
        })
      }
    }
  } catch {
    // Storage may be unavailable in an embedded panel. One-off runs still work.
  }
  return Array.from(result.values())
}

function saveManualPresets(presets: SavedManualPreset[]): boolean {
  try {
    localStorage.setItem(MANUAL_STORAGE_KEY, JSON.stringify(presets))
    return true
  } catch {
    return false
  }
}

function asTestConfig(value: EditableTest): TestConfig {
  return {
    mode: value.mode,
    audio_model: value.audio_model,
    model: value.model,
    audio_count: value.audio_count === "" ? 1 : Number(value.audio_count),
    rounds: value.rounds === "" ? 1 : Number(value.rounds),
    ...(value.question ? { question: value.question } : {}),
  }
}

function matchesManualPreset(
  value: TestConfig,
  patch: Pick<TestConfig, "mode" | "rounds" | "audio_count">
): boolean {
  return (
    value.mode === patch.mode &&
    value.rounds === patch.rounds &&
    value.audio_count === patch.audio_count &&
    !value.question
  )
}

function manualCostLabel(
  test: TestConfig,
  audioModels: string[],
  fallback: string
): string {
  const cost = testCalls(test, audioModels)
  return cost.max > 0
    ? fmtMsg("{base}–{max}", { base: cost.base, max: cost.max })
    : fallback
}

interface TestSetupFieldsProps {
  scope: "manual" | "plan" | "settings"
  value: EditableTest
  audioModels: string[]
  budgetLimit: number
  forceCustom: boolean
  onForceCustomChange: (custom: boolean) => void
  onChange: (next: EditableTest, changedField: string) => void
}

export function TestSetupFields({
  scope,
  value,
  audioModels,
  budgetLimit,
  forceCustom,
  onForceCustomChange,
  onChange,
}: TestSetupFieldsProps) {
  const {
    msg,
    lang,
    models,
    requestsToday,
    apiCall,
    handleAuthLost,
    confirm,
  } = useSentinel()
  const [savedPresets, setSavedPresets] = React.useState<SavedManualPreset[]>(() =>
    scope === "manual" ? readManualPresets() : []
  )
  const [selectedSavedName, setSelectedSavedName] = React.useState("")
  const [presetName, setPresetName] = React.useState("")
  const [saving, setSaving] = React.useState(false)

  const normalizedForPreset = asTestConfig(value)
  const isQuestion = scope === "manual" && value.mode === "question"
  const savedSelection = savedPresets.find((item) => item.name === selectedSavedName)
  const activePreset: SetupPreset =
    scope === "manual"
      ? savedSelection
        ? (`saved:${savedSelection.name}` as const)
        : forceCustom || isQuestion
          ? "custom"
          : MANUAL_PRESETS.find((item) =>
                matchesManualPreset(normalizedForPreset, item.patch)
              )?.key ?? "custom"
      : forceCustom
        ? "custom"
        : testPreset(normalizedForPreset)
  const isCustom = activePreset === "custom"
  const showManualSaveControls =
    scope === "manual" && (isCustom || Boolean(savedSelection))

  const bankSuggestions = React.useMemo(() => uniqueValues(models), [models])
  const audioSuggestions = React.useMemo(
    () => uniqueValues([...models, ...audioModels]),
    [models, audioModels]
  )

  const emitChange = (next: EditableTest, changedField: string) => {
    if (scope === "manual" && changedField !== "preset") {
      setSelectedSavedName("")
      onForceCustomChange(true)
    }
    onChange(next, changedField)
  }

  const handlePresetChange = (nextPreset: string) => {
    if (scope === "manual" && nextPreset.startsWith("saved:")) {
      const name = nextPreset.slice("saved:".length)
      const saved = savedPresets.find((item) => item.name === name)
      if (!saved) return
      setSelectedSavedName(name)
      setPresetName(name)
      onForceCustomChange(false)
      onChange(
        {
          ...saved.test,
          question: saved.test.question
            ? { ...saved.test.question }
            : undefined,
        },
        "preset"
      )
      return
    }

    if (scope === "manual") {
      setSelectedSavedName("")
      if (nextPreset === "custom") {
        setPresetName("")
        onForceCustomChange(true)
        if (isQuestion) {
          onChange({ ...value, mode: "fingerprint_only" }, "preset")
        }
        return
      }
      const builtin = MANUAL_PRESETS.find((item) => item.key === nextPreset)
      if (!builtin) return
      setPresetName("")
      onForceCustomChange(false)
      onChange({ ...value, ...builtin.patch, question: undefined }, "preset")
      return
    }

    if (nextPreset === "custom") {
      onForceCustomChange(true)
      return
    }
    const patch = TEST_PRESETS[nextPreset as Exclude<PresetKey, "custom">]
    if (!patch) return
    onForceCustomChange(false)
    onChange({ ...value, ...patch }, "preset")
  }

  const handleModelChange = (nextModel: string) => {
    const followAudio = !value.audio_model || value.audio_model === value.model
    emitChange(
      {
        ...value,
        model: nextModel,
        audio_model: followAudio ? nextModel : value.audio_model,
      },
      "model"
    )
  }

  async function savePreset() {
    const name = presetName.trim()
    const question = value.mode === "question" ? value.question ?? emptyQuestion : value.question
    if (!name) {
      toast.error(msg.manual.question.nameRequired)
      return
    }
    if (value.mode === "question" && (!question?.prompt.trim() || !question.pattern.trim())) {
      toast.error(msg.manual.question.required)
      return
    }
    setSaving(true)
    try {
      const nextQuestion =
        value.mode === "question" && question
          ? { ...question, name }
          : question
      if (value.mode === "question") {
        await apiCall("validate_question", { question: nextQuestion })
      }
      const nextTest: TestConfig = {
        ...asTestConfig(value),
        ...(nextQuestion ? { question: nextQuestion } : { question: undefined }),
      }
      const existing = savedPresets.find((item) => item.name === name)
      if (
        existing &&
        !(await confirm({
          title: msg.manual.question.save,
          message: fmtMsg(msg.manual.question.overwrite, { name }),
        }))
      ) {
        return
      }
      const next = [
        ...savedPresets.filter((item) => item.name !== name),
        { name, test: nextTest },
      ]
      if (!saveManualPresets(next)) {
        toast.error(msg.manual.question.unavailable)
        return
      }
      setSavedPresets(next)
      setSelectedSavedName(name)
      setPresetName(name)
      onForceCustomChange(false)
      onChange(
        {
          ...value,
          question: nextQuestion,
        },
        "preset"
      )
      toast.success(msg.manual.question.updated)
    } catch (err) {
      if (err instanceof AuthError) handleAuthLost(err.message)
      else toast.error(friendlyError(lang, err))
    } finally {
      setSaving(false)
    }
  }

  async function removePreset() {
    const name = selectedSavedName || presetName.trim()
    if (!name || !savedPresets.some((item) => item.name === name)) return
    if (
      !(await confirm({
        title: msg.manual.question.remove,
        message: fmtMsg(msg.manual.question.removeConfirm, { name }),
        danger: true,
      }))
    ) {
      return
    }
    const next = savedPresets.filter((item) => item.name !== name)
    if (!saveManualPresets(next)) {
      toast.error(msg.manual.question.unavailable)
      return
    }
    setSavedPresets(next)
    setSelectedSavedName("")
    setPresetName("")
    toast.success(msg.manual.question.updated)
  }

  const idPrefix = `${scope}-`
  const modelListId = `dl-models-${scope}`
  const audioListId = `dl-audio-${scope}`
  const showAudioModel = !isQuestion && (isCustom || value.model !== value.audio_model)
  const modes = scope === "manual" ? [...MODES, "question" as const] : MODES

  const cost = testCalls(normalizedForPreset, audioModels)
  const remaining = Math.max(0, budgetLimit - requestsToday)
  const budgetLow = budgetLimit > 0 && remaining < cost.base
  const audioRequired = !isQuestion && value.mode !== "fingerprint_only"
  const audioUnavailable = audioRequired && !audioAllowed(audioModels, value.audio_model)
  const presetItems: SetupPreset[] =
    scope === "manual"
      ? [
          ...MANUAL_PRESETS.map((item) => item.key),
          "custom",
          ...savedPresets.map((item) => `saved:${item.name}` as const),
        ]
      : ["smart", "quick", "full", "custom"]

  return (
    <FieldGroup className="gap-3.5">
      <RadioGroup
        value={activePreset}
        onValueChange={handlePresetChange}
        aria-label={msg.manual.methodTitle}
        className={cn(
          "grid grid-cols-2 gap-2",
          scope === "manual" ? "lg:grid-cols-4" : "lg:grid-cols-4"
        )}
      >
        {presetItems.map((preset) => {
          const itemId = `${idPrefix}preset-${preset}`
          const builtin = MANUAL_PRESETS.find((item) => item.key === preset)
          const saved = typeof preset === "string" && preset.startsWith("saved:")
            ? savedPresets.find((item) => item.name === preset.slice("saved:".length))
            : undefined
          const key = builtin?.key ?? (saved ? "custom" : preset)
          const Icon = builtin?.icon ?? SlidersHorizontalIcon
          const meta =
            scope === "manual"
              ? msg.manual.manualPreset[key as ManualBuiltinPreset]
              : msg.manual.preset[key as PresetKey]
          const title = saved?.name ?? meta.title
          const desc = saved ? msg.manual.savedPresetDesc : meta.desc
          const costText = saved
            ? manualCostLabel(saved.test, audioModels, msg.manual.cost.disabled)
            : meta.cost
          return (
            <TipWrapper key={preset} text={desc}>
              <FieldLabel htmlFor={itemId} className="cursor-pointer">
                <Field orientation="horizontal" className="items-center">
                  <FieldContent className="gap-1">
                    <FieldTitle className="text-[13px] font-semibold">
                      <Icon className="size-3.5 text-muted-foreground" />
                      <span className="truncate">{title}</span>
                    </FieldTitle>
                    <Badge
                      variant="neutral"
                      className="h-4.5 px-1.5 font-mono text-[10.5px]"
                    >
                      {costText}
                    </Badge>
                  </FieldContent>
                  <RadioGroupItem id={itemId} value={preset} />
                </Field>
              </FieldLabel>
            </TipWrapper>
          )
        })}
      </RadioGroup>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field>
          <FieldLabel
            htmlFor={`${idPrefix}model`}
            className="text-xs font-semibold text-muted-foreground"
          >
            <span>{msg.manual.fields.targetModel}</span>
            <HelpTip text={msg.manual.fields.targetModelTip} />
          </FieldLabel>
          <Input
            id={`${idPrefix}model`}
            className="bg-field-bg font-mono"
            list={modelListId}
            value={value.model}
            autoComplete="off"
            onChange={(e) => handleModelChange(e.target.value)}
          />
        </Field>

        {isCustom && (
          <>
            <Field>
              <FieldLabel
                htmlFor={`${idPrefix}mode`}
                className="text-xs font-semibold text-muted-foreground"
              >
                <span>{msg.manual.fields.method}</span>
                <HelpTip text={msg.manual.fields.methodTip} />
              </FieldLabel>
              <Select
                value={value.mode}
                onValueChange={(nextMode) =>
                  emitChange(
                    {
                      ...value,
                      mode: nextMode as TestMode,
                      question:
                        nextMode === "question"
                          ? value.question ?? emptyQuestion
                          : value.question,
                    },
                    "mode"
                  )
                }
              >
                <SelectTrigger id={`${idPrefix}mode`} className="w-full bg-field-bg">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {modes.map((m) => (
                      <SelectItem key={m} value={m}>
                        {msg.manual.modeDetail[m]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            {!isQuestion && (
              <>
                <Field>
                  <FieldLabel
                    htmlFor={`${idPrefix}rounds`}
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    <span>{msg.manual.fields.rounds}</span>
                    <HelpTip text={msg.manual.fields.roundsTip} />
                  </FieldLabel>
                  <Input
                    id={`${idPrefix}rounds`}
                    type="number"
                    className="bg-field-bg font-mono"
                    min={1}
                    max={12}
                    step={1}
                    value={value.rounds}
                    onChange={(e) =>
                      emitChange(
                        {
                          ...value,
                          rounds: e.target.value === "" ? "" : Number(e.target.value),
                        },
                        "rounds"
                      )
                    }
                  />
                </Field>

                <Field>
                  <FieldLabel
                    htmlFor={`${idPrefix}audio_count`}
                    className="text-xs font-semibold text-muted-foreground"
                  >
                    <span>{msg.manual.fields.audioCount}</span>
                    <HelpTip text={msg.manual.fields.audioCountTip} />
                  </FieldLabel>
                  <Input
                    id={`${idPrefix}audio_count`}
                    type="number"
                    className="bg-field-bg font-mono"
                    min={1}
                    max={10}
                    step={1}
                    value={value.audio_count}
                    onChange={(e) =>
                      emitChange(
                        {
                          ...value,
                          audio_count: e.target.value === "" ? "" : Number(e.target.value),
                        },
                        "audio_count"
                      )
                    }
                  />
                </Field>
              </>
            )}
          </>
        )}

        {showAudioModel && (
          <Field>
            <FieldLabel
              htmlFor={`${idPrefix}audio_model`}
              className="text-xs font-semibold text-muted-foreground"
            >
              <span>{msg.manual.fields.audioModel}</span>
              <HelpTip text={msg.manual.fields.audioModelTip} />
            </FieldLabel>
            <Input
              id={`${idPrefix}audio_model`}
              className="bg-field-bg font-mono"
              list={audioListId}
              value={value.audio_model}
              autoComplete="off"
              onChange={(e) =>
                emitChange({ ...value, audio_model: e.target.value }, "audio_model")
              }
            />
          </Field>
        )}
      </div>

      {isQuestion && (
        <QuestionFields
          value={value.question ?? emptyQuestion}
          onChange={(question) => emitChange({ ...value, question }, "question")}
        />
      )}

      {showManualSaveControls && (
        <FieldGroup className="grid items-end gap-2 sm:grid-cols-[1fr_auto_auto]">
          <Field>
            <FieldLabel htmlFor="manual-preset-name">
              {msg.manual.question.name}
            </FieldLabel>
            <Input
              id="manual-preset-name"
              maxLength={48}
              value={presetName}
              placeholder={msg.manual.question.optional}
              onChange={(event) => {
                setPresetName(event.target.value)
                if (selectedSavedName) setSelectedSavedName("")
                onForceCustomChange(true)
              }}
            />
          </Field>
          <Button
            type="button"
            variant="outline"
            disabled={saving || !presetName.trim()}
            onClick={() => void savePreset()}
          >
            <SaveIcon data-icon="inline-start" />
            {msg.manual.question.save}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={saving || !selectedSavedName}
            onClick={() => void removePreset()}
          >
            <Trash2Icon data-icon="inline-start" />
            {msg.manual.question.remove}
          </Button>
        </FieldGroup>
      )}

      {audioUnavailable && (
        <ToneBadge
          text={msg.manual.cost.audioUnavailable}
          tone="danger"
          dot
          help={msg.manual.fields.audioModelTip}
        />
      )}

      <div className="flex flex-wrap items-center gap-1.5" aria-live="polite">
        {!cost.max ? (
          <ToneBadge text={msg.manual.cost.disabled} tone="warning" dot />
        ) : (
          <>
            <ToneBadge
              text={fmtMsg(msg.manual.cost.reserveChip, {
                base: cost.base,
                max: cost.max,
              })}
              tone="neutral"
              help={fmtMsg(msg.manual.cost.hoverDetail, {
                base: cost.base,
                max: cost.max,
              })}
            />
            {cost.audio > 0 && (
              <Badge variant="violet" className="font-mono text-[11px]">
                {fmtMsg(msg.manual.cost.audioChip, { n: cost.audio })}
              </Badge>
            )}
            {cost.rounds > 0 && (
              <Badge variant="info" className="font-mono text-[11px]">
                {fmtMsg(msg.manual.cost.fpChip, { r: cost.rounds })}
              </Badge>
            )}
            {value.mode === "adaptive" && cost.audio > 0 && cost.rounds > 0 && (
              <Badge variant="neutral" className="text-[11px]">
                {msg.manual.cost.adaptiveChip}
              </Badge>
            )}
            {cost.rounds > 0 && (
              <Badge variant="neutral" className="font-mono text-[11px]">
                {msg.manual.cost.replaceChip}
              </Badge>
            )}
            {budgetLow && (
              <ToneBadge
                text={fmtMsg(msg.manual.cost.budgetLow, { left: remaining })}
                tone="warning"
                dot
                help={msg.tips.budgetReset}
              />
            )}
          </>
        )}
      </div>

      <datalist id={modelListId}>
        {bankSuggestions.map((item) => (
          <option key={item} value={item} />
        ))}
      </datalist>
      <datalist id={audioListId}>
        {audioSuggestions.map((item) => (
          <option key={item} value={item} />
        ))}
      </datalist>
    </FieldGroup>
  )
}
