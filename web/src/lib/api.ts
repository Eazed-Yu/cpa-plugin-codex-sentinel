import { derivePrefix } from "@/lib/cpa-auth"
import { arr } from "@/lib/format"
import { tr } from "@/lib/i18n"
import type { Lang, TransportState } from "@/types/api"

export const PLUGIN_ID = "cpa-codex-sentinel"
export const V8_API_PATH = `/v8/management/plugin-routes/${PLUGIN_ID}/sentinel/api`
export const PLUGINS_PATH = "/v8/management/plugins"

export const PREFIX = derivePrefix()

export function endpointLabel(): string {
  return PREFIX + V8_API_PATH
}

export class AuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AuthError"
  }
}

export class ApiError extends Error {
  code: string
  status: number

  constructor(message: string, code = "", status = 0) {
    super(message)
    this.name = "ApiError"
    this.code = code
    this.status = status
  }
}

interface HttpResult {
  status: number
  ok: boolean
  data: Record<string, unknown> | null
  text: string
}

function errorFromResponse(res: HttpResult): ApiError {
  const data = res.data
  const code = data && typeof data.error === "string" ? data.error : ""
  const message =
    (data && typeof data.message === "string" && data.message) ||
    (data && typeof data.error === "string" && data.error) ||
    (res.text ? res.text.slice(0, 300) : "") ||
    `HTTP ${res.status}`
  return new ApiError(message, code, res.status)
}

export interface ApiClientDeps {
  getKey: () => string
  getLang: () => Lang
  getTransport: () => TransportState
  setTransport: (next: TransportState) => void
}

export function createApiClient(deps: ApiClientDeps) {
  async function httpJson(
    method: "GET" | "POST",
    url: string,
    body?: string,
    extraHeaders?: Record<string, string>,
    timeoutMs = 30_000
  ): Promise<HttpResult> {
    const lang = deps.getLang()
    const key = deps.getKey()
    if (!key) {
      throw new AuthError(tr(lang, "需要填写 CPA 管理密钥。", "A CPA management key is required."))
    }
    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: `Bearer ${key}`,
      ...extraHeaders,
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json"
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let response: Response
    let text: string
    try {
      response = await fetch(url, {
        method,
        headers,
        body,
        signal: controller.signal,
        cache: "no-store",
        credentials: "same-origin",
      })
      text = await response.text()
    } catch (err) {
      clearTimeout(timer)
      if (err instanceof Error && err.name === "AbortError") {
        throw new Error(
          tr(lang, "请求超时，请稍后重试。", "The request timed out. Please try again."),
          { cause: err }
        )
      }
      throw new Error(
        tr(
          lang,
          "无法连接服务，请检查网络或 CPA 状态。",
          "Could not reach the service. Check the network or CPA status."
        ),
        { cause: err }
      )
    }
    clearTimeout(timer)
    let data: Record<string, unknown> | null
    try {
      const parsed = text ? JSON.parse(text) : {}
      data = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null
    } catch {
      data = null
    }
    if (response.status === 401) {
      throw new AuthError(
        tr(
          lang,
          "管理密钥无效或已失效，请重新输入。",
          "The management key is invalid or has expired. Enter it again."
        )
      )
    }
    return { status: response.status, ok: response.ok, data, text }
  }

  // Never downgrade a failed v8 ownership check to an unscoped request.
  async function resolveTransport(): Promise<TransportState> {
    const lang = deps.getLang()
    const res = await httpJson("GET", PREFIX + PLUGINS_PATH, undefined, undefined, 15_000)
    if (!res.ok) throw errorFromResponse(res)
    const plugins = arr(res.data?.plugins as Array<Record<string, unknown>> | undefined)
    const entry = plugins.find((p) => p.id === PLUGIN_ID && Boolean(p.registered))
    if (!entry?.runtime_generation) {
      throw new Error(
        tr(lang, "插件尚未注册，请刷新。", "Plugin is not registered. Refresh the page.")
      )
    }
    const next: TransportState = {
      mode: "v8",
      generation: String(entry.runtime_generation),
      sha: typeof entry.artifact_sha256 === "string" ? entry.artifact_sha256 : "",
    }
    deps.setTransport(next)
    return next
  }

  async function call<T = Record<string, unknown>>(
    op: string,
    payload: Record<string, unknown> = {},
    options: { timeoutMs?: number; allowRetry?: boolean } = {}
  ): Promise<T> {
    const lang = deps.getLang()
    let transport = deps.getTransport()
    if (!transport.mode) {
      transport = await resolveTransport()
    }
    const timeoutMs = options.timeoutMs ?? 30_000
    const attempt = async (tState: TransportState) => {
      const headers: Record<string, string> = {
        "X-CPA-Plugin-Generation": tState.generation,
      }
      if (tState.sha) headers["X-CPA-Plugin-SHA256"] = tState.sha
      return httpJson(
        "POST",
        PREFIX + V8_API_PATH,
        JSON.stringify({ op, ...payload }),
        headers,
        timeoutMs
      )
    }

    let res = await attempt(transport)
    if (options.allowRetry !== false) {
      const code = res.data && typeof res.data.error === "string" ? res.data.error : ""
      const staleGeneration =
        (res.status === 409 && code === "plugin_generation_mismatch") ||
        (res.status === 400 &&
          ["missing_plugin_generation", "invalid_plugin_generation"].includes(code))
      if (staleGeneration || code === "plugin_artifact_mismatch") {
        transport = await resolveTransport()
        res = await attempt(transport)
      }
    }
    if (!res.ok) throw errorFromResponse(res)
    if (res.data === null || typeof res.data !== "object" || Array.isArray(res.data)) {
      throw new Error(tr(lang, "服务返回了无效响应。", "The service returned an invalid response."))
    }
    return res.data as T
  }

  return { call, resolveTransport }
}
