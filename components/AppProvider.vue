<script setup lang="ts">
import { computed } from 'vue'
import { useAppStore } from '@/store/modules/app'

// 每个页面的根容器：
// wd-config-provider 管 Wot UI 的暗黑模式（theme="dark" 时挂 .wot-theme-dark）；
// .app-theme-light / .app-theme-dark 管业务侧 --app-* 变量（见 styles/tokens.scss），
// 手动主题和系统主题不一致时，组件库和业务样式才能对齐。
const appStore = useAppStore()
const resolvedTheme = computed(() => appStore.resolvedTheme)
</script>

<template>
  <wd-config-provider :theme="resolvedTheme">
    <view class="app-root" :class="`app-theme-${resolvedTheme}`">
      <slot />
    </view>
    <!-- 页面里要用 useToast() / useDialog() 这些 hooks，得自己挂对应的 <wd-toast /> 等实例 -->
  </wd-config-provider>
</template>

<style lang="scss" scoped>
.app-root {
  min-height: 100vh;
  /* #ifdef H5 */
  min-height: calc(100vh - var(--window-top) - var(--window-bottom));
  /* #endif */
  box-sizing: border-box;
  background-color: var(--app-bg);
  /* 正文颜色要在这里重新声明：page 上的 color 是按系统主题算好再继承下来的，
     只改 CSS 变量不会改变继承值，手动主题和系统主题相反时会变成深底深字 */
  color: var(--app-text-1);
}
</style>
