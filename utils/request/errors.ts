/** 主动取消（如 task.abort()）时 ApiError 的 code */
export const REQUEST_ABORTED_CODE = -2

/** 业务异常，请求层的错误都转成这个类型 */
export class ApiError extends Error {
  code: number

  constructor(code: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

/** 刷新期间用户退出或换了账号：不算登录过期，不提示也不跳转 */
export class AuthAbortedError extends Error {}

/** 鉴权确实失效了（没配刷新接口、没有 refreshToken、刷新返回 401/403 或业务错误码），要强制登出 */
export class AuthExpiredError extends Error {}
