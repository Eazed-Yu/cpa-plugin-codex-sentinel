import type {
  ActionMode,
  BadgeTone,
  Config,
  FeedKind,
  Lang,
  MissedPolicy,
  Plan,
  PresetKey,
  SensitivityKey,
  TabId,
  TestConfig,
  TestMode,
} from "@/types/api"

export const TABS: TabId[] = ["overview", "manual", "schedule", "history", "settings"]

export const TAB_META: Record<TabId, { zh: string; en: string }> = {
  overview: { zh: "概览", en: "Overview" },
  manual: { zh: "检测", en: "Check" },
  schedule: { zh: "计划", en: "Plans" },
  history: { zh: "记录", en: "History" },
  settings: { zh: "设置", en: "Settings" },
}

export const TAB_ALIASES: Record<string, TabId> = {
  actions: "overview",
}

export const MODES: TestMode[] = ["adaptive", "full", "audio_only", "fingerprint_only"]
export const ACTIONS: ActionMode[] = ["record", "alert", "auto"]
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

export const ERROR_TEXT: Record<string, [string, string]> = {
  invalid_input: ["输入无效，请检查填写的内容。", "Invalid input. Check the values you entered."],
  operation_failed: ["操作失败，请稍后重试。", "The operation failed. Try again."],
  already_running: ["已有任务或更新正在进行，请稍后再试。", "A job or update is already running. Try again shortly."],
  no_available_accounts: ["没有可用于本次检测的账号。", "No accounts are available for this run."],
  management_not_configured: [
    "服务端未配置管理连接（CODEX_SENTINEL_MANAGEMENT_KEY 与回环 CODEX_SENTINEL_MANAGEMENT_URL）。",
    "The management connection is not configured (CODEX_SENTINEL_MANAGEMENT_KEY and a loopback CODEX_SENTINEL_MANAGEMENT_URL are required).",
  ],
  patch_unavailable: ["无法写入宿主凭据，请检查管理接口与网络。", "Could not patch the host credential. Check the management endpoint and network."],
  invalid_endpoint: ["管理接口地址无效（必须是回环地址）。", "The management endpoint URL is invalid (loopback required)."],
  notification_failed: ["测试通知发送失败，请检查通道环境变量与网络。", "The test notification failed. Check the channel environment variables and network."],
  budget: ["今日剩余预算不足，已跳过。预算在 UTC 零点重置。", "Skipped due to insufficient budget. The daily limit resets at midnight UTC."],
  timeout: ["单次请求超时。", "Request timed out."],
  upstream: ["上游请求出错。", "Upstream request failed."],
  invalid_event: ["流事件无法解析。", "Invalid stream event."],
  response_failed: ["上游返回失败事件。", "Upstream reported a failed response."],
  response_too_large: ["响应过大。", "Response too large."],
  connection_reset: ["上游连接被重置。", "Upstream connection reset."],
  connection_closed: ["上游连接已关闭。", "Upstream connection closed."],
  unexpected_eof: ["响应流意外结束。", "Response stream ended unexpectedly."],
  server_error: ["上游服务出错。", "Upstream server error."],
  overloaded: ["上游服务繁忙。", "Upstream overloaded."],
  cancelled: ["检测已取消。", "Check cancelled."],
  config_changed: ["配置已改变，本次结果不参与调权。", "Configuration changed. This check does not affect priority."],
  incomplete: ["响应未完成。", "Incomplete response."],
  interrupted: ["检测已中断，保留已完成轮次。", "Check interrupted. Completed rounds were saved."],
  rank_failed: ["本轮未能生成排名。", "No ranking for this round."],
  insufficient_samples: ["有效指纹样本不足。", "Too few valid fingerprint samples."],
  disagreement: ["各轮指纹首选不一致。", "Fingerprint rounds disagree."],
  low_confidence: ["相对概率未达到阈值。", "Relative probability below threshold."],
  bank_unavailable: ["参考库不可用。", "The reference bank is unavailable."],
  restore_incomplete: ["部分账号未能恢复，请稍后重试。", "Some accounts could not be restored. Try again shortly."],
  not_owned: ["该账号当前不由插件接管。", "This account is not currently managed by the plugin."],
  credential_list_unavailable: ["无法读取 CPA 凭据列表。", "Could not read the CPA credential list."],
  routing_mismatch: ["凭据路由不一致，请检查 CPA 配置。", "Credential routing mismatch. Check the CPA configuration."],
}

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

