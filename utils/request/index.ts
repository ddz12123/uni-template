/**
 * 企业级请求层（基于 uni.request / uni.uploadFile，零第三方依赖）：
 * - 统一注入 baseURL / token / 超时
 * - 统一响应结构与错误码处理，业务侧直接拿到 data，失败抛 ApiError
 * - 401 单飞无感刷新 + 原请求重放（免登录接口不进刷新流程，避免登录报错被误判成过期）；
 *   刷新失败清空登录态，提示后回到登录页
 * - 并发 401 只提示/跳转一次；刷新期间用户主动退出或切换账号时丢弃刷新结果
 */
import {
  LOGIN_PATH,
  REFRESH_TOKEN_URL,
  REQUEST_TIMEOUT,
  SUCCESS_CODE,
  UNAUTHORIZED_CODE,
  UPLOAD_TIMEOUT,
} from '@/config'
import { t } from '@/locale'
import { clearTokens, getAuthEpoch, getRefreshToken, getToken, saveTokens } from '@/utils/auth'

/** 登录态全局事件：请求层与 user store 之间用事件解耦，避免循环依赖 */
export const AUTH_EVENTS = {
  /** token 已刷新（payload: { token, refreshToken }） */
  refreshed: 'auth:token-refreshed',
  /** 登录态已失效被强制清除 */
  logout: 'auth:logout',
}

/** 后端统一响应结构（按你们的接口约定调整 SUCCESS_CODE 与字段名） */
export interface ApiResponse<T = any> {
  code: number
  msg?: string
  data?: T
}

/**
 * 判断响应是否为统一响应结构。
 * 仅凭 `code` 字段存在会把业务数据（如国家表返回 `{ code: 'CN', name: 'China' }`）误判成错误响应，
 * 因此要求 code 为数字，并且同时带 msg 或 data。后端字段约定不同时改这里。
 */
export function isApiEnvelope<T = any>(body: unknown): body is ApiResponse<T> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return false
  }
  const record = body as Record<string, unknown>
  return typeof record.code === 'number' && ('msg' in record || 'data' in record)
}

/** 请求级扩展配置 */
export interface RequestCustom {
  /** 显示全屏 loading */
  loading?: boolean
  /** 静默模式：失败不弹 toast（业务自行处理） */
  silent?: boolean
  /** 跳过 token 注入及 401 刷新流程，用于公开接口 */
  skipAuth?: boolean
}

export interface RequestOptions {
  url: string
  // 注意：uni.request 类型不支持 PATCH（见 tsc 报错），如后端必须用 PATCH，
  // 请改用 POST + 约定（如 X-HTTP-Method-Override），不要直接加回联合类型。
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD' | 'OPTIONS'
  data?: any
  header?: Record<string, string>
  timeout?: number
  custom?: RequestCustom
}

type HttpOptions = Pick<RequestOptions, 'custom' | 'header' | 'timeout'>

/** 文件上传配置（复用 baseURL / token 注入 / loading / 401 刷新与统一错误处理） */
export interface UploadOptions {
  url: string
  /** 要上传文件资源的路径（小程序 / App / H5 通用；H5 也可传 file） */
  filePath?: string
  /** H5 场景直接传 File 对象（与 filePath / files 互斥） */
  file?: File
  /** 文件对应的表单字段名，未传 files 时默认 'file' */
  name?: string
  /** 多文件上传列表（App / H5 支持，传 files 时可不传 filePath） */
  files?: UniNamespace.UploadFileOptionFiles[]
  /** 文件类型，仅支付宝小程序必填 */
  fileType?: 'image' | 'video' | 'audio'
  /** HTTP 请求中其他额外的 form data */
  formData?: Record<string, any>
  /** 自定义请求头（注意：勿手写 Content-Type，multipart boundary 由运行时生成） */
  header?: Record<string, string>
  /** 超时时间（ms），默认 UPLOAD_TIMEOUT（60000） */
  timeout?: number
  /** 上传进度回调 */
  onProgress?: (res: UniNamespace.OnProgressUpdateResult) => void
  /** 获取底层 UploadTask（用于 task.abort() 取消；401 刷新重试后会回调新 task） */
  onTask?: (task: UniNamespace.UploadTask) => void
  custom?: RequestCustom
}

export type UploadExtraOptions = Omit<UploadOptions, 'filePath' | 'url'>

/** 请求或上传被主动取消（如 task.abort()）时抛出的 ApiError code */
export const REQUEST_ABORTED_CODE = -2

