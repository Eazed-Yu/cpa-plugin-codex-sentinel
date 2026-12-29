import * as React from "react"
import { cn } from "cn"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export function HelpTip({
  text,
  className,
}: {
  text?: string
  className?: string
}) {
  if (!text) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          className={cn(
            "inline-grid size-4 shrink-0 cursor-help place-items-center rounded-full border border-input bg-transparent text-[10px] leading-none font-semibold text-muted-foreground transition-colors hover:border-ring hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring",
            className
          )}
          aria-label={text}
        >
          ?
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-68 text-pretty leading-relaxed">
        {text}
      </TooltipContent>
    </Tooltip>
  )
}

export function TipWrapper({
  text,
  children,
}: {
  text?: string
  children: React.ReactElement
}) {
  if (!text) return children
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" className="max-w-68 text-pretty leading-relaxed">
        {text}
      </TooltipContent>
    </Tooltip>
  )
}
