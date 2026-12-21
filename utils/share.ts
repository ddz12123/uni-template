import { APP_NAME, LOGIN_PATH } from '@/config'

/**
 * 全局分享（mixin 方案）：main.ts 里 `app.mixin(shareMixin)` 一次接入，所有页面生效，
 * 无需逐页处理，也不要逐页处理。
 *
 * 默认行为：
 * - 标题取 manifest.json 的 name，路径取当前页（含页面参数）
 * - 分享菜单在每个页面 show 时开启（微信侧 menus 是页面级开关，见下方 onShow 注释）
 *
 * 某页需要定制分享内容：
 * - 用 options 写法在页面里覆盖 onShareAppMessage / onShareTimeline 即可（组件选项会覆盖 mixin）
 * - 不要用 setup 的 onShareAppMessage 做覆盖：与全局 mixin 同存时 setup 版可能被吞掉
 *  （dcloudio/uni-app#3084），示例见 README
 */

function getCurrentShareTarget(): { path: string; query: string } {
  try {
    const pages = getCurrentPages()
    const current = (pages[pages.length - 1] as any) ?? {}
    const route: string = typeof current.route === 'string' ? current.route : ''
    const normalizedRoute = route.replace(/^\/+/, '')
    const fullRoute = normalizedRoute ? `/${normalizedRoute}` : ''
    // 登录页不直接分享出去（避免携带 redirect 参数），回落到首页
    if (!fullRoute || fullRoute === LOGIN_PATH) {
      return { path: '/pages/index/index', query: '' }
    }
    const options: Record<string, any> = current.options ?? {}
    const query = Object.entries(options)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&')
    return { path: `${fullRoute}${query ? `?${query}` : ''}`, query }
  } catch {
    return { path: '/pages/index/index', query: '' }
  }
}

function defaultTitle(): string {
  return APP_NAME
}

export const shareMixin = {
  /**
   * 每个页面 show 时开启分享菜单：微信侧 `menus`（尤其 `shareTimeline`）是页面级开关，
   * 移到 App.onLaunch 只调一次时页面栈为空，朋友圈入口不会出现，故不能上提到启动钩子。
   */
  onShow(this: Record<string, any>) {
    // #ifdef MP-WEIXIN
    if (
      this.$mpType === 'app' ||
      this.$options?.mpType === 'app' ||
      getCurrentPages().length === 0
    ) {
      return
    }
    try {
      uni.showShareMenu({
        withShareTicket: true,
        menus: ['shareAppMessage', 'shareTimeline'],
        // 失败静默：不传回调时异步失败会变成未处理的拒绝并被上报成错误，try/catch 捕获不到
        fail: () => {},
      })
    } catch {
      // 低版本基础库不支持，忽略（注册了钩子后仍可发送给朋友）
    }
    // #endif
  },

  /** 发送给朋友：默认当前页，页面可用 options 同名钩子覆盖 */
  onShareAppMessage() {
    // #ifdef MP-WEIXIN
    return {
      title: defaultTitle(),
      path: getCurrentShareTarget().path,
    }
    // #endif
  },

  /** 分享到朋友圈：默认当前页参数，页面可用 options 同名钩子覆盖 */
  onShareTimeline() {
    // #ifdef MP-WEIXIN
    const target = getCurrentShareTarget()
    return {
      title: defaultTitle(),
      query: target.query,
    }
    // #endif
  },
}
