import {
  ACTIONS,
  ISOLATION_MODES,
  MISSED,
  MODES,
  MODEL_RE,
  PLAN_SCOPES,
  SENSITIVITY,
  TEST_PRESETS,
  dateLocale,
  envHint,
  fmtMsg,
  getMessages,
} from "@/lib/i18n"
import type {
  Account,
  AuditItem,
  Config,
  Job,
  Lang,
  Plan,
  PlanScope,
  PresetKey,
  Result,
  SensitivityKey,
  TestConfig,
  TrendRow,
} from "@/types/api"

export const CONFIG_DEFAULTS: Config = {
  test: { mode: "adaptive", audio_model: "", model: "", audio_count: 1, rounds: 1 },
  concurrency: 4,
  budget: 0,
  timeout: 120,
  period: 12,
  isolation: "off",
  skip_disabled: true,
  skip_cooling: true,
  on_start: false,
  retention: 90,
  action: "record",
  paused: false,
  priority: -100,
  threshold: 0.8,
  min_samples: 3,
  bad_count: 2,
  good_count: 2,
  gap: 5,
  allow_audio: false,
  allow_version: false,
  allow_manual: false,
  max_percent: 50,
  exclude: [],
  audio_models: [],
  aliases: {},
  policy_model: "",
  webhook: false,
  bark: false,
  telegram: false,
  cooldown: 60,
  online: false,
}

export function arr<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value : []
}

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function num(value: unknown, fallback = 0): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

export function int(value: unknown, fallback = 0): number {
  const n = parseInt(String(value ?? ""), 10)
  return Number.isFinite(n) ? n : fallback
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = parseInt(String(value ?? ""), 10)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

export function splitList(text: string): string[] {
  return String(text || "")
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function uniqueValues(list: Array<string | null | undefined>): string[] {
  return Array.from(
    new Set(
      list
        .map((v) => String(v === null || v === undefined ? "" : v).trim())
        .filter(Boolean)
    )
  )
}

export function normalizeTest(raw: Partial<TestConfig> | null | undefined): TestConfig {
  const src = raw && typeof raw === "object" ? raw : {}
  return {
    mode: src.mode && MODES.includes(src.mode) ? src.mode : "adaptive",
    audio_model: src.audio_model == null ? "" : String(src.audio_model),
    model: src.model == null ? "" : String(src.model),
    audio_count: clampInt(src.audio_count, 1, 10, 1),
    rounds: clampInt(src.rounds, 1, 12, 1),
  }
}

export function normalizeAliases(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === "string") out[key] = value
      else if (typeof value === "number" || typeof value === "boolean") out[key] = String(value)
    }
  }
  return out
}

export function normalizeConfig(raw: Partial<Config> | null | undefined): Config {
  const src = raw && typeof raw === "object" ? raw : {}
  const out: Config = { ...clone(CONFIG_DEFAULTS), ...src }
  out.test = normalizeTest(src.test)
  out.action = src.action && ACTIONS.includes(src.action) ? src.action : "record"
  out.exclude = arr(src.exclude).map(String).filter(Boolean)
  out.audio_models = arr(src.audio_models).map(String).filter(Boolean)
  out.aliases = normalizeAliases(src.aliases)
  out.concurrency = int(src.concurrency, CONFIG_DEFAULTS.concurrency)
  out.budget = int(src.budget, CONFIG_DEFAULTS.budget)
  out.timeout = int(src.timeout, CONFIG_DEFAULTS.timeout)
  out.period = int(src.period, CONFIG_DEFAULTS.period)
  out.retention = int(src.retention, CONFIG_DEFAULTS.retention)
  out.priority = int(src.priority, CONFIG_DEFAULTS.priority)
  out.threshold = num(src.threshold, CONFIG_DEFAULTS.threshold)
  out.min_samples = int(src.min_samples, CONFIG_DEFAULTS.min_samples)
  out.bad_count = int(src.bad_count, CONFIG_DEFAULTS.bad_count)
  out.good_count = int(src.good_count, CONFIG_DEFAULTS.good_count)
  out.gap = int(src.gap, CONFIG_DEFAULTS.gap)
  out.max_percent = int(src.max_percent, CONFIG_DEFAULTS.max_percent)
  out.cooldown = int(src.cooldown, CONFIG_DEFAULTS.cooldown)
  out.policy_model = src.policy_model == null ? "" : String(src.policy_model)
  out.isolation = src.isolation && ISOLATION_MODES.includes(src.isolation) ? src.isolation : "off"
  out.skip_disabled = true
  const boolKeys = [
    "skip_cooling",
    "on_start",
    "paused",
    "allow_audio",
    "allow_version",
    "allow_manual",
    "webhook",
    "bark",
    "telegram",
    "online",
  ] as const
  for (const key of boolKeys) {
    out[key] = src[key] === undefined || src[key] === null ? CONFIG_DEFAULTS[key] : Boolean(src[key])
  }
  return out
}

