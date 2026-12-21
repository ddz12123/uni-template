import { createSSRApp } from 'vue'
import App from './App.vue'
import { i18n } from './locale'
import { pinia } from './store'
import { useAppStore } from './store/modules/app'
import { useUserStore } from './store/modules/user'
import { reportLog } from './utils/report'
import { shareMixin } from './utils/share'

export function createApp() {
  const app = createSSRApp(App)
  // Vue 组件渲染 / 生命周期报错兜底（小程序端以 App.onError 为主，这里互为备份）
  app.config.errorHandler = (err, _instance, info) => {
    const message = err instanceof Error ? err.stack || err.message : String(err)
    reportLog({ type: 'error', message: `VueError(${info}): ${message}` })
  }
  // 全局分享：所有页面默认可发送给朋友 / 分享到朋友圈，定制见 utils/share.ts
  app.mixin(shareMixin)
  // 每次页面显示时同步原生主题（导航栏、TabBar、窗口背景色）：
  // 1. 小程序 setNavigationBarColor 是页面级的，手动主题与系统主题相反时新页面需同步；
  // 2. 在非 TabBar 页切换主题时 setTabBarStyle 会失败，返回 TabBar 页时靠这里补同步。
  app.mixin({
    onShow(this: Record<string, any>) {
      if (
        this.$mpType === 'app' ||
        this.$options?.mpType === 'app' ||
        this.$?.type === App ||
        this.$options === App
      ) {
        return
      }
      useAppStore(pinia).applyNativeTheme()
    },
  })
  app.use(pinia)
  // 预先创建 user store，确保请求层触发强制登出时能清掉持久化 userInfo
  useUserStore(pinia)
  // 国际化：页面模板用 $t，setup 内用 useI18n，setup 外用 @/locale 的 t，切换用 setLocale
  app.use(i18n)
  return {
    app,
  }
}
