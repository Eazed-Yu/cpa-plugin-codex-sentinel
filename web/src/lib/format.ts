import {
  ACTIONS,
  MISSED,
  MODES,
  MODEL_RE,
  SENSITIVITY,
  TEST_PRESETS,
  dateLocale,
  envHint,
  tr,
} from "@/lib/i18n"
import type {
  Account,
  AuditItem,
  Config,
  Job,
  Lang,
  Plan,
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
  const boolKeys = [
    "skip_disabled",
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
  if (n < 1000) return `${Math.round(n)} ms`
  return `${(n / 1000).toFixed(2)} s`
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
    screened?: boolean
    reason?: string
    verdict?: string
    error?: string
    top?: string
    probability?: number
  }
): string {
  if (isScreened(r)) return tr(lang, "未查指纹", "No fingerprint check")
  if (r.error === "disagreement") return tr(lang, "各轮不一致", "Mixed rounds")
  if (!r.top) return tr(lang, "无指纹排名", "No fingerprint ranking")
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
  const audio =
    test.mode !== "fingerprint_only" && audioAllowed(audioModels, test.audio_model)
      ? clampInt(test.audio_count, 1, 10, 1)
      : 0
  const rounds = test.mode === "audio_only" ? 0 : clampInt(test.rounds, 1, 12, 1)
  const base = audio + 3 * rounds
  return { audio, rounds, base, max: base + (rounds ? 1 : 0) }
}

export function testNote(
  lang: Lang,
  test: TestConfig,
  audioModels: string[],
  budgetLimit: number,
  requestsToday: number
): string {
  const { audio, rounds, base, max } = testCalls(test, audioModels)
  if (!max) {
    return tr(
      lang,
      "这个模型没有开启音频检测，请换一种方式。",
      "Audio checks are off for this model. Pick another method."
    )
  }
  const parts: string[] = []
  if (audio) parts.push(tr(lang, `音频 ${audio} 次`, `${audio} audio`))
  if (rounds) {
    if (test.mode === "adaptive" && audio) parts.push(tr(lang, "按需复核", "as needed"))
    parts.push(tr(lang, `指纹 ${rounds} 轮 × 3 次`, `${rounds} × 3 fingerprint calls`))
    parts.push(tr(lang, "无效样本最多补采 1 次", "up to 1 replacement for an invalid sample"))
  }
  const remaining = Math.max(0, budgetLimit - requestsToday)
  if (budgetLimit > 0 && remaining < base) {
    parts.push(
      tr(
        lang,
        `今日仅剩 ${remaining} 次，预算不足时会跳过`,
        `${remaining} left today, checks may be skipped`
      )
    )
  }
  return (
    tr(
      lang,
      `每个账号预留 ${base} 次，最多调用 ${max} 次，按实际调用扣减`,
      `Reserve ${base} calls per account, up to ${max}. Only actual calls are charged.`
    ) +
    " · " +
    parts.join(" · ")
  )
}

