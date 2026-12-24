// 编辑器用的 vue 类型垫片：项目不装 vue 包，只声明工程里实际用到的 API，避免按 any 模块处理导致泛型调用报错。
// 运行时 Vue 由 HBuilderX 提供，HBuilderX 编译不走 tsconfig 的 paths。
export function createSSRApp(...args: any[]): any
export function ref<T = any>(value?: T): { value: T }
export function computed<T = any>(getter: () => T): { readonly value: T }
export function watch(...args: any[]): any
