import { REQUEST_TIMEOUT, UPLOAD_TIMEOUT } from '@/config'
import { t } from '@/locale'
import { ApiError, REQUEST_ABORTED_CODE } from './errors'
import type { RequestOptions, UploadOptions } from './types'

// baseURL 去掉尾部斜杠，没配就用空串，免得拼出 undefined/xxx 或双斜杠
const baseURL = (import.meta.env.VITE_APP_BASE_URL ?? '').replace(/\/+$/, '')

/** 相对地址拼 baseURL，绝对地址原样返回 */
function joinURL(url: string): string {
  if (/^https?:\/\//.test(url)) {
    return url
  }
  if (!baseURL) {
    return url
  }
  return `${baseURL}${url.startsWith('/') ? url : `/${url}`}`
}

/** 把 url 转成可比较的 path，兼容 query、域名和首尾斜杠 */
export function normalizePath(url: string): string {
  const noQuery = (url || '').split(/[?#]/, 1)[0]
  const path = noQuery.replace(/^https?:\/\/[^/]+/i, '')
  const withLeadingSlash = path.startsWith('/') ? path : `/${path}`
  return withLeadingSlash.replace(/\/+$/, '') || '/'
}

/** 取接口 path（去掉域名和 query），用于白名单比对 */
export function extractPath(url: string): string {
  return normalizePath(url)
}

export interface RawResponse {
  statusCode: number
  data: any
}

/** uni.request 的 Promise 封装（HTTP 4xx/5xx 也走 success，由上层看 statusCode） */
export function rawRequest(options: {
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

/** uni.uploadFile 的 Promise 封装，保留进度和取消 */
export function rawUpload(options: Omit<UploadOptions, 'custom'>): Promise<RawResponse> {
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
    // success / fail 写在参数里，TS 才会命中返回 UploadTask 的重载而不是 Promise 重载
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
