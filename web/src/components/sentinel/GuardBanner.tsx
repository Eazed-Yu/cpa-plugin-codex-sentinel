import { PauseIcon } from "lucide-react"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useSentinel } from "@/context/sentinel-context"

export function GuardBanner() {
  const { guard, busy, resumeGuard, msg } = useSentinel()
  if (!guard) return null

  const reason =
    guard === "bank_changed" ? msg.app.guard.bankChanged : msg.app.guard.massAnomaly

  return (
    <Alert variant="warning" className="items-center">
      <PauseIcon />
      <AlertTitle>{msg.app.guard.pausedTitle}</AlertTitle>
      <AlertDescription className="text-xs text-warning-foreground/90">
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
          {msg.app.guard.resume}
        </Button>
      </AlertAction>
    </Alert>
  )
}
