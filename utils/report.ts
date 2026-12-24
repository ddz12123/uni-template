import { APP_VERSION } from '@/config'

/**
 * 错误上报，直连 uni.request，不走请求层（避免互相依赖）。
 * - 开发环境打印到控制台，生产不打印，上报照发
 * - 相同错误（type + page + message）合并，带 repeatCount；每批最多 20 条，队列最多 200 条，
 *   最多 2 个请求同时发（微信小程序总共才 10 个并发，别挤占业务）
 * - 延迟 3 秒发，进后台前 flush
 * - 失败按 3s / 6s 退避，最多发 3 次；4xx（408/429 除外）直接丢弃，免得上报地址配错时无限重试
 */

export interface ReportPayload {
  type: 'error' | 'log'
  message: string
  page?: string
  extra?: Record<string, any>
  time: string
  version: string
}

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
  // 生产不打日志，上报照常发
  if (import.meta.env.DEV) {
    console.warn('[reportLog]', entry)
  }

  const url = import.meta.env.VITE_REPORT_URL
  if (!url) {
    return
  }
  enqueueReport(entry)
}

// 上报节流

const FLUSH_DELAY_MS = 3000
const MAX_FLUSH_DELAY_MS = 30000
// 单条最多发 3 次（含首次），失败就不再重试
const MAX_ATTEMPTS = 3
const MAX_PER_FLUSH = 20
const MAX_QUEUE = 200
// 同时在发的上报请求上限：微信小程序总共 10 个并发，留点给业务
const MAX_CONCURRENT_REQUESTS = 2

interface PendingReport {
  entry: ReportPayload
  // 发送前又出现了几次
  count: number
  // 已发次数（含首次）
  attempts: number
}

const pendingReports = new Map<string, PendingReport>()
const sendQueue: PendingReport[] = []
let inFlightCount = 0
let droppedCount = 0
let droppedInFlight = false
let flushTimer: ReturnType<typeof setTimeout> | undefined
let flushDueAt = 0

function reportKey(entry: ReportPayload): string {
  return `${entry.type}|${entry.page ?? ''}|${entry.message}`
}

function scheduleFlush(delay = FLUSH_DELAY_MS) {
  const dueAt = Date.now() + delay
  if (flushTimer) {
    // 已有更晚的定时器就不动，别把重试间隔缩短
    if (flushDueAt >= dueAt) {
      return
    }
    clearTimeout(flushTimer)
  }
  flushDueAt = dueAt
  flushTimer = setTimeout(() => {
    flushTimer = undefined
    flushDueAt = 0
    flushReports()
  }, delay)
}

/** 相同错误合并成一条（extra.repeatCount 记次数）；队列满了丢最旧的 */
function enqueueReport(entry: ReportPayload, count = 1, attempts = 0, delay = FLUSH_DELAY_MS) {
  const key = reportKey(entry)
  const hit = pendingReports.get(key)
  if (hit) {
    hit.count += count
    hit.attempts = Math.max(hit.attempts, attempts)
  } else {
    if (pendingReports.size >= MAX_QUEUE) {
      const oldest = pendingReports.keys().next()
      if (!oldest.done) {
        pendingReports.delete(oldest.value)
      }
      droppedCount += 1
    }
    pendingReports.set(key, { entry, count, attempts })
  }
  scheduleFlush(delay)
}

/** 408/429 也算 4xx，但可能是临时的，允许重试；其它 4xx 重试没意义 */
function isRetryableStatus(statusCode: number): boolean {
  return statusCode >= 500 || statusCode === 408 || statusCode === 429
}

/** 发送失败：没到次数就退避重试，到了或状态码不该重试就丢掉 */
function handleSendFailure(
  entry: ReportPayload,
  count: number,
  attempts: number,
  statusCode?: number,
) {
  if (statusCode !== undefined && !isRetryableStatus(statusCode)) {
    droppedCount += count
    return
  }
  const nextAttempts = attempts + 1
  if (nextAttempts >= MAX_ATTEMPTS) {
    droppedCount += count
    return
  }
  const delay = Math.min(FLUSH_DELAY_MS * 2 ** (nextAttempts - 1), MAX_FLUSH_DELAY_MS)
  enqueueReport(entry, count, nextAttempts, delay)
}

function pumpSendQueue(url: string) {
  while (inFlightCount < MAX_CONCURRENT_REQUESTS && sendQueue.length > 0) {
    const item = sendQueue.shift()!
    inFlightCount += 1
    const droppedForItem = !droppedInFlight && droppedCount > 0 ? droppedCount : 0
    if (droppedForItem > 0) {
      droppedInFlight = true
    }
    const payload: ReportPayload = { ...item.entry }
    if (item.count > 1) {
      payload.extra = { ...(payload.extra ?? {}), repeatCount: item.count }
    }
    if (droppedForItem > 0) {
      payload.extra = { ...(payload.extra ?? {}), dropped: droppedForItem }
    }
    try {
      uni.request({
        url,
        method: 'POST',
        data: payload,
        success: (response) => {
          if (droppedForItem > 0) {
            droppedInFlight = false
          }
          const statusCode = response?.statusCode ?? 0
          if (statusCode >= 400) {
            handleSendFailure(item.entry, item.count, item.attempts, statusCode)
            return
          }
          if (droppedForItem > 0) {
            droppedCount = Math.max(0, droppedCount - droppedForItem)
          }
        },
        fail: () => {
          if (droppedForItem > 0) {
            droppedInFlight = false
          }
          // 网络错误可能是抖动，按退避重试，超次数丢弃
          handleSendFailure(item.entry, item.count, item.attempts)
        },
        complete: () => {
          inFlightCount = Math.max(0, inFlightCount - 1)
          pumpSendQueue(url)
          if (sendQueue.length === 0 && pendingReports.size > 0) {
            scheduleFlush()
          }
        },
      })
    } catch {
      if (droppedForItem > 0) {
        droppedInFlight = false
      }
      inFlightCount = Math.max(0, inFlightCount - 1)
      handleSendFailure(item.entry, item.count, item.attempts)
    }
  }
}

function flushReports() {
  const url = import.meta.env.VITE_REPORT_URL
  if (!url) {
    pendingReports.clear()
    sendQueue.length = 0
    droppedCount = 0
    droppedInFlight = false
    return
  }
  const available = Math.max(0, MAX_PER_FLUSH - sendQueue.length)
  if (available > 0 && pendingReports.size > 0) {
    const batch = [...pendingReports.entries()].slice(0, available)
    for (const [key, item] of batch) {
      pendingReports.delete(key)
      sendQueue.push(item)
    }
  }
  pumpSendQueue(url)
  if (pendingReports.size > 0) {
    scheduleFlush()
  }
}

/** 立刻发完当前队列，进后台前调用 */
export function flushReportQueue() {
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = undefined
  }
  flushDueAt = 0
  flushReports()
}

/**
 * 把 Promise 拒绝原因转成文字。小程序里 uni API 失败 reject 的是普通对象（{ errMsg: '...' }），
 * 直接 String() 会得到 [object Object]，所以对象先 JSON.stringify。
 */
function formatRejectionReason(reason: unknown): string {
  if (reason instanceof Error) {
    return reason.stack || reason.message
  }
  // 原始值直接转字符串，JSON.stringify 会给字符串多包一层引号
  if (reason === null || typeof reason !== 'object') {
    return String(reason)
  }
  try {
    // 对象正常都能序列化，这里只是兜底
    const text: string | undefined = JSON.stringify(reason)
    return text ?? String(reason)
  } catch {
    // 循环引用之类序列化不了就退回 String()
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