export const LABELS: Record<LabelKind, Record<string, [string, string, BadgeTone]>> = {
  health: {
    unknown: ["尚未确认", "Unconfirmed", "neutral"],
    healthy: ["正常", "Healthy", "success"],
    suspect: ["可疑", "Suspect", "warning"],
    degraded: ["异常", "Abnormal", "danger"],
    recovering: ["恢复中", "Recovering", "info"],
  },
  route: {
    unmanaged: ["未调整", "Unchanged", "neutral"],
    demoted: ["已降权", "Demoted", "danger"],
    recovery_pending: ["待恢复", "Recovery pending", "warning"],
    restored: ["已恢复", "Restored", "success"],
    manual_override: ["手动管理", "Managed by hand", "violet"],
    conflict: ["冲突", "Conflict", "danger"],
  },
  verdict: {
    matched: ["指纹符合", "Fingerprint match", "success"],
    screened: ["初筛通过", "Audio passed", "info"],
    version_drift: ["版本不同", "Different version", "warning"],
    family_mismatch: ["不是同系列", "Different family", "danger"],
    model_mismatch: ["模型不符", "Model mismatch", "danger"],
    audio_unsupported: ["不支持音频", "No audio support", "neutral"],
    audio_mismatch: ["音频不符", "Audio mismatch", "danger"],
    inconclusive: ["无法判断", "Inconclusive", "neutral"],
    unknown_model: ["未知模型", "Unknown model", "warning"],
    routing_mismatch: ["账号不对应", "Wrong account", "danger"],
    error: ["出错", "Error", "danger"],
  },
  mode: {
    adaptive: ["智能", "Smart", "info"],
    full: ["全面", "Full", "violet"],
    audio_only: ["仅音频", "Audio only", "warning"],
    fingerprint_only: ["仅指纹", "Fingerprint only", "info"],
  },
  action: {
    record: ["仅记录", "Record only", "neutral"],
    alert: ["仅告警", "Alert only", "warning"],
    auto: ["自动调整", "Auto adjust", "info"],
  },
  missed: {
    skip: ["跳过", "Skip", "neutral"],
    once: ["补跑一次", "Run once", "info"],
  },
  jobStatus: {
    running: ["运行中", "Running", "info"],
    completed: ["已完成", "Completed", "success"],
    partial: ["部分完成", "Partially completed", "warning"],
    skipped: ["预算不足，已跳过", "Skipped for budget", "warning"],
    cancelled: ["已取消", "Cancelled", "neutral"],
    interrupted: ["已中断", "Interrupted", "warning"],
    failed: ["失败", "Failed", "danger"],
  },
  source: {
    manual: ["手动", "Manual", "info"],
    plan: ["计划", "Scheduled", "violet"],
    retry: ["重试", "Retry", "warning"],
  },
  audio: {
    correct: ["正确", "Correct", "success"],
    partial: ["部分正确", "Partial", "warning"],
    unsupported: ["不支持", "Unsupported", "neutral"],
    unheard: ["未听到", "Not heard", "danger"],
    not_expected: ["非预期", "Not expected", "danger"],
    error: ["出错", "Error", "danger"],
    unknown: ["未知", "Unknown", "neutral"],
  },
  kind: {
    fingerprint: ["指纹", "Fingerprint", "info"],
    audio: ["音频", "Audio", "violet"],
    version: ["版本", "Version", "warning"],
  },
}

export const TIPS: Partial<Record<LabelKind, Record<string, [string, string]>>> = {
  health: {
    unknown: ["尚无足够的有效证据确认账号状态。", "Not enough valid evidence to confirm account health."],
    suspect: ["出现过异常，但次数还不够确认。", "An anomaly was seen but is not confirmed yet."],
    degraded: ["多次检测都异常，已经确认。", "Confirmed by repeated abnormal checks."],
    recovering: ["最近检测正常，再确认几次就算恢复。", "Recent checks passed. A few more confirm recovery."],
  },
  route: {
    demoted: ["已调低它的优先级，CPA 会尽量少用。", "Its priority was lowered, so CPA uses it last."],
    recovery_pending: ["正在确认是否恢复，优先级暂时还是低的。", "Confirming recovery. Priority stays low for now."],
    restored: ["优先级已改回原来的值。", "Priority is back to its original value."],
    manual_override: ["插件不再自动调整它的优先级。", "The plugin no longer adjusts its priority."],
    conflict: ["优先级或账号文件被改动，插件已停止处理。请在 CPA 中核对。", "The priority or account file changed, so the plugin stopped. Check it in CPA."],
  },
  verdict: {
    matched: ["回答特征和目标模型一致。", "Responses match the target model."],
    screened: ["仅音频初筛通过，未做指纹识别。", "Only the audio screen passed. No fingerprint was collected."],
    version_drift: ["是同一模型，但版本日期不同。", "Same model, different dated version."],
    family_mismatch: ["更像另一个系列的模型。", "Looks like a different model family."],
    model_mismatch: ["更像同系列的另一个模型。", "Looks like another model in the family."],
    inconclusive: ["样本不足或几轮结果不一致，不计入异常。", "Too few samples or mixed rounds. Not counted as abnormal."],
    unknown_model: ["参考库里没有这个模型，无法比较。", "The reference bank does not include this model."],
    routing_mismatch: ["请求没有走到指定账号，结果不算数。", "The request did not reach the chosen account."],
  },
}

