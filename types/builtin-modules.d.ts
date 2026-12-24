// HBuilderX 内置的 pinia / vue-i18n 不走 npm，编辑器找不到类型，这里按 any 模块声明。
// 项目不装这些类型包，只保证模块能被解析，API 都是 any。
// vue 和 Wot UI 的垫片在 types/shims/ 下，通过 tsconfig 的 paths 指过去。
declare module 'pinia'
declare module 'vue-i18n'
