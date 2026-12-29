import type { Lang, ResolvedTheme, ThemeMode } from "@/types/api"

export const STORE_PREFIX = "cpa-codex-sentinel."
export const LANG_KEY = STORE_PREFIX + "lang"
export const THEME_KEY = STORE_PREFIX + "theme"
export const TAB_KEY = STORE_PREFIX + "tab"

export const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(key, String(value))
    } catch {
      // ignore sandboxed storage errors
    }
  },
  remove(key: string): void {
    try {
      localStorage.removeItem(key)
    } catch {
      // ignore
    }
  },
}

export function isInIframe(): boolean {
  try {
    return window.parent !== window
  } catch {
    return true
  }
}

export function derivePrefix(): string {
  const path = location.pathname || ""
  for (const marker of ["/v0/", "/v8/"]) {
    const index = path.indexOf(marker)
    if (index >= 0) return path.slice(0, index)
  }
  return ""
}

// CPAMC / CPAMP store values as JSON, optionally XOR-obfuscated with enc::v1:: / enc::v2::.
export function panelValue(name: string): Record<string, unknown> | null {
  try {
    const raw = store.get(name)
    if (raw === null || raw === undefined) return null
    const prefix = /^enc::v([12])::/.exec(raw)
    if (!prefix) {
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null
    }
    const scopes =
      prefix[1] === "1"
        ? [location.host + "|" + navigator.userAgent]
        : [location.host, "v2|" + location.host]
    const bytes = Uint8Array.from(atob(raw.slice(prefix[0].length)), (c) => c.charCodeAt(0))
    for (const scope of scopes) {
      const secret = new TextEncoder().encode("cli-proxy-api-webui::secure-storage|" + scope)
      const decoded = bytes.map((byte, i) => byte ^ secret[i % secret.length])
      try {
        const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decoded))
        return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null
      } catch {
        // try next scope
      }
    }
  } catch {
    // ignore malformed storage
  }
  return null
}

function panelStateField(name: string, field: string): unknown {
  const value = panelValue(name)
  const state = value?.state
  if (!state || typeof state !== "object") return undefined
  return (state as Record<string, unknown>)[field]
}

export function panelAuthKey(): string {
  const key = panelStateField("cli-proxy-auth", "managementKey")
  return typeof key === "string" ? key.trim() : ""
}

export function detectLang(): Lang {
  const stored = !isInIframe() ? store.get(LANG_KEY) : null
  if (stored === "zh-CN" || stored === "en") return stored
  const panelLang = panelStateField("cli-proxy-language", "language")
  if (typeof panelLang === "string" && panelLang) {
    return panelLang.toLowerCase().startsWith("zh") ? "zh-CN" : "en"
  }
  try {
    const parentLang = window.parent.document.documentElement.lang
    if (parentLang) return parentLang.toLowerCase().startsWith("zh") ? "zh-CN" : "en"
  } catch {
    // cross-origin parent
  }
  return (navigator.language || "zh").toLowerCase().startsWith("zh") ? "zh-CN" : "en"
}

export function panelTheme(): ResolvedTheme | "" {
  const theme = panelStateField("cli-proxy-theme", "theme")
  if (theme === "dark" || theme === "white" || theme === "light") return theme
  return ""
}

export function ancestorTheme(): ResolvedTheme | "" {
  let frame: Window = window
  const seen: Window[] = []
  try {
    while (frame.parent !== frame) {
      frame = frame.parent
      seen.push(frame)
    }
  } catch {
    // cross-origin parent
  }
  for (const target of seen) {
    try {
      const root = target.document.documentElement
      const direct = root.dataset?.theme
      if (direct === "dark" || direct === "white" || direct === "light") return direct
      const mode = root.dataset?.themeMode
      if (mode === "dark" || mode === "light") return mode
    } catch {
      // ignore
    }
  }
  return ""
}

export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === "light" || mode === "dark") return mode
  const fromAncestor = ancestorTheme()
  if (fromAncestor) return fromAncestor
  const fromPanel = panelTheme()
  if (fromPanel) return fromPanel
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

export function readStoredThemeMode(): ThemeMode {
  const stored = !isInIframe() ? store.get(THEME_KEY) : null
  if (stored === "auto" || stored === "light" || stored === "dark") return stored
  return "auto"
}

export function applyDocumentTheme(resolved: ResolvedTheme): void {
  const root = document.documentElement
  root.dataset.theme = resolved
  root.classList.toggle("dark", resolved === "dark")
}
