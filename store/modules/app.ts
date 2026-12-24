// #ifdef H5
import { usePreferredDark } from '@vueuse/core'
import { watch } from 'vue'
// #endif
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import themeConfig from '@/theme.json'

export type ThemeMode = 'light' | 'dark' | 'auto'

interface NativeThemeConfig {
  navBgColor: string
  navTxtStyle: 'black' | 'white'
  bgColor: string
  tabBgColor: string
  tabColor: string
  tabSelectedColor: string
  tabBorderStyle: 'black' | 'white'
}

const nativeThemes = themeConfig as Record<'light' | 'dark', NativeThemeConfig>

export const useAppStore = defineStore(
  'app',
  () => {
    /** 主题模式：跟随系统 / 亮 / 暗 */
    const theme = ref<ThemeMode>('auto')
    /** 系统当前主题，监听更新 */
    const systemTheme = ref<'light' | 'dark'>('light')
    /** 状态栏高度，自定义导航用 */
    const statusBarHeight = ref(0)

    const resolvedTheme = computed<'light' | 'dark'>(() =>
      theme.value === 'auto' ? systemTheme.value : theme.value,
    )

    function applyBackgroundColor() {
      const currentTheme = nativeThemes[resolvedTheme.value]
      try {
        uni.setBackgroundColor?.({
          backgroundColor: currentTheme.bgColor,
          backgroundColorTop: currentTheme.bgColor,
          backgroundColorBottom: currentTheme.bgColor,
          // 不传 fail 时异步失败会变成未处理的拒绝并被上报，try/catch 拦不住
          fail: () => {},
        })
      } catch {
        // 平台不支持动态背景色，忽略
      }
      // #ifdef H5
      // H5 没有原生窗口，直接改 document 背景，手动主题和系统相反时不露系统底色
      if (typeof document !== 'undefined') {
        document.documentElement.style.backgroundColor = currentTheme.bgColor
        if (document.body) {
          document.body.style.backgroundColor = currentTheme.bgColor
        }
      }
      // #endif
    }

    function applyNativeTheme() {
      const currentTheme = nativeThemes[resolvedTheme.value]
      try {
        uni.setNavigationBarColor?.({
          frontColor: currentTheme.navTxtStyle === 'white' ? '#ffffff' : '#000000',
          backgroundColor: currentTheme.navBgColor,
          // 异步失败静默，原因同 applyBackgroundColor
          fail: () => {},
        })
      } catch {
        // 平台没有原生导航栏，忽略
      }
      try {
        uni.setTabBarStyle?.({
          color: currentTheme.tabColor,
          selectedColor: currentTheme.tabSelectedColor,
          backgroundColor: currentTheme.tabBgColor,
          // borderStyle 也从 theme.json 取，和 pages.json 的 @tabBorderStyle 一致
          borderStyle: currentTheme.tabBorderStyle,
          // 非 tabBar 页面调用必然失败；异步失败静默，原因同 applyBackgroundColor
          fail: () => {},
        })
      } catch {
        // 平台没有 TabBar，忽略
      }
      applyBackgroundColor()
    }

    function setTheme(mode: ThemeMode) {
      theme.value = mode
      applyNativeTheme()
    }

    /** App 启动时调用：读系统主题并监听变化 */
    function initTheme() {
      try {
        statusBarHeight.value = uni.getWindowInfo()?.statusBarHeight ?? 0
      } catch {
        statusBarHeight.value = 0
      }

      // #ifdef H5
      // H5 用 usePreferredDark，内部已处理 matchMedia 监听与旧浏览器兼容
      {
        const prefersDark = usePreferredDark()
        const applySystemTheme = (value: boolean) => {
          systemTheme.value = value ? 'dark' : 'light'
          applyNativeTheme()
        }
        applySystemTheme(prefersDark.value)
        watch(prefersDark, applySystemTheme)
      }
      // #endif

      // #ifndef H5
      try {
        const baseInfo = (uni.getAppBaseInfo?.() ?? {}) as { theme?: 'light' | 'dark' }
        if (baseInfo.theme === 'light' || baseInfo.theme === 'dark') {
          systemTheme.value = baseInfo.theme
        }
      } catch {
        // 低版本可能取不到，保持默认 light
      }
      try {
        uni.onThemeChange?.((res) => {
          if (res && (res.theme === 'light' || res.theme === 'dark')) {
            systemTheme.value = res.theme
            applyNativeTheme()
          }
        })
      } catch {
        // 有的平台不支持主题监听，忽略
      }
      // #endif

      applyNativeTheme()
    }

    return {
      theme,
      systemTheme,
      statusBarHeight,
      resolvedTheme,
      setTheme,
      initTheme,
      applyNativeTheme,
      applyBackgroundColor,
    }
  },
  {
    persist: {
      pick: ['theme'],
    },
  },
)
