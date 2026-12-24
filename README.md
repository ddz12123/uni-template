# uni-enterprise-template

HBuilderX 原生 uni-app 项目（Vue3 + TS + Pinia + Wot UI v2 + SCSS），页面为空白基座，由 HBuilderX 直接「运行 / 发行」。

## 快速开始

1. 根目录 `npm install`（`node_modules` 不入库）。
2. HBuilderX（≥ 5.26）打开项目根目录，首次按提示启用 SCSS/Sass 编译支持。
3. `manifest.json` 填写 `mp-weixin.appid`（App 还要根 `appid` 填 DCloud appid）。
4. 按环境填写 `.env.development` / `.env.production` 的接口地址；切 CDN 执行 `npm run sync:cdn:dev` 或 `sync:cdn:prod`（Node 脚本）。

依赖说明：

- 运行时 Vue / Pinia / vue-i18n 由 HBuilderX 内置，不装 `vue`、`eslint`、`vue-tsc`。
- 业务依赖：`@wot-ui/ui`、`@vueuse/core`（留在 11.x，12+ 要求 Vue 3.5）、`pinia-plugin-persistedstate`（锁 4.1.0，4.2+ 要求 Pinia 2.3）。
- 开发依赖：`@dcloudio/types`、`prettier`、`husky`、`lint-staged`；编辑器缺的类型由 `types/shims` 兜底。
- `.npmrc` 开了 `legacy-peer-deps`，避免 npm 按 Wot UI 的 peer 声明再装一份 vue。

## 目录结构

```
components/AppProvider.vue   页面根容器：Wot UI 暗黑模式 + 页面主题变量联动
config/index.ts              应用名/版本号（取 manifest）、成功码、超时、刷新接口、登录页
locale/                      语言包 + i18n 实例 / t / setLocale / 导航栏兜底
pages/                       首页 / 我的 + login（401 跳转目标，redirect 回原页）
scripts/sync-cdn.mjs         把 .env.<mode> 的 VITE_PUBLIC_PATH 同步到 uni.scss 的 $cdn
store/                       pinia 持久化；user（登录态）/ app（主题）
styles/                      tokens.scss 设计令牌 / index.scss 全局样式
types/                       @dcloudio/types 之外的编辑器声明与 shims
uni.scss                     官方 $uni-* 变量 + $cdn（由 sync:cdn:* 维护）
utils/request/               index 入口 / execute 核心 / session 401 与登出 / transport 底层 / loading / types / errors
utils/                       auth / storage / static / report / update / share / 工具函数
```

## 开发约定

### 请求

```ts
import { http } from '@/utils/request'

const data = await http.get<UserInfo>('/user/info', { id: 1 })
await http.post('/demo/form', data, { custom: { loading: true } }) // loading / silent / skipAuth
await http.upload<{ url: string }>('/file/upload', tempFilePath, { onProgress: (res) => {} })
```

- 直接返回业务 `data`，失败抛 `ApiError` 并统一弹 toast（`custom.silent: true` 关闭）。
- 仅当 `code` 为数字且带 `msg` 或 `data` 时按统一响应结构解析（`isApiEnvelope`，在 `utils/request/types.ts`）。
- 自动注入 token；公开接口用 `custom.skipAuth` 跳过 token 和 401 刷新。
- 401 时只有 `config/index.ts` 的 `REFRESH_TOKEN_URL` 有值且存了 `refreshToken` 才刷新并重放原请求；否则直接按登录过期清登录态、`reLaunch` 登录页（带 `redirect`）。项目没有刷新接口就保持 `REFRESH_TOKEN_URL = ''`。
- 成功码 / 超时改 `config/index.ts`；响应结构改 `utils/request/types.ts` 的 `isApiEnvelope`。
- `http.upload` 复用 baseURL / token / loading / 401 重放 / 60s 超时，`onTask` 可拿 `UploadTask` 取消（取消不弹 toast）。

### 登录态

登录接入：调登录接口 → `useUserStore().setToken(token, refreshToken?)` → 写 `userInfo` → `uni.reLaunch({ url: redirect || '/pages/index/index' })`。

- token 由 `utils/auth.ts` 持久化，Pinia 只是响应式镜像；Pinia 只持久化 `userInfo`。
- 不传 `refreshToken` 会清掉旧值；退出用 `useUserStore().logout()`，别用 `reset()` 替代。

