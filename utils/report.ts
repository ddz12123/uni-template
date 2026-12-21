import { APP_VERSION } from '@/config'

/**
 * 错误与日志上报：
 * - 开发环境 console 打印，生产包关闭（避免日志泄露与性能损耗），上报始终发送
 * - 网络发送带节流与并发上限：相同错误（类型+页面+信息）合并，同批次最多 20 条、队列最多 200 条、
 *   同时在途最多 2 个请求（避免占满微信小程序 10 并发上限影响业务请求）；上报延迟 ≤3 秒，后台行为不阻塞业务
 * - 发送失败按 3s/6s 指数退避重试，最多发送 3 次；4xx（408/429 除外）视为配置或鉴权错误直接丢弃，
 *   避免上报地址配错时在前后台无限循环请求
 * - 直连 uni.request，不走业务请求层，避免互相依赖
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
  // 生产包关闭控制台打印，避免日志泄露与性能损耗；上报仍正常发送
  if (import.meta.env.DEV) {
    console.warn('[reportLog]', entry)
  }

  const url = import.meta.env.VITE_REPORT_URL
  if (!url) {
    return
  }
  enqueueReport(entry)
}

/* ------------------------------ 上报节流 ------------------------------ */

const FLUSH_DELAY_MS = 3000
const MAX_FLUSH_DELAY_MS = 30000
/** 单条上报最多发送次数（含首次），失败后不再重试，避免无限循环 */
const MAX_ATTEMPTS = 3
const MAX_PER_FLUSH = 20
const MAX_QUEUE = 200
/** 同时在途上报请求上限：微信小程序全局 wx.request 并发上限为 10，避免挤占业务请求 */
const MAX_CONCURRENT_REQUESTS = 2

interface PendingReport {
  entry: ReportPayload
  /** 相同错误在本次发送前又出现了几次 */
  count: number
  /** 已发送次数（含首次），用于判断是否还能重试 */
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
    // 已有更晚的定时器时保留退避时间，避免新入队的错误把重试间隔缩短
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

/** 相同错误合并为一条（extra.repeatCount 记次数），超限的按批次发，队列满了丢最旧的 */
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

/** 408/429 虽属 4xx，但仍可能是临时问题，允许退避重试；其余 4xx 重试无意义 */
function isRetryableStatus(statusCode: number): boolean {
  return statusCode >= 500 || statusCode === 408 || statusCode === 429
}

/** 发送失败：按次数退避重试，达到上限或遇到不可重试状态码时丢弃 */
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
          // 网络失败可能是临时抖动，按退避策略重试，超过上限后丢弃。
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

/** 立即发送当前队列，通常在应用进入后台前调用。 */
export function flushReportQueue() {
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = undefined
  }
  flushDueAt = 0
  flushReports()
}

/**
 * 把未处理的 Promise 拒绝原因转成可读文本。
 * 小程序端 uni API 调用失败时 reject 的是普通对象（如 { errMsg: 'setTabBarStyle:fail ...' }），
 * 直接 String() 只会得到 [object Object]，因此对象按 JSON 序列化、原始值才用 String()。
 */
function formatRejectionReason(reason: unknown): string {
  if (reason instanceof Error) {
    return reason.stack || reason.message
  }
  // 原始值直接转字符串（JSON 会给字符串多包一层引号）
  if (reason === null || typeof reason !== 'object') {
    return String(reason)
  }
  try {
    // JSON.stringify 对 undefined / 函数返回 undefined，此处 reason 是对象，仅做类型兜底
    const text: string | undefined = JSON.stringify(reason)
    return text ?? String(reason)
  } catch {
    // 循环引用等无法序列化的对象退回 String()
    return String(reason)
  }
}

/** 注册全局未捕获异常监听；App 级 onError 在 App.vue 中通过 onError 钩子捕获 */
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