export const EVENT_TEXT: Record<string, [string, string]> = {
  configuration: ["修改了设置", "Settings changed"],
  guard: ["自动处理保护状态变化", "Safety pause changed"],
  plan_skipped: ["跳过了一次计划", "Plan run skipped"],
  ratio_limit: ["已达最多处理比例，未调整", "Limit reached, not adjusted"],
  worker_error: ["检测出错", "Check error"],
  commit_failed: ["结果保存失败", "Result not saved"],
  demote_pending: ["准备调低优先级", "Lowering priority"],
  demoted: ["已调低优先级", "Priority lowered"],
  demote_failed: ["调低优先级失败", "Could not lower priority"],
  restore_pending: ["准备恢复优先级", "Restoring priority"],
  restored: ["已恢复优先级", "Priority restored"],
  restore_failed: ["恢复优先级失败", "Could not restore priority"],
  recovery_pending: ["正在确认恢复", "Confirming recovery"],
  conflict: ["发现冲突，已停止处理", "Conflict, stopped"],
  released: ["改为手动管理", "Managed by hand"],
  reconciled: ["核对完成", "Reconciled"],
  load_failed: ["参考库加载失败", "Reference bank failed to load"],
}

export const TEST_PRESETS: Record<Exclude<PresetKey, "custom">, Pick<TestConfig, "mode" | "rounds" | "audio_count">> = {
  quick: { mode: "fingerprint_only", rounds: 1, audio_count: 1 },
  smart: { mode: "adaptive", rounds: 1, audio_count: 1 },
  full: { mode: "full", rounds: 3, audio_count: 1 },
}

export const PRESET_ORDER: PresetKey[] = ["smart", "quick", "full", "custom"]

export const PRESET_TEXT: Record<PresetKey, [string, string, string, string]> = {
  smart: ["智能（推荐）", "Smart (recommended)", "先筛音频，按需查 1 轮指纹", "Audio first, 1 fingerprint round if needed"],
  quick: ["快速", "Quick", "仅查 1 轮指纹", "1 fingerprint round only"],
  full: ["全面", "Full", "音频和 3 轮指纹", "Audio and 3 fingerprint rounds"],
  custom: ["自定义", "Custom", "自己选方式和轮数", "Pick method and rounds"],
}

export const MODE_TEXT: Record<TestMode, [string, string]> = {
  adaptive: ["先音频，可疑时再查指纹", "Audio first, fingerprint if suspicious"],
  full: ["音频和指纹都查", "Audio and fingerprint"],
  audio_only: ["只查音频", "Audio only"],
  fingerprint_only: ["只查指纹", "Fingerprint only"],
}

export const SENSITIVITY: Record<
  Exclude<SensitivityKey, "custom">,
  Pick<Config, "threshold" | "bad_count" | "good_count" | "gap">
> = {
  careful: { threshold: 0.9, bad_count: 3, good_count: 3, gap: 30 },
  balanced: { threshold: 0.8, bad_count: 2, good_count: 2, gap: 5 },
  eager: { threshold: 0.7, bad_count: 1, good_count: 2, gap: 5 },
}

export interface ScenarioDef {
  zh: [string, string]
  en: [string, string]
  patch: Partial<Config>
  preset?: Exclude<PresetKey, "custom">
  auto?: boolean
  only?: ActionMode
}

