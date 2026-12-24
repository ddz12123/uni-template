/**
 * 资源 import 的类型声明（图片 / 音视频 / .vue）。
 * 业务资源别用 import（会被打进小程序包，切 CDN 后也失效），一律用 utils/static.ts 的 resolveStatic(path)；
 * 只有必须随包的资源（如 tabBar 图标）才 import。
 */
declare module '*.vue' {
  const component: any
  export default component
}

declare module '*.png' {
  const src: string
  export default src
}
declare module '*.jpg' {
  const src: string
  export default src
}
declare module '*.jpeg' {
  const src: string
  export default src
}
declare module '*.gif' {
  const src: string
  export default src
}
declare module '*.svg' {
  const src: string
  export default src
}
declare module '*.webp' {
  const src: string
  export default src
}
declare module '*.mp3' {
  const src: string
  export default src
}
declare module '*.mp4' {
  const src: string
  export default src
}
