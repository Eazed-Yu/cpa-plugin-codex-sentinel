import * as React from "react"
import { toast } from "sonner"

import { AuthError, createApiClient } from "@/lib/api"
import {
  LANG_KEY,
  TAB_KEY,
  THEME_KEY,
  applyDocumentTheme,
  detectLang,
  isInIframe,
  panelAuthKey,
  readStoredThemeMode,
  resolveTheme,
  store,
} from "@/lib/cpa-auth"
import {
  accountNameText,
  arr,
  buildTest,
  canCheckAccount,
  clone,
  fmtClock,
  int,
  isAccountOwned,
  modelNameIssue,
  normalizeAccount,
  normalizeAudit,
  normalizeConfig,
  normalizeJob,
  normalizePlan,
  normalizeTest,
  num,
  planAccounts,
  runBudgetNote,
  testCalls,
  uniqueValues,
  validateTest,
} from "@/lib/format"
import {
  canonicalTab,
  checkError,
  fmtMsg,
  friendlyError,
  getMessages,
  type Messages,
} from "@/lib/i18n"
import type {
  Account,
  AuditItem,
  Config,
  ConfirmOptions,
  HistoryResponse,
  Job,
  JobsResponse,
  Lang,
  NotifyChannel,
  Plan,
  ResolvedTheme,
  Result,
  StateResponse,
  TabId,
  TestConfig,
  ThemeMode,
  TransportState,
} from "@/types/api"

export interface OverviewState {
  rows: Result[]
  total: number
  loading: boolean
  loaded: boolean
  error: string
}

export interface PlanEditorState {
  open: boolean
  planId: string | null
  templateKey?: "daily" | "watch" | "light"
}

export interface ConfirmDialogState {
  open: boolean
  options: ConfirmOptions | null
}

export interface HistoryPreset {
  account?: string
  job?: string
  days?: number
  seq: number
}

export interface ManualPreset {
  filter?: string
  seq: number
}

export type SettingsSection = "action" | "defaultCheck" | "scenarios" | "advanced"

export interface SettingsFocus {
  section: SettingsSection
  field?: "cfg-budget" | "cfg-isolation"
  seq: number
}

interface SentinelContextValue {
  // Locale & theme
  lang: Lang
  msg: Messages
  isEmbedded: boolean
  themeMode: ThemeMode
  resolvedTheme: ResolvedTheme
  cycleTheme: () => void
  toggleLang: () => void

  // Navigation & cross-tab deep links
  tab: TabId
  switchTab: (tab: TabId) => void
  historyPreset: HistoryPreset | null
  openHistoryWith: (filter: { account?: string; job?: string; days?: number }) => void
  manualPreset: ManualPreset | null
  openManualWith: (filter: string) => void
  settingsFocus: SettingsFocus | null
  openSettingsSection: (section: SettingsSection, field?: SettingsFocus["field"]) => void

  // Auth & connection
  keySource: "" | "panel" | "manual"
  connected: boolean
  connecting: boolean
  loading: boolean
  refreshing: boolean
  needsAuth: boolean
  authError: string
  loginError: string
  loadError: string
  updatedAt: string
  transport: TransportState
  loginWithKey: (rawKey: string) => Promise<boolean>
  refreshState: () => Promise<void>

  // Server data
  version: string
  accounts: Account[]
  config: Config
  savedConfig: Config
  plans: Plan[]
  jobs: Job[]
  models: string[]
  updates: AuditItem[]
  audit: AuditItem[]
  notifications: AuditItem[]
  guard: string
  canPatch: boolean
  updatingBank: boolean
  requestsToday: number
  jobsStale: boolean
  runningJobCount: number
  hasRunningJob: boolean

  // Shared helpers
  busy: Record<string, boolean>
  acctById: (id: string) => Account | null
  acctLabel: (value: string) => string
  apiCall: <T = Record<string, unknown>>(
    op: string,
    payload?: Record<string, unknown>,
    options?: { timeoutMs?: number; allowRetry?: boolean }
  ) => Promise<T>
  handleAuthLost: (message?: string) => void

  // Job expand / collapse
  jobExpanded: Record<string, boolean>
  toggleJobExpanded: (jobId: string, currentExpanded: boolean) => void
  jobsAll: boolean
  setJobsAll: React.Dispatch<React.SetStateAction<boolean>>

  // Settings cross-tab coordination
  settingsConcurrencyDirty: boolean
  setSettingsConcurrencyDirty: React.Dispatch<React.SetStateAction<boolean>>
  parallelLocked: boolean

  // Manual test state
  manualTest: TestConfig
  setManualTest: React.Dispatch<React.SetStateAction<TestConfig>>
  manualTestTouched: boolean
  setManualTestTouched: React.Dispatch<React.SetStateAction<boolean>>
  manualApply: boolean
  setManualApply: React.Dispatch<React.SetStateAction<boolean>>
  manualSelection: Set<string>
  setManualSelection: React.Dispatch<React.SetStateAction<Set<string>>>
  resetManualTest: () => void

  // Overview cache
  overview: OverviewState
  loadOverview: (options?: { silent?: boolean }) => Promise<void>
  historyEpoch: number

  // Commands
  changeConcurrency: (limit: number) => Promise<void>
  toggleObservation: (account: Account) => Promise<void>
  runTest: (ids: string[], options?: { test?: TestConfig; apply?: boolean }) => Promise<void>
  cancelJob: (id: string) => Promise<void>
  retryJob: (id: string) => Promise<void>
  startPlan: (id: string) => Promise<void>
  togglePlan: (id: string) => Promise<void>
  deletePlan: (id: string) => Promise<void>
  savePlan: (plan: Omit<Plan, "id"> & { id?: string }) => Promise<void>
  saveConfig: (payload: Config) => Promise<boolean>
  resumeGuard: () => Promise<void>
  updateBank: () => Promise<void>
  sendTestNotification: (channel: NotifyChannel) => Promise<void>
  restoreAccount: (id: string) => Promise<void>
  releaseAccount: (id: string) => Promise<void>
  restoreAll: () => Promise<void>
  loadState: (options?: { silent?: boolean }) => Promise<boolean>

