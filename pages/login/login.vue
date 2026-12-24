<script setup lang="ts">
import AppProvider from '@/components/AppProvider.vue'
import { useLocaleNavBar } from '@/locale'

// 小程序 %login.title% 只在编译期替换，运行时切语言不会自动更新，这里补一下
useLocaleNavBar('login.title')
</script>

<template>
  <AppProvider>
    <view class="page">
      <view class="placeholder">
        <view class="title">{{ $t('login.placeholder.title') }}</view>
        <view class="description">
          {{ $t('login.placeholder.desc') }}
        </view>
      </view>
    </view>
  </AppProvider>
</template>

<style lang="scss" scoped>
.page {
  min-height: 100vh;
  /* #ifdef H5 */
  min-height: calc(100vh - var(--window-top) - var(--window-bottom));
  /* #endif */
  padding: 24rpx;
  box-sizing: border-box;
}

.placeholder {
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

.title {
  font-size: 36rpx;
  font-weight: 600;
}

.description {
  color: var(--app-text-2);
  line-height: 1.6;
}
</style>
