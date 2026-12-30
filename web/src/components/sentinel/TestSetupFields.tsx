import * as React from "react"
import {
  LayersIcon,
  RegexIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  ZapIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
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
import { testCalls, testPreset, uniqueValues } from "@/lib/format"
import { cn } from "@/lib/utils"
import { MODES, PRESET_ORDER, TEST_PRESETS, fmtMsg } from "@/lib/i18n"
import type { PresetKey, TestConfig, TestMode } from "@/types/api"

export interface EditableTest {
  question?: TestConfig["question"]
  mode: TestMode
  audio_model: string
  model: string
  audio_count: number | ""
  rounds: number | ""
}

type SetupPreset = PresetKey | "question"
const PRESET_ICONS: Record<SetupPreset, React.ComponentType<{ className?: string }>> = {
  question: RegexIcon,
  smart: SparklesIcon,
  quick: ZapIcon,
  full: LayersIcon,
  custom: SlidersHorizontalIcon,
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
  const { msg, models, requestsToday } = useSentinel()

  const normalizedForPreset: TestConfig = {
    mode: value.mode,
    audio_model: value.audio_model,
    model: value.model,
    audio_count: value.audio_count === "" ? 1 : Number(value.audio_count),
    rounds: value.rounds === "" ? 1 : Number(value.rounds),
  }

  const presets: SetupPreset[] = scope === "manual" ? [...PRESET_ORDER, "question"] : PRESET_ORDER
  const isQuestion = scope === "manual" && value.mode === "question"
  const activePreset = isQuestion ? "question" : forceCustom ? "custom" : testPreset(normalizedForPreset)
  const isCustom = activePreset === "custom"

  const bankSuggestions = React.useMemo(() => uniqueValues(models), [models])
  const audioSuggestions = React.useMemo(
    () => uniqueValues([...models, ...audioModels]),
    [models, audioModels]
  )

  const handlePresetChange = (nextPreset: string) => {
    if (nextPreset === "question" && scope === "manual") {
      onForceCustomChange(false)
      onChange({ ...value, mode: "question", question: value.question ?? emptyQuestion }, "preset")
      return
    }
    if (nextPreset === "custom") {
      onForceCustomChange(true)
      if (isQuestion) onChange({ ...value, mode: "fingerprint_only" }, "preset")
      return
    }
    const patch = TEST_PRESETS[nextPreset as Exclude<PresetKey, "custom">]
    if (!patch) return
    onForceCustomChange(false)
    onChange({ ...value, ...patch }, "preset")
  }

  const handleModelChange = (nextModel: string) => {
    const followAudio = value.audio_model === value.model
    onChange(
      {
        ...value,
        model: nextModel,
        audio_model: followAudio ? nextModel : value.audio_model,
      },
      "model"
    )
  }

  const idPrefix = `${scope}-`
  const modelListId = `dl-models-${scope}`
  const audioListId = `dl-audio-${scope}`
  const showAudioModel = !isQuestion && (isCustom || value.model !== value.audio_model)

  const cost = testCalls(normalizedForPreset, audioModels)
  const remaining = Math.max(0, budgetLimit - requestsToday)
  const budgetLow = budgetLimit > 0 && remaining < cost.base

  return (
    <FieldGroup className="gap-3.5">
      <RadioGroup
        value={activePreset}
        onValueChange={handlePresetChange}
        aria-label={msg.manual.methodTitle}
        className={cn("grid grid-cols-2 gap-2", scope === "manual" ? "lg:grid-cols-5" : "lg:grid-cols-4")}
      >
        {presets.map((preset) => {
          const Icon = PRESET_ICONS[preset]
          const meta = msg.manual.preset[preset]
          const itemId = `${idPrefix}preset-${preset}`
          return (
            <TipWrapper key={preset} text={meta.desc}>
              <FieldLabel htmlFor={itemId} className="cursor-pointer">
                <Field orientation="horizontal" className="items-center">
                  <FieldContent className="gap-1">
                    <FieldTitle className="text-[13px] font-semibold">
                      <Icon className="size-3.5 text-muted-foreground" />
                      <span>{meta.title}</span>
                    </FieldTitle>
                    <Badge variant="neutral" className="h-4.5 px-1.5 font-mono text-[10.5px]">
                      {meta.cost}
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
                onValueChange={(nextMode) => {
                  onForceCustomChange(true)
                  onChange({ ...value, mode: nextMode as TestMode }, "mode")
                }}
              >
                <SelectTrigger id={`${idPrefix}mode`} className="w-full bg-field-bg">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {MODES.map((m) => (
                      <SelectItem key={m} value={m}>
                        {msg.manual.modeDetail[m]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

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
                onChange={(e) => {
                  onForceCustomChange(true)
                  onChange(
                    {
                      ...value,
                      rounds: e.target.value === "" ? "" : Number(e.target.value),
                    },
                    "rounds"
                  )
                }}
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
                onChange={(e) => {
                  onForceCustomChange(true)
                  onChange(
                    {
                      ...value,
                      audio_count: e.target.value === "" ? "" : Number(e.target.value),
                    },
                    "audio_count"
                  )
                }}
              />
            </Field>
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
                onChange({ ...value, audio_model: e.target.value }, "audio_model")
              }
            />
          </Field>
        )}
      </div>

      {isQuestion && (
        <QuestionFields
          value={value.question ?? emptyQuestion}
          onChange={(question) => onChange({ ...value, question }, "question")}
        />
      )}

      {/* Visual cost & quota tag strip (replaces verbose prose) */}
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
