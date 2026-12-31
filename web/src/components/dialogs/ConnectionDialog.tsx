import * as React from "react"
import { LogInIcon } from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { ToneBadge } from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import { endpointLabel } from "@/lib/api"
import { envHint, fmtMsg } from "@/lib/i18n"

function ConnectionDialogBody() {
  const {
    lang,
    msg,
    setConnDialogOpen,
    keySource,
    connected,
    connecting,
    needsAuth,
    transport,
    version,
    models,
    canPatch,
    loginWithKey,
  } = useSentinel()

  const [keyValue, setKeyValue] = React.useState("")
  const [error, setError] = React.useState("")

  const connStatus = connecting
    ? ({ text: msg.app.conn.connecting, tone: "info" } as const)
    : connected
      ? ({ text: msg.app.conn.connected, tone: "success" } as const)
      : needsAuth
        ? ({ text: msg.app.conn.keyRequired, tone: "warning" } as const)
        : ({ text: msg.app.conn.disconnected, tone: "danger" } as const)

  const keyPlaceholder =
    keySource === "panel"
      ? msg.app.conn.keyPlaceholderPanel
      : msg.app.conn.keyPlaceholderManual

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    const trimmed = keyValue.trim()
    if (!trimmed) {
      setError(msg.app.conn.enterNewKey)
      return
    }
    setError("")
    const ok = await loginWithKey(trimmed)
    if (!ok) {
      setError(msg.app.conn.invalidOrFailed)
    }
  }

  return (
    <>
      <dl className="grid gap-2.5 text-xs">
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-[96px_1fr] sm:items-baseline">
          <dt className="text-muted-foreground">{msg.app.conn.endpoint}</dt>
          <dd className="font-mono break-all">
            {endpointLabel()}
            {transport.mode === "v8" ? ` · gen ${transport.generation}` : ""}
          </dd>
        </div>
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-[96px_1fr] sm:items-center">
          <dt className="text-muted-foreground">{msg.app.conn.status}</dt>
          <dd>
            <ToneBadge text={connStatus.text} tone={connStatus.tone} dot />
          </dd>
        </div>
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-[96px_1fr] sm:items-center">
          <dt className="text-muted-foreground">{msg.app.conn.bank}</dt>
          <dd className="flex flex-wrap items-center gap-1.5">
            {version && (
              <Badge variant="neutral" className="font-mono">
                {version}
              </Badge>
            )}
            <Badge variant="neutral" className="font-mono">
              {fmtMsg(msg.app.conn.modelsCount, { count: models.length })}
            </Badge>
          </dd>
        </div>
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-[96px_1fr] sm:items-center">
          <dt className="text-muted-foreground">{msg.app.conn.manualDisable}</dt>
          <dd>
            {canPatch ? (
              <ToneBadge text={msg.app.conn.available} tone="success" dot />
            ) : (
              <ToneBadge
                text={msg.app.conn.notConfigured}
                tone="neutral"
                dot
                help={envHint(lang)}
              />
            )}
          </dd>
        </div>
      </dl>

      <Separator />

      <form
        onSubmit={(ev) => void handleSubmit(ev)}
        className="flex flex-col gap-3"
        noValidate
      >
        <FieldGroup>
          <Field data-invalid={Boolean(error) || undefined}>
            <FieldLabel htmlFor="connKey">{msg.app.conn.keyLabel}</FieldLabel>
            <Input
              id="connKey"
              type="password"
              autoComplete="off"
              placeholder={keyPlaceholder}
              value={keyValue}
              aria-invalid={Boolean(error) || undefined}
              onChange={(e) => setKeyValue(e.target.value)}
            />
          </Field>
        </FieldGroup>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => setConnDialogOpen(false)}
          >
            {msg.app.actions.cancel}
          </Button>
          <Button type="submit" disabled={connecting}>
            {connecting ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <LogInIcon data-icon="inline-start" />
            )}
            {msg.app.conn.reconnect}
          </Button>
        </DialogFooter>
      </form>
    </>
  )
}

export function ConnectionDialog() {
  const { msg, connDialogOpen, setConnDialogOpen } = useSentinel()

  return (
    <Dialog open={connDialogOpen} onOpenChange={setConnDialogOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{msg.app.conn.title}</DialogTitle>
          <DialogDescription className="sr-only">
            {msg.app.conn.desc}
          </DialogDescription>
        </DialogHeader>
        {connDialogOpen && <ConnectionDialogBody />}
      </DialogContent>
    </Dialog>
  )
}
