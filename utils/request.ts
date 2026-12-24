import {
  LOGIN_PATH,
  REQUEST_TIMEOUT,
  SUCCESS_CODE,
  UNAUTHORIZED_CODE,
  UPLOAD_TIMEOUT,
} from '@/config'
import { t } from '@/locale'
import { pinia } from '@/store'
import { useUserStore } from '@/store/modules/user'

/** 主动取消（如 task.abort()）时 ApiError 的 code */
export const REQUEST_ABORTED_CODE = -2

/** 业务/网络异常，请求层统一抛出此类型 */
export class ApiError extends Error {
  code: number
  statusCode?: number
  data?: unknown

  constructor(code: number, message: string, options?: { statusCode?: number; data?: unknown }) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.statusCode = options?.statusCode
    this.data = options?.data
  }
}

/** 后端统一响应结构，兼容 msg / message */
export interface ApiResponse<T = any> {
  code: number
  msg?: string
  message?: string
  data?: T
}

interface BaseOptions {
  url: string
  header?: Record<string, string>
  timeout?: number
  /** 显示全屏 loading（并发引用计数） */
  loading?: boolean
  /** 失败不弹 toast，交给调用方自己处理 */
  silent?: boolean
  /** 跳过 token 注入与 401 登出跳转，公开接口或登录接口用 */
  skipAuth?: boolean
  /** 跳过信封解包，直接返回原始响应体 */
  raw?: boolean
}

export interface RequestOptions extends BaseOptions {
  // uni.request 类型里没有 PATCH，后端要用就改走 POST + 约定（如 X-HTTP-Method-Override）
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD' | 'OPTIONS'
  data?: any
  dataType?: string
  responseType?: string
  /** 获取底层 RequestTask，用于 task.abort() 取消请求 */
  onTask?: (task: UniNamespace.RequestTask) => void
}

export interface UploadOptions extends BaseOptions {
  /** 文件路径，小程序 / App / H5 通用；H5 也能传 file */
  filePath?: string
  /** H5 直接传 File，和 filePath / files 互斥 */
  file?: File
  /** 表单字段名，没传 files 时默认 'file' */
  name?: string
  /** 多文件，App / H5 支持，传了就不需要 filePath */
  files?: UniNamespace.UploadFileOptionFiles[]
  /** 只有支付宝小程序需要 */
  fileType?: 'image' | 'video' | 'audio'
  /** 额外表单字段 */
  formData?: Record<string, any>
  onProgress?: (res: UniNamespace.OnProgressUpdateResult) => void
  /** 获取底层 UploadTask，用于 task.abort() 取消上传 */
  onTask?: (task: UniNamespace.UploadTask) => void
}

export type UploadExtraOptions = Omit<UploadOptions, 'url' | 'filePath'>

export type HttpOptions = Omit<RequestOptions, 'url' | 'method' | 'data'>

interface RawResponse {
  statusCode: number
  data: any
}

// baseURL 去掉尾部斜杠，没配就用空串，免得拼出双斜杠
const baseURL = (import.meta.env.VITE_APP_BASE_URL ?? '').replace(/\/+$/, '')

/** 先让“登录已过期”toast 显示完再跳登录页 */
const LOGOUT_REDIRECT_DELAY_MS = 1200

let loadingCount = 0
let authRedirecting = false
let authToastShown = false

/** 相对地址拼 baseURL，绝对地址（http/https）或未配置 baseURL 时原样返回 */
function joinURL(url: string): string {
  if (/^https?:\/\//i.test(url) || !baseURL) {
    return url
  }
  return `${baseURL}${url.startsWith('/') ? url : `/${url}`}`
}

/** 过滤查询参数中的 undefined，避免拼出 ?keyword=undefined */
function cleanQueryParams(data: any): any {
  if (Object.prototype.toString.call(data) !== '[object Object]') {
    return data
  }
  const result: Record<string, any> = {}
  for (const key of Object.keys(data)) {
    if (data[key] !== undefined) {
      result[key] = data[key]
    }
  }
  return result
}

/** uploadFile 响应有时是 JSON 字符串，能解析就转对象，普通文本和 URL 原样返回 */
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

/** 从响应体中提取错误信息，兼容 msg / message 字段 */
function getErrorMessage(body: unknown): string {
  if (!body || typeof body !== 'object') {
    return ''
  }
  const obj = body as ApiResponse
  return (
    (typeof obj.msg === 'string' && obj.msg) ||
    (typeof obj.message === 'string' && obj.message) ||
    ''
  )
}

