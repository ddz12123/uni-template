/** 后端统一响应结构，字段名对不上就改这里 */
export interface ApiResponse<T = any> {
  code: number
  msg?: string
  data?: T
}

// 是否统一响应结构。只看 code 会把 `{ code: 'CN', name: 'China' }` 这种业务数据当成错误，
// 所以要求 code 是数字且带 msg 或 data。
export function isApiEnvelope<T = any>(body: unknown): body is ApiResponse<T> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return false
  }
  const record = body as Record<string, unknown>
  return typeof record.code === 'number' && ('msg' in record || 'data' in record)
}

export interface RequestCustom {
  /** 显示全屏 loading */
  loading?: boolean
  /** 失败不弹 toast，自己处理 */
  silent?: boolean
  /** 跳过 token 和 401 刷新，公开接口用 */
  skipAuth?: boolean
}

export interface RequestOptions {
  url: string
  // uni.request 类型里没有 PATCH，后端要用就改走 POST + 约定（如 X-HTTP-Method-Override），别直接加进来
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD' | 'OPTIONS'
  data?: any
  header?: Record<string, string>
  timeout?: number
  custom?: RequestCustom
}

export interface UploadOptions {
  url: string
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
  /** 自定义请求头，别手写 Content-Type，boundary 由运行时生成 */
  header?: Record<string, string>
  /** 默认 UPLOAD_TIMEOUT（60s） */
  timeout?: number
  onProgress?: (res: UniNamespace.OnProgressUpdateResult) => void
  /** 拿 UploadTask 用来 abort() 取消；401 重试后会回调新的 task */
  onTask?: (task: UniNamespace.UploadTask) => void
  custom?: RequestCustom
}

export type UploadExtraOptions = Omit<UploadOptions, 'filePath' | 'url'>
