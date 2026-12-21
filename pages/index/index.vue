<script setup lang="ts">
import AppProvider from '@/components/AppProvider.vue'
import { useLocaleNavBar } from '@/locale'

useLocaleNavBar('index.title')
</script>

<template>
  <AppProvider>
    <view class="page" />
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
</style>
