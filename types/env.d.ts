/**
 * 环境变量类型（对应根目录的 .env / .env.development / .env.production）。
 * HBuilderX 的 vue3 工程用 vite 编译，运行/发行会自动加载对应文件；代码里用 import.meta.env.VITE_XXX。
 */
interface ImportMetaEnv {
  /** 接口地址 */
  readonly VITE_APP_BASE_URL: string
  /** 日志上报地址，可不填 */
  readonly VITE_REPORT_URL?: string
  /** 静态资源前缀：本地 /static，生产 CDN（见 utils/static.ts） */
  readonly VITE_PUBLIC_PATH?: string
  /** 下面几个是 Vite 内置的 */
  readonly DEV: boolean
  readonly PROD: boolean
  readonly MODE: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
