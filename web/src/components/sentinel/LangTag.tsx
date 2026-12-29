import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useSentinel } from "@/context/sentinel-context"
import { challengeLangMeta } from "@/lib/i18n"

export function LangTag({ code }: { code?: string }) {
  const { lang } = useSentinel()
  if (!code) return null
  const meta = challengeLangMeta(lang, code)

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          variant={meta.tone}
          className="h-4.5 cursor-help px-1.5 font-mono text-[10px] tracking-wider uppercase"
        >
          {meta.code}
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        {meta.label}
      </TooltipContent>
    </Tooltip>
  )
}
