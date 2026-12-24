import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { pinia } from '@/store'
import { clearTokens, getRefreshToken, getToken, saveTokens } from '@/utils/auth'
import { AUTH_EVENTS, clearPendingLogout } from '@/utils/request'

export interface UserInfo {
  id: string
  nickname: string
  avatar: string
  mobile?: string
}

// 登录态。token 存在 auth storage，这里只是响应式镜像；userInfo 由 pinia 持久化。
// 接入登录接口后，登录成功调 setToken 再写 userInfo。
export const useUserStore = defineStore(
  'user',
  () => {
    const token = ref(getToken())
    const refreshToken = ref(getRefreshToken())
    const userInfo = ref<UserInfo | null>(null)

    const isLogged = computed(() => !!token.value)

    function setToken(newToken: string, newRefreshToken?: string) {
      token.value = newToken
      // 没给 refreshToken 时镜像也清空，和 saveTokens 保持一致
      refreshToken.value = newRefreshToken ?? ''
      saveTokens(newToken, newRefreshToken)
      // 登录成功，取消 401 挂着的跳转
      clearPendingLogout()
    }

    function reset() {
      token.value = ''
      refreshToken.value = ''
      userInfo.value = null
      // 磁盘上的 token 也一起清掉，只调 reset() 也不会留旧 token。
      // 这里别取消登出跳转：forceLogout 会先 emit logout 再设定时器，取消了就跳不过去。
      clearTokens()
    }

    /** 退出登录，顺便取消可能挂着的 401 跳转 */
    function logout() {
      clearPendingLogout()
      reset()
    }

    return {
      token,
      refreshToken,
      userInfo,
      isLogged,
      setToken,
      reset,
      logout,
    }
  },
  {
    persist: {
      pick: ['userInfo'],
    },
  },
)

/**
 * 请求层事件和 store 的同步，模块加载时注册一次。
 * 以前写在 setup 里，每次 useUserStore() 都会重复 uni.$on；
 * 只 off 自己的 handler，别把别的模块的同名监听清掉。
 */
function handleTokenRefreshed(payload: unknown) {
  const data = payload as { token: string; refreshToken?: string }
  if (!data || typeof data.token !== 'string') {
    return
  }
  const store = useUserStore(pinia)
  store.token = data.token
  if (data.refreshToken) {
    store.refreshToken = data.refreshToken
  }
}

function handleAuthLogout() {
  useUserStore(pinia).reset()
}

uni.$off(AUTH_EVENTS.refreshed, handleTokenRefreshed)
uni.$off(AUTH_EVENTS.logout, handleAuthLogout)
uni.$on(AUTH_EVENTS.refreshed, handleTokenRefreshed)
uni.$on(AUTH_EVENTS.logout, handleAuthLogout)