/** 业务异常：请求层抛出的错误统一归一化为此类型 */
export class ApiError extends Error {
  code: number

  constructor(code: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

/** 刷新期间登录态被用户主动清除/切换：不属于“登录过期”，不提示也不跳转 */
class AuthAbortedError extends Error {}

/** 明确鉴权失效（如无 refreshToken、刷新返回 401/403 或业务错误码）：需触发强制登出 */
class AuthExpiredError extends Error {}

/** 将 path 归一化为可比较的形式，兼容 query、域名、前导/尾部斜杠。 */
function normalizePath(url: string): string {
  const noQuery = (url || '').split(/[?#]/, 1)[0]
  const path = noQuery.replace(/^https?:\/\/[^/]+/i, '')
  const withLeadingSlash = path.startsWith('/') ? path : `/${path}`
  return withLeadingSlash.replace(/\/+$/, '') || '/'
}

/** 无需携带 token 的接口（如登录 / 刷新本身），按接口约定维护（均为 path 形式） */
const AUTH_FREE_PATHS = new Set(['/auth/login', REFRESH_TOKEN_URL].map(normalizePath))

/**
 * baseURL 归一化：缺失时给 '' 兜底（避免拼出 `undefined/xxx`），并去掉尾部斜杠
 * （避免 `https://api.com/` + `/user` 拼出双斜杠）。
 */
const baseURL = (import.meta.env.VITE_APP_BASE_URL ?? '').replace(/\/+$/, '')

/** 拼完整 URL：绝对地址原样返回，相对地址拼 baseURL */
function joinURL(url: string): string {
  if (/^https?:\/\//.test(url)) {
    return url
  }
  if (!baseURL) {
    return url
  }
  return `${baseURL}${url.startsWith('/') ? url : `/${url}`}`
}

/** 取接口 path（去掉域名与 query）：绝对/相对地址统一为 `/xxx` 形式，用于白名单比对 */
function extractPath(url: string): string {
  return normalizePath(url)
}

let loadingCount = 0
function showLoading() {
  loadingCount += 1
  if (loadingCount === 1) {
    uni.showLoading({ title: t('request.loading'), mask: true })
  }
}
/**
 * loading 计数：并发请求只在全部结束后关一次。
 * 注意 `uni.hideLoading()` 是全局的，会把业务自己 `uni.showLoading()` 的 loading 一起关掉，
 * 业务自管 loading 时不要再给请求加 `loading: true`。
 * noConflict：微信端 toast 与 loading 同层，默认 hideLoading 会把正在显示的 toast 一起关掉
 * （并发请求里先失败的提示会被后完成的请求关掉）；开启后只关 loading，
 * 基础库 2.22.1+ 生效，低版本忽略该参数。@dcloudio/types 把 hideLoading 声明为无参，故断言后调用。
 */
function hideLoading() {
  loadingCount = Math.max(0, loadingCount - 1)
  if (loadingCount === 0) {
    const hide = uni.hideLoading as (options?: { noConflict?: boolean }) => void
    hide({ noConflict: true })
  }
}

/* ------------------------------ 底层请求封装 ------------------------------ */

interface RawResponse {
  statusCode: number
  data: any
}

/** 将 uni.request Promise 化（HTTP 4xx/5xx 也会进入 success，由上层按 statusCode 归一化） */
function rawRequest(options: {
  url: string
  method?: RequestOptions['method']
  data?: any
  header?: Record<string, string>
  timeout?: number
}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    uni.request({
      url: joinURL(options.url),
      method: options.method,
      data: options.data,
      header: options.header,
      timeout: options.timeout ?? REQUEST_TIMEOUT,
      success: resolve as any,
      fail: (err) => {
        const message = String(err?.errMsg ?? '').toLowerCase()
        reject(
          new ApiError(
            -1,
            message.includes('timeout') ? t('request.timeout') : t('request.networkError'),
          ),
        )
      },
    })
  })
}

/** 尝试把 uni.uploadFile 返回的 JSON 字符串解析为对象，普通文本/URL 原样保留 */
function parseUploadData(data: unknown): unknown {
  if (typeof data !== 'string') {
    return data
  }
  const trimmed = data.trim()
  if (!trimmed) {
    return data
  }
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return data
    }
  }
  return data
}