export function normalizeAccount(raw: Partial<Account> | null | undefined): Account {
  const src = raw && typeof raw === "object" ? raw : {}
  const original =
    src.original === null || src.original === undefined
      ? null
      : Number.isFinite(Number(src.original))
        ? Number(src.original)
        : null
  return {
    ...src,
    id: src.id == null ? "" : String(src.id),
    name: src.name == null ? "" : String(src.name),
    subscription: src.subscription == null ? "" : String(src.subscription),
    priority: int(src.priority, 0),
    disabled: Boolean(src.disabled),
    observing: src.observing === true,
    isolation_key: typeof src.isolation_key === "string" ? src.isolation_key : "",
    isolated_result: String(src.isolated_result || ""),
    cooling: Boolean(src.cooling),
    health: String(src.health || ""),
    route: String(src.route || ""),
    last_result: String(src.last_result || ""),
    last_valid: src.last_valid === undefined ? 0 : src.last_valid,
    first_bad: int(src.first_bad, 0),
    recovered: int(src.recovered, 0),
    changed: int(src.changed, 0),
    bad: int(src.bad, 0),
    good: int(src.good, 0),
    original,
  }
}

export function normalizePlan(raw: Partial<Plan> | null | undefined): Plan {
  const src = raw && typeof raw === "object" ? raw : {}
  return {
    id: String(src.id || ""),
    name: String(src.name || ""),
    enabled: Boolean(src.enabled),
    check_new_accounts: src.check_new_accounts === true,
    scope: src.scope && PLAN_SCOPES.includes(src.scope) ? src.scope : "enabled",
    test: normalizeTest(src.test),
    include: arr(src.include).map(String).filter(Boolean),
    exclude: arr(src.exclude).map(String).filter(Boolean),
    subscription: String(src.subscription || ""),
    interval: int(src.interval, 120),
    retest: int(src.retest, 60),
    daily: String(src.daily || ""),
    zone: String(src.zone || "UTC"),
    jitter: int(src.jitter, 10),
    missed: src.missed && MISSED.includes(src.missed) ? src.missed : "skip",
    next: int(src.next, 0),
    last_success: int(src.last_success, 0),
  }
}

export function normalizeJob(raw: Partial<Job> | null | undefined): Job {
  const src = raw && typeof raw === "object" ? raw : {}
  return {
    id: String(src.id || ""),
    mode: String(src.mode || ""),
    source: String(src.source || ""),
    status: String(src.status || ""),
    total: int(src.total, 0),
    done: int(src.done, 0),
    started: int(src.started, 0),
    finished: int(src.finished, 0),
    plan_id: String(src.plan_id || ""),
    failed: int(src.failed, 0),
    skipped: int(src.skipped, 0),
    progress: arr(src.progress),
  }
}

export function normalizeAudit(raw: Partial<AuditItem> | null | undefined): AuditItem {
  const src = raw && typeof raw === "object" ? raw : {}
  return {
    time: int(src.time, 0),
    account: String(src.account || ""),
    event: String(src.event || ""),
    detail: String(src.detail || ""),
  }
}

export function toDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === "" || value === 0 || value === "0") {
    return null
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null
    return new Date(value * 1000)
  }
  const text = String(value).trim()
  if (!text) return null
  if (/^\d+$/.test(text)) {
    const n = Number(text)
    return n > 0 ? new Date(n * 1000) : null
  }
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function fmtTime(lang: Lang, value: unknown, withSeconds = false): string {
  const d = toDate(value)
  if (!d) return "—"
  const opts: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }
  if (withSeconds) opts.second = "2-digit"
  return d.toLocaleString(dateLocale(lang), opts)
}

