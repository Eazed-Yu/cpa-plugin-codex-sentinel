import * as React from "react"
import { SearchIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { ToneBadge } from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import { accountNameText, matchesAccountQuery, uniqueValues } from "@/lib/format"

interface AccountPickerProps {
  id: string
  label: string
  selected: string[]
  onChange: (next: string[]) => void
}

export function AccountPicker({ id, label, selected, onChange }: AccountPickerProps) {
  const { msg, accounts } = useSentinel()
  const [query, setQuery] = React.useState("")

  const selectedSet = React.useMemo(() => new Set(selected), [selected])
  const filtered = React.useMemo(
    () => accounts.filter((a) => matchesAccountQuery(a, query)),
    [accounts, query]
  )

  const toggle = (accountId: string, checked: boolean) => {
    const next = new Set(selectedSet)
    if (checked) next.add(accountId)
    else next.delete(accountId)
    onChange(uniqueValues(Array.from(next)))
  }

  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-surface-subtle p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold">{label}</span>
          <Badge variant={selected.length > 0 ? "info" : "neutral"} className="h-4.5 px-1.5 font-mono text-[10.5px]">
            {selected.length}
          </Badge>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={selected.length === 0}
          onClick={() => onChange([])}
        >
          {msg.app.actions.clear}
        </Button>
      </div>

      <InputGroup className="bg-field-bg">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          type="search"
          value={query}
          placeholder={msg.manual.searchPlaceholder}
          aria-label={msg.manual.searchPlaceholder}
          onChange={(e) => setQuery(e.target.value)}
        />
      </InputGroup>

      <ScrollArea className="h-40 rounded-lg border border-border bg-card">
        <div className="flex flex-col p-1">
          {!accounts.length ? (
            <div className="py-6 text-center text-xs text-muted-foreground">
              {msg.accounts.emptyTitle}
            </div>
          ) : !filtered.length ? (
            <div className="py-6 text-center text-xs text-muted-foreground">
              {msg.accounts.noMatch}
            </div>
          ) : (
            filtered.map((account) => {
              const checked = selectedSet.has(account.id)
              return (
                <label
                  key={account.id}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-muted"
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(v) => toggle(account.id, v === true)}
                  />
                  <span className="min-w-0 flex-1 truncate font-medium" title={account.id}>
                    {accountNameText(account)}
                  </span>
                  {account.subscription && (
                    <ToneBadge
                      text={account.subscription}
                      tone="neutral"
                      className="h-4 px-1.5 text-[10px]"
                    />
                  )}
                  {account.disabled && (
                    <ToneBadge
                      text={`${msg.labels.flags.disabledShort} · ${account.observing ? msg.isolation.observing : msg.isolation.resting}`}
                      tone="warning"
                      className="h-4 px-1.5 text-[10px]"
                    />
                  )}
                </label>
              )
            })
          )}
        </div>
      </ScrollArea>
    </div>
  )
}
