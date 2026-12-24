// token 读写都走这里。请求层直接读它，不碰 user store，免得循环依赖；
// user store 登录、登出、刷新时调 saveTokens / clearTokens 同步。
import { getCache, removeCache, setCache } from './storage'

// storage 层会自动加 app:cache: 前缀，这里只写业务名，不然会拼成 app:cache:app:cache:token
const TOKEN_KEY = 'token'
const REFRESH_TOKEN_KEY = 'refresh-token'

/** 登录态版本号，每次写或清 token 都 +1。刷新请求回来时比对它，看期间有没有退出或重新登录，避免把已清掉的 token 又写回来 */
let authEpoch = 0

export function getAuthEpoch(): number {
  return authEpoch
}

export function getToken(): string {
  return getCache<string>(TOKEN_KEY) ?? ''
}

export function getRefreshToken(): string {
  return getCache<string>(REFRESH_TOKEN_KEY) ?? ''
}

/** 保存令牌。没传 refreshToken 或传空就删掉旧值，换账号时不会沿用到上一个账号的令牌；刷新接口没轮换 refreshToken 时，调用方要把原值传回来 */
export function saveTokens(token: string, refreshToken?: string): void {
  authEpoch += 1
  setCache(TOKEN_KEY, token)
  if (refreshToken) {
    setCache(REFRESH_TOKEN_KEY, refreshToken)
  } else {
    removeCache(REFRESH_TOKEN_KEY)
  }
}

export function clearTokens(): void {
  authEpoch += 1
  removeCache(TOKEN_KEY)
  removeCache(REFRESH_TOKEN_KEY)
}
