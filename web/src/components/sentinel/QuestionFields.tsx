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
import type { Question } from "@/types/api"

const methods = ["contains", "exact", "regex"] as const
export const emptyQuestion: Question = {
  name: "",
  prompt: "",
  match: "contains",
  pattern: "",
  ignore_case: false,
}

export function QuestionFields({
  value,
  onChange,
}: {
  value: Question
  onChange: (question: Question) => void
}) {
  const { msg } = useSentinel()
  const t = msg.manual.question
  const patch = (fields: Partial<Question>) => onChange({ ...value, ...fields })

  return (
    <FieldGroup className="gap-3">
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
