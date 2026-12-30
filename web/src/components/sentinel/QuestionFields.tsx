import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useSentinel } from "@/context/sentinel-context"
import { AuthError } from "@/lib/api"
import { fmtMsg, friendlyError } from "@/lib/i18n"
import type { Question } from "@/types/api"

const storageKey = "cpa-codex-sentinel:questions:v1"
const methods = ["contains", "exact", "regex"] as const
export const emptyQuestion: Question = {
  name: "",
  prompt: "",
  match: "contains",
  pattern: "",
  ignore_case: false,
}

function readPresets(): Question[] {
  try {
    const items: Question[] = JSON.parse(
      localStorage.getItem(storageKey) || "[]"
    )
    if (Array.isArray(items))
      return items.filter(
        (item) =>
          item &&
          typeof item.name === "string" &&
          item.name.trim() &&
          typeof item.prompt === "string" &&
          typeof item.pattern === "string" &&
          methods.includes(item.match) &&
          typeof item.ignore_case === "boolean"
      )
  } catch {
    // Storage may be unavailable in an embedded panel. One-off runs still work.
  }
  return []
}

export function QuestionFields({
  value,
  onChange,
}: {
  value: Question
  onChange: (question: Question) => void
}) {
  const { msg, lang, apiCall, handleAuthLost, confirm } = useSentinel()
  const t = msg.manual.question
  const [presets, setPresets] = React.useState(readPresets)
  const [saving, setSaving] = React.useState(false)
  const name = value.name.trim()
  const saved = presets.find((item) => item.name === name)
  const patch = (fields: Partial<Question>) => onChange({ ...value, ...fields })

  function persist(next: Question[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setPresets(next)
      toast.success(t.updated)
    } catch {
      toast.error(t.unavailable)
    }
  }

  async function save() {
    if (!name || !value.prompt.trim() || !value.pattern.trim()) {
      toast.error(t.required)
      return
    }
    setSaving(true)
    try {
      await apiCall("validate_question", { question: value })
      if (
        saved &&
        !(await confirm({
          title: t.save,
          message: fmtMsg(t.overwrite, { name }),
        }))
      )
        return
      persist([
        ...presets.filter((item) => item.name !== name),
        { ...value, name },
      ])
    } catch (err) {
      if (err instanceof AuthError) handleAuthLost(err.message)
      else toast.error(friendlyError(lang, err))
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (
      await confirm({
        title: t.remove,
        message: fmtMsg(t.removeConfirm, { name }),
        danger: true,
      })
    ) {
      persist(presets.filter((item) => item.name !== name))
    }
  }

  return (
    <FieldGroup className="gap-3">
      <FieldGroup className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <Field>
          <FieldLabel htmlFor="question-presets">{t.presets}</FieldLabel>
          <Select
            value=""
            onValueChange={(key) =>
              onChange(
                presets.find((p) => `preset:${p.name}` === key) ?? emptyQuestion
              )
            }
          >
            <SelectTrigger id="question-presets" className="w-full">
              <SelectValue placeholder={t.load} />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="__new_question__">{t.new}</SelectItem>
                {presets.map((item) => (
                  <SelectItem key={item.name} value={`preset:${item.name}`}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="question-name">{t.name}</FieldLabel>
          <Input
            id="question-name"
            value={value.name}
            placeholder={t.optional}
            maxLength={48}
            onChange={(event) => patch({ name: event.target.value })}
          />
        </Field>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={saving || !name}
            onClick={() => void save()}
          >
            {t.save}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={saving || !saved}
            onClick={() => void remove()}
          >
            {t.remove}
          </Button>
        </div>
      </FieldGroup>
      <Field>
        <FieldLabel htmlFor="question-prompt">{t.prompt}</FieldLabel>
        <Textarea
          id="question-prompt"
          maxLength={2000}
          value={value.prompt}
          placeholder={t.example}
          onChange={(event) => patch({ prompt: event.target.value })}
        />
      </Field>
      <FieldGroup className="grid items-end gap-2 sm:grid-cols-[auto_1fr_auto]">
        <Field>
          <FieldLabel htmlFor="question-method">{t.method}</FieldLabel>
          <Select
            value={value.match}
            onValueChange={(match) =>
              patch({ match: match as Question["match"] })
            }
          >
            <SelectTrigger id="question-method" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {methods.map((key) => (
                  <SelectItem key={key} value={key}>
                    {t[key]}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="question-pattern">
            {value.match === "regex" ? t.regex : t.text}
          </FieldLabel>
          <Input
            id="question-pattern"
            maxLength={256}
            value={value.pattern}
            spellCheck={false}
            className="font-mono"
            placeholder={value.match === "regex" ? "^OK[.!]?$" : "OK"}
            onChange={(event) => patch({ pattern: event.target.value })}
          />
        </Field>
        <Field orientation="horizontal" className="h-9">
          <Switch
            id="question-case"
            checked={value.ignore_case}
            onCheckedChange={(ignore_case) => patch({ ignore_case })}
          />
          <FieldLabel htmlFor="question-case">{t.ignoreCase}</FieldLabel>
        </Field>
      </FieldGroup>
      <FieldDescription>
        {value.match === "regex" && t.syntax} {t.note}
      </FieldDescription>
    </FieldGroup>
  )
}
