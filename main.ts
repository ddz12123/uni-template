import { createSSRApp } from 'vue'
import App from './App.vue'
import { i18n } from './locale'
import { pinia } from './store'
import { useAppStore } from './store/modules/app'
import { reportLog } from './utils/report'
import { shareMixin } from './utils/share'

export function createApp() {
  const app = createSSRApp(App)
  // Vue 渲染和生命周期报错兜底；小程序端主要靠 App.onError，这里算双保险
  app.config.errorHandler = (err, _instance, info) => {
    const message = err instanceof Error ? err.stack || err.message : String(err)
    reportLog({ type: 'error', message: `VueError(${info}): ${message}` })
  }
  // 全局分享，所有页面默认能分享，定制见 utils/share.ts
  app.mixin(shareMixin)
  // 每次页面显示时同步原生主题（导航栏、TabBar、窗口背景色）：
  // 小程序 setNavigationBarColor 是页面级的，手动主题和系统相反时新页面得重新设；
  // 非 TabBar 页切主题时 setTabBarStyle 会失败，回 TabBar 页时靠这里补上。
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
  // 模板用 $t，setup 用 useI18n，其它地方用 @/locale 的 t，切换用 setLocale
  app.use(i18n)
  return {
    app,
  }
}