/** 将 uni.uploadFile Promise 化（保留进度回调与 UploadTask 取消能力） */
function rawUpload(options: Omit<UploadOptions, 'custom'>): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const uploadOption: UniNamespace.UploadFileOption = {
      url: joinURL(options.url),
      timeout: options.timeout ?? UPLOAD_TIMEOUT,
    }
    if (options.filePath !== undefined) {
      uploadOption.filePath = options.filePath
    }
    if (options.file !== undefined) {
      uploadOption.file = options.file
    }
    if (options.files !== undefined) {
      uploadOption.files = options.files
      if (options.name !== undefined) {
        uploadOption.name = options.name
      }
    } else {
      uploadOption.name = options.name ?? 'file'
    }
    if (options.fileType !== undefined) {
      uploadOption.fileType = options.fileType
    }
    if (options.formData !== undefined) {
      uploadOption.formData = options.formData
    }
    if (options.header !== undefined) {
      uploadOption.header = options.header
    }
    // success / fail 内联传入，确保 TS 命中返回 UploadTask 的回调重载而非 Promise 重载
    const task = uni.uploadFile({
      ...uploadOption,
      success: (res) => {
        resolve({
          statusCode: res.statusCode,
          data: parseUploadData(res.data),
        })
      },
      fail: (err) => {
        const message = String(err?.errMsg ?? '').toLowerCase()
        if (message.includes('abort')) {
          reject(new ApiError(REQUEST_ABORTED_CODE, t('request.aborted')))
          return
        }
        reject(
          new ApiError(
            -1,
            message.includes('timeout') ? t('request.timeout') : t('request.networkError'),
          ),
        )
      },
    })
    if (task) {
      if (options.onProgress) {
        task.onProgressUpdate?.(options.onProgress)
      }
      options.onTask?.(task)
    }
  })
}

/* --------------------------- 401 处理：无感刷新 --------------------------- */

let refreshPromise: Promise<void> | null = null

/** 单飞刷新：并发 401 只触发一次刷新请求 */
function refreshTokenOnce(): Promise<void> {
  refreshPromise ??= (async () => {
    const refreshToken = getRefreshToken()
    const epoch = getAuthEpoch()
    if (!refreshToken) {
      throw new AuthExpiredError(t('request.refreshFailed'))
    }
    let res: RawResponse
    try {
      res = await rawRequest({
        url: REFRESH_TOKEN_URL,
        method: 'POST',
        data: { refreshToken },
      })
    } catch (error) {
      // 刷新请求失败时同样要判断期间是否已主动退出，避免多余的过期提示
      if (getAuthEpoch() !== epoch) {
        throw new AuthAbortedError()
      }
      throw error
    }
    // 用户在刷新请求期间主动退出或切换账号：丢弃结果，避免把旧 token 又写回来
    if (getAuthEpoch() !== epoch) {
      throw new AuthAbortedError()
    }
    const body: unknown = res.data
    // 5xx / 408 / 429 属于临时服务端或限流故障，不清空本地令牌
    if (res.statusCode >= 500 || res.statusCode === 408 || res.statusCode === 429) {
      const errBody = body as ApiResponse | undefined
      const message =
        errBody && typeof errBody === 'object' && typeof errBody.msg === 'string' && errBody.msg
          ? errBody.msg
          : t('request.httpError', { code: res.statusCode })
      throw new ApiError(res.statusCode, message)
    }
    if (
      res.statusCode >= 400 ||
      !isApiEnvelope<{ token: string; refreshToken?: string }>(body) ||
      body.code !== SUCCESS_CODE
    ) {
      throw new AuthExpiredError(t('request.refreshFailed'))
    }
    const data = body.data
    if (!data || typeof data.token !== 'string' || !data.token) {
      throw new AuthExpiredError(t('request.refreshFailed'))
    }
    const nextRefreshToken =
      typeof data.refreshToken === 'string' && data.refreshToken ? data.refreshToken : refreshToken
    saveTokens(data.token, nextRefreshToken)
    // 刷新成功说明登录态有效：取消可能挂起的登出跳转（极端并发时序下用）
    clearPendingLogout()
    // 通知 user store 同步新 token（store 监听 AUTH_EVENTS.refreshed）
    uni.$emit(AUTH_EVENTS.refreshed, {
      token: data.token,
      refreshToken: nextRefreshToken,
    })
  })().finally(() => {
    refreshPromise = null
  })
  return refreshPromise
}

/** 踢回登录页的延迟：让“登录已过期”的 toast 先展示出来再跳 */
const LOGOUT_REDIRECT_DELAY_MS = 1500

let logoutTimer: ReturnType<typeof setTimeout> | undefined
/** 已安排跳转，用于并发 401 去重 */
let logoutHandled = false
/** 已提示过登录过期，避免并发 401 连续弹 toast */
let logoutNotified = false