export function fmtShortTime(lang: Lang, value: unknown): string {
  const d = toDate(value)
  if (!d) return "—"
  return d.toLocaleString(dateLocale(lang), {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export function fmtClock(lang: Lang, value: unknown): string {
  const d = toDate(value)
  if (!d) return "—"
  return d.toLocaleString(dateLocale(lang), {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

export function parseDateTimeInput(value: string): number {
  if (!value) return 0
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? Number.NaN : Math.floor(d.getTime() / 1000)
}

export function msLabel(value: unknown): string {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) return "—"
  if (n < 1000) return `${Math.round(n)}ms`
  return `${(n / 1000).toFixed(2)}s`
}

export function pctValue(value: unknown): number | null {
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(100, n * 100))
}

export function fmtPercent(value: unknown, digits = 1): string {
  const pct = pctValue(value)
  if (pct === null) return "—"
  const factor = Math.pow(10, digits)
  const rounded = Math.round(pct * factor) / factor
  return `${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(digits)}%`
}

export function probabilityLabel(value: number | undefined | null): string {
  if (!value || !(value > 0)) return "—"
  if (value < 0.0001) return "<0.01%"
  if (value > 0.9999 && value < 1) return ">99.99%"
  return fmtPercent(value, 2)
}

export function fmtScore(value: unknown): string {
  const n = Number(value)
  if (!Number.isFinite(n)) return "—"
  return n.toFixed(4)
}

export function fmtCount(lang: Lang, value: unknown): string {
  const n = Number(value)
  if (!Number.isFinite(n)) return "—"
  return n.toLocaleString(dateLocale(lang))
}

export function isScreened(r: { screened?: boolean; reason?: string; verdict?: string }): boolean {
  return Boolean(r.screened || r.reason === "audio_correct" || r.verdict === "screened")
}

export function inProgress(r: { reason?: string }): boolean {
  return r.reason === "collecting"
}

export function fingerprintLabel(
  lang: Lang,
  r: {
    mode?: string
    preset?: string
    screened?: boolean
    reason?: string
    verdict?: string
    error?: string
    top?: string
    probability?: number
  }
): string {
  const m = getMessages(lang).detail
  if (r.mode === "question") return r.preset || getMessages(lang).labels.mode.question
  if (isScreened(r)) return m.noFingerprint
  if (r.error === "disagreement") return m.mixedRounds
  if (!r.top) return m.noRanking
  return r.top + (r.probability ? ` · ${probabilityLabel(r.probability)}` : "")
}

export function matchesPatch<T extends object>(target: T, patch: Partial<T>): boolean {
  return (Object.keys(patch) as Array<keyof T>).every((key) => target[key] === patch[key])
}

export function testPreset(test: TestConfig): PresetKey {
  for (const name of Object.keys(TEST_PRESETS) as Array<Exclude<PresetKey, "custom">>) {
    if (matchesPatch(test, TEST_PRESETS[name])) return name
  }
  return "custom"
}

export function currentSensitivity(cfg: Config): SensitivityKey {
  for (const name of Object.keys(SENSITIVITY) as Array<Exclude<SensitivityKey, "custom">>) {
    if (matchesPatch(cfg, SENSITIVITY[name])) return name
  }
  return "custom"
}

export function audioAllowed(audioModels: string[], model: string): boolean {
  return arr(audioModels).includes(String(model || "").trim())
}

export function testCalls(
  test: TestConfig,
  audioModels: string[]
): { audio: number; rounds: number; base: number; max: number } {
  if (test.mode === "question") return { audio: 0, rounds: 0, base: 1, max: 1 }
  const audio =
    test.mode !== "fingerprint_only" && audioAllowed(audioModels, test.audio_model)
      ? clampInt(test.audio_count, 1, 10, 1)
      : 0
  const rounds = test.mode === "audio_only" ? 0 : clampInt(test.rounds, 1, 12, 1)
  const base = audio + 3 * rounds
  return { audio, rounds, base, max: base + (rounds ? 1 : 0) }
}

export function runBudgetNote(
  lang: Lang,
  count: number,
  test: TestConfig,
  config: Config,
  requestsToday: number,
  isolatedCount: number
): string {
  const c = getMessages(lang).confirm
  const { base, max } = testCalls(test, config.audio_models)
  const available = Math.max(0, config.budget - requestsToday)
  const parallel = Math.min(count, config.concurrency)
  let note = fmtMsg(c.budgetParallel, { n: parallel })
  if (config.budget > 0) {
    note += fmtMsg(c.budgetLeft, { n: available })
    if (available < base) {
      note += fmtMsg(c.budgetWillSkip, { base })
    } else if (available < count * base) {
      note += fmtMsg(c.budgetPartial, { need: count * base })
    } else if (available < count * max) {
      note += c.budgetNoReplace
    }
  }
  if (isolatedCount) {
    note += fmtMsg(c.isolatedNote, { count: isolatedCount })
    if (test.mode === "adaptive") note += c.isolatedAdaptive
  }
  return note
}

export function buildTest(test: Partial<TestConfig> | null | undefined): TestConfig {
  const src = test && typeof test === "object" ? test : {}
  return {
    mode: src.mode && MODES.includes(src.mode) ? src.mode : "adaptive",
    audio_model: String(src.audio_model || "").trim(),
    model: String(src.model || "").trim(),
    audio_count: clampInt(src.audio_count, 1, 10, 1),
    rounds: clampInt(src.rounds, 1, 12, 1),
  }
}

export function modelNameIssue(lang: Lang, value: unknown): string {
  const v = getMessages(lang).validation
  const text = String(value == null ? "" : value).trim()
  if (!text) return v.notEmpty
  if (!MODEL_RE.test(text)) return v.modelPattern
  return ""
}

export function validateTest(lang: Lang, test: Partial<TestConfig>): string {
  const m = getMessages(lang)
  if (!test.mode || !MODES.includes(test.mode)) return m.validation.invalidMode
  const rounds = Number(test.rounds)
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 12) return m.validation.roundsRange
  const audioCount = Number(test.audio_count)
  if (!Number.isInteger(audioCount) || audioCount < 1 || audioCount > 10) {
    return m.validation.audioCountRange
  }
  const modelIssue = modelNameIssue(lang, test.model)
  if (modelIssue) return `${m.manual.fields.targetModel}: ${modelIssue}`
  const audioIssue = modelNameIssue(lang, test.audio_model)
  if (audioIssue) return `${m.manual.fields.audioModel}: ${audioIssue}`
  return ""
}

export function isFlagged(account: Account): boolean {
  return (
    ["suspect", "degraded"].includes(account.health) ||
    ["demoted", "conflict", "recovery_pending"].includes(account.route)
  )
}

export function isAccountOwned(account: Account): boolean {
  return (
    account.route === "demoted" ||
    account.route === "recovery_pending" ||
    Boolean(account.intent)
  )
}

export function attentionRank(account: Account): number {
  if (isFlagged(account)) return 0
  if (
    account.route === "restored" ||
    account.route === "manual_override" ||
    (account.original !== null && Number(account.original) !== Number(account.priority))
  ) {
    return 1
  }
  if (account.disabled || account.cooling) return 2
  return 3
}

export function accountNameText(account: Account): string {
  return account.name ? account.name : account.id
}

export function matchesAccountQuery(account: Account, query: string): boolean {
  const q = String(query || "").trim().toLowerCase()
  if (!q) return true
  return [account.name, account.id, account.subscription].some((value) =>
    String(value || "")
      .toLowerCase()
      .includes(q)
  )
}

export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
}

export function isValidZone(zone: string): boolean {
  if (!zone) return false
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone })
    return true
  } catch {
    return false
  }
}

