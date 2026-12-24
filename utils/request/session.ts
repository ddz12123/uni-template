import { LOGIN_PATH, REFRESH_TOKEN_URL, SUCCESS_CODE } from '@/config'
import { t } from '@/locale'
import { clearTokens, getAuthEpoch, getRefreshToken, saveTokens } from '@/utils/auth'
import { ApiError, AuthAbortedError, AuthExpiredError } from './errors'
import { extractPath, normalizePath, rawRequest, type RawResponse } from './transport'
import { isApiEnvelope, type ApiResponse } from './types'

// 请求层和 user store 通过事件通信，避免循环依赖
export const AUTH_EVENTS = {
  // token 已刷新，payload: { token, refreshToken }
  refreshed: 'auth:token-refreshed',
  // 登录态失效被清掉了
  logout: 'auth:logout',
}

/** 不带 token 的接口（登录、刷新），按接口约定维护；刷新接口留空时不参与匹配 */
export const AUTH_FREE_PATHS = new Set(
  ['/auth/login', REFRESH_TOKEN_URL].filter(Boolean).map(normalizePath),
)

let refreshPromise: Promise<void> | null = null

/** 单飞刷新：并发 401 只发一次请求 */
export function refreshTokenOnce(): Promise<void> {
  refreshPromise ??= (async () => {
    const refreshToken = getRefreshToken()
    const epoch = getAuthEpoch()
    // 没配刷新接口或没有 refreshToken：直接按登录过期处理，不请求刷新接口
    if (!REFRESH_TOKEN_URL || !refreshToken) {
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
      // 刷新请求也挂了，同样要看期间有没有退出，免得误报过期
      if (getAuthEpoch() !== epoch) {
        throw new AuthAbortedError()
      }
      throw error
    }
    // 刷新期间退出或换账号了，结果丢掉，别把旧 token 写回去
    if (getAuthEpoch() !== epoch) {
      throw new AuthAbortedError()
    }
    const body: unknown = res.data
    // 5xx / 408 / 429 是临时故障，不动本地令牌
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
    // 刷新成功，取消可能挂着的登出跳转
    clearPendingLogout()
    // 通知 user store 同步 token
    uni.$emit(AUTH_EVENTS.refreshed, {
      token: data.token,
      refreshToken: nextRefreshToken,
    })
  })().finally(() => {
    refreshPromise = null
  })
  return refreshPromise
}

/** 先让“登录已过期”toast 显示完再跳登录页 */
const LOGOUT_REDIRECT_DELAY_MS = 1500

let logoutTimer: ReturnType<typeof setTimeout> | undefined
// 已经安排了跳转，用来给并发 401 去重
let logoutHandled = false
// 已经提示过期了，并发 401 不再重复弹 toast
let logoutNotified = false

/** 取消挂着的强制登出跳转并复位去重状态。登录成功（setToken）和手动退出（logout）时调，免得刚登录完又被旧定时器踢走 */
export function clearPendingLogout(): void {
  logoutHandled = false
  logoutNotified = false
  if (logoutTimer) {
    clearTimeout(logoutTimer)
    logoutTimer = undefined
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

// 刷新失败：清登录态，提示后回登录页。已经在登录页就不跳了，并发失败也只提示、只跳一次
export function forceLogout(silent = false): void {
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
    // 第一个触发的可能是 silent 请求，后面的非 silent 请求补一次提示
    if (!silent) {
      notify()
    }
    return
  }
  let target = LOGIN_PATH
  try {
    const current = getCurrentPageUrl()
    // route 没有前导斜杠（pages/index/index），LOGIN_PATH 有，比对前先统一
    if (current && extractPath(current) === normalizePath(LOGIN_PATH)) {
      return
    }
    if (current) {
      target = `${LOGIN_PATH}?redirect=${encodeURIComponent(current)}`
    }
  } catch {
    // 拿不到页面栈就跳默认登录页
  }
  logoutHandled = true
  if (!silent) {
    notify()
  }
  logoutTimer = setTimeout(() => {
    logoutTimer = undefined
    // 跳完复位，没登录又回到业务页时还能再被踢回来
    logoutHandled = false
    logoutNotified = false
    try {
      uni.reLaunch({ url: target })
    } catch {
      // 单元测试环境可能没有路由，忽略
    }
  }, LOGOUT_REDIRECT_DELAY_MS)
}
