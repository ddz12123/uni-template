/**
 * i18n 初始化和语言切换。
 * vue-i18n 是 uni-app Vue3 内置的（9.1.9），不走 npm，类型声明在 types/builtin-modules.d.ts。
 * 语言包 locale/*.json 用扁平点号 key（如 index.title），一份两用：
 * - 页面里走 vue-i18n（模板 $t / setup 内 useI18n / 其它地方 t），靠 flatJson 解析
 * - pages.json 的 %index.title% 占位（原生导航栏标题、tabBar 文字）
 * 小程序端 %key% 只在编译期按 fallbackLocale 替换，运行时切换靠 syncNativeLocale / useLocaleNavBar 补。
 * Wot UI 内置文案在初始化和 setLocale 时通过 Locale.use 同步。
 */
import { onShow } from '@dcloudio/uni-app'
import { Locale as WotLocale } from '@wot-ui/ui'
import wotEnUS from '@wot-ui/ui/locale/lang/en-US'
import wotZhCN from '@wot-ui/ui/locale/lang/zh-CN'
import { computed, watch } from 'vue'
import { createI18n } from 'vue-i18n'
import { getCache, setCache } from '@/utils/storage'
import en from './en.json'
import zhHans from './zh-Hans.json'

/** 支持的语言码（BCP47），加语言时同步 locale/*.json 和这里 */
export type AppLocale = 'en' | 'zh-Hans'

/** 语言选项，label 用各语言自己的写法，不翻译 */
export const LOCALE_OPTIONS: { label: string; value: AppLocale }[] = [
  { label: '简体中文', value: 'zh-Hans' },
  { label: 'English', value: 'en' },
]

const WOT_LOCALE_MAP: Record<AppLocale, { lang: string; messages: Record<string, any> }> = {
  'zh-Hans': { lang: 'zh-CN', messages: wotZhCN },
  en: { lang: 'en-US', messages: wotEnUS },
}

/** 同步 Wot UI 内置语言包（Calendar / Picker / Dialog 默认按钮 / Loadmore 这些） */
function syncWotLocale(locale: AppLocale) {
  const target = WOT_LOCALE_MAP[locale]
  WotLocale.use(target.lang, target.messages)
}

// 用户选的语言，经 storage 落盘为 app:cache:locale
const LOCALE_KEY = 'locale'

function isAppLocale(value: unknown): value is AppLocale {
  // 以 LOCALE_OPTIONS 为准，加语言不用再改判断
  return LOCALE_OPTIONS.some((option) => option.value === value)
}

/**
 * 读用户选过的语言。小程序 uni.setLocale 只改内存不落盘，冷启动后 uni.getLocale() 会变回系统语言，
 * 所以自己存一份，启动时优先用它。
 */
function readSavedLocale(): AppLocale | null {
  const saved = getCache<unknown>(LOCALE_KEY)
  return isAppLocale(saved) ? saved : null
}

/** pages.json tabBar.list 的 i18n key，顺序要一致。小程序端切语言时用 uni.setTabBarItem 按它刷新 */
const TAB_BAR_KEYS = ['index.title', 'mine.title']

/** 把 uni.getLocale() 归到支持的语言，不认识的回落简中 */
function normalizeLocale(locale?: string): AppLocale {
  return locale && locale.toLowerCase().startsWith('en') ? 'en' : 'zh-Hans'
}

const initialLocale: AppLocale = readSavedLocale() ?? normalizeLocale(uni.getLocale())

export const i18n = createI18n({
  legacy: false, // Composition 模式，配合 <script setup> 的 useI18n()
  globalInjection: true, // 模板内可直接用 $t
  flatJson: true, // 语言包是扁平点号 key，必须开启才能被正确解析
  // 手动选过语言就用它，否则跟系统
  locale: initialLocale,
  fallbackLocale: 'zh-Hans',
  messages: { 'zh-Hans': zhHans, en },
})

syncWotLocale(initialLocale)

/** 给 setup 之外（拦截器、工具函数）用的翻译函数 */
export function t(key: string, named?: Record<string, unknown>): string {
  return i18n.global.t(key, named ?? {})
}

/** 当前语言，只读响应式 */
export const currentLocale = computed<AppLocale>(() => i18n.global.locale.value)

/**
 * 小程序端刷新原生 tabBar 文字（H5 / App 由框架处理 %key%）。
 * onLaunch、onShow 和每次 setLocale 后各调一次。
 */
export function syncNativeLocale() {
  // #ifdef MP
  TAB_BAR_KEYS.forEach((key, index) => {
    // onLaunch 早期 tabBar 可能还没好，失败不报错，onShow 会再同步
    uni.setTabBarItem({ index, text: t(key), fail: () => {} })
  })
  // #endif
}

/**
 * 切换语言：改 vue-i18n locale、同步 Wot UI 语言包、uni.setLocale、存缓存、刷小程序 tabBar。
 * 小程序 uni.setLocale 不落盘，重启后靠这份缓存恢复（见 readSavedLocale / restoreUniLocale）。
 */
export function setLocale(locale: AppLocale) {
  i18n.global.locale.value = locale
  syncWotLocale(locale)
  uni.setLocale(locale)
  setCache(LOCALE_KEY, locale)
  syncNativeLocale()
}

/** onLaunch 时调：把缓存的语言同步回 uni 运行时。不能放到模块初始化，那时 getApp() 还没好，uni.setLocale 会直接返回 false */
export function restoreUniLocale() {
  const saved = readSavedLocale()
  if (saved) {
    uni.setLocale(saved)
  }
}

/** 页面 setup 里调，设置并跟随切换导航栏标题（主要补小程序端运行时切换）。titleKey 是语言包里的 key，如 'login.title' */
export function useLocaleNavBar(titleKey: string) {
  const apply = () => uni.setNavigationBarTitle({ title: t(titleKey) })
  onShow(apply)
  watch(currentLocale, apply)
}
