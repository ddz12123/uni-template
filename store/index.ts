import { createPinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'

// 全局唯一的 pinia 实例。main.ts 里安装；组件外要用 store 时传它：useXxxStore(pinia)。
export const pinia = createPinia()

pinia.use(
  createPersistedState({
    storage: {
      // 小程序没有 localStorage，用 uni storage
      getItem: (key) => (uni.getStorageSync(key) as string) || null,
      setItem: (key, value) => uni.setStorageSync(key, value),
    },
  }),
)
