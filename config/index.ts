/** 全局常量 */

import manifest from '@/manifest.json'

const manifestMeta = manifest as { name?: string; versionName?: string }

/** 应用名，取 manifest.json 的 name */
export const APP_NAME = manifestMeta.name ?? 'uni-app'

/** 后端成功码（按实际接口约定修改） */
export const SUCCESS_CODE = 0

/** 未授权业务码（HTTP 401 也会按未授权处理） */
export const UNAUTHORIZED_CODE = 401

/** 版本号，取 manifest.json 的 versionName，不在代码里另写一份 */
export const APP_VERSION: string = manifestMeta.versionName ?? '1.0.0'

/** 请求超时（ms） */
export const REQUEST_TIMEOUT = 15000

/** 上传超时（ms） */
export const UPLOAD_TIMEOUT = 60000

/** 登录页路径，401 登出跳转目标 */
export const LOGIN_PATH = '/pages/login/login'
