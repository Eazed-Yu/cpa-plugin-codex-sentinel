export type TabId = "overview" | "manual" | "schedule" | "history" | "settings"
export type Lang = "zh-CN" | "en"
export type ThemeMode = "auto" | "light" | "dark"
export type ResolvedTheme = "light" | "white" | "dark"
export type TestMode = "standard" | "adaptive" | "full" | "audio_only" | "fingerprint_only" | "question"
export type ActionMode = "record" | "alert"
export type MissedPolicy = "skip" | "once"
export type NotifyChannel = "webhook" | "bark" | "telegram"
export type FeedKind = "audit" | "updates" | "notifications"
export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info" | "violet"
export type PresetKey = "standard" | "audio_only" | "fingerprint_only" | "custom"

export interface Question {
  name: string
  prompt: string
  match: "contains" | "exact" | "regex"
  pattern: string
  ignore_case: boolean
}

export interface TestConfig {
  question?: Question
  mode: TestMode
  audio_model: string
  model: string
  audio_count: number
  rounds: number
}

export interface Config {
  test: TestConfig
  concurrency: number
  budget: number
  timeout: number
  period: number
  skip_cooling: boolean
  on_start: boolean
  retention: number
  action: ActionMode
  threshold: number
  min_samples: number
  audio_models: string[]
  aliases: Record<string, string>
  webhook: boolean
  bark: boolean
  telegram: boolean
  cooldown: number
  online: boolean
}

export interface Account {
  id: string
  name: string
  subscription: string
  disabled: boolean
  cooling: boolean
  last_result: string
}

export interface Plan {
  id: string
  name: string
  enabled: boolean
  check_new_accounts: boolean
  retired?: boolean
  test: TestConfig
  include: string[]
  exclude: string[]
  subscription: string
  interval: number
  retest: number
  daily: string
  zone: string
  jitter: number
  missed: MissedPolicy
  next: number
  last_success: number
}

export interface RoundResult {
  round: number
  valid: number
  top?: string
  probability?: number
  error?: string
}

export interface Sample {
  match_range?: [number, number]
  kind: string
  model?: string
  actual?: string
  language?: string
  challenge?: string
  answer?: string
  outcome?: string
  ttfb?: number
  elapsed?: number
  tokens?: number
  error?: string
  round?: number
  slot?: number
  attempt?: number
  expected_count?: number
  numbers?: number
  received_bytes?: number
  progress_ms?: number
  last_event?: string
  stream_error?: string
}

export interface AccountProgress {
  preset?: string
  account: string
  name?: string
  stage: string
  mode?: string
  started?: number
  elapsed?: number
  audio?: string
  valid?: number
  planned_rounds?: number
  top?: string
  probability?: number
  verdict?: string
  reason?: string
  error?: string
  screened?: boolean
  partial?: boolean
  result_id?: string
  rounds?: RoundResult[]
  samples?: Sample[]
}

export interface Job {
  mode?: string
  id: string
  source: string
  status: string
  total: number
  done: number
  started: number
  finished: number
  plan_id: string
  failed: number
  skipped: number
  progress: AccountProgress[]
}

export interface AuditItem {
  time: number
  account: string
  event: string
  detail: string
}

export interface Result {
  preset?: string
  id: string
  job: string
  source: string
  account: string
  name: string
  time: number
  mode: string
  model: string
  actual: string
  audio: string
  verdict: string
  reason: string
  error: string
  version: string
  valid: number
  top: string
  probability: number
  tokens: number
  requests: number
  ttfb: number
  elapsed: number
  threshold: number
  screened: boolean
  partial: boolean
  planned_rounds: number
  rounds?: RoundResult[]
}

export interface Candidate {
  model: string
  score: number
  probability: number
}

export interface TrendRow {
  time: number
  total: number
  bad: number
  matched: number
}

export interface StateResponse {
  accounts: Account[] | null
  config: Partial<Config> | null
  plans: Plan[] | null
  jobs: Job[] | null
  version: string
  models: string[] | null
  updates: AuditItem[] | null
  audit: AuditItem[] | null
  notifications: AuditItem[] | null
  can_patch: boolean
  requests_today: number
  updating: boolean
}

export interface DisableResponse {
  disabled: string[]
  failed: string[]
}

export interface JobsResponse {
  jobs: Job[] | null
  requests_today?: number
  concurrency?: number
}

export interface HistoryResponse {
  rows: Result[] | null
  total: number
}

export interface TrendResponse {
  rows: TrendRow[] | null
}

export interface DetailResponse {
  question?: Question | null
  result: Result
  previous: Result | null
  samples: Sample[] | null
  candidates: Candidate[] | null
  config: Partial<Config> | null
  test: Partial<TestConfig> | null
}

export interface TransportState {
  mode: "" | "v8"
  generation: string
  sha: string
}

export interface ConfirmOptions {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
}
