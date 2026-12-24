<script setup lang="ts">
import { onError, onHide, onLaunch, onPageNotFound, onShow } from '@dcloudio/uni-app'
import { restoreUniLocale, syncNativeLocale } from '@/locale'
import { useAppStore } from '@/store/modules/app'
import { flushReportQueue, initErrorReport, reportLog } from '@/utils/report'
import { checkMiniProgramUpdate } from '@/utils/update'

// 用 uni-app 的 onError，和小程序 App.onError 时机一样；
// defineOptions 写法在 HBuilderX 编译 script setup 时可能丢。
onError((message: string) => {
  reportLog({ type: 'error', message: `App.onError: ${message}` })
})

// 野路径（比如扫码进了已下线的页面）：上报后回首页，别停在微信原生错误页
onPageNotFound((res?: Record<string, any>) => {
  reportLog({ type: 'error', message: `PageNotFound: ${JSON.stringify(res ?? {})}` })
  const target = '/pages/index/index'
  const normalizedPath = typeof res?.path === 'string' ? res.path.replace(/^\/+/, '') : ''
  const badPath = normalizedPath ? `/${normalizedPath}` : ''
  if (badPath && badPath !== target) {
    uni.reLaunch({ url: target })
  }
})

onLaunch(() => {
  // 全局错误上报
  initErrorReport()
  // 检查小程序新版本，有更新会弹窗提示重启
  checkMiniProgramUpdate()
  // 主题初始化，读系统主题并监听
  useAppStore().initTheme()
  // 小程序 uni.setLocale 不落盘，先把上次选的语言同步回 uni 运行时，再刷一遍原生 tabBar 文字
  restoreUniLocale()
  syncNativeLocale()
})

onShow(() => {
  // onLaunch 早期 tabBar 可能还没就绪，回前台再同步一次
  useAppStore().applyNativeTheme()
  syncNativeLocale()
})

onHide(() => {
  flushReportQueue()
})
</script>

<style lang="scss">
@use './styles/index.scss';
</style>
