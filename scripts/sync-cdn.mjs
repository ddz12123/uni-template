/**
 * 按环境把 VITE_PUBLIC_PATH 同步到 uni.scss 的 $cdn。
 *
 * 用法：
 *   npm run sync:cdn:dev     // 读取 .env.development
 *   npm run sync:cdn:prod    // 读取 .env.production
 *   npm run sync:cdn -- staging
 *
 * 为什么写 uni.scss：HBuilderX 会把 uni.scss 原样注入每个页面的 SCSS 编译单元，
 * $cdn 必须直接定义在 uni.scss 里；在 uni.scss 中用相对路径 @use 其他文件时，
 * 路径会按页面目录解析，页面级 SCSS 会找不到文件。
 *
 * 环境文件优先级（与 Vite 一致）：
 * .env.<mode>.local > .env.<mode> > .env.local > .env
 * 以上都没有 VITE_PUBLIC_PATH 时回退 .env.example（方便新克隆项目先跑通）。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scssFile = resolve(root, 'uni.scss')

function readModeArg() {
  const args = process.argv.slice(2)
  const envArg = args.find((arg) => arg.startsWith('--env='))
  return (envArg ? envArg.slice('--env='.length) : (args[0] ?? '')).trim()
}

const mode = readModeArg()
if (!mode) {
  console.error('[sync:cdn] 缺少环境名。用法：npm run sync:cdn -- <development|production>')
  console.error('[sync:cdn] 或使用：npm run sync:cdn:dev / npm run sync:cdn:prod')
  process.exit(1)
}
if (!/^[a-z0-9][a-z0-9-]*$/i.test(mode)) {
  console.error(`[sync:cdn] 非法环境名：${mode}`)
  process.exit(1)
}

/** 解析 env 行值：支持单/双引号包裹（忽略闭合引号后的行尾 # 注释），未加引号时剥离行尾 # 注释 */
function parseEnvValue(raw) {
  const trimmed = raw.trim()
  if (!trimmed) {
    return ''
  }
  if (trimmed.startsWith("'") || trimmed.startsWith('"')) {
    const quote = trimmed[0]
    const endIndex = trimmed.indexOf(quote, 1)
    if (endIndex !== -1) {
      return trimmed.slice(1, endIndex).trim()
    }
    return trimmed.slice(1).trim()
  }
  return trimmed.replace(/\s+#.*$/, '').trim()
}

/** 读取指定 env 文件中的 key（容忍 `KEY = 'value'` 的空格、引号与行尾注释写法） */
function readEnvKey(file, key) {
  if (!existsSync(file)) {
    return null
  }
  const text = readFileSync(file, 'utf8')
  const matched = text.match(new RegExp(`^\\s*${key}\\s*=(.*)$`, 'm'))
  if (!matched) {
    return null
  }
  return parseEnvValue(matched[1])
}

const envCandidates = [`.env.${mode}.local`, `.env.${mode}`, '.env.local', '.env']

let source = ''
let value = ''
for (const filename of envCandidates) {
  const next = readEnvKey(resolve(root, filename), 'VITE_PUBLIC_PATH')
  if (next) {
    source = filename
    value = next
    break
  }
}

if (!value) {
  if (mode === 'production') {
    console.error(
      '[sync:cdn] production 模式未找到 VITE_PUBLIC_PATH，请先在 .env.production 中配置 CDN 地址。',
    )
    console.error('[sync:cdn] 不会回退 .env.example，避免把本地 /static 当作生产 CDN 前缀。')
    process.exit(1)
  }
  value = readEnvKey(resolve(root, '.env.example'), 'VITE_PUBLIC_PATH') ?? ''
  source = value ? '.env.example' : ''
  if (value) {
    console.warn(
      `[sync:cdn] 未在 ${envCandidates.join(' / ')} 中找到 VITE_PUBLIC_PATH，回退使用 .env.example。`,
    )
  }
}

if (!value) {
  console.error(
    `[sync:cdn] 在 ${envCandidates.join(' / ')} / .env.example 中都没有找到 VITE_PUBLIC_PATH`,
  )
  process.exit(1)
}

/** 本地前缀保留前导 /；完整 CDN URL 保留协议，统一去掉尾部 / */
function normalizeValue(input) {
  const trimmed = input.trim().replace(/^['"]|['"]$/g, '')
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/\/+$/, '')
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return withLeading.replace(/\/+$/, '') || '/'
}

const cdnValue = normalizeValue(value)
if (/['"\r\n]/.test(cdnValue)) {
  console.error(`[sync:cdn] VITE_PUBLIC_PATH 含非法字符：${cdnValue}`)
  process.exit(1)
}
const scss = readFileSync(scssFile, 'utf8')
const blockRE = /(\/\* cdn-start \*\/\r?\n)([\s\S]*?)(\r?\n\/\* cdn-end \*\/)/

if (!blockRE.test(scss)) {
  console.error(
    '[sync:cdn] uni.scss 中未找到完整的 cdn-start / cdn-end 标记块，请检查文件是否被改动',
  )
  process.exit(1)
}

const next = scss.replace(
  blockRE,
  (_matched, start, _body, end) => `${start}$cdn: '${cdnValue}';${end}`,
)

writeFileSync(scssFile, next)
console.log(`[sync:cdn] ${mode} => $cdn: '${cdnValue}'（来源：${source}）`)