export function runBudgetNote(
  lang: Lang,
  count: number,
  test: TestConfig,
  config: Config,
  requestsToday: number
): string {
  const { base, max } = testCalls(test, config.audio_models)
  const available = Math.max(0, config.budget - requestsToday)
  const parallel = Math.min(count, config.concurrency)
  let note = tr(
    lang,
    ` 最多同时查 ${parallel} 个账号。`,
    ` Up to ${parallel} accounts at once.`
  )
  if (config.budget > 0) {
    note += tr(lang, ` 今日剩余 ${available} 次。`, ` ${available} calls left today.`)
    if (available < base) {
      note += tr(
        lang,
        ` 单个账号需预留 ${base} 次，当前预算不足，任务将跳过。`,
        ` Each account needs ${base} reserved calls. This run would be skipped.`
      )
    } else if (available < count * base) {
      note += tr(
        lang,
        ` 若全部账号都执行完整检测需 ${count * base} 次，部分账号可能跳过。`,
        ` All full checks would need ${count * base} calls. Some accounts may be skipped.`
      )
    } else if (available < count * max) {
      note += tr(
        lang,
        " 若需补采，剩余次数可能不够。",
        " Some replacement samples may not fit the budget."
      )
    }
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
  const text = String(value == null ? "" : value).trim()
  if (!text) return tr(lang, "不能为空。", "cannot be empty.")
  if (!MODEL_RE.test(text)) {
    return tr(
      lang,
      "只能使用字母、数字及 _ . / : -（最多 160 字符）。",
      "use only letters, digits and _ . / : - (up to 160 characters)."
    )
  }
  return ""
}

export function validateTest(lang: Lang, test: Partial<TestConfig>): string {
  if (!test.mode || !MODES.includes(test.mode)) {
    return tr(lang, "无效的检测模式。", "Invalid test mode.")
  }
  const rounds = Number(test.rounds)
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 12) {
    return tr(lang, "检测轮数必须是 1–12 之间的整数。", "Rounds must be an integer between 1 and 12.")
  }
  const audioCount = Number(test.audio_count)
  if (!Number.isInteger(audioCount) || audioCount < 1 || audioCount > 10) {
    return tr(
      lang,
      "音频样本数必须是 1–10 之间的整数。",
      "Audio samples must be an integer between 1 and 10."
    )
  }
  const modelIssue = modelNameIssue(lang, test.model)
  if (modelIssue) return `${tr(lang, "目标模型", "Target model")}: ${modelIssue}`
  const audioIssue = modelNameIssue(lang, test.audio_model)
  if (audioIssue) return `${tr(lang, "音频用的模型", "Audio model")}: ${audioIssue}`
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

export function planScopeText(lang: Lang, plan: Plan): string {
  const parts = [
    plan.include.length
      ? tr(lang, `${plan.include.length} 个指定账号`, `${plan.include.length} chosen accounts`)
      : tr(lang, "全部账号", "All accounts"),
  ]
  if (plan.subscription) parts.push(plan.subscription)
  if (plan.exclude.length) {
    parts.push(tr(lang, `排除 ${plan.exclude.length} 个`, `${plan.exclude.length} excluded`))
  }
  return parts.join(" · ")
}

export function planTimingText(lang: Lang, plan: Plan): string {
  if (plan.daily) {
    return (
      tr(lang, "每天 ", "Daily at ") +
      plan.daily +
      (plan.zone === localZone() ? "" : ` (${plan.zone})`)
    )
  }
  const hours = plan.interval / 60
  return Number.isInteger(hours)
    ? tr(lang, `每 ${hours} 小时`, `Every ${hours} h`)
    : tr(lang, `每 ${plan.interval} 分钟`, `Every ${plan.interval} min`)
}

export function validatePlan(
  lang: Lang,
  plan: Plan,
  planPick: "all" | "some",
  planTiming: string
): { field: string; message: string } {
  if (!plan.name) {
    return { field: "plan-name", message: tr(lang, "请输入计划名称。", "Enter a plan name.") }
  }
  if (plan.name.length > 150) {
    return {
      field: "plan-name",
      message: tr(lang, "计划名称最多 150 个字符。", "Plan names can be at most 150 characters."),
    }
  }
  const testIssue = validateTest(lang, plan.test)
  if (testIssue) return { field: "plan-model", message: testIssue }
  if (planPick === "some" && !plan.include.length) {
    return {
      field: "picker-plan-include-search",
      message: tr(lang, "请至少选择一个账号。", "Choose at least one account."),
    }
  }
  if (planTiming === "daily" && !plan.daily) {
    return { field: "plan-daily", message: tr(lang, "请选择时间。", "Pick a time.") }
  }
  if (plan.daily && !/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.daily)) {
    return {
      field: "plan-daily",
      message: tr(lang, "每日时间必须是 HH:MM。", "Daily time must be HH:MM."),
    }
  }
  if (!Number.isInteger(plan.interval) || plan.interval < 1 || plan.interval > 525600) {
    return {
      field: "plan-interval",
      message: tr(
        lang,
        "间隔必须是 1–525600 分钟之间的整数。",
        "Interval must be an integer between 1 and 525600 minutes."
      ),
    }
  }
  if (!Number.isInteger(plan.retest) || plan.retest < 1 || plan.retest > 525600) {
    return {
      field: "plan-retest",
      message: tr(
        lang,
        "复查间隔必须是 1–525600 分钟之间的整数。",
        "Retest must be an integer between 1 and 525600 minutes."
      ),
    }
  }
  if (!Number.isInteger(plan.jitter) || plan.jitter < 0 || plan.jitter > 50) {
    return {
      field: "plan-jitter",
      message: tr(lang, "随机推迟必须在 0–50 之间。", "Jitter must be between 0 and 50."),
    }
  }
  if (!isValidZone(plan.zone)) {
    return {
      field: "plan-zone",
      message: tr(
        lang,
        "时区必须是有效的 IANA 名称，例如 UTC 或 Asia/Shanghai。",
        "Timezone must be a valid IANA name such as UTC or Asia/Shanghai."
      ),
    }
  }
  return { field: "", message: "" }
}