/** 将 uni.request / uni.uploadFile 的 fail 回调错误映射为统一的 ApiError（区分取消、超时、网络异常） */
function mapFailError(err: any): ApiError {
  const message = String(err?.errMsg ?? '').toLowerCase()
  if (message.includes('abort')) {
    return new ApiError(REQUEST_ABORTED_CODE, t('request.aborted'))
  }
  return new ApiError(
    -1,
    message.includes('timeout') ? t('request.timeout') : t('request.networkError'),
  )
}

/** 并发引用计数 +1，首个带 loading 的请求弹出全屏加载框 */
function showLoading(): void {
  loadingCount += 1
  if (loadingCount === 1) {
    uni.showLoading({ title: t('request.loading'), mask: true })
  }
}

/**
 * 并发引用计数 -1，所有带 loading 的请求结束后才关闭。
 * 微信端 toast 和 loading 同层，hideLoading 会把正在显示的 toast 一起关掉，noConflict 只关 loading
 * （基础库 2.22.1+ 生效，低版本忽略）。类型定义里 hideLoading 没有参数，这里断言一下。
 */
function hideLoading(): void {
  loadingCount = Math.max(0, loadingCount - 1)
  if (loadingCount === 0) {
    // #ifdef MP-WEIXIN
    const hide = uni.hideLoading as (options?: { noConflict?: boolean }) => void
    hide({ noConflict: true })
    // #endif
    // #ifndef MP-WEIXIN
    uni.hideLoading()
    // #endif
  }
}

/** 当前页完整路径，带上扫码或分享进入时的 query */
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

/** 判断给定页面路径（可带 query/hash）是否为登录页 */
function isLoginPage(url: string): boolean {
  return (
    Boolean(url) && url.split(/[?#]/, 1)[0].replace(/\/+$/, '') === LOGIN_PATH.replace(/\/+$/, '')
  )
}

/** 清空登录态、提示登录过期并跳转到登录页（并发 401 去重，期间已重新登录则不再跳转） */
function handleUnauthorized(silent: boolean, message?: string): void {
  useUserStore(pinia).logout()

  const current = getCurrentPageUrl()
  if (isLoginPage(current)) {
    if (!silent) {
      uni.showToast({ title: message || t('request.authExpired'), icon: 'none' })
    }
    return
  }

  if (!silent && !authToastShown) {
    authToastShown = true
    uni.showToast({ title: t('request.authExpired'), icon: 'none' })
  }

  if (authRedirecting) {
    return
  }

  authRedirecting = true
  const target = current ? `${LOGIN_PATH}?redirect=${encodeURIComponent(current)}` : LOGIN_PATH
  setTimeout(() => {
    authRedirecting = false
    authToastShown = false
    if (useUserStore(pinia).isLogged || isLoginPage(getCurrentPageUrl())) {
      return
    }
    try {
      uni.reLaunch({ url: target })
    } catch {
      // 单元测试或无路由环境忽略
    }
  }, LOGOUT_REDIRECT_DELAY_MS)
}

/** 发起底层 uni.request，处理查询参数清理、可选字段透传与 RequestTask 回调 */
function sendRequest(
  options: RequestOptions,
  header: Record<string, string>,
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const isQueryMethod = !options.method || options.method === 'GET' || options.method === 'DELETE'
    // success / fail 写在参数里，TS 才会命中返回 RequestTask 的重载
    const task = uni.request({
      url: joinURL(options.url),
      ...(options.method !== undefined ? { method: options.method } : {}),
      data: isQueryMethod ? cleanQueryParams(options.data) : options.data,
      header,
      timeout: options.timeout ?? REQUEST_TIMEOUT,
      ...(options.dataType !== undefined ? { dataType: options.dataType } : {}),
      ...(options.responseType !== undefined ? { responseType: options.responseType } : {}),
      success: (res) => {
        resolve({ statusCode: res.statusCode, data: res.data })
      },
      fail: (err) => {
        reject(mapFailError(err))
      },
    })
    if (task && options.onTask) {
      options.onTask(task)
    }
  })
}

