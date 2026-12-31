import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useSentinel } from "@/context/sentinel-context"

export function ConfirmDialog() {
  const { msg, confirmState, resolveConfirm } = useSentinel()
  const opts = confirmState.options

  return (
    <AlertDialog
      open={confirmState.open}
      onOpenChange={(open) => {
        if (!open) resolveConfirm(false)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {opts?.title || msg.confirm.defaultTitle}
          </AlertDialogTitle>
          <AlertDialogDescription className="max-h-[55dvh] overflow-y-auto whitespace-pre-line wrap-anywhere">
            {opts?.message || ""}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => resolveConfirm(false)}>
            {opts?.cancelLabel || msg.app.actions.cancel}
          </AlertDialogCancel>
          <AlertDialogAction
            variant={opts?.danger ? "destructive" : "default"}
            onClick={() => resolveConfirm(true)}
          >
            {opts?.confirmLabel || msg.app.actions.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
