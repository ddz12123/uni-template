import { APP_NAME, LOGIN_PATH } from '@/config'

/**
 * 全局分享：main.ts 里 app.mixin(shareMixin) 一次接入，所有页面都能分享。
 * 默认识别 manifest.json 的 name 作标题，路径用当前页（带参数）。
 * 单页要改，用 options 写法覆盖 onShareAppMessage / onShareTimeline（会盖过 mixin）；
 * 别用 setup 的 onShareAppMessage，和全局 mixin 一起时可能不生效（dcloudio/uni-app#3084），示例见 README。
 */

function getCurrentShareTarget(): { path: string; query: string } {
  try {
    const pages = getCurrentPages()
    const current = (pages[pages.length - 1] as any) ?? {}
    const route: string = typeof current.route === 'string' ? current.route : ''
    const normalizedRoute = route.replace(/^\/+/, '')
    const fullRoute = normalizedRoute ? `/${normalizedRoute}` : ''
    // 登录页不分享出去（带着 redirect 不好），回落到首页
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
  // 微信的 menus（尤其 shareTimeline）是页面级开关，放在 App.onLaunch 里页面栈还是空的，
  // 朋友圈入口不会出现，只能每页 onShow 时开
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
        // 不传 fail 时异步失败会变成未处理的拒绝并被上报，try/catch 拦不住
        fail: () => {},
      })
    } catch {
      // 低版本基础库不支持，忽略；钩子注册后仍能发好友
    }
    // #endif
  },

  /** 发好友：默认当前页，页面可用同名 options 钩子覆盖 */
  onShareAppMessage() {
    // #ifdef MP-WEIXIN
    return {
      title: defaultTitle(),
      path: getCurrentShareTarget().path,
    }
    // #endif
  },

  /** 分享到朋友圈：默认带当前页参数 */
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
