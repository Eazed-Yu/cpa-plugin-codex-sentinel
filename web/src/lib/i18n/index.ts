import { en } from "@/lib/i18n/en"
import { zhCN, type Messages } from "@/lib/i18n/zh-CN"
import type {
  ActionMode,
  BadgeTone,
  Config,
  IsolationMode,
  Lang,
  MissedPolicy,
  Plan,
  PlanScope,
  PresetKey,
  SensitivityKey,
  TabId,
  TestConfig,
  TestMode,
} from "@/types/api"

export type { Messages }

export const DICTIONARIES: Record<Lang, Messages> = {
  "zh-CN": zhCN,
  en,
}

export function getMessages(lang: Lang): Messages {
  return DICTIONARIES[lang] ?? zhCN
}

export function fmtMsg(
  template: string,
  params?: Record<string, string | number>
): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (_, k: string) =>
    params[k] !== undefined ? String(params[k]) : `{${k}}`
  )
}

export const TABS: TabId[] = ["overview", "manual", "schedule", "history", "settings"]

export const TAB_ALIASES: Record<string, TabId> = {
  actions: "overview",
}

export const MODES: TestMode[] = ["adaptive", "full", "audio_only", "fingerprint_only"]
export const ACTIONS: ActionMode[] = ["record", "alert", "auto"]
export const ISOLATION_MODES: IsolationMode[] = ["off", "manual", "all"]
export const PLAN_SCOPES: PlanScope[] = ["enabled", "disabled", "all"]
export const MISSED: MissedPolicy[] = ["skip", "once"]

export const ZONES: string[] = [
  "UTC",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Australia/Sydney",
]

export const MODEL_RE = /^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,159}$/

export type LabelKind =
  | "health"
  | "route"
  | "verdict"
  | "mode"
  | "action"
  | "missed"
  | "jobStatus"
  | "source"
  | "audio"
  | "kind"

const TONE_MAP: Record<LabelKind, Record<string, BadgeTone>> = {
  health: {
    unknown: "neutral",
    healthy: "success",
    suspect: "warning",
    degraded: "danger",
    recovering: "info",
  },
  route: {
    unmanaged: "neutral",
    demoted: "danger",
    recovery_pending: "warning",
    restored: "success",
    manual_override: "violet",
    conflict: "danger",
  },
  verdict: {
    rule_match: "success",
    rule_miss: "warning",
    matched: "success",
    screened: "info",
    version_drift: "warning",
    family_mismatch: "danger",
    model_mismatch: "danger",
    audio_unsupported: "neutral",
    audio_mismatch: "danger",
    inconclusive: "neutral",
    unknown_model: "warning",
    routing_mismatch: "danger",
    error: "danger",
  },
  mode: {
    adaptive: "info",
    full: "violet",
    audio_only: "warning",
    fingerprint_only: "info",
    question: "violet",
  },
  action: {
    record: "neutral",
    alert: "warning",
    auto: "info",
  },
  missed: {
    skip: "neutral",
    once: "info",
  },
  jobStatus: {
    running: "info",
    completed: "success",
    partial: "warning",
    skipped: "warning",
    cancelled: "neutral",
    interrupted: "warning",
    failed: "danger",
  },
  source: {
    manual: "info",
    plan: "violet",
    retry: "warning",
  },
  audio: {
    correct: "success",
    partial: "warning",
    unsupported: "neutral",
    unheard: "danger",
    not_expected: "danger",
    error: "danger",
    unknown: "neutral",
  },
  kind: {
    question: "violet",
    fingerprint: "info",
    audio: "violet",
    version: "warning",
  },
}

export const CHALLENGE_LANG_TONES: Record<string, BadgeTone> = {
  zh: "info",
  en: "success",
  ja: "violet",
  ko: "warning",
  fr: "neutral",
}

export const TEST_PRESETS: Record<
  Exclude<PresetKey, "custom">,
  Pick<TestConfig, "mode" | "rounds" | "audio_count">
> = {
  quick: { mode: "fingerprint_only", rounds: 1, audio_count: 1 },
  smart: { mode: "adaptive", rounds: 1, audio_count: 1 },
  full: { mode: "full", rounds: 3, audio_count: 1 },
}

