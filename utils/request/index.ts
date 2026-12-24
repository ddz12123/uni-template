import { executeWithAuth } from './execute'
import { rawRequest, rawUpload } from './transport'
import type { RequestOptions, UploadExtraOptions, UploadOptions } from './types'

type HttpOptions = Pick<RequestOptions, 'custom' | 'header' | 'timeout'>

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

/** 请求入口：返回业务 data，失败抛 ApiError，toast 已经统一处理 */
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

export { ApiError, REQUEST_ABORTED_CODE } from './errors'
export { AUTH_EVENTS, clearPendingLogout } from './session'
export { isApiEnvelope } from './types'
export type {
  ApiResponse,
  RequestCustom,
  RequestOptions,
  UploadExtraOptions,
  UploadOptions,
} from './types'
