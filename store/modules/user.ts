import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

export interface UserInfo {
  id: string
  nickname: string
  avatar: string
  mobile?: string
}

/** 登录态（单一数据源）：token 与 userInfo 均由 pinia-plugin-persistedstate 持久化 */
export const useUserStore = defineStore(
  'user',
  () => {
    const token = ref('')
    const userInfo = ref<UserInfo | null>(null)

    const isLogged = computed(() => !!token.value)

    /** 设置登录 token */
    function setToken(newToken: string) {
      token.value = newToken
    }

    /** 更新当前用户信息 */
    function setUserInfo(info: UserInfo | null) {
      userInfo.value = info
    }

    /** 退出登录，清空 token 与用户信息 */
    function logout() {
      token.value = ''
      userInfo.value = null
    }

    return {
      token,
      userInfo,
      isLogged,
      setToken,
      setUserInfo,
      logout,
    }
  },
  {
    persist: {
      pick: ['token', 'userInfo'],
    },
  },
)