/**
 * 取消可能挂起的强制登出跳转并复位去重状态。
 * 登录成功（user store 的 setToken）与手动退出（logout）时会调用，
 * 避免用户已经重新登录后又被旧定时器踢回登录页。
 */
export function clearPendingLogout(): void {
  logoutHandled = false
  logoutNotified = false
  if (logoutTimer) {
    clearTimeout(logoutTimer)
    logoutTimer = undefined
  }
}

/** 获取当前页面完整路径，保留扫码或分享进入时的 query 参数。 */
function getCurrentPageUrl(): string {
  try {
    const pages = getCurrentPages()
    const current = pages[pages.length - 1] as
      | {
          route?: string
          options?: Record<string, unknown>
          $page?: { fullPath?: string }
        }
      | undefined
    const fullPath = current?.$page?.fullPath
    if (typeof fullPath === 'string' && fullPath) {
      return fullPath.startsWith('/') ? fullPath : `/${fullPath}`
    }

    const route = current?.route
    if (!route) {
      return ''
    }
    const path = route.startsWith('/') ? route : `/${route}`
    const query = Object.entries(current.options ?? {})
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
      .join('&')
    return query ? `${path}?${query}` : path
  } catch {
    return ''
  }
}

/**
 * 刷新失败：清空登录态，提示后回到登录页。
 * - 已在登录页：只清不跳，避免循环
 * - 并发多个请求同时失败：只提示、只跳一次
 */
function forceLogout(silent = false): void {
  clearTokens()
  uni.$emit(AUTH_EVENTS.logout)
  const notify = () => {
    if (logoutNotified) {
      return
    }
    logoutNotified = true
    uni.showToast({ title: t('request.authExpired'), icon: 'none' })
  }
  if (logoutHandled) {
    // 首个触发者可能是 silent 请求，后续非 silent 请求补一次提示即可
    if (!silent) {
      notify()
    }
    return
  }
  let target = LOGIN_PATH
  try {
    const current = getCurrentPageUrl()
    // route 为无前导斜杠形式（如 `pages/index/index`），LOGIN_PATH 带前导斜杠，需统一比对
    if (current && extractPath(current) === normalizePath(LOGIN_PATH)) {
      return
    }
    if (current) {
      target = `${LOGIN_PATH}?redirect=${encodeURIComponent(current)}`
    }
  } catch {
    // 取页面栈失败仍按默认目标跳
  }
  logoutHandled = true
  if (!silent) {
    notify()
  }
  logoutTimer = setTimeout(() => {
    logoutTimer = undefined
    // 跳转完成后复位，用户未登录又回到业务页时仍能再次被踢回登录页
    logoutHandled = false
    logoutNotified = false
    try {
      uni.reLaunch({ url: target })
    } catch {
      // 忽略（如单元测试环境无路由）
    }
  }, LOGOUT_REDIRECT_DELAY_MS)
}

/* ------------------------------- 请求核心方法 ------------------------------ */

