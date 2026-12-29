import * as React from "react"
import { AlertCircleIcon, LogInIcon, ShieldCheckIcon } from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { useSentinel } from "@/context/sentinel-context"

export function LoginView() {
  const { msg, connecting, loginError, authError, loginWithKey } = useSentinel()
  const [keyValue, setKeyValue] = React.useState("")
  const [localError, setLocalError] = React.useState("")

  if (connecting) {
    return (
      <div className="flex justify-center py-10">
        <Card className="w-full max-w-md">
          <CardContent className="flex items-center gap-3 py-2 text-xs text-muted-foreground">
            <Spinner />
            <p>{msg.app.login.connecting}</p>
          </CardContent>
        </Card>
      </div>
    )
  }

  const message = localError || loginError || authError

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    const trimmed = keyValue.trim()
    if (!trimmed) {
      setLocalError(msg.app.login.emptyKey)
      return
    }
    setLocalError("")
    await loginWithKey(trimmed)
  }

  return (
    <div className="flex justify-center py-8">
      <Card className="w-full max-w-md">
        <CardHeader className="gap-2">
          <div className="grid size-10 place-items-center rounded-xl border border-info-border bg-info-soft text-info-foreground">
            <ShieldCheckIcon className="size-5" />
          </div>
          <CardTitle className="text-lg font-bold tracking-tight">
            {msg.app.login.title}
          </CardTitle>
          <CardDescription>{msg.app.login.lead}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {message && (
            <Alert variant="destructive">
              <AlertCircleIcon />
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}

          <form
            onSubmit={(ev) => void handleSubmit(ev)}
            className="flex flex-col gap-3"
            noValidate
          >
            <FieldGroup>
              <Field data-invalid={Boolean(message) || undefined}>
                <FieldLabel htmlFor="loginKey">
                  {msg.app.login.keyLabel}
                </FieldLabel>
                <Input
                  id="loginKey"
                  type="password"
                  autoComplete="off"
                  autoFocus
                  placeholder={msg.app.login.keyPlaceholder}
                  value={keyValue}
                  aria-invalid={Boolean(message) || undefined}
                  onChange={(e) => setKeyValue(e.target.value)}
                />
              </Field>
            </FieldGroup>

            <Button type="submit" className="w-full">
              <LogInIcon data-icon="inline-start" />
              {msg.app.login.submit}
            </Button>
          </form>

          <p className="text-xs text-muted-foreground">{msg.app.login.hint}</p>
        </CardContent>
      </Card>
    </div>
  )
}
