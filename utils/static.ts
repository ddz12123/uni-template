// 静态资源公共前缀。
// 前缀取 VITE_PUBLIC_PATH：本地是 '/static'（项目根 static/），生产是 CDN 地址。
// SCSS 那边用 uni.scss 里的 $cdn，由 npm run sync:cdn:dev / prod 从 .env.<mode> 同步过来。
// 别用 import img from '@/static/xx.png'：资源会被打进小程序包（主包上限 2M），切 CDN 后还失效。
// static/ 只放必须随包的资源（如 tabBar 图标）。

// 没配或配空时的默认前缀
const DEFAULT_PUBLIC_PATH = '/static'

/** 本地路径保留前导 /（小程序里 'static/xx' 会按页面目录找），CDN 地址原样保留，统一去掉尾部 / */
function normalizePublicPath(value?: string): string {
  const trimmed = (value ?? '').trim().replace(/^['"]|['"]$/g, '')
  if (!trimmed) {
    return DEFAULT_PUBLIC_PATH
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/\/+$/, '')
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return withLeading.replace(/\/+$/, '') || '/'
}

const PUBLIC_PATH = normalizePublicPath(import.meta.env.VITE_PUBLIC_PATH)

/** 拼完整地址。path 相对 static 目录，如 'images/login/login-bg.png'，开头带 / 也行 */
export function resolveStatic(path: string): string {
  const normalizedPath = path.replace(/^\/+/, '')
  return PUBLIC_PATH === '/' ? `/${normalizedPath}` : `${PUBLIC_PATH}/${normalizedPath}`
}