async function executeWithAuth<T = any>(
  meta: {
    url: string
    header?: Record<string, string>
    custom?: RequestCustom
  },
  send: (header: Record<string, string>) => Promise<RawResponse>,
): Promise<T> {
  const custom = { ...meta.custom }
  // 绝对/相对地址统一按 path 比对白名单；白名单请求（如登录）不进刷新流程，
  // 否则登录页输错密码（后端常返回 401）会被误判成“登录过期”吞掉真实报错
  const path = extractPath(meta.url)
  const isAuthFree = custom.skipAuth === true || AUTH_FREE_PATHS.has(path)
  let retried = false

  let loadingVisible = false
  if (custom.loading) {
    loadingVisible = true
    showLoading()
  }
  /**
   * 只关一次本请求的 loading。
   * 微信端 toast 与 loading 同层，hideLoading 会把正在显示的 toast 一起关掉，
   * 所以凡是后面要弹提示的失败路径，都必须先调它再 showToast，不能等 finally。
   */
  const hideRequestLoading = () => {
    if (loadingVisible) {
      loadingVisible = false
      hideLoading()
    }
  }
  try {
    while (true) {
      try {
        // token 注入（调用方已显式传入 Authorization 时不覆盖）
        const header = { ...meta.header }
        const hasAuthHeader = Object.keys(header).some(
          (key) => key.toLowerCase() === 'authorization',
        )
        const token = getToken()
        if (token && !isAuthFree && !hasAuthHeader) {
          header.Authorization = `Bearer ${token}`
        }

        const res = await send(header)

        // HTTP 层错误
        if (res.statusCode >= 400) {
          const body = res.data as ApiResponse | undefined
          const message =
            body && typeof body === 'object' && typeof body.msg === 'string' && body.msg
              ? body.msg
              : t('request.httpError', { code: res.statusCode })
          throw new ApiError(res.statusCode, message)
        }

        // 业务层错误：只有符合统一响应结构才解析，文件流等裸数据原样放行由调用方处理
        const body: unknown = res.data
        if (isApiEnvelope<T>(body)) {
          if (body.code === SUCCESS_CODE) {
            return body.data as T
          }
          throw new ApiError(
            body.code,
            typeof body.msg === 'string' && body.msg ? body.msg : t('request.failed'),
          )
        }
        return res.data as T
      } catch (error) {
        const isUnauthorized = error instanceof ApiError && error.code === UNAUTHORIZED_CODE
        if (isUnauthorized && !isAuthFree && !retried) {
          retried = true
          try {
            await refreshTokenOnce()
          } catch (refreshError) {
            // 走到这里请求必然失败结束，且下面可能弹提示：先关 loading 再提示
            hideRequestLoading()
            // 用户已主动退出/切换账号：不提示也不跳转，直接把原请求按失败返回
            if (refreshError instanceof AuthAbortedError) {
              throw new ApiError(UNAUTHORIZED_CODE, t('request.authExpired'))
            }
            // 仅在明确鉴权失效时清理登录态并跳转；网络抖动或服务端 5xx 保留本地令牌并透传错误
            if (refreshError instanceof AuthExpiredError) {
              forceLogout(custom.silent === true)
              throw new ApiError(UNAUTHORIZED_CODE, t('request.authExpired'))
            }
            if (!custom.silent && refreshError instanceof ApiError) {
              uni.showToast({ title: refreshError.message, icon: 'none' })
            }
            throw refreshError
          }
          continue
        }

        // 以下都是请求失败结束的路径，且可能弹提示：同样先关 loading 再提示
        hideRequestLoading()

        if (isUnauthorized && !isAuthFree) {
          forceLogout(custom.silent === true)
          throw new ApiError(UNAUTHORIZED_CODE, t('request.authExpired'))
        }

        if (!custom.silent && error instanceof ApiError && error.code !== REQUEST_ABORTED_CODE) {
          uni.showToast({ title: error.message, icon: 'none' })
        }
        throw error
      }
    }
  } finally {
    hideRequestLoading()
  }
}

function request<T = any>(config: RequestOptions): Promise<T> {
  return executeWithAuth<T>(config, (header) =>
    rawRequest({
      url: config.url,
      method: config.method,
      data: config.data,
      header,
      timeout: config.timeout,
    }),
  )
}

function upload<T = any>(options: UploadOptions): Promise<T>
function upload<T = any>(url: string, filePath: string, options?: UploadExtraOptions): Promise<T>
function upload<T = any>(
  urlOrOptions: string | UploadOptions,
  filePath?: string,
  options?: UploadExtraOptions,
): Promise<T> {
  const config: UploadOptions =
    typeof urlOrOptions === 'string' ? { ...options, url: urlOrOptions, filePath } : urlOrOptions
  return executeWithAuth<T>(
    { url: config.url, header: config.header, custom: config.custom },
    (header) =>
      rawUpload({
        url: config.url,
        filePath: config.filePath,
        file: config.file,
        name: config.name,
        files: config.files,
        fileType: config.fileType,
        formData: config.formData,
        header,
        timeout: config.timeout,
        onProgress: config.onProgress,
        onTask: config.onTask,
      }),
  )
}

/** 类型化请求入口：直接返回业务 data，失败抛出 ApiError（错误 toast 已统一处理） */
export const http = {
  request,
  get<T = any>(url: string, params?: Record<string, any>, options?: HttpOptions) {
    return request<T>({ url, method: 'GET', data: params, ...options })
  },
  post<T = any>(url: string, data?: any, options?: HttpOptions) {
    return request<T>({ url, method: 'POST', data, ...options })
  },
  put<T = any>(url: string, data?: any, options?: HttpOptions) {
    return request<T>({ url, method: 'PUT', data, ...options })
  },
  delete<T = any>(url: string, params?: Record<string, any>, options?: HttpOptions) {
    return request<T>({ url, method: 'DELETE', data: params, ...options })
  },
  upload,
}
