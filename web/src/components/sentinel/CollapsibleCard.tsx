import * as React from "react"
import { cn } from "cn"
import { ChevronDownIcon } from "lucide-react"

import { Card, CardContent } from "@/components/ui/card"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { HelpTip } from "@/components/sentinel/HelpTip"

interface CollapsibleCardProps {
  id?: string
  title: string
  icon?: React.ComponentType<{ className?: string }>
  help?: string
  summary?: React.ReactNode
  action?: React.ReactNode
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  flush?: boolean
  className?: string
  children: React.ReactNode
}

export function CollapsibleCard({
  id,
  title,
  icon: Icon,
  help,
  summary,
  action,
  defaultOpen = true,
  open: controlledOpen,
  onOpenChange,
  flush = false,
  className,
  children,
}: CollapsibleCardProps) {
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen)
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen

  const handleOpenChange = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next)
    onOpenChange?.(next)
  }

  return (
    <Card id={id} className={cn("gap-0 py-0", className)}>
      <Collapsible open={isOpen} onOpenChange={handleOpenChange}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="group/trigger inline-flex min-w-0 items-center gap-1.5 rounded-md text-left text-[15px] font-semibold tracking-tight text-foreground transition-colors hover:text-info-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <ChevronDownIcon
                  className={cn(
                    "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
                    !isOpen && "-rotate-90"
                  )}
                />
                {Icon && <Icon className="size-4 shrink-0 text-muted-foreground" />}
                <span className="truncate">{title}</span>
              </button>
            </CollapsibleTrigger>
            {help && <HelpTip text={help} />}
            {summary && (
              <div className="flex flex-wrap items-center gap-1.5">{summary}</div>
            )}
          </div>
          {action && (
            <div className="flex flex-wrap items-center gap-2">{action}</div>
          )}
        </div>

        <CollapsibleContent>
          <CardContent
            className={cn(
              "border-t border-border",
              flush ? "px-0 py-0" : "px-4 py-3.5"
            )}
          >
            {children}
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  )
}