export function canCheckAccount(
  account: Account,
  config: Config,
  scope: "manual" | PlanScope = "manual"
): boolean {
  if (!account.disabled) {
    return scope !== "disabled" && !(account.cooling && config.skip_cooling)
  }
  if (!account.observing || !account.isolation_key || account.cooling || scope === "enabled") {
    return false
  }
  return config.isolation === "all" || (scope === "manual" && config.isolation === "manual")
}

export function planAccounts(
  accounts: Account[],
  config: Config,
  plan: Pick<Plan, "scope" | "include" | "exclude" | "subscription">
): Account[] {
  return accounts.filter(
    (a) =>
      canCheckAccount(a, config, plan.scope) &&
      (!plan.include.length || plan.include.includes(a.id)) &&
      !plan.exclude.includes(a.id) &&
      (!plan.subscription || plan.subscription === a.subscription)
  )
}

export function planScopeText(lang: Lang, plan: Plan): string {
  const s = getMessages(lang).schedule
  const parts = [s.scopes[plan.scope]]
  if (plan.include.length) parts.push(fmtMsg(s.chosenAccounts, { n: plan.include.length }))
  if (plan.subscription) parts.push(plan.subscription)
  if (plan.exclude.length) parts.push(fmtMsg(s.excluded, { n: plan.exclude.length }))
  return parts.join(" · ")
}

