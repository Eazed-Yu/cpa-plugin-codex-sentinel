import * as React from "react"
import { LogInIcon } from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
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
import { envHint } from "@/lib/i18n"

function ConnectionDialogBody() {
  const {
    lang,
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
    t,
  } = useSentinel()

  const [keyValue, setKeyValue] = React.useState("")
  const [error, setError] = React.useState("")

  const connText = connecting
    ? t("正在连接…", "Connecting…")
    : connected
      ? t("已连接", "Connected")
      : needsAuth
        ? t("需要管理密钥", "Key required")
        : t("未连接", "Not connected")

  const keyPlaceholder =
    keySource === "panel"
      ? t("已从 CPAMC 读取密钥；输入新密钥可覆盖", "Using the CPAMC key; enter a new key to override")
      : t("输入管理密钥", "Enter the management key")

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    const trimmed = keyValue.trim()
    if (!trimmed) {
      setError(t("请输入新的管理密钥。", "Enter the new management key."))
      return
    }
    setError("")
    const ok = await loginWithKey(trimmed)
    if (!ok) {
      setError(t("管理密钥无效或连接失败。", "The management key is invalid or connection failed."))
    }
  }

  return (
    <>
      <dl className="grid gap-2.5 text-xs">
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-[96px_1fr] sm:items-baseline">
          <dt className="text-muted-foreground">{t("接口", "Endpoint")}</dt>
          <dd className="font-mono break-all">
            {endpointLabel()}
            {transport.mode === "v8" ? ` · generation ${transport.generation}` : ""}
          </dd>
        </div>
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-[96px_1fr] sm:items-baseline">
          <dt className="text-muted-foreground">{t("状态", "Status")}</dt>
          <dd>{connText}</dd>
        </div>
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-[96px_1fr] sm:items-baseline">
          <dt className="text-muted-foreground">{t("参考库", "Reference bank")}</dt>
          <dd>
            {version ? `v${version} · ` : ""}
            {models.length} {t("个模型", "models")}
          </dd>
        </div>
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-[96px_1fr] sm:items-center">
          <dt className="text-muted-foreground">{t("自动处理", "Automatic handling")}</dt>
          <dd>
            {canPatch ? (
              <ToneBadge text={t("可用", "Available")} tone="success" />
            ) : (
              <ToneBadge
                text={t("未配置", "Not configured")}
                tone="neutral"
                help={envHint(lang)}
              />
            )}
          </dd>
        </div>
      </dl>

      <Separator />

      <form onSubmit={(ev) => void handleSubmit(ev)} className="flex flex-col gap-3" noValidate>
        <FieldGroup>
          <Field data-invalid={Boolean(error) || undefined}>
            <FieldLabel htmlFor="connKey">
              {t("CPA 管理密钥", "CPA management key")}
            </FieldLabel>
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
            {t("取消", "Cancel")}
          </Button>
          <Button type="submit" disabled={connecting}>
            {connecting ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <LogInIcon data-icon="inline-start" />
            )}
            {t("重新连接", "Reconnect")}
          </Button>
        </DialogFooter>
      </form>
    </>
  )
}

export function ConnectionDialog() {
  const { connDialogOpen, setConnDialogOpen, t } = useSentinel()

  return (
    <Dialog open={connDialogOpen} onOpenChange={setConnDialogOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("连接设置", "Connection")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("查看 CPA 接口状态并重新连接", "View CPA endpoint status and reconnect")}
          </DialogDescription>
        </DialogHeader>
        {connDialogOpen && <ConnectionDialogBody />}
      </DialogContent>
    </Dialog>
  )
}
