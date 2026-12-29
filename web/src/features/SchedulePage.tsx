import { cn } from "cn"
import { PlusIcon, Trash2Icon } from "lucide-react"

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
import { GuardBanner } from "@/components/sentinel/GuardBanner"
import { HelpTip } from "@/components/sentinel/HelpTip"
import { JobsPanel } from "@/components/sentinel/JobsPanel"
import { useSentinel } from "@/context/sentinel-context"
import {
  fmtShortTime,
  planScopeText,
  planTimingText,
  testNote,
  testPreset,
} from "@/lib/format"
import { PLAN_TEMPLATES, labelOf } from "@/lib/i18n"

export function SchedulePage() {
  const {
    lang,
    plans,
    config,
    requestsToday,
    busy,
    openPlanEditor,
    togglePlan,
    startPlan,
    deletePlan,
    t,
  } = useSentinel()

  const hasPlans = plans.length > 0

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-bold tracking-tight">
          {t("计划", "Plans")}
        </h1>
        <Button
          variant={hasPlans ? "default" : "outline"}
          onClick={() => openPlanEditor(null)}
        >
          <PlusIcon data-icon="inline-start" />
          {t("新建计划", "New plan")}
        </Button>
      </div>

      <GuardBanner />
      <JobsPanel />

      {hasPlans && (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {plans.map((plan) => {
            const status =
              plan.enabled && plan.next
                ? t("下次 ", "Next ") + fmtShortTime(lang, plan.next)
                : plan.last_success
                  ? t("上次 ", "Last ") + fmtShortTime(lang, plan.last_success)
                  : t("还没运行过", "Never run")
            const modeLabel =
              testPreset(plan.test) === "quick"
                ? t("快速", "Quick")
                : labelOf(lang, "mode", plan.test.mode)

            return (
              <Card
                key={plan.id}
                className={cn(!plan.enabled && "opacity-85")}
              >
                <CardHeader className="items-start">
                  <CardTitle className="text-[15px] break-words">
                    {plan.name || t("未命名计划", "Unnamed plan")}
                  </CardTitle>
                  <CardAction>
                    <Switch
                      checked={plan.enabled}
                      disabled={Boolean(busy[`plan-toggle:${plan.id}`])}
                      aria-label={t("启用 ", "Enable ") + plan.name}
                      onCheckedChange={() => void togglePlan(plan.id)}
                    />
                  </CardAction>
                </CardHeader>

                <CardContent className="flex flex-col gap-1">
                  <p className="text-base font-semibold">
                    {planTimingText(lang, plan)}
                  </p>
                  <p className="text-xs break-words text-muted-foreground">
                    {planScopeText(lang, plan)} · {modeLabel} ·{" "}
                    <span className="font-mono">{plan.test.model || "—"}</span>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {testNote(
                      lang,
                      plan.test,
                      config.audio_models,
                      config.budget,
                      requestsToday
                    )}
                  </p>
                </CardContent>

                <CardFooter className="flex-wrap justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">{status}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={Boolean(busy[`plan-start:${plan.id}`])}
                      onClick={() => void startPlan(plan.id)}
                    >
                      {t("立即运行", "Run now")}
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => openPlanEditor(plan.id)}
                    >
                      {t("编辑", "Edit")}
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      disabled={Boolean(busy[`plan-delete:${plan.id}`])}
                      aria-label={t("删除", "Delete")}
                      onClick={() => void deletePlan(plan.id)}
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                </CardFooter>
              </Card>
            )
          })}
        </div>
      )}

      <Card>
        <CardHeader className="items-center">
          <CardTitle className="flex items-center gap-1.5 text-[15px]">
            <span>
              {hasPlans
                ? t("推荐方案", "Suggested plans")
                : t("选一个方案开始", "Pick a plan to start")}
            </span>
            <HelpTip
              text={t(
                "先打开编辑窗口，确认后再保存。计划在后台运行，不用开着页面。",
                "Opens the editor first. Plans run in the background, no page needed."
              )}
            />
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
            {(Object.keys(PLAN_TEMPLATES) as Array<keyof typeof PLAN_TEMPLATES>).map(
              (key) => {
                const text = PLAN_TEMPLATES[key][lang === "en" ? "en" : "zh"]
                return (
                  <li
                    key={key}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <strong className="text-[13px] font-semibold">
                        {text[0]}
                      </strong>
                      <span className="text-xs text-muted-foreground">
                        {text[1]}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {text[2]}
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openPlanEditor(null, key)}
                    >
                      {t("使用", "Use")}
                    </Button>
                  </li>
                )
              }
            )}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
