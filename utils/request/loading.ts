import { t } from '@/locale'

let loadingCount = 0

export function showLoading() {
  loadingCount += 1
  if (loadingCount === 1) {
    uni.showLoading({ title: t('request.loading'), mask: true })
  }
}

// loading 计数：并发请求全部结束才关一次。uni.hideLoading 是全局的，会把业务自己的 loading 也关掉，
// 自己管 loading 时就别再给请求加 loading: true。
// 微信端 toast 和 loading 同层，hideLoading 会把正在显示的 toast 一起关掉，noConflict 只关 loading
// （基础库 2.22.1+ 生效，低版本忽略）。类型里 hideLoading 没有参数，这里断言一下。
export function hideLoading() {
  loadingCount = Math.max(0, loadingCount - 1)
  if (loadingCount === 0) {
    const hide = uni.hideLoading as (options?: { noConflict?: boolean }) => void
    hide({ noConflict: true })
  }
}
