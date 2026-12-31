import { cn } from "cn"
import {
  ClockIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { CollapsibleCard } from "@/components/sentinel/CollapsibleCard"
import { JobsPanel } from "@/components/sentinel/JobsPanel"
import { ToneBadge } from "@/components/sentinel/StatusBadge"
import { useSentinel } from "@/context/sentinel-context"
import {
  fmtShortTime,
  planScopeText,
  planTimingText,
  testCalls,
  testPreset,
} from "@/lib/format"
import { PLAN_TEMPLATES, fmtMsg, labelOf, toneOf } from "@/lib/i18n"

export function SchedulePage() {
  const {
    lang,
    msg,
    plans,
    config,
    requestsToday,
    busy,
    openPlanEditor,
    togglePlan,
    startPlan,
    deletePlan,
  } = useSentinel()

  const hasPlans = plans.length > 0
  const budgetLeft =
    config.budget > 0 ? Math.max(0, config.budget - requestsToday) : null

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-bold tracking-tight">
            {msg.schedule.title}
          </h1>
          {hasPlans && (
            <Badge variant="neutral" className="font-mono">
              {plans.filter((p) => p.enabled).length}/{plans.length}
            </Badge>
          )}
        </div>
        <Button
          variant={hasPlans ? "default" : "outline"}
          onClick={() => openPlanEditor(null)}
        >
          <PlusIcon data-icon="inline-start" />
          {msg.schedule.newPlan}
        </Button>
      </div>

      <JobsPanel />

      {hasPlans && (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {plans.map((plan) => {
            const statusText =
              plan.enabled && plan.next
                ? fmtMsg(msg.schedule.nextRun, {
                    time: fmtShortTime(lang, plan.next),
                  })
                : plan.last_success
                  ? fmtMsg(msg.schedule.lastRun, {
                      time: fmtShortTime(lang, plan.last_success),
                    })
                  : msg.schedule.neverRun

            const preset = testPreset(plan.test)
            const modeLabel =
              preset === "standard"
                ? msg.manual.manualPreset.standard.title
                : preset === "audio_only"
                  ? msg.manual.manualPreset.audio_only.title
                  : preset === "fingerprint_only"
                    ? msg.manual.manualPreset.fingerprint_only.title
                    : labelOf(lang, "mode", plan.test.mode)
            const calls = testCalls(plan.test, config.audio_models)
            const audioBlocked =
              plan.test.mode === "audio_only" && calls.audio === 0
            const lowBudget =
              budgetLeft !== null && calls.base > 0 && budgetLeft < calls.base

            return (
              <Card
                key={plan.id}
                className={cn(
                  "gap-3 py-3.5 transition-opacity",
                  !plan.enabled && "opacity-75"
                )}
              >
                <CardHeader className="items-center px-4">
                  <CardTitle className="flex items-center gap-2 text-[15px] break-words">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        plan.enabled ? "bg-success" : "bg-muted-foreground/40"
                      )}
                    />
                    <span>{plan.name || msg.schedule.unnamed}</span>
                  </CardTitle>
                  <CardAction>
                    <Switch
                      checked={plan.enabled}
                      disabled={
                        plan.retired || Boolean(busy[`plan-toggle:${plan.id}`])
                      }
                      aria-label={plan.name || msg.schedule.unnamed}
                      onCheckedChange={() => void togglePlan(plan.id)}
                    />
                  </CardAction>
                </CardHeader>

                <CardContent className="flex flex-wrap items-center gap-1.5 px-4">
                  <Badge variant="info" className="gap-1 font-mono">
                    <ClockIcon />
                    {planTimingText(lang, plan)}
                  </Badge>
                  {!plan.retired && (
                    <Badge variant="neutral">{planScopeText(lang, plan)}</Badge>
                  )}
                  <Badge variant={toneOf("mode", plan.test.mode)}>
                    {modeLabel}
                  </Badge>
                  <Badge variant="neutral" className="font-mono">
                    {plan.test.model || "—"}
                  </Badge>
                  {!plan.retired && plan.check_new_accounts && (
                    <Badge variant="success">{msg.schedule.newAccounts}</Badge>
                  )}

                  {audioBlocked ? (
                    <ToneBadge
                      text={msg.manual.cost.disabled}
                      tone="danger"
                      dot
                    />
                  ) : (
                    <ToneBadge
                      text={`${calls.base}–${calls.max} ${msg.settings.units.calls}`}
                      tone={lowBudget ? "warning" : "neutral"}
                      help={fmtMsg(msg.manual.cost.hoverDetail, {
                        base: calls.base,
                        max: calls.max,
                      })}
                      detailRows={[
                        ...(calls.audio > 0
                          ? [
                              {
                                label: msg.labels.kind.audio,
                                value: String(calls.audio),
                              },
                            ]
                          : []),
                        ...(calls.rounds > 0
                          ? [
                              {
                                label: msg.labels.kind.fingerprint,
                                value: `${calls.rounds}×3`,
                              },
                            ]
                          : []),
                        ...(budgetLeft !== null
                          ? [
                              {
                                label: msg.overview.metrics.callsToday,
                                value: fmtMsg(msg.manual.cost.budgetLow, {
                                  left: budgetLeft,
                                }),
                              },
                            ]
                          : []),
                      ]}
                      className="font-mono"
                    />
                  )}
                  {plan.retired && (
                    <Alert variant="warning">
                      <AlertDescription>
                        {msg.schedule.retired}
                      </AlertDescription>
                    </Alert>
                  )}
                </CardContent>

                <CardFooter className="flex-wrap justify-between gap-2 border-t border-border px-4 pt-3 text-xs">
                  <span className="font-mono text-muted-foreground">
                    {statusText}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!plan.retired && (
                      <>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={Boolean(busy[`plan-start:${plan.id}`])}
                          onClick={() => void startPlan(plan.id)}
                        >
                          <PlayIcon data-icon="inline-start" />
                          {msg.app.actions.runNow}
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => openPlanEditor(plan.id)}
                        >
                          <PencilIcon data-icon="inline-start" />
                          {msg.app.actions.edit}
                        </Button>
                      </>
                    )}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          disabled={Boolean(busy[`plan-delete:${plan.id}`])}
                          aria-label={msg.app.actions.delete}
                          onClick={() => void deletePlan(plan.id)}
                        >
                          <Trash2Icon />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{msg.app.actions.delete}</TooltipContent>
                    </Tooltip>
                  </div>
                </CardFooter>
              </Card>
            )
          })}
        </div>
      )}

      <CollapsibleCard
        title={
          hasPlans ? msg.schedule.templatesTitle : msg.schedule.templatesStart
        }
        icon={SparklesIcon}
        help={msg.schedule.templatesTip}
        defaultOpen={!hasPlans}
      >
        <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
          {(
            Object.keys(PLAN_TEMPLATES) as Array<keyof typeof PLAN_TEMPLATES>
          ).map((key) => {
            const tpl = msg.schedule.templates[key]
            return (
              <li
                key={key}
                className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-subtle p-3"
              >
                <div className="flex min-w-0 flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <strong className="text-[13px] font-semibold">
                      {tpl.title}
                    </strong>
                    <Badge
                      variant="info"
                      className="h-4.5 px-1.5 font-mono text-[10.5px]"
                    >
                      {tpl.tag}
                    </Badge>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {tpl.desc}
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => openPlanEditor(null, key)}
                >
                  {msg.app.actions.use}
                </Button>
              </li>
            )
          })}
        </ul>
      </CollapsibleCard>
    </div>
  )
}
