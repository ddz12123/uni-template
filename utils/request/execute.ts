import { SUCCESS_CODE, UNAUTHORIZED_CODE } from '@/config'
import { t } from '@/locale'
import { getToken } from '@/utils/auth'
import { ApiError, AuthAbortedError, AuthExpiredError, REQUEST_ABORTED_CODE } from './errors'
import { hideLoading, showLoading } from './loading'
import { AUTH_FREE_PATHS, forceLogout, refreshTokenOnce } from './session'
import { extractPath, type RawResponse } from './transport'
import { isApiEnvelope, type ApiResponse, type RequestCustom } from './types'

export async function executeWithAuth<T = any>(
  meta: {
    url: string
    header?: Record<string, string>
    custom?: RequestCustom
  },
  send: (header: Record<string, string>) => Promise<RawResponse>,
): Promise<T> {
  const custom = { ...meta.custom }
  // 白名单接口（如登录）不进刷新流程，否则登录页密码错了（后端常回 401）会被当成登录过期，真实报错被吞
  const path = extractPath(meta.url)
  const isAuthFree = custom.skipAuth === true || AUTH_FREE_PATHS.has(path)
  let retried = false

  let loadingVisible = false
  if (custom.loading) {
    loadingVisible = true
    showLoading()
  }
  // 本请求的 loading 只关一次。微信端 hideLoading 会把 toast 一起关掉，
  // 凡是要弹提示的失败路径都得先调它再 showToast，不能等 finally
  const hideRequestLoading = () => {
    if (loadingVisible) {
      loadingVisible = false
      hideLoading()
    }
  }
  try {
    while (true) {
      try {
        // 调用方自己传了 Authorization 就不覆盖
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

        // 业务错误：只解析统一响应结构，文件流这种裸数据原样交给调用方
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
            // 到这里请求肯定失败了，下面可能要弹提示，先关 loading
            hideRequestLoading()
            // 用户主动退出或换了账号：不提示不跳转，原请求直接按失败返回
            if (refreshError instanceof AuthAbortedError) {
              throw new ApiError(UNAUTHORIZED_CODE, t('request.authExpired'))
            }
            // 只有明确鉴权失效才清登录态；网络抖动或 5xx 保留 token，把错误透传上去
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

        // 后面也都是失败收尾、可能弹提示的路径，同样先关 loading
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
