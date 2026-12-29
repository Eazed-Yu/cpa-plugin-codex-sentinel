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
  const { connecting, loginError, authError, loginWithKey, t } = useSentinel()
  const [keyValue, setKeyValue] = React.useState("")
  const [localError, setLocalError] = React.useState("")

  if (connecting) {
    return (
      <div className="flex justify-center py-8">
        <Card className="w-full max-w-md">
          <CardContent className="flex items-center gap-3 py-2 text-xs text-muted-foreground">
            <Spinner />
            <p>{t("正在连接 CPA 管理接口…", "Connecting to the CPA management API…")}</p>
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
      setLocalError(t("请输入管理密钥。", "Enter the management key."))
      return
    }
    setLocalError("")
    await loginWithKey(trimmed)
  }

  return (
    <div className="flex justify-center py-7">
      <Card className="w-full max-w-lg">
        <CardHeader className="gap-2">
          <div className="grid size-11 place-items-center rounded-xl bg-info-soft text-info-foreground">
            <ShieldCheckIcon className="size-6" />
          </div>
          <CardTitle className="text-xl font-bold">
            {t("连接 CPA", "Connect to CPA")}
          </CardTitle>
          <CardDescription>
            {t(
              "在 CPAMC 登录时勾选“记住密码”可自动连接。",
              "Sign in to CPAMC with “Remember password” to connect automatically."
            )}
          </CardDescription>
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
                  {t("CPA 管理密钥", "CPA management key")}
                </FieldLabel>
                <Input
                  id="loginKey"
                  type="password"
                  autoComplete="off"
                  autoFocus
                  placeholder={t("输入管理密钥", "Enter the management key")}
                  value={keyValue}
                  aria-invalid={Boolean(message) || undefined}
                  onChange={(e) => setKeyValue(e.target.value)}
                />
              </Field>
            </FieldGroup>

            <Button type="submit" className="w-full">
              <LogInIcon data-icon="inline-start" />
              {t("连接", "Connect")}
            </Button>
          </form>

          <p className="text-xs text-muted-foreground">
            {t(
              "密钥只在当前页面使用，不会保存。",
              "The key is used on this page only and never saved."
            )}
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