  // Overlays
  confirmState: ConfirmDialogState
  confirm: (options: ConfirmOptions) => Promise<boolean>
  resolveConfirm: (accepted: boolean) => void
  connDialogOpen: boolean
  setConnDialogOpen: React.Dispatch<React.SetStateAction<boolean>>
  accountDrawerId: string
  openAccountDrawer: (id: string) => void
  closeAccountDrawer: () => void
  detailId: string
  openDetail: (id: string) => void
  closeDetail: () => void
  detailRefreshSeq: number
  planEditor: PlanEditorState
  openPlanEditor: (planId: string | null, templateKey?: "daily" | "watch" | "light") => void
  closePlanEditor: () => void
}

const SentinelContext = React.createContext<SentinelContextValue | null>(null)

export function SentinelProvider({ children }: { children: React.ReactNode }) {
  const isEmbedded = React.useMemo(() => isInIframe(), [])

  const [lang, setLang] = React.useState<Lang>(() => detectLang())
  const msg = React.useMemo(() => getMessages(lang), [lang])

  const [themeMode, setThemeMode] = React.useState<ThemeMode>(() => readStoredThemeMode())
  const [resolvedTheme, setResolvedTheme] = React.useState<ResolvedTheme>(() =>
    resolveTheme(readStoredThemeMode())
  )
  const [tab, setTab] = React.useState<TabId>(() => {
    const hashTab = canonicalTab((location.hash || "").replace(/^#/, ""))
    const storedTab = canonicalTab(store.get(TAB_KEY))
    return hashTab || storedTab || "overview"
  })

  // Cross-tab navigation presets
  const navSeqRef = React.useRef(0)
  const [historyPreset, setHistoryPreset] = React.useState<HistoryPreset | null>(null)
  const [manualPreset, setManualPreset] = React.useState<ManualPreset | null>(null)
  const [settingsFocus, setSettingsFocus] = React.useState<SettingsFocus | null>(null)

  // Auth & transport
  const initialPanelKey = React.useMemo(() => panelAuthKey(), [])
  const keyRef = React.useRef<string>(initialPanelKey)
  const [keySource, setKeySource] = React.useState<"" | "panel" | "manual">(
    initialPanelKey ? "panel" : ""
  )
  const transportRef = React.useRef<TransportState>({ mode: "", generation: "", sha: "" })
  const [transport, setTransportState] = React.useState<TransportState>({
    mode: "",
    generation: "",
    sha: "",
  })

  const [connected, setConnected] = React.useState(false)
  const [connecting, setConnecting] = React.useState(Boolean(initialPanelKey))
  const [loading, setLoading] = React.useState(false)
  const [refreshing, setRefreshing] = React.useState(false)
  const [needsAuth, setNeedsAuth] = React.useState(!initialPanelKey)
  const [authError, setAuthError] = React.useState("")
  const [loginError, setLoginError] = React.useState("")
  const [loadError, setLoadError] = React.useState("")
  const [updatedAt, setUpdatedAt] = React.useState("")

  // Server state
  const [version, setVersion] = React.useState("")
  const [accounts, setAccounts] = React.useState<Account[]>([])
  const [config, setConfig] = React.useState<Config>(() => normalizeConfig(null))
  const [savedConfig, setSavedConfig] = React.useState<Config>(() => normalizeConfig(null))
  const [plans, setPlans] = React.useState<Plan[]>([])
  const [jobs, setJobs] = React.useState<Job[]>([])
  const [models, setModels] = React.useState<string[]>([])
  const [updates, setUpdates] = React.useState<AuditItem[]>([])
  const [audit, setAudit] = React.useState<AuditItem[]>([])
  const [notifications, setNotifications] = React.useState<AuditItem[]>([])
  const [guard, setGuard] = React.useState("")
  const [canPatch, setCanPatch] = React.useState(false)
  const [updatingBank, setUpdatingBank] = React.useState(false)
  const [requestsToday, setRequestsToday] = React.useState(0)
  const [jobsStale, setJobsStale] = React.useState(false)

  // UI state
  const [busy, setBusy] = React.useState<Record<string, boolean>>({})
  const [jobExpanded, setJobExpanded] = React.useState<Record<string, boolean>>({})
  const [jobsAll, setJobsAll] = React.useState(false)
  const [settingsConcurrencyDirty, setSettingsConcurrencyDirty] = React.useState(false)

  const [manualTest, setManualTest] = React.useState<TestConfig>(() => normalizeTest(null))
  const [manualTestTouched, setManualTestTouched] = React.useState(false)
  const [manualApply, setManualApply] = React.useState(false)
  const [manualSelection, setManualSelection] = React.useState<Set<string>>(() => new Set())

  const [overview, setOverview] = React.useState<OverviewState>({
    rows: [],
    total: 0,
    loading: false,
    loaded: false,
    error: "",
  })
  const [historyEpoch, setHistoryEpoch] = React.useState(0)

  // Overlays
  const [confirmState, setConfirmState] = React.useState<ConfirmDialogState>({
    open: false,
    options: null,
  })
  const confirmResolverRef = React.useRef<((value: boolean) => void) | null>(null)
  const [connDialogOpen, setConnDialogOpen] = React.useState(false)
  const [accountDrawerId, setAccountDrawerId] = React.useState("")
  const [detailId, setDetailId] = React.useState("")
  const [detailRefreshSeq, setDetailRefreshSeq] = React.useState(0)
  const [planEditor, setPlanEditor] = React.useState<PlanEditorState>({
    open: false,
    planId: null,
  })

  // Refs synced in effects for timers & callbacks
  const langRef = React.useRef(lang)
  const tabRef = React.useRef(tab)
  const connectedRef = React.useRef(connected)
  const jobsRef = React.useRef(jobs)
  const configRef = React.useRef(config)
  const requestsTodayRef = React.useRef(requestsToday)
  const manualTestTouchedRef = React.useRef(manualTestTouched)
  const manualTestRef = React.useRef(manualTest)
  const manualApplyRef = React.useRef(manualApply)
  const refreshingRef = React.useRef(refreshing)
  const busyRef = React.useRef(busy)
  const keySourceRef = React.useRef(keySource)
  const updatesRef = React.useRef(updates)
  const detailIdRef = React.useRef(detailId)

  React.useEffect(() => {
    langRef.current = lang
    tabRef.current = tab
    connectedRef.current = connected
    jobsRef.current = jobs
    configRef.current = config
    requestsTodayRef.current = requestsToday
    manualTestTouchedRef.current = manualTestTouched
    manualTestRef.current = manualTest
    manualApplyRef.current = manualApply
    refreshingRef.current = refreshing
    busyRef.current = busy
    keySourceRef.current = keySource
    updatesRef.current = updates
    detailIdRef.current = detailId
  })

  const stateSeqRef = React.useRef(0)
  const loadingStateRef = React.useRef(false)
  const pollingJobsRef = React.useRef(false)
  const jobsTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const bankTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null)

  const setTransport = React.useCallback((next: TransportState) => {
    transportRef.current = next
    setTransportState(next)
  }, [])

  const apiClient = React.useMemo(
    () =>
      createApiClient({
        getKey: () => keyRef.current,
        getLang: () => langRef.current,
        getTransport: () => transportRef.current,
        setTransport,
      }),
    [setTransport]
  )

  // Apply theme & lang
  React.useEffect(() => {
    const resolved = resolveTheme(themeMode)
    setResolvedTheme(resolved)
    applyDocumentTheme(resolved)
  }, [themeMode])

  React.useEffect(() => {
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN"
    document.title = getMessages(lang).app.title
  }, [lang])

  // Watch parent iframe theme, media query, storage & language
  React.useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)")
    const syncTheme = () => {
      if (themeMode !== "auto") return
      const resolved = resolveTheme("auto")
      setResolvedTheme(resolved)
      applyDocumentTheme(resolved)
    }
    media.addEventListener("change", syncTheme)
    window.addEventListener("storage", syncTheme)

    const observers: MutationObserver[] = []
    let frame: Window = window
    while (true) {
      try {
        if (frame.parent === frame) break
        frame = frame.parent
        const parentDoc = frame.document
        const themeObs = new MutationObserver(syncTheme)
        themeObs.observe(parentDoc.documentElement, {
          attributes: true,
          attributeFilter: ["data-theme", "data-theme-mode", "style", "class"],
        })
        observers.push(themeObs)

        const langObs = new MutationObserver(() => {
          const parentLang = parentDoc.documentElement.lang || ""
          if (!parentLang) return
          const next: Lang = parentLang.toLowerCase().startsWith("en") ? "en" : "zh-CN"
          setLang((prev) => (prev === next ? prev : next))
        })
        langObs.observe(parentDoc.documentElement, {
          attributes: true,
          attributeFilter: ["lang"],
        })
        observers.push(langObs)
      } catch {
        break
      }
    }

    return () => {
      media.removeEventListener("change", syncTheme)
      window.removeEventListener("storage", syncTheme)
      observers.forEach((o) => o.disconnect())
    }
  }, [themeMode])

  const selectTab = React.useCallback((next: TabId) => {
    // A deep link only belongs to the visit that requested it.
    if (next !== "history") setHistoryPreset(null)
    if (next !== "manual") setManualPreset(null)
    if (next !== "settings") setSettingsFocus(null)
    setTab(next)
  }, [])

  React.useEffect(() => {
    const onHashChange = () => {
      const next = canonicalTab((location.hash || "").replace(/^#/, ""))
      if (next) selectTab(next)
    }
    window.addEventListener("hashchange", onHashChange)
    return () => window.removeEventListener("hashchange", onHashChange)
  }, [selectTab])

  const stopJobsPolling = React.useCallback(() => {
    if (jobsTimerRef.current !== null) {
      clearTimeout(jobsTimerRef.current)
      jobsTimerRef.current = null
    }
  }, [])

  const stopBankPolling = React.useCallback(() => {
    if (bankTimerRef.current !== null) {
      clearInterval(bankTimerRef.current)
      bankTimerRef.current = null
    }
  }, [])

  const resolveConfirm = React.useCallback((accepted: boolean) => {
    const resolver = confirmResolverRef.current
    confirmResolverRef.current = null
    setConfirmState({ open: false, options: null })
    if (resolver) resolver(accepted)
  }, [])

  const confirm = React.useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      if (confirmResolverRef.current) {
        const prev = confirmResolverRef.current
        confirmResolverRef.current = null
        prev(false)
      }
      confirmResolverRef.current = resolve
      setConfirmState({ open: true, options })
    })
  }, [])

  const handleAuthLost = React.useCallback(
    (message?: string) => {
      stateSeqRef.current += 1
      loadingStateRef.current = false
      stopJobsPolling()
      stopBankPolling()
      setConnected(false)
      setNeedsAuth(true)
      setConnecting(false)
      setLoading(false)
      const text = message || getMessages(langRef.current).errors.authExpired
      setAuthError(text)
      setLoginError(text)
      if (keySourceRef.current !== "panel") keyRef.current = ""
      setKeySource("")
      setTransport({ mode: "", generation: "", sha: "" })
      setAccounts([])
      setPlans([])
      setJobs([])
      setJobExpanded({})
      setJobsStale(false)
      setUpdates([])
      setAudit([])
      setNotifications([])
      setGuard("")
      setUpdatingBank(false)
      setOverview({ rows: [], total: 0, loading: false, loaded: false, error: "" })
      setManualSelection(new Set())
      setConnDialogOpen(false)
      setAccountDrawerId("")
      setDetailId("")
      setPlanEditor({ open: false, planId: null })
      resolveConfirm(false)
    },
    [resolveConfirm, setTransport, stopBankPolling, stopJobsPolling]
  )

  const applyServerState = React.useCallback((data: StateResponse) => {
    const nextAccounts = arr(data.accounts).map(normalizeAccount)
    const nextConfig = normalizeConfig(data.config)
    const nextPlans = arr(data.plans).map(normalizePlan)
    const nextJobs = arr(data.jobs).map(normalizeJob)

    const prevRunning = new Set(
      jobsRef.current.filter((j) => j.status === "running").map((j) => j.id)
    )
    setJobExpanded((prev) => {
      let changed = false
      const next = { ...prev }
      for (const job of nextJobs) {
        if (prevRunning.has(job.id) && !(job.id in next)) {
          next[job.id] = true
          changed = true
        }
      }
      return changed ? next : prev
    })

    setAccounts(nextAccounts)
    setConfig(nextConfig)
    setSavedConfig(clone(nextConfig))
    setPlans(nextPlans)
    setJobs(nextJobs)
    setJobsStale(false)
    setVersion(String(data.version || ""))
    setModels(arr(data.models).map(String).filter(Boolean))
    const nextUpdates = arr(data.updates).map(normalizeAudit)
    updatesRef.current = nextUpdates
    setUpdates(nextUpdates)
    setAudit(arr(data.audit).map(normalizeAudit))
    setNotifications(arr(data.notifications).map(normalizeAudit))
    setGuard(String(data.guard || ""))
    setCanPatch(Boolean(data.can_patch))
    setUpdatingBank(Boolean(data.updating))
    setRequestsToday(Number(data.requests_today || 0))
    setUpdatedAt(fmtClock(langRef.current, Math.floor(Date.now() / 1000)))

    const idSet = new Set(
      nextAccounts.filter((a) => canCheckAccount(a, nextConfig)).map((a) => a.id)
    )
    setManualSelection((prev) => {
      let pruned = false
      for (const id of prev) {
        if (!idSet.has(id)) {
          pruned = true
          break
        }
      }
      if (!pruned) return prev
      const next = new Set<string>()
      for (const id of prev) if (idSet.has(id)) next.add(id)
      return next
    })

    if (!manualTestTouchedRef.current) {
      setManualTest(normalizeTest(nextConfig.test))
    }
  }, [])

  const loadOverview = React.useCallback(
    async (options?: { silent?: boolean }) => {
      setOverview((prev) => {
        if (prev.loading) return prev
        return options?.silent ? prev : { ...prev, loading: true }
      })
      try {
        const res = await apiClient.call<HistoryResponse>("history", { limit: 5, offset: 0 })
        const rows = arr(res.rows)
        setOverview({
          rows,
          total: Math.max(0, int(res.total, rows.length)),
          loading: false,
          loaded: true,
          error: "",
        })
      } catch (err) {
        if (err instanceof AuthError) {
          handleAuthLost(err.message)
          return
        }
        setOverview((prev) => ({
          ...prev,
          loading: false,
          error: friendlyError(langRef.current, err),
        }))
      }
    },
    [apiClient, handleAuthLost]
  )

  const loadState = React.useCallback(
    async (options?: { silent?: boolean }): Promise<boolean> => {
      const seq = ++stateSeqRef.current
      loadingStateRef.current = true
      if (!options?.silent) setLoading(true)
      try {
        const data = await apiClient.call<StateResponse>("state")
        if (seq !== stateSeqRef.current) return false
        applyServerState(data)
        setConnected(true)
        setNeedsAuth(false)
        setAuthError("")
        setLoadError("")
        return true
      } catch (err) {
        if (seq !== stateSeqRef.current) return false
        if (err instanceof AuthError) {
          handleAuthLost(err.message)
          return false
        }
        const errMsg = friendlyError(langRef.current, err)
        setLoadError(errMsg)
        if (!options?.silent) toast.error(errMsg)
        return false
      } finally {
        if (seq === stateSeqRef.current) {
          loadingStateRef.current = false
          setLoading(false)
          setConnecting(false)
        }
      }
    },
    [apiClient, applyServerState, handleAuthLost]
  )

  const showUpdateResult = React.useCallback(() => {
    const m = getMessages(langRef.current).settings
    const event = updatesRef.current[0]?.event
    if (event === "update_failed") toast.error(m.bankFailed)
    else if (event === "updated") toast.info(m.bankUpdated)
    else toast.success(m.bankUpToDate)
  }, [])

  const startBankPolling = React.useCallback(
    (active: boolean) => {
      if (!active) {
        stopBankPolling()
        return
      }
      if (bankTimerRef.current) return
      bankTimerRef.current = setInterval(async () => {
        if (!connectedRef.current || refreshingRef.current || pollingJobsRef.current) return
        const ok = await loadState({ silent: true })
        if (!ok) stopBankPolling()
      }, 2000)
    },
    [loadState, stopBankPolling]
  )

  const prevUpdatingBankRef = React.useRef(false)
  React.useEffect(() => {
    if (prevUpdatingBankRef.current && !updatingBank && connected) {
      stopBankPolling()
      showUpdateResult()
    }
    prevUpdatingBankRef.current = updatingBank
  }, [connected, showUpdateResult, stopBankPolling, updatingBank])

  React.useEffect(() => {
    return () => {
      stopJobsPolling()
      stopBankPolling()
    }
  }, [stopBankPolling, stopJobsPolling])

  const scheduleNextJobsPoll = React.useCallback(
    (immediate = false) => {
      stopJobsPolling()
      if (!connectedRef.current || document.hidden) return
      const running = jobsRef.current.some((j) => j.status === "running")
      const delay = immediate ? 0 : running ? 800 : 6000
      jobsTimerRef.current = setTimeout(() => {
        void pollJobsRef.current()
      }, delay)
    },
    [stopJobsPolling]
  )

  const pollJobsRef = React.useRef<() => Promise<void>>(async () => {})
  React.useEffect(() => {
    pollJobsRef.current = async () => {
      if (!connectedRef.current || pollingJobsRef.current || document.hidden) return
      if (refreshingRef.current || loadingStateRef.current || busyRef.current.parallel) {
        scheduleNextJobsPoll()
        return
      }
      const seq = stateSeqRef.current
      pollingJobsRef.current = true
      try {
        const res = await apiClient.call<JobsResponse>("jobs")
        if (!connectedRef.current || seq !== stateSeqRef.current || busyRef.current.parallel) return
        const nextJobs = arr(res.jobs).map(normalizeJob)
        const previous = new Map(jobsRef.current.map((job) => [job.id, job.status]))
        const finishedNow = nextJobs.filter(
          (job) =>
            job.status !== "running" && (!previous.has(job.id) || previous.get(job.id) === "running")
        )
        setJobsStale(false)
        if (
          typeof res.concurrency === "number" &&
          Number.isInteger(res.concurrency) &&
          res.concurrency >= 1 &&
          res.concurrency <= 32
        ) {
          const limit = res.concurrency
          setConfig((prev) => (prev.concurrency === limit ? prev : { ...prev, concurrency: limit }))
          setSavedConfig((prev) =>
            prev.concurrency === limit ? prev : { ...prev, concurrency: limit }
          )
        }
        if (res.requests_today !== undefined) {
          setRequestsToday(num(res.requests_today))
        }
        jobsRef.current = nextJobs
        setJobs(nextJobs)

        if (finishedNow.length > 0) {
          setJobExpanded((prev) => {
            const next = { ...prev }
            for (const job of finishedNow) {
              if (!(job.id in next)) next[job.id] = true
            }
            for (const id of Object.keys(next)) {
              if (!nextJobs.some((j) => j.id === id)) delete next[id]
            }
            return next
          })

          const ok = await loadState({ silent: true })
          if (!ok) return
          if (tabRef.current === "overview") {
            void loadOverview({ silent: true })
          } else {
            setOverview((prev) => ({ ...prev, loaded: false }))
          }
          setHistoryEpoch((e) => e + 1)
          if (detailIdRef.current) {
            setDetailRefreshSeq((s) => s + 1)
          }

          const l = langRef.current
          const jt = getMessages(l).jobs.toast
          for (const job of finishedNow) {
            const unfinished = num(job.failed) + num(job.skipped)
            const okCount = Math.max(0, num(job.total) - unfinished)
            if (job.status === "completed" && !job.failed) {
              toast.success(jt.completed, {
                description: fmtMsg(jt.completedDesc, { total: job.total }),
              })
            } else if (job.status === "skipped") {
              toast.info(checkError(l, "budget"))
            } else if (job.status === "partial") {
              toast.info(jt.partial, {
                description: fmtMsg(jt.partialDesc, { ok: okCount, unfinished }),
              })
            } else if (job.status === "cancelled") {
              toast.info(jt.cancelled)
            } else if (job.status === "interrupted") {
              toast.error(jt.interrupted)
            } else {
              toast.error(jt.failed, {
                description: job.failed
                  ? fmtMsg(jt.failedDesc, { failed: job.failed })
                  : jt.failedFallback,
              })
            }
          }
        }
      } catch (err) {
        if (seq !== stateSeqRef.current || !connectedRef.current) return
        if (err instanceof AuthError) handleAuthLost(err.message)
        else setJobsStale(true)
      } finally {
        pollingJobsRef.current = false
        scheduleNextJobsPoll()
      }
    }
  }, [apiClient, handleAuthLost, loadOverview, loadState, scheduleNextJobsPoll])

  React.useEffect(() => {
    if (!connected) {
      stopJobsPolling()
      return
    }
    scheduleNextJobsPoll(false)
    const onVis = () => scheduleNextJobsPoll(true)
    document.addEventListener("visibilitychange", onVis)
    return () => {
      document.removeEventListener("visibilitychange", onVis)
      stopJobsPolling()
    }
  }, [connected, scheduleNextJobsPoll, stopJobsPolling])

  React.useEffect(() => {
    if (!initialPanelKey) return
    let alive = true
    void (async () => {
      const ok = await loadState({ silent: true })
      if (!alive) return
      if (ok && tabRef.current === "overview") {
        void loadOverview()
      }
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const switchTab = React.useCallback(
    (next: TabId) => {
      const target = canonicalTab(next) || "overview"
      selectTab(target)
      store.set(TAB_KEY, target)
      try {
        history.replaceState(null, "", `#${target}`)
      } catch {
        // ignore
      }
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior })
      if (target === "overview" && connectedRef.current) {
        void loadOverview()
      }
    },
    [loadOverview, selectTab]
  )

  const openHistoryWith = React.useCallback(
    (filter: { account?: string; job?: string; days?: number }) => {
      navSeqRef.current += 1
      setHistoryPreset({ ...filter, seq: navSeqRef.current })
      setAccountDrawerId("")
      setDetailId("")
      switchTab("history")
    },
    [switchTab]
  )

  const openManualWith = React.useCallback(
    (filter: string) => {
      navSeqRef.current += 1
      setManualPreset({ filter, seq: navSeqRef.current })
      switchTab("manual")
    },
    [switchTab]
  )

  const openSettingsSection = React.useCallback(
    (section: SettingsSection, field?: SettingsFocus["field"]) => {
      navSeqRef.current += 1
      setSettingsFocus({ section, field, seq: navSeqRef.current })
      switchTab("settings")
    },
    [switchTab]
  )

  const cycleTheme = React.useCallback(() => {
    const order: ThemeMode[] = ["auto", "light", "dark"]
    setThemeMode((prev) => {
      const next = order[(order.indexOf(prev) + 1) % order.length]
      store.set(THEME_KEY, next)
      const actions = getMessages(langRef.current).app.actions
      const label =
        next === "auto"
          ? actions.themeAuto
          : next === "dark"
            ? actions.themeDark
            : actions.themeLight
      toast.info(fmtMsg(actions.themeChanged, { mode: label }))
      return next
    })
  }, [])

  const toggleLang = React.useCallback(() => {
    setLang((prev) => {
      const next: Lang = prev === "en" ? "zh-CN" : "en"
      store.set(LANG_KEY, next)
      return next
    })
  }, [])

  const runAction = React.useCallback(
    async (actionKey: string, fn: () => Promise<void>) => {
      if (busyRef.current[actionKey]) return
      setBusy((prev) => ({ ...prev, [actionKey]: true }))
      try {
        await fn()
      } catch (err) {
        if (err instanceof AuthError) handleAuthLost(err.message)
        else toast.error(friendlyError(langRef.current, err))
      } finally {
        setBusy((prev) => {
          const next = { ...prev }
          delete next[actionKey]
          return next
        })
      }
    },
    [handleAuthLost]
  )

  const loginWithKey = React.useCallback(
    async (rawKey: string): Promise<boolean> => {
      const m = getMessages(langRef.current)
      const trimmed = String(rawKey || "").trim()
      if (!trimmed) {
        setLoginError(m.app.login.emptyKey)
        return false
      }
      keyRef.current = trimmed
      setKeySource("manual")
      setTransport({ mode: "", generation: "", sha: "" })
      setConnecting(true)
      setNeedsAuth(false)
      setLoginError("")
      setAuthError("")
      const ok = await loadState({ silent: true })
      setConnecting(false)
      if (ok) {
        setConnDialogOpen(false)
        toast.success(m.app.login.connected)
        if (tabRef.current === "overview") void loadOverview()
        scheduleNextJobsPoll(false)
      }
      return ok
    },
    [loadOverview, loadState, scheduleNextJobsPoll, setTransport]
  )

  const refreshState = React.useCallback(async () => {
    if (refreshingRef.current) return
    setRefreshing(true)
    const ok = await loadState({ silent: true })
    if (ok && tabRef.current === "overview") {
      await loadOverview({ silent: true })
    }
    setRefreshing(false)
    if (ok) {
      toast.info(getMessages(langRef.current).app.login.refreshed)
      scheduleNextJobsPoll(false)
    } else if (!needsAuth && loadError) {
      toast.error(loadError)
    }
  }, [loadError, loadOverview, loadState, needsAuth, scheduleNextJobsPoll])

  const hasRunningJob = React.useMemo(
    () => jobs.some((job) => job.status === "running"),
    [jobs]
  )
  const runningJobCount = React.useMemo(
    () => jobs.filter((job) => job.status === "running").length,
    [jobs]
  )
  const parallelLocked = hasRunningJob || Boolean(busy.parallel) || settingsConcurrencyDirty

  const changeConcurrency = React.useCallback(
    async (limit: number) => {
      if (parallelLocked || limit === configRef.current.concurrency) return
      setBusy((prev) => ({ ...prev, parallel: true }))
      try {
        const res = await apiClient.call<{ concurrency: number }>("concurrency", { limit })
        if (Number.isInteger(res.concurrency) && res.concurrency >= 1 && res.concurrency <= 32) {
          setConfig((prev) => ({ ...prev, concurrency: res.concurrency }))
          setSavedConfig((prev) => ({ ...prev, concurrency: res.concurrency }))
        }
        toast.success(getMessages(langRef.current).jobs.toast.parallelSaved)
      } catch (err) {
        if (err instanceof AuthError) handleAuthLost(err.message)
        else toast.error(friendlyError(langRef.current, err))
      } finally {
        setBusy((prev) => {
          const next = { ...prev }
          delete next.parallel
          return next
        })
        scheduleNextJobsPoll(true)
      }
    },
    [apiClient, handleAuthLost, parallelLocked, scheduleNextJobsPoll]
  )

  const trackStartedJob = React.useCallback(
    async (res: { id?: string }) => {
      if (res?.id) {
        setJobExpanded((prev) => ({ ...prev, [res.id!]: true }))
      }
      await loadState({ silent: true })
      if (!connectedRef.current) return
      if (res?.id && jobsRef.current.some((j) => j.id === res.id && j.status !== "running")) {
        setHistoryEpoch((e) => e + 1)
        if (tabRef.current === "overview") void loadOverview({ silent: true })
        else setOverview((prev) => ({ ...prev, loaded: false }))
      }
      scheduleNextJobsPoll(true)
    },
    [loadOverview, loadState, scheduleNextJobsPoll]
  )

  const toggleObservation = React.useCallback(
    async (account: Account) => {
      if (!account.disabled || !account.isolation_key) return
      const m = getMessages(langRef.current)
      const apply = !account.observing
      if (apply) {
        const ok = await confirm({
          title: m.isolation.join,
          message: fmtMsg(m.isolation.joinConfirm, { name: accountNameText(account) }),
          confirmLabel: m.isolation.join,
        })
        if (!ok) return
      }
      await runAction(`observe:${account.id}`, async () => {
        const res = await apiClient.call<{ ok: boolean }>("observe", {
          account: account.id,
          id: account.isolation_key,
          apply,
        })
        if (res.ok !== true) throw new Error(m.errors.operation_failed)
        if (await loadState()) {
          toast.success(apply ? m.isolation.joined : m.isolation.left)
        }
      })
    },
    [apiClient, confirm, loadState, runAction]
  )

  const runTest = React.useCallback(
    async (ids: string[], options?: { test?: TestConfig; apply?: boolean }) => {
      if (busyRef.current.parallel) return
      const l = langRef.current
      const m = getMessages(l)
      const cfg = configRef.current
      const selected = new Set(uniqueValues(ids))
      const targets = accounts.filter((a) => selected.has(a.id) && canCheckAccount(a, cfg))
      const list = targets.map((a) => a.id)
      if (!list.length) {
        toast.error(selected.size ? m.errors.no_available_accounts : m.validation.selectOneToRun)
        return
      }
      const draft = options?.test || manualTestRef.current
      const isQuestion = draft.mode === "question"
      const question = isQuestion ? draft.question : undefined
      if (isQuestion && (!question?.prompt.trim() || !question.pattern.trim())) {
        toast.error(m.manual.question.required)
        return
      }
      const test = isQuestion
        ? { mode: draft.mode, model: draft.model.trim(), audio_model: "", audio_count: 0, rounds: 0 }
        : buildTest(draft)
      const issue = isQuestion ? modelNameIssue(l, test.model) : validateTest(l, test)
      if (issue) {
        toast.error(issue)
        return
      }
      const isolatedCount = targets.filter((a) => a.disabled).length
      const apply =
        !isQuestion &&
        isolatedCount < list.length &&
        cfg.allow_manual &&
        (options?.apply === undefined ? manualApplyRef.current : options.apply)
      const maxCalls = list.length * testCalls(test, cfg.audio_models).max
      if (!maxCalls) {
        toast.error(m.manual.cost.disabled)
        return
      }
      const ok = await confirm({
        title: m.confirm.startTitle,
        message:
          (question ? fmtMsg(m.manual.question.confirm, {
            name: question.name.trim() || m.labels.mode.question,
            model: test.model,
            prompt: question.prompt.slice(0, 100) + (question.prompt.length > 100 ? "…" : ""),
          }) : "") +
          fmtMsg(m.confirm.startMsg, { count: list.length, max: maxCalls }) +
          runBudgetNote(l, list.length, test, cfg, requestsTodayRef.current, isolatedCount) +
          (apply ? m.confirm.startApplyNote : ""),
        confirmLabel: m.confirm.startBtn,
        danger: apply && cfg.action === "auto",
      })
      if (!ok) return
      await runAction("run", async () => {
        const res = await apiClient.call<{ id?: string }>("run", {
          ids: list,
          test,
          question,
          apply,
          isolation_keys: Object.fromEntries(
            targets.filter((a) => a.disabled).map((a) => [a.id, a.isolation_key])
          ),
        })
        await trackStartedJob(res)
        if (connectedRef.current) {
          toast.info(fmtMsg(m.jobs.toast.submitted, { count: list.length }))
        }
      })
    },
    [accounts, apiClient, confirm, runAction, trackStartedJob]
  )

  const resetManualTest = React.useCallback(() => {
    setManualTest(normalizeTest(configRef.current.test))
    setManualTestTouched(false)
    toast.info(getMessages(langRef.current).jobs.toast.defaultsRestored)
  }, [])

  const cancelJob = React.useCallback(
    async (id: string) => {
      await runAction(`job:${id}`, async () => {
        await apiClient.call("cancel", { id })
        await loadState({ silent: true })
        toast.info(getMessages(langRef.current).jobs.toast.cancelReq)
        scheduleNextJobsPoll(false)
      })
    },
    [apiClient, loadState, runAction, scheduleNextJobsPoll]
  )

  const retryJob = React.useCallback(
    async (id: string) => {
      await runAction(`job:${id}`, async () => {
        const res = await apiClient.call<{ id?: string }>("retry", { id })
        await trackStartedJob(res)
        if (connectedRef.current) toast.info(getMessages(langRef.current).jobs.toast.retrySub)
      })
    },
    [apiClient, runAction, trackStartedJob]
  )

  const startPlan = React.useCallback(
    async (id: string) => {
      const plan = plans.find((p) => p.id === id)
      if (!plan) return
      const l = langRef.current
      const m = getMessages(l)
      const cfg = configRef.current
      const targets = planAccounts(accounts, cfg, plan)
      const count = targets.length
      if (!count) {
        toast.error(m.errors.no_available_accounts)
        return
      }
      const isolatedCount = targets.filter((a) => a.disabled).length
      const limit = count * testCalls(plan.test, cfg.audio_models).max
      const ok = await confirm({
        title: m.confirm.runPlanTitle,
        message:
          fmtMsg(m.confirm.runPlanMsg, { name: plan.name, count, max: limit }) +
          runBudgetNote(l, count, plan.test, cfg, requestsTodayRef.current, isolatedCount) +
          (isolatedCount < count ? m.confirm.startApplyNote : ""),
        confirmLabel: m.confirm.runPlanBtn,
      })
      if (!ok) return
      await runAction(`plan-start:${id}`, async () => {
        const res = await apiClient.call<{ id?: string }>("start_plan", { id })
        await trackStartedJob(res)
        if (connectedRef.current) toast.info(m.jobs.toast.planSub)
      })
    },
    [accounts, apiClient, confirm, plans, runAction, trackStartedJob]
  )

  const togglePlan = React.useCallback(
    async (id: string) => {
      const plan = plans.find((item) => item.id === id)
      if (!plan) return
      const ed = getMessages(langRef.current).schedule.editor
      await runAction(`plan-toggle:${id}`, async () => {
        await apiClient.call("plan", { plan: { ...plan, enabled: !plan.enabled } })
        await loadState({ silent: true })
        toast.success(plan.enabled ? ed.disabled : ed.enabled)
      })
    },
    [apiClient, loadState, plans, runAction]
  )

  const deletePlan = React.useCallback(
    async (id: string) => {
      const plan = plans.find((item) => item.id === id)
      const name = plan?.name || id
      const m = getMessages(langRef.current)
      const ok = await confirm({
        title: m.confirm.deletePlanTitle,
        message: fmtMsg(m.confirm.deletePlanMsg, { name }),
        confirmLabel: m.app.actions.delete,
        danger: true,
      })
      if (!ok) return
      await runAction(`plan-delete:${id}`, async () => {
        await apiClient.call("delete_plan", { id })
        await loadState({ silent: true })
        toast.success(m.schedule.editor.deleted)
      })
    },
    [apiClient, confirm, loadState, plans, runAction]
  )

  const savePlan = React.useCallback(
    async (plan: Omit<Plan, "id"> & { id?: string }) => {
      await apiClient.call("plan", { plan })
      setPlanEditor({ open: false, planId: null })
      await loadState({ silent: true })
      toast.success(getMessages(langRef.current).schedule.editor.saved)
    },
    [apiClient, loadState]
  )

  const saveConfig = React.useCallback(
    async (payload: Config): Promise<boolean> => {
      const m = getMessages(langRef.current)
      if (payload.action === "auto" && savedConfig.action !== "auto") {
        const ok = await confirm({
          title: m.confirm.enableAutoTitle,
          message: m.confirm.enableAutoMsg,
          confirmLabel: m.confirm.enableAutoBtn,
        })
        if (!ok) return false
      }
      let succeeded = false
      await runAction("config", async () => {
        await apiClient.call("config", { config: payload })
        await loadState({ silent: true })
        toast.success(m.settings.saved)
        succeeded = true
      })
      return succeeded
    },
    [apiClient, confirm, loadState, runAction, savedConfig.action]
  )

  const resumeGuard = React.useCallback(async () => {
    await runAction("resume", async () => {
      await apiClient.call("resume")
      await loadState({ silent: true })
      toast.success(getMessages(langRef.current).app.guard.resumed)
    })
  }, [apiClient, loadState, runAction])

  const updateBank = React.useCallback(async () => {
    await runAction("update", async () => {
      await apiClient.call("update")
      const fresh = await apiClient.call<StateResponse>("state")
      applyServerState(fresh)
      if (fresh.updating) {
        startBankPolling(true)
        toast.info(getMessages(langRef.current).settings.bankChecking)
      } else {
        showUpdateResult()
      }
    })
  }, [apiClient, applyServerState, runAction, showUpdateResult, startBankPolling])

  const sendTestNotification = React.useCallback(
    async (channel: NotifyChannel) => {
      await runAction(`notify:${channel}`, async () => {
        await apiClient.call("notify", { channel })
        await loadState({ silent: true })
        toast.success(getMessages(langRef.current).settings.notifyTriggered)
      })
    },
    [apiClient, loadState, runAction]
  )

  const acctById = React.useCallback(
    (id: string) => accounts.find((a) => a.id === id) || null,
    [accounts]
  )

  const acctLabel = React.useCallback(
    (value: string) => {
      const text = String(value || "")
      if (!text) return ""
      const found = accounts.find((a) => a.id === text || a.name === text)
      return found ? found.name || found.id : text
    },
    [accounts]
  )

  const restoreAccount = React.useCallback(
    async (id: string) => {
      const account = acctById(id)
      const name = account ? accountNameText(account) : id
      const c = getMessages(langRef.current).confirm
      const ok = await confirm({
        title: c.restoreTitle,
        message:
          account && account.original !== null
            ? fmtMsg(c.restoreMsgWithOrig, { name, orig: account.original })
            : fmtMsg(c.restoreMsgNoOrig, { name }),
        confirmLabel: c.restoreBtn,
      })
      if (!ok) return
      await runAction(`restore:${id}`, async () => {
        await apiClient.call("restore", { id })
        await loadState({ silent: true })
        toast.success(c.restored)
      })
    },
    [acctById, apiClient, confirm, loadState, runAction]
  )

  const releaseAccount = React.useCallback(
    async (id: string) => {
      const account = acctById(id)
      const name = account ? accountNameText(account) : id
      const m = getMessages(langRef.current)
      const ok = await confirm({
        title: m.confirm.releaseTitle,
        message: fmtMsg(m.confirm.releaseMsg, { name }),
        confirmLabel: m.app.actions.confirm,
      })
      if (!ok) return
      await runAction(`release:${id}`, async () => {
        await apiClient.call("release", { id })
        await loadState({ silent: true })
        toast.success(m.confirm.released)
      })
    },
    [acctById, apiClient, confirm, loadState, runAction]
  )

  const restoreAll = React.useCallback(async () => {
    const ownedCount = accounts.filter(isAccountOwned).length
    const c = getMessages(langRef.current).confirm
    const ok = await confirm({
      title: c.restoreAllTitle,
      message: fmtMsg(c.restoreAllMsg, { count: ownedCount }),
      confirmLabel: c.restoreAllBtn,
    })
    if (!ok) return
    await runAction("restore-all", async () => {
      await apiClient.call("restore", {})
      await loadState({ silent: true })
      toast.success(c.restoredAll)
    })
  }, [accounts, apiClient, confirm, loadState, runAction])

  const toggleJobExpanded = React.useCallback((jobId: string, currentExpanded: boolean) => {
    setJobExpanded((prev) => ({ ...prev, [jobId]: !currentExpanded }))
  }, [])

  const openAccountDrawer = React.useCallback((id: string) => setAccountDrawerId(id), [])
  const closeAccountDrawer = React.useCallback(() => setAccountDrawerId(""), [])
  const openDetail = React.useCallback((id: string) => {
    if (id) setDetailId(id)
  }, [])
  const closeDetail = React.useCallback(() => setDetailId(""), [])
  const openPlanEditor = React.useCallback(
    (planId: string | null, templateKey?: "daily" | "watch" | "light") => {
      setPlanEditor({ open: true, planId, templateKey })
    },
    []
  )
  const closePlanEditor = React.useCallback(() => {
    setPlanEditor({ open: false, planId: null })
  }, [])

  const value: SentinelContextValue = {
    lang,
    msg,
    isEmbedded,
    themeMode,
    resolvedTheme,
    cycleTheme,
    toggleLang,
    tab,
    switchTab,
    historyPreset,
    openHistoryWith,
    manualPreset,
    openManualWith,
    settingsFocus,
    openSettingsSection,
    keySource,
    connected,
    connecting,
    loading,
    refreshing,
    needsAuth,
    authError,
    loginError,
    loadError,
    updatedAt,
    transport,
    loginWithKey,
    refreshState,
    version,
    accounts,
    config,
    savedConfig,
    plans,
    jobs,
    models,
    updates,
    audit,
    notifications,
    guard,
    canPatch,
    updatingBank,
    requestsToday,
    jobsStale,
    runningJobCount,
    hasRunningJob,
    busy,
    acctById,
    acctLabel,
    apiCall: apiClient.call,
    handleAuthLost,
    jobExpanded,
    toggleJobExpanded,
    jobsAll,
    setJobsAll,
    settingsConcurrencyDirty,
    setSettingsConcurrencyDirty,
    parallelLocked,
    manualTest,
    setManualTest,
    manualTestTouched,
    setManualTestTouched,
    manualApply,
    setManualApply,
    manualSelection,
    setManualSelection,
    resetManualTest,
    overview,
    loadOverview,
    historyEpoch,
    changeConcurrency,
    toggleObservation,
    runTest,
    cancelJob,
    retryJob,
    startPlan,
    togglePlan,
    deletePlan,
    savePlan,
    saveConfig,
    resumeGuard,
    updateBank,
    sendTestNotification,
    restoreAccount,
    releaseAccount,
    restoreAll,
    loadState,
    confirmState,
    confirm,
    resolveConfirm,
    connDialogOpen,
    setConnDialogOpen,
    accountDrawerId,
    openAccountDrawer,
    closeAccountDrawer,
    detailId,
    openDetail,
    closeDetail,
    detailRefreshSeq,
    planEditor,
    openPlanEditor,
    closePlanEditor,
  }

  return <SentinelContext.Provider value={value}>{children}</SentinelContext.Provider>
}

export function useSentinel(): SentinelContextValue {
  const ctx = React.useContext(SentinelContext)
  if (!ctx) throw new Error("useSentinel must be used within SentinelProvider")
  return ctx
}
