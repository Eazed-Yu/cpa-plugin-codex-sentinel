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
  const { confirmState, resolveConfirm, t } = useSentinel()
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
            {opts?.title || t("确认操作", "Confirm")}
          </AlertDialogTitle>
          <AlertDialogDescription className="whitespace-pre-line break-words">
            {opts?.message || ""}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => resolveConfirm(false)}>
            {opts?.cancelLabel || t("取消", "Cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            variant={opts?.danger ? "destructive" : "default"}
            onClick={() => resolveConfirm(true)}
          >
            {opts?.confirmLabel || t("确认", "Confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
