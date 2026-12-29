import * as React from "react"

import {
  Field,
  FieldContent,
  FieldDescription,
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
import { HelpTip } from "@/components/sentinel/HelpTip"
import { useSentinel } from "@/context/sentinel-context"
import { testNote, testPreset, uniqueValues } from "@/lib/format"
import { MODES, MODE_TEXT, PRESET_ORDER, PRESET_TEXT, TEST_PRESETS } from "@/lib/i18n"
import type { PresetKey, TestConfig, TestMode } from "@/types/api"

export interface EditableTest {
  mode: TestMode
  audio_model: string
  model: string
  audio_count: number | ""
  rounds: number | ""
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
  const { lang, models, requestsToday, t } = useSentinel()

  const normalizedForPreset: TestConfig = {
    mode: value.mode,
    audio_model: value.audio_model,
    model: value.model,
    audio_count: value.audio_count === "" ? 1 : Number(value.audio_count),
    rounds: value.rounds === "" ? 1 : Number(value.rounds),
  }

  const activePreset: PresetKey = forceCustom ? "custom" : testPreset(normalizedForPreset)
  const isCustom = activePreset === "custom"

  const bankSuggestions = React.useMemo(() => uniqueValues(models), [models])
  const audioSuggestions = React.useMemo(
    () => uniqueValues([...models, ...audioModels]),
    [models, audioModels]
  )

  const handlePresetChange = (nextPreset: string) => {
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
  const showAudioModel = isCustom || value.model !== value.audio_model

  return (
    <FieldGroup className="gap-4">
      <RadioGroup
        value={activePreset}
        onValueChange={handlePresetChange}
        aria-label={t("检测方式", "Method")}
        className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4"
      >
        {PRESET_ORDER.map((preset) => {
          const [zhTitle, enTitle, zhDesc, enDesc] = PRESET_TEXT[preset]
          const itemId = `${idPrefix}preset-${preset}`
          return (
            <FieldLabel key={preset} htmlFor={itemId} className="cursor-pointer">
              <Field orientation="horizontal" className="items-start">
                <FieldContent>
                  <FieldTitle className="text-[13px] font-semibold">
                    {t(zhTitle, enTitle)}
                  </FieldTitle>
                  <FieldDescription className="text-xs">
                    {t(zhDesc, enDesc)}
                  </FieldDescription>
                </FieldContent>
                <RadioGroupItem id={itemId} value={preset} />
              </Field>
            </FieldLabel>
          )
        })}
      </RadioGroup>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field>
          <FieldLabel htmlFor={`${idPrefix}model`} className="text-xs font-semibold text-muted-foreground">
            <span>{t("目标模型", "Target model")}</span>
            <HelpTip
              text={t(
                "检查账号实际给的是不是这个模型。名称要和 CPA 里的一致。",
                "Checks whether the account really serves this model. Use the name shown in CPA."
              )}
            />
          </FieldLabel>
          <Input
            id={`${idPrefix}model`}
            className="font-mono"
            list={modelListId}
            value={value.model}
            autoComplete="off"
            onChange={(e) => handleModelChange(e.target.value)}
          />
        </Field>

        {isCustom && (
          <>
            <Field>
              <FieldLabel htmlFor={`${idPrefix}mode`} className="text-xs font-semibold text-muted-foreground">
                <span>{t("方式", "Method")}</span>
                <HelpTip
                  text={t(
                    "音频：让模型听提示音，调用少。指纹：对比回答数字的习惯，更准但调用多。",
                    "Audio: the model listens to beeps, few calls. Fingerprint: compares how it answers with numbers, more accurate but more calls."
                  )}
                />
              </FieldLabel>
              <Select
                value={value.mode}
                onValueChange={(nextMode) => {
                  onForceCustomChange(true)
                  onChange({ ...value, mode: nextMode as TestMode }, "mode")
                }}
              >
                <SelectTrigger id={`${idPrefix}mode`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {MODES.map((m) => (
                      <SelectItem key={m} value={m}>
                        {t(MODE_TEXT[m][0], MODE_TEXT[m][1])}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor={`${idPrefix}rounds`} className="text-xs font-semibold text-muted-foreground">
                <span>{t("指纹轮数", "Fingerprint rounds")}</span>
                <HelpTip text={t("1–12 轮，每轮调用 3 次。", "1–12 rounds, 3 calls each.")} />
              </FieldLabel>
              <Input
                id={`${idPrefix}rounds`}
                type="number"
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
              <FieldLabel htmlFor={`${idPrefix}audio_count`} className="text-xs font-semibold text-muted-foreground">
                <span>{t("音频次数", "Audio samples")}</span>
                <HelpTip text={t("1–10 次。", "1–10.")} />
              </FieldLabel>
              <Input
                id={`${idPrefix}audio_count`}
                type="number"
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
            <FieldLabel htmlFor={`${idPrefix}audio_model`} className="text-xs font-semibold text-muted-foreground">
              <span>{t("音频用的模型", "Audio model")}</span>
              <HelpTip
                text={t(
                  "一般和目标模型相同。",
                  "Usually the same as the target model."
                )}
              />
            </FieldLabel>
            <Input
              id={`${idPrefix}audio_model`}
              className="font-mono"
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

      <p className="text-xs text-muted-foreground" aria-live="polite">
        {testNote(lang, normalizedForPreset, audioModels, budgetLimit, requestsToday)}
      </p>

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
