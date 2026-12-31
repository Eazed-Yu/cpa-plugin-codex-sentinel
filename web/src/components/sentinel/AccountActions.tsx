import { BanIcon } from "lucide-react"

import { HelpTip } from "@/components/sentinel/HelpTip"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useSentinel } from "@/context/sentinel-context"
import { fmtMsg } from "@/lib/i18n"

export function AccountName({ id, name }: { id: string; name?: string }) {
  const { msg, acctById, openAccountDrawer } = useSentinel()
  const account = acctById(id)
  const label = name || account?.name || id || "—"
  if (!account) return <span>{label}</span>
  return (
    <Button
      type="button"
      size="sm"
      variant="link"
      className="max-w-full min-w-0"
      title={msg.accounts.drawer.title}
      onClick={() => openAccountDrawer(id)}
    >
      <span className="truncate">{label}</span>
    </Button>
  )
}

export function DisableButton({ id }: { id: string }) {
  const { msg, canPatch, busy, acctById, disableAccounts } = useSentinel()
  const account = acctById(id)
  if (!account) return null
  if (account.disabled)
    return <Badge variant="neutral">{msg.labels.flags.disabled}</Badge>
  return (
    <span className="inline-flex items-center gap-1">
      <Button
        type="button"
        size="xs"
        variant="destructive"
        aria-label={fmtMsg(msg.accounts.disableName, {
          name: account.name || id,
        })}
        disabled={!canPatch || Boolean(busy.disable)}
        onClick={() => void disableAccounts([id])}
      >
        <BanIcon data-icon="inline-start" />
        {msg.accounts.disable}
      </Button>
      {!canPatch && <HelpTip text={msg.tips.envRequired} />}
    </span>
  )
}
