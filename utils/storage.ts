// 本地缓存封装：统一前缀 + 过期时间，底层用 uni storage。业务读写缓存都走这里，别直接用 uni.getStorageSync。

const PREFIX = 'app:cache:'

interface CacheWrapper<T> {
  // 缓存值
  v: T
  // 过期时间戳（ms），空就是永久
  e?: number
}

export function setCache<T>(key: string, value: T, expireSeconds?: number): void {
  const wrapper: CacheWrapper<T> = {
    v: value,
    e:
      typeof expireSeconds === 'number' && expireSeconds > 0
        ? Date.now() + expireSeconds * 1000
        : undefined,
  }
  try {
    uni.setStorageSync(PREFIX + key, wrapper)
  } catch {
    // 空间不足或隐私模式可能抛错，忽略，别影响主流程
  }
}

export function getCache<T>(key: string): T | null {
  try {
    const wrapper = uni.getStorageSync(PREFIX + key) as CacheWrapper<T> | ''
    if (!wrapper || typeof wrapper !== 'object' || !('v' in wrapper)) {
      return null
    }
    if (typeof wrapper.e === 'number' && Date.now() > wrapper.e) {
      removeCache(key)
      return null
    }
    return wrapper.v
  } catch {
    return null
  }
}

export function removeCache(key: string): void {
  try {
    uni.removeStorageSync(PREFIX + key)
  } catch {
    // 存储异常时忽略
  }
}

/** 清除本模块管理的 app:cache: 键，默认留着 token、refresh-token、locale；pinia 持久化的数据不归这里管 @param keepKeys 业务 key 名，不带 app:cache: 前缀 */
export function clearCache(keepKeys: string[] = ['token', 'refresh-token', 'locale']) {
  try {
    const { keys } = uni.getStorageInfoSync()
    keys.forEach((key) => {
      if (!key.startsWith(PREFIX)) {
        return
      }
      if (keepKeys.some((k) => key === PREFIX + k)) {
        return
      }
      uni.removeStorageSync(key)
    })
  } catch {
    // 存储异常时忽略
  }
}