export const SCENARIOS: ScenarioDef[] = [
  {
    zh: ["刚装好，先看看", "只记录 + 智能检测"],
    en: ["Just installed", "Record only + Smart checks"],
    patch: { action: "record" },
    preset: "smart",
  },
  {
    zh: ["想第一时间知道异常", "通知我，再开一个通知渠道"],
    en: ["Want to know right away", "Notify me, then turn on a channel"],
    patch: { action: "alert" },
  },
  {
    zh: ["不想管，让它自己处理", "自动处理 + 均衡"],
    en: ["Hands off", "Handle automatically + Balanced"],
    patch: { action: "auto", paused: false, ...SENSITIVITY.balanced },
    auto: true,
  },
  {
    zh: ["怕误伤正常账号", "灵敏度改为“谨慎”"],
    en: ["Worried about false alarms", "Careful sensitivity"],
    patch: SENSITIVITY.careful,
  },
  {
    zh: ["额度紧张", "快速检测 + 每天最多 100 次调用"],
    en: ["Tight on quota", "Quick checks + 100 calls a day"],
    patch: { budget: 100 },
    preset: "quick",
  },
  {
    zh: ["自动处理看着不对", "先暂停，检测继续"],
    en: ["Automatic handling looks wrong", "Pause it, keep checking"],
    patch: { paused: true },
    only: "auto",
  },
]

export interface PlanTemplateDef {
  zh: [string, string, string]
  en: [string, string, string]
  plan: Partial<Plan>
  preset: Exclude<PresetKey, "custom">
}

export const PLAN_TEMPLATES: Record<"daily" | "watch" | "light", PlanTemplateDef> = {
  daily: {
    zh: ["每日体检", "每天早上 9 点", "大多数人选这个就够"],
    en: ["Daily check", "Every day at 9 am", "Enough for most people"],
    plan: { daily: "09:00", missed: "once" },
    preset: "smart",
  },
  watch: {
    zh: ["重点盯防", "每 2 小时", "经常遇到模型变差时用"],
    en: ["Close watch", "Every 2 hours", "When quality drops often"],
    plan: { interval: 120 },
    preset: "smart",
  },
  light: {
    zh: ["省额度", "每 12 小时，快速检测", "账号多或额度紧张时用"],
    en: ["Light", "Quick check every 12 hours", "Many accounts or tight quota"],
    plan: { interval: 720, retest: 240 },
    preset: "quick",
  },
}

export const FEEDS: Record<FeedKind, { zh: string; en: string }> = {
  audit: { zh: "操作", en: "Actions" },
  updates: { zh: "参考库", en: "Reference bank" },
  notifications: { zh: "通知", en: "Notifications" },
}

export function tr(lang: Lang, zh: string, en: string): string {
  return lang === "en" ? en : zh
}

export function dateLocale(lang: Lang): string {
  return lang === "en" ? "en-US" : "zh-CN"
}

export function labelOf(lang: Lang, kind: LabelKind, value: string | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value)
  if (!raw) return ""
  const entry = LABELS[kind]?.[raw]
  if (!entry) return raw
  return lang === "en" ? entry[1] : entry[0]
}

export function toneOf(kind: LabelKind, value: string | null | undefined): BadgeTone {
  const entry = LABELS[kind]?.[String(value ?? "")]
  return entry ? entry[2] : "neutral"
}

export function tipOf(lang: Lang, kind: LabelKind, value: string | null | undefined): string {
  const entry = TIPS[kind]?.[String(value ?? "")]
  return entry ? tr(lang, entry[0], entry[1]) : ""
}

export function checkError(lang: Lang, code: string | null | undefined): string {
  if (!code) return ""
  const entry = ERROR_TEXT[code]
  return entry ? tr(lang, entry[0], entry[1]) : code
}

export function friendlyError(lang: Lang, err: unknown): string {
  if (!err) return tr(lang, "操作失败，请稍后重试。", "The operation failed. Try again.")
  const code = typeof (err as { code?: unknown }).code === "string" ? (err as { code: string }).code : ""
  if (code && ERROR_TEXT[code]) return tr(lang, ERROR_TEXT[code][0], ERROR_TEXT[code][1])
  if (err instanceof Error && err.message) return err.message
  return String(err)
}

export function envHint(lang: Lang): string {
  return tr(
    lang,
    "需要先为 CPA 设置 CODEX_SENTINEL_MANAGEMENT_KEY 和 CODEX_SENTINEL_MANAGEMENT_URL（本机地址），然后重启。",
    "Set CODEX_SENTINEL_MANAGEMENT_KEY and CODEX_SENTINEL_MANAGEMENT_URL (a loopback address) for CPA, then restart it."
  )
}

export function canonicalTab(tab: string | null | undefined): TabId | "" {
  if (!tab) return ""
  const mapped = TAB_ALIASES[tab] ?? tab
  return TABS.includes(mapped as TabId) ? (mapped as TabId) : ""
}