export function planTimingText(lang: Lang, plan: Plan): string {
  const s = getMessages(lang).schedule
  if (plan.daily) {
    const base = fmtMsg(s.dailyAt, { time: plan.daily })
    return plan.zone === localZone() ? base : `${base} (${plan.zone})`
  }
  const hours = plan.interval / 60
  return Number.isInteger(hours)
    ? fmtMsg(s.everyHours, { n: hours })
    : fmtMsg(s.everyMins, { n: plan.interval })
}

export function validatePlan(
  lang: Lang,
  plan: Plan,
  planPick: "all" | "some",
  planTiming: string
): { field: string; message: string } {
  const v = getMessages(lang).validation
  if (!plan.name) return { field: "plan-name", message: v.planNameRequired }
  if (plan.name.length > 150) return { field: "plan-name", message: v.planNameLen }
  const testIssue = validateTest(lang, plan.test)
  if (testIssue) return { field: "plan-model", message: testIssue }
  if (planPick === "some" && !plan.include.length) {
    return { field: "picker-plan-include-search", message: v.chooseOneAccount }
  }
  if (planTiming === "daily" && !plan.daily) return { field: "plan-daily", message: v.pickTime }
  if (plan.daily && !/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.daily)) {
    return { field: "plan-daily", message: v.dailyFormat }
  }
  if (!Number.isInteger(plan.interval) || plan.interval < 1 || plan.interval > 525600) {
    return { field: "plan-interval", message: v.intervalRange }
  }
  if (!Number.isInteger(plan.retest) || plan.retest < 1 || plan.retest > 525600) {
    return { field: "plan-retest", message: v.retestRange }
  }
  if (!Number.isInteger(plan.jitter) || plan.jitter < 0 || plan.jitter > 50) {
    return { field: "plan-jitter", message: v.jitterRange }
  }
  if (!isValidZone(plan.zone)) return { field: "plan-zone", message: v.invalidZone }
  return { field: "", message: "" }
}

export function aliasesIssue(
  lang: Lang,
  text: string
): { value: Record<string, string>; error: string } {
  const v = getMessages(lang).validation
  const trimmed = String(text || "").trim()
  if (!trimmed) return { value: {}, error: "" }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { value: {}, error: v.aliasesJson }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { value: {}, error: v.aliasesObj }
  }
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== "string") {
      return { value: {}, error: fmtMsg(v.aliasStr, { key }) }
    }
    if (!MODEL_RE.test(key)) return { value: {}, error: fmtMsg(v.aliasKey, { key }) }
    if (!MODEL_RE.test(value)) return { value: {}, error: fmtMsg(v.aliasVal, { val: value }) }
    out[key] = value
  }
  return { value: out, error: "" }
}

export type SettingsDraft = Omit<
  {
    [K in keyof Config]: Config[K] extends number ? number | "" : Config[K]
  },
  "test"
> & {
  test: {
    mode: TestConfig["mode"]
    audio_model: string
    model: string
    audio_count: number | ""
    rounds: number | ""
  }
}

export function validateSettings(
  lang: Lang,
  d: SettingsDraft,
  aliasesText: string,
  canPatch: boolean
): { field: string; message: string; alias?: boolean } {
  const m = getMessages(lang)
  const checks: Array<[string, number | "", number, number, string]> = [
    ["period", d.period, 0, 10000, m.settings.period],
    ["concurrency", d.concurrency, 1, 32, m.settings.concurrency],
    ["timeout", d.timeout, 1, 900, m.settings.timeout],
    ["budget", d.budget, 0, 10000000, m.settings.budget],
    ["retention", d.retention, 1, 3650, m.settings.retention],
    ["priority", d.priority, -1000000, 1000000, m.settings.priority],
    ["min-samples", d.min_samples, 1, 1000, m.settings.minSamples],
    ["bad-count", d.bad_count, 1, 100, m.settings.badCount],
    ["good-count", d.good_count, 1, 100, m.settings.goodCount],
    ["gap", d.gap, 0, 43200, m.settings.gap],
    ["max-percent", d.max_percent, 0, 100, m.settings.maxPercent],
    ["cooldown", d.cooldown, 0, 43200, m.settings.cooldown],
  ]
  for (const [id, value, min, max, fieldLabel] of checks) {
    const n = Number(value)
    if (value === "" || !Number.isInteger(n) || n < min || n > max) {
      return {
        field: `cfg-${id}`,
        message: fmtMsg(m.validation.intRange, { field: fieldLabel, min, max }),
      }
    }
  }
  const threshold = Number(d.threshold)
  if (d.threshold === "" || !Number.isFinite(threshold) || threshold <= 0 || threshold > 1) {
    return { field: "cfg-threshold", message: m.validation.thresholdRange }
  }
  const testIssue = validateTest(lang, {
    ...d.test,
    rounds: d.test.rounds === "" ? Number.NaN : Number(d.test.rounds),
    audio_count: d.test.audio_count === "" ? Number.NaN : Number(d.test.audio_count),
  })
  if (testIssue) return { field: "settings-model", message: testIssue }
  const policyIssue = modelNameIssue(lang, d.policy_model)
  if (policyIssue) {
    return { field: "cfg-policy-model", message: `${m.settings.policyModel}: ${policyIssue}` }
  }
  for (const model of arr(d.audio_models)) {
    const issue = modelNameIssue(lang, model)
    if (issue) {
      return {
        field: "cfg-audio-models",
        message: `${m.settings.audioModels}: ${model} ${issue}`,
      }
    }
  }
  const aliasCheck = aliasesIssue(lang, aliasesText)
  if (aliasCheck.error) return { field: "cfg-aliases", message: aliasCheck.error, alias: true }
  if (d.action === "auto" && !canPatch) {
    return { field: "cfg-action-auto", message: envHint(lang) }
  }
  return { field: "", message: "" }
}

