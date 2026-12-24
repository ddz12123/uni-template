import { t } from '@/locale'
import { reportLog } from './report'

/**
 * 小程序版本更新检查，App 启动时调一次。
 * 有新包就绪后弹窗提示重启（用户取消就下次冷启动再提示，微信也会自动应用）；
 * 下载失败上报并轻提示，不影响使用；非小程序端直接跳过。
 */
export function checkMiniProgramUpdate(): void {
  // #ifdef MP
  try {
    const manager = uni.getUpdateManager()
    if (!manager) {
      return
    }
    manager.onCheckForUpdate?.(() => {
      // 有没有更新都不处理，有的话等 onUpdateReady
    })
    manager.onUpdateReady?.(() => {
      uni.showModal({
        title: t('update.title'),
        content: t('update.content'),
        confirmText: t('update.confirm'),
        cancelText: t('update.cancel'),
        success: (res) => {
          if (res.confirm) {
            manager.applyUpdate()
          }
        },
      })
    })
    manager.onUpdateFailed?.((err) => {
      reportLog({ type: 'error', message: `UpdateFailed: ${JSON.stringify(err)}` })
      uni.showToast({ title: t('update.failed'), icon: 'none' })
    })
  } catch {
    // 低版本没有这个 API，忽略
  }
  // #endif
}
