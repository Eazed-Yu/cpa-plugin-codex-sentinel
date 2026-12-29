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
  clone,
  fmtClock,
  int,
  isAccountOwned,
  normalizeAccount,
  normalizeAudit,
  normalizeConfig,
  normalizeJob,
  normalizePlan,
  normalizeTest,
  num,
  runBudgetNote,
  testCalls,
  testNote,
  uniqueValues,
  validateTest,
} from "@/lib/format"
import { canonicalTab, checkError, friendlyError, tr } from "@/lib/i18n"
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

interface SentinelContextValue {
  // Locale & theme
  lang: Lang
  isEmbedded: boolean
  themeMode: ThemeMode
  resolvedTheme: ResolvedTheme
  t: (zh: string, en: string) => string
  cycleTheme: () => void
  toggleLang: () => void

  // Navigation
  tab: TabId
  switchTab: (tab: TabId) => void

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

  // Settings cross-tab coordination (parallelism lock)
  settingsConcurrencyDirty: boolean
  setSettingsConcurrencyDirty: React.Dispatch<React.SetStateAction<boolean>>
  parallelLocked: boolean

  // Manual test state (persisted across tab switches)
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
  const [themeMode, setThemeMode] = React.useState<ThemeMode>(() => readStoredThemeMode())
  const [resolvedTheme, setResolvedTheme] = React.useState<ResolvedTheme>(() =>
    resolveTheme(readStoredThemeMode())
  )
  const [tab, setTab] = React.useState<TabId>(() => {
    const hashTab = canonicalTab((location.hash || "").replace(/^#/, ""))
    const storedTab = canonicalTab(store.get(TAB_KEY))
    return hashTab || storedTab || "overview"
  })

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

  // UI & cross-tab state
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

  // Refs to avoid stale closures in polling timers
  const langRef = React.useRef(lang)
  langRef.current = lang
  const tabRef = React.useRef(tab)
  tabRef.current = tab
  const connectedRef = React.useRef(connected)
  connectedRef.current = connected
  const jobsRef = React.useRef(jobs)
  jobsRef.current = jobs
  const configRef = React.useRef(config)
  configRef.current = config
  const requestsTodayRef = React.useRef(requestsToday)
  requestsTodayRef.current = requestsToday
  const manualTestTouchedRef = React.useRef(manualTestTouched)
  manualTestTouchedRef.current = manualTestTouched
  const manualTestRef = React.useRef(manualTest)
  manualTestRef.current = manualTest
  const manualApplyRef = React.useRef(manualApply)
  manualApplyRef.current = manualApply
  const refreshingRef = React.useRef(refreshing)
  refreshingRef.current = refreshing
  const busyRef = React.useRef(busy)
  busyRef.current = busy
  const stateSeqRef = React.useRef(0)
  const loadingStateRef = React.useRef(false)
  const pollingJobsRef = React.useRef(false)
  const jobsTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const bankTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null)
  const keySourceRef = React.useRef(keySource)
  keySourceRef.current = keySource
  const updatesRef = React.useRef(updates)
  updatesRef.current = updates
  const detailIdRef = React.useRef(detailId)
  detailIdRef.current = detailId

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

  const t = React.useCallback((zh: string, en: string) => tr(lang, zh, en), [lang])

  // Apply theme & lang to document
  React.useEffect(() => {
    const resolved = resolveTheme(themeMode)
    setResolvedTheme(resolved)
    applyDocumentTheme(resolved)
  }, [themeMode])

  React.useEffect(() => {
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN"
    document.title = tr(lang, "Codex Sentinel · 管理台", "Codex Sentinel · Console")
  }, [lang])

  // Watch parent iframe theme, media query and localStorage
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
          const next: Lang = parentLang.toLowerCase().startsWith("zh") ? "zh-CN" : "en"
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

  // Hash navigation sync
  React.useEffect(() => {
    const onHashChange = () => {
      const next = canonicalTab((location.hash || "").replace(/^#/, ""))
      if (next) setTab(next)
    }
    window.addEventListener("hashchange", onHashChange)
    return () => window.removeEventListener("hashchange", onHashChange)
  }, [])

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
      const msg =
        message ||
        tr(
          langRef.current,
          "管理密钥无效或已失效，请重新输入。",
          "The management key is missing or invalid. Enter it again."
        )
      setAuthError(msg)
      setLoginError(msg)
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

    const idSet = new Set(nextAccounts.map((a) => a.id))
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
        const msg = friendlyError(langRef.current, err)
        setLoadError(msg)
        if (!options?.silent) toast.error(msg)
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
    const l = langRef.current
    const event = updatesRef.current[0]?.event
    if (event === "update_failed") {
      toast.error(tr(l, "更新失败，继续使用原参考库。", "Update failed. Keeping the last bank."))
    } else if (event === "updated") {
      toast.info(
        tr(
          l,
          "已更新，自动调整已暂停，请复核。",
          "Updated. Review the new bank before resuming priority changes."
        )
      )
    } else {
      toast.success(tr(l, "参考库已是最新", "Reference bank is up to date"))
    }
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
        if (!ok) {
          stopBankPolling()
          return
        }
        // Check latest updating flag via ref-updated state in next check; fetch directly
      }, 2000)
    },
    [loadState, stopBankPolling]
  )

  // Stop bank polling when updatingBank finishes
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

  // Jobs polling loop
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
        for (const job of finishedNow) {
          const unfinished = num(job.failed) + num(job.skipped)
          const okCount = Math.max(0, num(job.total) - unfinished)
          if (job.status === "completed" && !job.failed) {
            toast.success(tr(l, "检测任务完成", "Job completed"), {
              description: tr(l, `共 ${job.total} 个账号`, `${job.total} accounts`),
            })
          } else if (job.status === "skipped") {
            toast.info(checkError(l, "budget"))
          } else if (job.status === "partial") {
            toast.info(tr(l, "任务部分完成", "Job partially completed"), {
              description: tr(
                l,
                `完成 ${okCount} · 未完成 ${unfinished}`,
                `${okCount} completed · ${unfinished} unfinished`
              ),
            })
          } else if (job.status === "cancelled") {
            toast.info(tr(l, "检测任务已取消", "Job cancelled"))
          } else if (job.status === "interrupted") {
            toast.error(tr(l, "检测任务已中断", "Job interrupted"))
          } else {
            toast.error(tr(l, "检测任务失败", "Job failed"), {
              description: job.failed
                ? tr(l, `未完成 ${job.failed} 个账号`, `${job.failed} unfinished accounts`)
                : tr(l, "请检查操作记录。", "Check the activity log."),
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

  // Kick off / stop polling based on connected & visibility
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

  // Initial auto-connect if CPAMC key exists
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
      setTab(target)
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
    [loadOverview]
  )

  const cycleTheme = React.useCallback(() => {
    const order: ThemeMode[] = ["auto", "light", "dark"]
    setThemeMode((prev) => {
      const next = order[(order.indexOf(prev) + 1) % order.length]
      store.set(THEME_KEY, next)
      const label =
        next === "auto"
          ? tr(langRef.current, "自动", "Auto")
          : next === "dark"
            ? tr(langRef.current, "深色", "Dark")
            : tr(langRef.current, "浅色", "Light")
      toast.info(`${tr(langRef.current, "主题：", "Theme: ")}${label}`)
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
      const trimmed = String(rawKey || "").trim()
      if (!trimmed) {
        setLoginError(tr(langRef.current, "请输入管理密钥。", "Enter the management key."))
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
        toast.success(tr(langRef.current, "已连接", "Connected"))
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
      toast.info(tr(langRef.current, "数据已刷新", "Data refreshed"))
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
        toast.success(tr(langRef.current, "已保存并发上限", "Parallel limit saved"))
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

  const runTest = React.useCallback(
    async (ids: string[], options?: { test?: TestConfig; apply?: boolean }) => {
      if (busyRef.current.parallel) return
      const l = langRef.current
      const list = uniqueValues(ids)
      if (!list.length) {
        toast.error(tr(l, "请至少选择一个账号。", "Select at least one account."))
        return
      }
      const test = buildTest(options?.test || manualTestRef.current)
      const issue = validateTest(l, test)
      if (issue) {
        toast.error(issue)
        return
      }
      const cfg = configRef.current
      const apply =
        cfg.allow_manual && (options?.apply === undefined ? manualApplyRef.current : options.apply)
      const maxCalls = list.length * testCalls(test, cfg.audio_models).max
      if (!maxCalls) {
        toast.error(testNote(l, test, cfg.audio_models, cfg.budget, requestsTodayRef.current))
        return
      }
      const ok = await confirm({
        title: tr(l, "开始检测", "Start test"),
        message:
          tr(
            l,
            `已选 ${list.length} 个账号，最多发起 ${maxCalls} 次模型调用。`,
            `${list.length} accounts, up to ${maxCalls} model calls.`
          ) +
          runBudgetNote(l, list.length, test, cfg, requestsTodayRef.current) +
          (apply ? tr(l, "结果会计入账号状态。", " Results count toward account status.") : ""),
        confirmLabel: tr(l, "开始", "Start"),
        danger: apply && cfg.action === "auto",
      })
      if (!ok) return
      await runAction("run", async () => {
        const res = await apiClient.call<{ id?: string }>("run", { ids: list, test, apply })
        await trackStartedJob(res)
        if (connectedRef.current) {
          toast.info(
            tr(l, `已提交 ${list.length} 个账号`, `Submitted ${list.length} accounts`)
          )
        }
      })
    },
    [apiClient, confirm, runAction, trackStartedJob]
  )

  const resetManualTest = React.useCallback(() => {
    setManualTest(normalizeTest(configRef.current.test))
    setManualTestTouched(false)
    toast.info(tr(langRef.current, "已恢复默认检测配置", "Restored the default test setup"))
  }, [])

  const cancelJob = React.useCallback(
    async (id: string) => {
      await runAction(`job:${id}`, async () => {
        await apiClient.call("cancel", { id })
        await loadState({ silent: true })
        toast.info(tr(langRef.current, "已请求取消任务", "Cancellation requested"))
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
        if (connectedRef.current) {
          toast.info(
            tr(
              langRef.current,
              "已提交重试，结果不计入调权",
              "Retry submitted. Priority will not change."
            )
          )
        }
      })
    },
    [apiClient, runAction, trackStartedJob]
  )

  const startPlan = React.useCallback(
    async (id: string) => {
      const plan = plans.find((p) => p.id === id)
      if (!plan) return
      const l = langRef.current
      const cfg = configRef.current
      const count = accounts.filter(
        (a) =>
          (!plan.include.length || plan.include.includes(a.id)) &&
          !plan.exclude.includes(a.id) &&
          (!plan.subscription || plan.subscription === a.subscription)
      ).length
      const limit = count * testCalls(plan.test, cfg.audio_models).max
      const ok = await confirm({
        title: tr(l, "立即执行巡检", "Run inspection now"),
        message:
          tr(
            l,
            `计划「${plan.name}」覆盖 ${count} 个账号，最多调用 ${limit} 次。结果会计入账号状态。`,
            `Plan ${plan.name} covers ${count} accounts, up to ${limit} calls. Results count toward account status.`
          ) + runBudgetNote(l, count, plan.test, cfg, requestsTodayRef.current),
        confirmLabel: tr(l, "执行", "Run"),
      })
      if (!ok) return
      await runAction(`plan-start:${id}`, async () => {
        const res = await apiClient.call<{ id?: string }>("start_plan", { id })
        await trackStartedJob(res)
        if (connectedRef.current) toast.info(tr(l, "计划已提交", "Plan submitted"))
      })
    },
    [accounts, apiClient, confirm, plans, runAction, trackStartedJob]
  )

  const togglePlan = React.useCallback(
    async (id: string) => {
      const plan = plans.find((item) => item.id === id)
      if (!plan) return
      await runAction(`plan-toggle:${id}`, async () => {
        await apiClient.call("plan", { plan: { ...plan, enabled: !plan.enabled } })
        await loadState({ silent: true })
        toast.success(
          plan.enabled
            ? tr(langRef.current, "计划已停用", "Plan disabled")
            : tr(langRef.current, "计划已启用", "Plan enabled")
        )
      })
    },
    [apiClient, loadState, plans, runAction]
  )

  const deletePlan = React.useCallback(
    async (id: string) => {
      const plan = plans.find((item) => item.id === id)
      const name = plan?.name || id
      const l = langRef.current
      const ok = await confirm({
        title: tr(l, "删除计划", "Delete plan"),
        message: tr(
          l,
          `将删除计划「${name}」。已产生的历史记录会保留。`,
          `Delete the plan "${name}". Existing history is kept.`
        ),
        confirmLabel: tr(l, "删除", "Delete"),
        danger: true,
      })
      if (!ok) return
      await runAction(`plan-delete:${id}`, async () => {
        await apiClient.call("delete_plan", { id })
        await loadState({ silent: true })
        toast.success(tr(l, "计划已删除", "Plan deleted"))
      })
    },
    [apiClient, confirm, loadState, plans, runAction]
  )

  const savePlan = React.useCallback(
    async (plan: Omit<Plan, "id"> & { id?: string }) => {
      await apiClient.call("plan", { plan })
      setPlanEditor({ open: false, planId: null })
      await loadState({ silent: true })
      toast.success(tr(langRef.current, "计划已保存", "Plan saved"))
    },
    [apiClient, loadState]
  )

  const saveConfig = React.useCallback(
    async (payload: Config): Promise<boolean> => {
      const l = langRef.current
      if (payload.action === "auto" && savedConfig.action !== "auto") {
        const ok = await confirm({
          title: tr(l, "开启自动处理？", "Turn on automatic handling?"),
          message: tr(
            l,
            "确认异常后会调低账号在 CPA 的优先级，恢复后自动还原。",
            "Confirmed abnormal accounts get a lower priority in CPA, restored after recovery."
          ),
          confirmLabel: tr(l, "开启", "Turn on"),
        })
        if (!ok) return false
      }
      let succeeded = false
      await runAction("config", async () => {
        await apiClient.call("config", { config: payload })
        await loadState({ silent: true })
        toast.success(tr(l, "设置已保存", "Settings saved"))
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
      toast.success(
        tr(langRef.current, "已确认并恢复自动操作", "Acknowledged; automatic actions resumed")
      )
    })
  }, [apiClient, loadState, runAction])

  const updateBank = React.useCallback(async () => {
    await runAction("update", async () => {
      await apiClient.call("update")
      const fresh = await apiClient.call<StateResponse>("state")
      applyServerState(fresh)
      if (fresh.updating) {
        startBankPolling(true)
        toast.info(tr(langRef.current, "正在检查参考库更新…", "Checking the reference bank…"))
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
        toast.success(tr(langRef.current, "已触发测试通知", "Test notification triggered"))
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
      const l = langRef.current
      const detail =
        account && account.original !== null
          ? tr(l, `到原始值 ${account.original}。`, ` to the original value ${account.original}.`)
          : tr(l, "到原始值。", " to its original value.")
      const ok = await confirm({
        title: tr(l, "恢复优先级", "Restore account priority"),
        message: tr(l, `将把「${name}」的优先级恢复`, `Restore the priority of "${name}"`) + detail,
        confirmLabel: tr(l, "恢复", "Restore"),
      })
      if (!ok) return
      await runAction(`restore:${id}`, async () => {
        await apiClient.call("restore", { id })
        await loadState({ silent: true })
        toast.success(tr(l, "已恢复该账号的优先级", "Account priority restored"))
      })
    },
    [acctById, apiClient, confirm, loadState, runAction]
  )

  const releaseAccount = React.useCallback(
    async (id: string) => {
      const account = acctById(id)
      const name = account ? accountNameText(account) : id
      const l = langRef.current
      const ok = await confirm({
        title: tr(l, "改为手动管理", "Manage by hand"),
        message: tr(
          l,
          `插件将不再管理「${name}」的优先级；现在的优先级保持不变。`,
          `The plugin will stop managing the priority of "${name}". Its current host priority stays unchanged.`
        ),
        confirmLabel: tr(l, "确定", "Confirm"),
      })
      if (!ok) return
      await runAction(`release:${id}`, async () => {
        await apiClient.call("release", { id })
        await loadState({ silent: true })
        toast.success(tr(l, "已改为手动管理", "Now managed by hand"))
      })
    },
    [acctById, apiClient, confirm, loadState, runAction]
  )

  const restoreAll = React.useCallback(async () => {
    const ownedCount = accounts.filter(isAccountOwned).length
    const l = langRef.current
    const ok = await confirm({
      title: tr(l, "恢复全部账号", "Restore all accounts"),
      message: tr(
        l,
        `会暂停自动处理，并恢复 ${ownedCount} 个账号。手动改过的不会被覆盖。`,
        `Pause automatic changes and restore ${ownedCount} managed accounts. Manual changes will be preserved.`
      ),
      confirmLabel: tr(l, "全部恢复", "Restore all"),
    })
    if (!ok) return
    await runAction("restore-all", async () => {
      await apiClient.call("restore", {})
      await loadState({ silent: true })
      toast.success(tr(l, "已恢复全部账号的优先级", "All account priorities restored"))
    })
  }, [accounts, apiClient, confirm, loadState, runAction])

  const toggleJobExpanded = React.useCallback((jobId: string, currentExpanded: boolean) => {
    setJobExpanded((prev) => ({ ...prev, [jobId]: !currentExpanded }))
  }, [])

  const openAccountDrawer = React.useCallback((id: string) => {
    setAccountDrawerId(id)
  }, [])
  const closeAccountDrawer = React.useCallback(() => {
    setAccountDrawerId("")
  }, [])

  const openDetail = React.useCallback((id: string) => {
    if (!id) return
    setDetailId(id)
  }, [])
  const closeDetail = React.useCallback(() => {
    setDetailId("")
  }, [])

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
    isEmbedded,
    themeMode,
    resolvedTheme,
    t,
    cycleTheme,
    toggleLang,
    tab,
    switchTab,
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
