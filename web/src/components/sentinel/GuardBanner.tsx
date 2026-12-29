import { PauseIcon } from "lucide-react"

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useSentinel } from "@/context/sentinel-context"

export function GuardBanner() {
  const { guard, busy, resumeGuard, t } = useSentinel()
  if (!guard) return null

  const reason =
    guard === "bank_changed"
      ? t(
          "参考库有更新，确认近期结果正常后再恢复。",
          "The reference bank changed. Resume once recent results look right."
        )
      : t(
          "多个账号同时异常，可能是上游问题。",
          "Several accounts became abnormal at once, possibly an upstream issue."
        )

  return (
    <Alert variant="warning" className="items-center">
      <PauseIcon />
      <AlertDescription className="text-warning-foreground">
        {t("自动处理已暂停。", "Automatic handling is paused. ")}
        {reason}
      </AlertDescription>
      <AlertAction>
        <Button
          size="sm"
          variant="outline"
          disabled={Boolean(busy.resume)}
          onClick={() => void resumeGuard()}
        >
          {busy.resume && <Spinner data-icon="inline-start" />}
          {t("恢复", "Resume")}
        </Button>
      </AlertAction>
    </Alert>
  )
}
