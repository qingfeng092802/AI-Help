import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

/**
 * 生产构建时把 CSP 收紧成「只允许外链脚本、不允许本地 WebSocket」。
 *
 * 为什么不在源码 HTML 里直接写死严格策略：`npm run dev` 会白屏。
 * @vitejs/plugin-react 在开发模式下往页面里注入一段**内联**的 react-refresh
 * 预置脚本，HMR 还要连 `ws://localhost:*`；而生产构建产出的 HTML 里只有外链
 * `<script type="module" src>`，两者都不需要。
 *
 * 所以：开发用宽策略，构建用严策略，一套源码两种产物。
 */
function strictCspOnBuild(): Plugin {
  return {
    name: 'strict-csp-on-build',
    apply: 'build',
    transformIndexHtml(html) {
      return html
        .replace("script-src 'self' 'unsafe-inline'", "script-src 'self'")
        .replace(" ws://localhost:*", '')
        .replace(" http://localhost:*", '')
    }
  }
}

/**
 * 四个渲染入口：
 *  - index.html     主窗口（设置 / 知识库 / 历史 / 模拟面试）
 *  - overlay.html   提示板悬浮窗（透明、置顶、不抢焦点）
 *  - region.html    框选截图的选区窗口
 *  - shortcuts.html 快捷键提示窗（透明、置顶、不抢焦点，Alt+Shift+K 唤起）
 *
 * 主进程按文件名加载（`windows.ts` 的 loadRenderer），改名要两边一起改。
 */
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@shared': resolve('src/shared') }
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          importerWorker: resolve('src/main/knowledge/importerWorker.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@shared': resolve('src/shared') }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react(), strictCspOnBuild()],
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          overlay: resolve('src/renderer/overlay.html'),
          region: resolve('src/renderer/region.html'),
          shortcuts: resolve('src/renderer/shortcuts.html')
        }
      }
    }
  }
})