/** 发起底层 uni.uploadFile，处理可选字段透传、响应 JSON 解析与上传进度/任务回调 */
function sendUpload(options: UploadOptions, header: Record<string, string>): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const task = uni.uploadFile({
      url: joinURL(options.url),
      header,
      timeout: options.timeout ?? UPLOAD_TIMEOUT,
      ...(options.filePath !== undefined ? { filePath: options.filePath } : {}),
      ...(options.file !== undefined ? { file: options.file } : {}),
      ...(options.files !== undefined
        ? {
            files: options.files,
            ...(options.name !== undefined ? { name: options.name } : {}),
          }
        : { name: options.name ?? 'file' }),
      ...(options.fileType !== undefined ? { fileType: options.fileType } : {}),
      ...(options.formData !== undefined ? { formData: options.formData } : {}),
      success: (res) => {
        resolve({
          statusCode: res.statusCode,
          data: parseUploadData(res.data),
        })
      },
      fail: (err) => {
        reject(mapFailError(err))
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

/** 请求核心执行器：管理 loading、注入 token、校验 HTTP/业务码、处理 401 登出与错误提示 */
async function run<T = any>(
  options: BaseOptions,
  transport: (header: Record<string, string>) => Promise<RawResponse>,
): Promise<T> {
  let loadingVisible = false
  if (options.loading) {
    loadingVisible = true
    showLoading()
  }
  // 本请求的 loading 只关一次。微信端 hideLoading 会把 toast 一起关掉，
  // 凡是要弹提示的失败路径都得先关 loading 再 showToast，不能等 finally
  const hideRequestLoading = () => {
    if (loadingVisible) {
      loadingVisible = false
      hideLoading()
    }
  }

  try {
    const header = { ...options.header }
    const hasAuthHeader = Object.keys(header).some((key) => key.toLowerCase() === 'authorization')
    const token = useUserStore(pinia).token
    if (token && !options.skipAuth && !hasAuthHeader) {
      header.Authorization = `Bearer ${token}`
    }

    const res = await transport(header)

    if (res.statusCode >= 400) {
      const body: unknown = res.data
      const code =
        body &&
        typeof body === 'object' &&
        !Array.isArray(body) &&
        typeof (body as ApiResponse).code === 'number'
          ? (body as ApiResponse).code
          : res.statusCode
      throw new ApiError(
        code,
        getErrorMessage(body) || t('request.httpError', { code: res.statusCode }),
        { statusCode: res.statusCode, data: res.data },
      )
    }

    if (options.raw === true) {
      return res.data as T
    }

    const body: unknown = res.data
    if (
      body &&
      typeof body === 'object' &&
      !Array.isArray(body) &&
      typeof (body as ApiResponse).code === 'number'
    ) {
      const envelope = body as ApiResponse<T>
      if (envelope.code === SUCCESS_CODE) {
        return envelope.data as T
      }
      throw new ApiError(envelope.code, getErrorMessage(envelope) || t('request.failed'), {
        statusCode: res.statusCode,
        data: envelope.data,
      })
    }

    return res.data as T
  } catch (error) {
    hideRequestLoading()

    if (
      error instanceof ApiError &&
      !options.skipAuth &&
      (error.statusCode === 401 || error.code === UNAUTHORIZED_CODE)
    ) {
      handleUnauthorized(options.silent === true, error.message)
      throw new ApiError(error.code, t('request.authExpired'), {
        statusCode: error.statusCode,
        data: error.data,
      })
    }

    if (!options.silent && error instanceof ApiError && error.code !== REQUEST_ABORTED_CODE) {
      uni.showToast({ title: error.message, icon: 'none' })
    }
    throw error
  } finally {
    hideRequestLoading()
  }
}

/** 发起通用 HTTP 请求 */
function request<T = any>(options: RequestOptions): Promise<T> {
  return run<T>(options, (header) => sendRequest(options, header))
}

/** 上传文件（支持传配置对象或 (url, filePath, options) 简写） */
function upload<T = any>(options: UploadOptions): Promise<T>
function upload<T = any>(url: string, filePath: string, options?: UploadExtraOptions): Promise<T>
function upload<T = any>(
  urlOrOptions: string | UploadOptions,
  filePath?: string,
  options?: UploadExtraOptions,
): Promise<T> {
  const config: UploadOptions =
    typeof urlOrOptions === 'string' ? { ...options, url: urlOrOptions, filePath } : urlOrOptions
  return run<T>(config, (header) => sendUpload(config, header))
}

/** 请求入口：默认解包 { code, msg/message, data } 并返回业务 data；raw: true 可拿原始响应 */
export const http = {
  request,
  /** 发起 GET 请求 */
  get<T = any>(url: string, params?: Record<string, any>, options?: HttpOptions) {
    return request<T>({ url, method: 'GET', data: params, ...options })
  },
  /** 发起 POST 请求 */
  post<T = any>(url: string, data?: any, options?: HttpOptions) {
    return request<T>({ url, method: 'POST', data, ...options })
  },
  /** 发起 PUT 请求 */
  put<T = any>(url: string, data?: any, options?: HttpOptions) {
    return request<T>({ url, method: 'PUT', data, ...options })
  },
  /** 发起 DELETE 请求 */
  delete<T = any>(url: string, data?: any, options?: HttpOptions) {
    return request<T>({ url, method: 'DELETE', data, ...options })
  },
  upload,
}
