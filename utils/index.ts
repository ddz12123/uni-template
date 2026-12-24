// 常用工具（基于 @vueuse/core）。只引 shared 层的无 DOM 函数，小程序没有 DOM；带 window / document 的 core 函数别往里加。
import { useDebounceFn, useThrottleFn, formatDate as vueUseFormatDate } from '@vueuse/core'

/** 日期格式化，模板占位符 YYYY MM DD HH mm ss。iOS 的 JSC 不认 'YYYY-MM-DD HH:mm:ss'，先把 - 换成 / 再解析；非法输入返回 '' */
export function formatDate(
  input: string | number | Date = Date.now(),
  template = 'YYYY-MM-DD HH:mm:ss',
): string {
  let date: Date
  if (input instanceof Date) {
    date = input
  } else if (typeof input === 'number') {
    date = new Date(input)
  } else {
    date = new Date(input.includes('T') ? input : input.replace(/-/g, '/'))
  }
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  return vueUseFormatDate(date, template)
}

/** 防抖：最后一次触发后等 wait 毫秒再执行 */
export function debounce<T extends (...args: any[]) => any>(fn: T, wait = 300) {
  return useDebounceFn(fn, wait)
}

/** 节流：interval 毫秒内最多执行一次（前沿触发，无后沿） */
export function throttle<T extends (...args: any[]) => any>(fn: T, interval = 300) {
  return useThrottleFn(fn, interval)
}
