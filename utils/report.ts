import { APP_VERSION } from '@/config'

/**
 * 轻量错误上报入口：直连 uni.request，避免与业务请求层互相依赖。
 * - 开发环境打印到控制台
 * - VITE_REPORT_URL 有值时直发上报（3 秒内相同错误去重，避免渲染循环刷爆请求）
 * - 生产如需队列/退避/聚合，建议直接接入 Sentry / ARMS / 微信实时日志
 */

export interface ReportPayload {
  type: 'error' | 'log'
  message: string
  page?: string
  extra?: Record<string, any>
  time: string
  version: string
}

const DEDUP_WINDOW_MS = 3000
const MAX_DEDUP_ENTRIES = 100
const recentReports = new Map<string, number>()

function getCurrentPage(): string {
  try {
    const pages = getCurrentPages()
    return (pages[pages.length - 1] as any)?.route ?? ''
  } catch {
    return ''
  }
}

export function reportLog(
  payload: Omit<ReportPayload, 'time' | 'version' | 'page'> & { page?: string },
) {
  const entry: ReportPayload = {
    page: getCurrentPage(),
    time: new Date().toISOString(),
    version: APP_VERSION,
    ...payload,
  }

  const key = `${entry.type}|${entry.page ?? ''}|${entry.message}`
  const now = Date.now()
  const lastAt = recentReports.get(key)
  if (lastAt !== undefined && now - lastAt < DEDUP_WINDOW_MS) {
    return
  }
  if (recentReports.size >= MAX_DEDUP_ENTRIES) {
    const oldest = recentReports.keys().next()
    if (!oldest.done) {
      recentReports.delete(oldest.value)
    }
  }
  recentReports.set(key, now)

  if (import.meta.env.DEV) {
    console.warn('[reportLog]', entry)
  }

  const url = import.meta.env.VITE_REPORT_URL
  if (!url) {
    return
  }
  uni.request({
    url,
    method: 'POST',
    data: entry,
    fail: () => {},
  })
}

function formatRejectionReason(reason: unknown): string {
  if (reason instanceof Error) {
    return reason.stack || reason.message
  }
  if (reason === null || typeof reason !== 'object') {
    return String(reason)
  }
  try {
    return JSON.stringify(reason) ?? String(reason)
  } catch {
    return String(reason)
  }
}

/** 监听未捕获的 Promise 异常；App 级 onError 在 App.vue 里注册 */
export function initErrorReport() {
  try {
    uni.onUnhandledRejection?.(((res: { reason?: unknown }) => {
      const message = formatRejectionReason(res?.reason)
      reportLog({ type: 'error', message: `UnhandledRejection: ${message}` })
    }) as any)
  } catch {
    // 部分平台不支持，忽略
  }
}