export function buildConfigPayload(lang: Lang, d: SettingsDraft, aliasesText: string): Config {
  const aliasCheck = aliasesIssue(lang, aliasesText)
  const payload = clone(CONFIG_DEFAULTS)
  payload.test = buildTest({
    ...d.test,
    rounds: int(d.test.rounds, 1),
    audio_count: int(d.test.audio_count, 1),
  })
  payload.concurrency = int(d.concurrency, CONFIG_DEFAULTS.concurrency)
  payload.budget = int(d.budget, 0)
  payload.timeout = int(d.timeout, 120)
  payload.period = int(d.period, 12)
  payload.isolation = ISOLATION_MODES.includes(d.isolation) ? d.isolation : "off"
  payload.skip_disabled = true
  payload.skip_cooling = Boolean(d.skip_cooling)
  payload.on_start = Boolean(d.on_start)
  payload.retention = int(d.retention, 90)
  payload.action = ACTIONS.includes(d.action) ? d.action : "record"
  payload.paused = Boolean(d.paused)
  payload.priority = int(d.priority, -100)
  payload.threshold = num(d.threshold, 0.8)
  payload.min_samples = int(d.min_samples, 3)
  payload.bad_count = int(d.bad_count, 2)
  payload.good_count = int(d.good_count, 2)
  payload.gap = int(d.gap, 5)
  payload.allow_audio = Boolean(d.allow_audio)
  payload.allow_version = Boolean(d.allow_version)
  payload.allow_manual = Boolean(d.allow_manual)
  payload.max_percent = int(d.max_percent, 50)
  payload.exclude = uniqueValues(arr(d.exclude))
  payload.audio_models = uniqueValues(arr(d.audio_models))
  payload.aliases = aliasCheck.error ? {} : aliasCheck.value
  payload.policy_model = String(d.policy_model || "").trim()
  payload.webhook = Boolean(d.webhook)
  payload.bark = Boolean(d.bark)
  payload.telegram = Boolean(d.telegram)
  payload.cooldown = int(d.cooldown, 60)
  payload.online = Boolean(d.online)
  return payload
}

export function trendTotals(rows: TrendRow[]): { total: number; bad: number; matched: number } {
  let total = 0
  let bad = 0
  let matched = 0
  for (const row of rows) {
    total += num(row.total)
    bad += num(row.bad)
    matched += num(row.matched)
  }
  return { total, bad, matched }
}

export const CSV_COLUMNS: Array<keyof Result> = [
  "id",
  "job",
  "source",
  "account",
  "name",
  "time",
  "mode",
  "model",
  "actual",
  "audio",
  "verdict",
  "reason",
  "error",
  "health",
  "version",
  "valid",
  "top",
  "probability",
  "tokens",
  "requests",
  "ttfb",
  "elapsed",
  "threshold",
  "priority_before",
  "priority_after",
  "screened",
  "partial",
  "planned_rounds",
  "rounds",
  "isolated",
]

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  let text = Array.isArray(value) ? JSON.stringify(value) : String(value)
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text
  if (/[",\n\r]/.test(text)) return '"' + text.replace(/"/g, '""') + '"'
  return text
}

export function downloadFile(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime || "application/json;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export function exportStamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
}