export const PRESET_ORDER: PresetKey[] = ["smart", "quick", "full", "custom"]

export const SENSITIVITY: Record<
  Exclude<SensitivityKey, "custom">,
  Pick<Config, "threshold" | "bad_count" | "good_count" | "gap">
> = {
  careful: { threshold: 0.9, bad_count: 3, good_count: 3, gap: 30 },
  balanced: { threshold: 0.8, bad_count: 2, good_count: 2, gap: 5 },
  eager: { threshold: 0.7, bad_count: 1, good_count: 2, gap: 5 },
}

export interface ScenarioDef {
  index: number
  patch: Partial<Config>
  preset?: Exclude<PresetKey, "custom">
  auto?: boolean
  only?: ActionMode
}

export const SCENARIOS: ScenarioDef[] = [
  { index: 0, patch: { action: "record" }, preset: "smart" },
  { index: 1, patch: { action: "alert" } },
  { index: 2, patch: { action: "auto", paused: false, ...SENSITIVITY.balanced }, auto: true },
  { index: 3, patch: SENSITIVITY.careful },
  { index: 4, patch: { budget: 100 }, preset: "quick" },
  { index: 5, patch: { paused: true }, only: "auto" },
]

export interface PlanTemplateDef {
  key: "daily" | "watch" | "light"
  plan: Partial<Plan>
  preset: Exclude<PresetKey, "custom">
}

export const PLAN_TEMPLATES: Record<"daily" | "watch" | "light", PlanTemplateDef> = {
  daily: { key: "daily", plan: { daily: "09:00", missed: "once" }, preset: "smart" },
  watch: { key: "watch", plan: { interval: 120 }, preset: "smart" },
  light: { key: "light", plan: { interval: 720, retest: 240 }, preset: "quick" },
}

export function dateLocale(lang: Lang): string {
  return lang === "en" ? "en-US" : "zh-CN"
}

export function labelOf(
  lang: Lang,
  kind: LabelKind,
  value: string | null | undefined
): string {
  const raw = value == null ? "" : String(value)
  if (!raw) return ""
  const dict = getMessages(lang).labels[kind] as Record<string, string>
  return dict[raw] ?? raw
}

export function toneOf(kind: LabelKind, value: string | null | undefined): BadgeTone {
  return TONE_MAP[kind]?.[String(value ?? "")] ?? "neutral"
}

export function tipOf(
  lang: Lang,
  kind: LabelKind,
  value: string | null | undefined
): string {
  const raw = value == null ? "" : String(value)
  if (!raw) return ""
  const tips = getMessages(lang).tips
  if (kind === "health" || kind === "route" || kind === "verdict") {
    return (tips[kind] as Record<string, string>)[raw] ?? ""
  }
  return ""
}

export function checkError(lang: Lang, code: string | null | undefined): string {
  if (!code) return ""
  const errs = getMessages(lang).errors as Record<string, string>
  return errs[code] ?? code
}

export function friendlyError(lang: Lang, err: unknown): string {
  const m = getMessages(lang)
  if (!err) return m.errors.operation_failed
  const code =
    typeof (err as { code?: unknown }).code === "string"
      ? (err as { code: string }).code
      : ""
  if (code) {
    const mapped = (m.errors as Record<string, string>)[code]
    if (mapped) return mapped
  }
  if (err instanceof Error && err.message) return err.message
  return String(err)
}

export function eventLabel(lang: Lang, event: string): string {
  const events = getMessages(lang).events as Record<string, string>
  return events[event] ?? event
}

export function challengeLangMeta(
  lang: Lang,
  code: string
): { code: string; label: string; tone: BadgeTone } {
  const norm = String(code || "").trim().toLowerCase()
  const names = getMessages(lang).labels.challengeLang as Record<string, string>
  return {
    code: norm.toUpperCase(),
    label: names[norm] ?? norm.toUpperCase(),
    tone: CHALLENGE_LANG_TONES[norm] ?? "neutral",
  }
}

export function envHint(lang: Lang): string {
  return getMessages(lang).tips.envRequired
}

export function canonicalTab(tab: string | null | undefined): TabId | "" {
  if (!tab) return ""
  const mapped = TAB_ALIASES[tab] ?? tab
  return TABS.includes(mapped as TabId) ? (mapped as TabId) : ""
}
