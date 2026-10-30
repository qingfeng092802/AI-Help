# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: overlay.spec.ts >> 收起成圆环再展开：尺寸回到收起前，不重置成默认值
- Location: _qa\e2e\playwright\overlay.spec.ts:95:5

# Error details

```
Error: electronApplication.evaluate: Target page, context or browser has been closed
```

# Test source

```ts
  230 |    */
  231 |   await app.evaluate(({ BrowserWindow }) => {
  232 |     const window = BrowserWindow.getAllWindows().find((item) =>
  233 |       item.webContents.getURL().includes('index.html')
  234 |     )
  235 |     window?.show()
  236 |     window?.focus()
  237 |   })
  238 | 
  239 |   /** 再等布局真正稳定下来，避免首帧还在重排时就去点 */
  240 |   await main.waitForFunction(
  241 |     () =>
  242 |       new Promise<boolean>((resolve) => {
  243 |         let last = ''
  244 |         let same = 0
  245 |         let frames = 0
  246 |         const tick = (): void => {
  247 |           frames += 1
  248 |           const key = `${document.documentElement.scrollWidth}x${document.documentElement.scrollHeight}`
  249 |           if (key === last) same += 1
  250 |           else {
  251 |             same = 0
  252 |             last = key
  253 |           }
  254 |           // 连续 3 帧尺寸不变就算稳定；最多等 120 帧，防止一直不稳定时死等
  255 |           if (same >= 3 || frames > 120) resolve(true)
  256 |           else requestAnimationFrame(tick)
  257 |         }
  258 |         requestAnimationFrame(tick)
  259 |       }),
  260 |     undefined,
  261 |     { timeout: 15_000 }
  262 |   )
  263 | 
  264 |   /**
  265 |    * 悬浮窗在 `app.whenReady()` 里就创建好了（`showOverlay()` 之后立刻 hide），
  266 |    * 所以这里直接按 URL 找，不要用 `waitForEvent('window')` —— 那个事件已经过去了。
  267 |    */
  268 |   const overlay = await waitForPage(app, /overlay\.html/, 60_000)
  269 |   await overlay.waitForSelector('[data-testid="overlay-status"]', { timeout: 60_000 })
  270 | 
  271 |   const blockedRequests: string[] = []
  272 |   for (const page of [main, overlay]) {
  273 |     /**
  274 |      * 渲染进程侧的外部请求一律掐断并记账。
  275 |      *
  276 |      * 主进程的 `fetch` 走不到这里（那是 Node 的 fetch，不是 Chromium 的），
  277 |      * 但主进程唯一的出口已经被 apiURL 改道到 127.0.0.1 了，两头都堵上。
  278 |      */
  279 |     await page.route('**/*', (route) => {
  280 |       const url = route.request().url()
  281 |       const local =
  282 |         url.startsWith('file://') ||
  283 |         url.startsWith('data:') ||
  284 |         url.startsWith('devtools://') ||
  285 |         url.includes('127.0.0.1') ||
  286 |         url.includes('localhost')
  287 |       if (local) return route.continue()
  288 |       blockedRequests.push(url)
  289 |       return route.abort()
  290 |     })
  291 |   }
  292 | 
  293 |   /**
  294 |    * 截图 Mock：替换主进程的 `desktopCapturer.getSources`。
  295 |    *
  296 |    * 这是**真的 hook**，不是加测试专用分支：`capture.ts` 里写的是
  297 |    * `import { desktopCapturer } from 'electron'`，编译成 CJS 后是
  298 |    * `electron_1.desktopCapturer.getSources(...)` —— 调用时才取属性，
  299 |    * 所以在这里覆盖属性就能生效，生产代码一行都不用改。
  300 |    */
  301 |   await app.evaluate(({ desktopCapturer, nativeImage, screen }, pngBase64) => {
  302 |     const base = nativeImage.createFromBuffer(Buffer.from(pngBase64, 'base64'))
  303 |     const thumbnail = base.resize({ width: 64, height: 64 })
  304 |     const displayId = String(screen.getPrimaryDisplay().id)
  305 |     // eslint-disable-next-line @typescript-eslint/no-explicit-any
  306 |     ;(desktopCapturer as any).getSources = async () => [
  307 |       { id: 'screen:0:0', name: 'stub-screen', display_id: displayId, thumbnail }
  308 |     ]
  309 |   }, PNG_1X1)
  310 | 
  311 |   if (options.mockMedia !== false) {
  312 |     await installMediaMock(overlay)
  313 |   }
  314 | 
  315 |   return {
  316 |     app,
  317 |     main,
  318 |     overlay,
  319 |     userDataDir,
  320 |     dataDir,
  321 |     blockedRequests,
  322 |     mediaCalls: () =>
  323 |       overlay.evaluate(() => {
  324 |         const holder = window as unknown as {
  325 |           __mediaCalls?: { getUserMedia: number; getDisplayMedia: number }
  326 |         }
  327 |         return holder.__mediaCalls ?? { getUserMedia: 0, getDisplayMedia: 0 }
  328 |       }),
  329 |     boundsOf: async (which) => {
> 330 |       const all = await app.evaluate(({ BrowserWindow }) =>
      |                             ^ Error: electronApplication.evaluate: Target page, context or browser has been closed
  331 |         BrowserWindow.getAllWindows().map((window) => ({
  332 |           url: window.webContents.getURL(),
  333 |           bounds: window.getBounds()
  334 |         }))
  335 |       )
  336 |       const match = all.find((item) =>
  337 |         which === 'main' ? item.url.includes('index.html') : item.url.includes('overlay.html')
  338 |       )
  339 |       return match?.bounds ?? null
  340 |     },
  341 |     showOverlay: async () => {
  342 |       await overlay.evaluate(() => window.api.overlay.show())
  343 |       await overlay.waitForFunction(() => document.visibilityState === 'visible', undefined, {
  344 |         timeout: 15_000
  345 |       })
  346 |     },
  347 |     close: async () => {
  348 |       try {
  349 |         await app.close()
  350 |       } catch {
  351 |         /* 已经退出 */
  352 |       }
  353 |       if (!ownedRoot || options.keepOnClose) return
  354 |       try {
  355 |         fs.rmSync(ownedRoot, { recursive: true, force: true })
  356 |       } catch {
  357 |         /* Windows 上偶发占用，忽略 */
  358 |       }
  359 |     }
  360 |   }
  361 | }
  362 | 
  363 | /**
  364 |  * 安装音频 Mock 并刷新页面。
  365 |  *
  366 |  * `addInitScript` 只对**之后**创建的文档生效，而悬浮窗在启动时就加载完了，
  367 |  * 所以必须 reload 一次。reload 之后 `overlay:rebuilt` 之类的状态会重来，
  368 |  * 但测试里的会话是主进程持有的，reload 不会丢。
  369 |  */
  370 | export async function installMediaMock(page: Page): Promise<void> {
  371 |   await page.addInitScript(MEDIA_MOCK)
  372 |   await page.reload()
  373 |   await page.waitForSelector('[data-testid="overlay-status"]', { timeout: 60_000 })
  374 | }
  375 | 
  376 | /** 轮询等待某个 URL 的页面出现（`windows()` 是快照，没有事件） */
  377 | export async function waitForPage(
  378 |   app: ElectronApplication,
  379 |   urlPattern: RegExp,
  380 |   timeout = 30_000
  381 | ): Promise<Page> {
  382 |   const deadline = Date.now() + timeout
  383 |   while (Date.now() < deadline) {
  384 |     for (const page of app.windows()) {
  385 |       if (urlPattern.test(page.url())) return page
  386 |     }
  387 |     await new Promise((resolve) => setTimeout(resolve, 100))
  388 |   }
  389 |   const seen = app.windows().map((page) => page.url()).join(', ')
  390 |   throw new Error(`等不到匹配 ${urlPattern} 的窗口；当前窗口：${seen || '(无)'}`)
  391 | }
  392 | 
  393 | /** 读 `userData/diag.log`，测试里用来断言「确实命中了知识库 / 确实走了上下文」 */
  394 | export function readDiag(userDataDir: string): string[] {
  395 |   try {
  396 |     return fs.readFileSync(path.join(userDataDir, 'diag.log'), 'utf-8').split('\n')
  397 |   } catch {
  398 |     return []
  399 |   }
  400 | }
  401 | 
  402 | /** 读数据文件，用来断言「落库了」 */
  403 | export function readDatabase(dataDir: string): {
  404 |   knowledgeBases: Array<{ id: string; name: string; entries: Array<{ id: string; title: string }> }>
  405 |   sessions: Array<{
  406 |     id: string
  407 |     title: string
  408 |     endedAt?: number | null
  409 |     turns: Array<{ id: string; question: string; answer: string }>
  410 |   }>
  411 | } {
  412 |   const file = path.join(dataDir, 'interview-assistant.json')
  413 |   return JSON.parse(fs.readFileSync(file, 'utf-8'))
  414 | }
  415 | 
```