export function aliasesIssue(
  lang: Lang,
  text: string
): { value: Record<string, string>; error: string } {
  const trimmed = String(text || "").trim()
  if (!trimmed) return { value: {}, error: "" }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return {
      value: {},
      error: tr(lang, "别名必须是有效的 JSON。", "Aliases must be valid JSON."),
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      value: {},
      error: tr(
        lang,
        "别名必须是 JSON 对象（模型名 → 参考库名称）。",
        "Aliases must be a JSON object (model name → bank name)."
      ),
    }
  }
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== "string") {
      return {
        value: {},
        error: tr(lang, `别名 ${key} 的值必须是字符串。`, `Alias ${key} must map to a string.`),
      }
    }
    if (!MODEL_RE.test(key)) {
      return {
        value: {},
        error: tr(lang, `别名的键不合法：${key}`, `Invalid alias key: ${key}`),
      }
    }
    if (!MODEL_RE.test(value)) {
      return {
        value: {},
        error: tr(lang, `别名的值不合法：${value}`, `Invalid alias value: ${value}`),
      }
    }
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
  const checks: Array<[string, number | "", number, number, string, string]> = [
    ["period", d.period, 0, 10000, "定期细查必须是 0–10000 的整数。", "Review interval must be an integer between 0 and 10000."],
    ["concurrency", d.concurrency, 1, 32, "最大并发必须是 1–32 的整数。", "Concurrency must be an integer between 1 and 32."],
    ["timeout", d.timeout, 1, 900, "超时必须是 1–900 的整数。", "Timeout must be an integer between 1 and 900."],
    ["budget", d.budget, 0, 10000000, "预算必须是 0–10000000 的整数。", "Budget must be an integer between 0 and 10000000."],
    ["retention", d.retention, 1, 3650, "历史保留天数必须是 1–3650 的整数。", "Retention must be an integer between 1 and 3650."],
    ["priority", d.priority, -1000000, 1000000, "异常账号的优先级必须是 -1000000–1000000 的整数。", "Demoted priority must be an integer between -1000000 and 1000000."],
    ["min-samples", d.min_samples, 1, 1000, "最少有效回答必须是 1–1000 的整数。", "Minimum samples must be an integer between 1 and 1000."],
    ["bad-count", d.bad_count, 1, 100, "异常确认次数必须是 1–100 的整数。", "Bad confirmations must be an integer between 1 and 100."],
    ["good-count", d.good_count, 1, 100, "恢复确认次数必须是 1–100 的整数。", "Good confirmations must be an integer between 1 and 100."],
    ["gap", d.gap, 0, 43200, "最小确认间隔必须是 0–43200 分钟。", "Minimum confirmation gap must be between 0 and 43200 minutes."],
    ["max-percent", d.max_percent, 0, 100, "最多处理比例必须在 0–100 之间。", "Max demoted share must be between 0 and 100."],
    ["cooldown", d.cooldown, 0, 43200, "重复提醒间隔必须是 0–43200 分钟。", "Notification cooldown must be between 0 and 43200 minutes."],
  ]
  for (const [id, value, min, max, zh, en] of checks) {
    const n = Number(value)
    if (value === "" || !Number.isInteger(n) || n < min || n > max) {
      return { field: `cfg-${id}`, message: tr(lang, zh, en) }
    }
  }
  const threshold = Number(d.threshold)
  if (d.threshold === "" || !Number.isFinite(threshold) || threshold <= 0 || threshold > 1) {
    return {
      field: "cfg-threshold",
      message: tr(
        lang,
        "最低相似度必须大于 0 且不超过 1。",
        "Minimum similarity must be greater than 0 and at most 1."
      ),
    }
  }
  const testIssue = validateTest(lang, {
    ...d.test,
    rounds: d.test.rounds === "" ? Number.NaN : Number(d.test.rounds),
    audio_count: d.test.audio_count === "" ? Number.NaN : Number(d.test.audio_count),
  })
  if (testIssue) return { field: "settings-model", message: testIssue }
  const policyIssue = modelNameIssue(lang, d.policy_model)
  if (policyIssue) {
    return {
      field: "cfg-policy-model",
      message: `${tr(lang, "以哪个模型为准", "Judge on model")}: ${policyIssue}`,
    }
  }
  for (const model of arr(d.audio_models)) {
    const issue = modelNameIssue(lang, model)
    if (issue) {
      return {
        field: "cfg-audio-models",
        message: `${tr(lang, "支持音频的模型：", "Models with audio: ")}${model} ${issue}`,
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
  payload.skip_disabled = Boolean(d.skip_disabled)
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
