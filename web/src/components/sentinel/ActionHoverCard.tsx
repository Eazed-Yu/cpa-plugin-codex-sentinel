import { useState, type MouseEvent, type ReactElement, type ReactNode } from "react"
import { ArrowUpRightIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"

interface ActionHoverCardProps {
  trigger: ReactElement
  children?: ReactNode
  actionLabel?: string
  onAction?: () => void
  align?: "start" | "center" | "end"
  side?: "top" | "bottom"
}

export function ActionHoverCard({
  trigger,
  children,
  actionLabel,
  onAction,
  align = "start",
  side = "top",
}: ActionHoverCardProps) {
  const [open, setOpen] = useState(false)

  const activate = (event: MouseEvent) => {
    // Portal clicks still bubble through the React tree to clickable rows.
    event.stopPropagation()
    setOpen(false)
    onAction?.()
  }

  return (
    <HoverCard open={open} onOpenChange={setOpen} openDelay={140} closeDelay={200}>
      <HoverCardTrigger
        asChild
        aria-description={onAction ? actionLabel : undefined}
        className={onAction ? "cursor-pointer" : undefined}
        onClick={onAction ? activate : undefined}
        onKeyDown={(event) => {
          if (onAction && (event.key === "Enter" || event.key === " ")) {
            event.stopPropagation()
          }
        }}
      >
        {trigger}
      </HoverCardTrigger>
      <HoverCardContent side={side} align={align} className="flex flex-col gap-2">
        {children}
        {actionLabel && onAction && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-auto min-h-8 w-full cursor-pointer justify-between gap-2 py-1.5 text-left whitespace-normal"
            onClick={activate}
          >
            {actionLabel}
            <ArrowUpRightIcon data-icon="inline-end" aria-hidden="true" />
          </Button>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}
