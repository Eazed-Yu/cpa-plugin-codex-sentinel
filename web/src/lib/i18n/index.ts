import { en } from "@/lib/i18n/en"
import { zhCN, type Messages } from "@/lib/i18n/zh-CN"
import type {
  ActionMode,
  BadgeTone,
  Config,
  Lang,
  MissedPolicy,
  Plan,
  PresetKey,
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

export const MODES: TestMode[] = ["standard", "adaptive", "full", "audio_only", "fingerprint_only"]
export const ACTIONS: ActionMode[] = ["record", "alert"]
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
  | "verdict"
  | "mode"
  | "action"
  | "missed"
  | "jobStatus"
  | "source"
  | "audio"
  | "kind"

const TONE_MAP: Record<LabelKind, Record<string, BadgeTone>> = {
  verdict: {
    rule_match: "success",
    rule_miss: "warning",
    matched: "success",
    screened: "info",
    version_drift: "warning",
    family_mismatch: "danger",
    model_mismatch: "danger",
    audio_unsupported: "warning",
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
    near: "info",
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
  standard: { mode: "standard", rounds: 1, audio_count: 1 },
  audio_only: { mode: "audio_only", rounds: 1, audio_count: 1 },
  fingerprint_only: { mode: "fingerprint_only", rounds: 1, audio_count: 1 },
}

export const PRESET_ORDER: PresetKey[] = [
  "standard",
  "audio_only",
  "fingerprint_only",
  "custom",
]

export interface ScenarioDef {
  index: number
  patch: Partial<Config>
  preset?: Exclude<PresetKey, "custom">
}

export const SCENARIOS: ScenarioDef[] = [
  { index: 0, patch: { action: "record" }, preset: "standard" },
  { index: 1, patch: { action: "alert" } },
  { index: 2, patch: { budget: 100 }, preset: "fingerprint_only" },
]

export interface PlanTemplateDef {
  key: "daily" | "watch" | "light"
  plan: Partial<Plan>
  preset: Exclude<PresetKey, "custom">
}

export const PLAN_TEMPLATES: Record<"daily" | "watch" | "light", PlanTemplateDef> = {
  daily: { key: "daily", plan: { daily: "09:00", missed: "once" }, preset: "standard" },
  watch: { key: "watch", plan: { interval: 120 }, preset: "standard" },
  light: { key: "light", plan: { interval: 720, retest: 240 }, preset: "fingerprint_only" },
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
  if (kind === "verdict") {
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
