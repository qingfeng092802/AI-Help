import { defineConfig } from 'vitest/config'
import path from 'path'

/**
 * 单测配置（Vitest）。
 *
 * 为什么配置文件放在 `_qa/tools/` 而不是项目根：
 *   项目 `package-lock.json` 里锁着 `@types/unist@2.0.12`，而该版本在
 *   当前 registry 上不存在，`npm i` 会直接 ETARGET 失败——也就是说
 *   **往根目录装任何新 devDependency 都会失败**。为了不改动根依赖树
 *   （改坏了整个工程装不起来），vitest 单独装在这个目录，用
 *   `-c _qa/tools/vitest.config.ts` 指回项目根跑测试。
 *
 * 跑法：`npm run test:unit`
 */
export default defineConfig({
  root: path.resolve(__dirname, '../..'),
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    reporters: ['default'],
    // 与 `_qa/unit` 那套 esbuild 单测互不干扰：那边是 .ts 手写断言，不进这里
    exclude: ['node_modules/**', 'dist/**', 'out/**', '_qa/**']
  }
})