### 分享、主题与启动

- 全局分享由 `main.ts` 的 `app.mixin(shareMixin)` 接入（见 `utils/share.ts`）；单页定制用 options 写法的 `onShareAppMessage`，不要用 setup 版本（dcloudio/uni-app#3084）。
- `uni.scss` 放编译期 `$app-*`，`styles/tokens.scss` 放运行时 `--app-*`；`theme.json` 配原生导航栏 / tabBar / 窗口背景色，`darkmode` / `themeLocation` 必须写在 `manifest.json -> mp-weixin`，以产物 `app.json` 出现 `"darkmode": true` 为准。
- `AppProvider` 的 `wd-config-provider` 联动组件暗黑；`useAppStore().setTheme()` 和页面显示时同步原生主题。
- `App.onLaunch` 做版本更新（`checkMiniProgramUpdate`）、错误上报（`reportLog`）、主题 / 语言初始化；`onPageNotFound` 上报后回首页。
- 应用名唯一来源是 `manifest.json` 的 `name`。

### 环境变量与 CDN

| 变量                | 说明                                                            |
| ------------------- | --------------------------------------------------------------- |
| `VITE_APP_BASE_URL` | 接口地址（运行读 `.env.development`，发行读 `.env.production`） |
| `VITE_REPORT_URL`   | 日志上报地址；留空不发送，仅开发打印                            |
| `VITE_PUBLIC_PATH`  | 静态资源前缀：本地 `/static`，生产为 CDN 地址                   |

- 代码用 `import.meta.env.VITE_XXX`；本地环境文件不提交 Git，从 `.env.example` 复制。
- 静态资源走 `resolveStatic('images/xx.png')`（`utils/static.ts`），SCSS 用 `url($cdn + '/images/xx.png')`。
- `sync:cdn:*` 按 `.env.<mode>` 找 `VITE_PUBLIC_PATH` 写入 `uni.scss`；production 找不到直接报错。发行切 CDN：改 `.env.production` → `npm run sync:cdn:prod` → HBuilderX 发行，并在微信后台配置 `downloadFile` 合法域名。
- 别 `import img from '@/static/xx.png'`（会打进主包且切 CDN 失效），`static/` 只放必须随包的资源。

### 国际化

基于内置 `vue-i18n`（9.1.9），简中 + 英文，`locale/*.json` 用扁平点号 key（如 `index.title`），同时供 `pages.json` 的 `%index.title%` 占位。

- 模板 `{{ $t('index.title') }}`；setup 用 `useI18n()`；其它地方 `import { t } from '@/locale'`。
- `setLocale('en')` 同步 vue-i18n、Wot UI 语言包、`uni.setLocale`、小程序 tabBar，并缓存到 `app:cache:locale`。
- 小程序 `%key%` 编译期按 `fallbackLocale`（`zh-Hans`）替换；tabBar 由 `App.onLaunch/onShow` 的 `syncNativeLocale()` 刷新，导航栏标题在页面 setup 调 `useLocaleNavBar('xxx.title')`。
- 新增语言：加 `locale/<lang>.json`，并在 `locale/index.ts` 的 `AppLocale`、`messages`、`LOCALE_OPTIONS` 各补一处。

### 新页面模板

```vue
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
```

页面私有样式写在页面自身；全局只保留页面基础样式和 `.app-safe-bottom`，不要加无前缀通用类名。

## FAQ

- `npm run format` / `format:check` 用 Prettier；pre-commit 通过 `husky` + `lint-staged` 只格式化暂存文件；没有 eslint / typecheck。
- 改 easycom 规则（`pages.json`）后需重启 HBuilderX；Wot UI 反馈类 hooks 需在页面挂对应的 `wd-toast` / `wd-dialog`。
- `$cdn` 只用 sync 命令修改；不要在 `uni.scss` 里相对路径 `@use` 其他 scss。

## 发布前检查

- H5 / 微信小程序 / App 均能启动，页面 SCSS 正常编译。
- 浅色 / 深色 / 手动主题下页面、Wot UI、导航栏、TabBar 颜色一致。
- 登录失效能跳登录页，登录成功回到 `redirect`。
- 生产开启域名校验，核对接口域名与隐私配置；不提交本地 `.env*` 文件。
