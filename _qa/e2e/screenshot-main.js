/* eslint-disable */
/**
 * 生成 README 用的产品截图。
 *
 * 为什么不用手工截图：README 里的图必须是**真实界面**，而手工截图很容易拍到
 * 真实数据（历史记录里的公司名、API Key 掩码、真实面试题）。这里用一次性
 * 临时目录 + 造出来的假数据，截完即弃，既不碰用户数据，也能随时重跑。
 *
 * 用法：
 *   node _qa/e2e/run.cjs screenshot-main.js
 * 产物：
 *   docs/images/prepare.png / history.png / settings.png
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const projectDir = path.resolve(__dirname, '../..')
const outDir = path.join(projectDir, 'docs', 'images')

const tmpRoot = path.join(os.tmpdir(), `ia-shot-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
const d = path.join(tmpRoot, 'data')
fs.mkdirSync(u, { recursive: true })
fs.mkdirSync(d, { recursive: true })
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(u, 'settings.json'), JSON.stringify({ dataDir: d }), 'utf-8')

/* ---------------------- 造一份假数据 ---------------------- */

const now = Date.now()
const MIN = 60 * 1000

const kb = {
  id: 'kb-demo',
  name: '后端面试八股',
  desc: '自己整理的高频题',
  createdAt: now - 20 * 24 * 60 * MIN,
  updatedAt: now - 3 * 24 * 60 * MIN,
  entries: [
    {
      id: 'e1',
      title: 'const 关键字的作用',
      content:
        'const 声明的是「不可重新赋值的绑定」，不是「不可变的值」。对象用 const 声明后仍然可以改属性，' +
        '只是不能把变量指向另一个对象。要在运行时真正冻结，用 Object.freeze（浅冻结）。',
      aliases: ['const 是干嘛的', '说一下 const', 'const 和 let 区别'],
      isEnabled: true,
      createdAt: now - 20 * 24 * 60 * MIN,
      updatedAt: now - 3 * 24 * 60 * MIN
    },
    {
      id: 'e2',
      title: '缓存穿透和缓存雪崩的区别',
      content:
        '穿透是查一个数据库里也不存在的 key，每次都打到库里；雪崩是大量 key 同时过期，请求一起落到库里。' +
        '穿透用布隆过滤器或空值缓存，雪崩用过期时间加随机扰动 + 多级缓存。',
      aliases: ['缓存击穿是什么', '缓存三大问题'],
      isEnabled: true,
      createdAt: now - 18 * 24 * 60 * MIN,
      updatedAt: now - 5 * 24 * 60 * MIN
    }
  ]
}

const session = {
  id: 's-demo',
  title: '后端开发 · 二面',
  role: '后端开发工程师',
  context: '目标岗位：后端开发工程师\n主要技术栈：Node.js / Go、MySQL、Redis',
  activeKBIds: ['kb-demo'],
  kind: 'formal',
  overallScore: 0,
  summaryFeedback: '',
  strengthsText: '',
  improvementsText: '',
  startedAt: now - 52 * MIN,
  endedAt: now - 8 * MIN,
  updatedAt: now - 8 * MIN,
  turns: [
    {
      id: 't1',
      question: '先做个自我介绍吧',
      answer: '我有五年后端经验，最近两年在做一个订单系统，主要解决高峰期下单超时的问题。',
      category: 'intro',
      feedback: '',
      suggestedAnswer: '',
      score: 0,
      dimensions: null,
      speakerLabel: 'interviewer',
      screenshotData: null,
      createdAt: now - 50 * MIN
    },
    {
      id: 't2',
      question: '你说的下单超时，具体是怎么解决的？',
      answer:
        '下单链路里最慢的是库存校验，原来是一个事务里串行查三个库。后来把库存预扣拆成单独的步骤，' +
        '用 Redis 做预扣、数据库做最终扣减，中间用消息队列保证最终一致。P99 从 2.1 秒降到 380 毫秒。',
      category: 'project',
      feedback: '',
      suggestedAnswer: '',
      score: 0,
      dimensions: null,
      speakerLabel: 'interviewer',
      screenshotData: null,
      createdAt: now - 44 * MIN
    },
    {
      id: 't3',
      question: '缓存穿透和缓存雪崩有什么区别？',
      answer:
        '穿透是查一个库里也不存在的 key，每次都打到数据库；雪崩是大量 key 同一时间过期，请求一起压到库里。',
      category: 'technical',
      feedback: '',
      suggestedAnswer: '',
      score: 0,
      dimensions: null,
      speakerLabel: 'interviewer',
      screenshotData: null,
      createdAt: now - 31 * MIN
    }
  ]
}

fs.writeFileSync(
  path.join(d, 'interview-assistant.json'),
  JSON.stringify({ knowledgeBases: [kb], sessions: [session] }, null, 2),
  'utf-8'
)

app.setPath('userData', u)
app.setPath('documents', tmpRoot)
require(path.join(projectDir, 'out', 'main', 'index.js'))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForMainWindow() {
  for (let i = 0; i < 100; i += 1) {
    const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
    const win = wins.find((w) => w.webContents.getURL().includes('index.html'))
    if (win) {
      console.log(`  window ok after ${i * 200}ms, total windows=${wins.length}`)
      return win
    }
    await sleep(200)
  }
  throw new Error(
    '主窗口没有出现: ' + BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()).join(' | ')
  )
}

async function shoot(win, navKey, file) {
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="nav-${navKey}"]')?.click(), true`
  )
  // 等 React 重渲染 + 字体/阴影稳定，避免截到半透明过渡帧
  await sleep(900)
  const image = await win.webContents.capturePage()
  const target = path.join(outDir, file)
  fs.writeFileSync(target, image.toPNG())
  console.log(`  saved ${path.relative(projectDir, target)}  ${image.getSize().width}x${image.getSize().height}`)
}

app.whenReady().then(async () => {
  console.log('  app ready')
  try {
    const win = await waitForMainWindow()
    win.setSize(1280, 820)
    await sleep(1500)
    console.log('  start shooting')

    // 面试准备页的草稿存在 localStorage 里，直接写进去再刷新，
    // 免得截到一张全空表单（空表单看不出这个页面能干什么）
    await win.webContents.executeJavaScript(
      `localStorage.setItem('interview-assistant-draft', ${JSON.stringify(
        JSON.stringify({
          role: '后端开发工程师',
          jd: '负责订单与交易链路的后端研发；要求熟悉 Node.js / Go、MySQL、Redis，' +
            '有高并发场景经验，能独立完成服务拆分与性能优化。',
          companyName: '字节跳动',
          companyUrl: 'https://www.bytedance.com',
          companyNotes: '抖音电商方向，团队在做出海业务',
          research: '',
          activeKBIds: ['kb-demo']
        })
      )}), true`
    )
    await win.webContents.reload()
    await sleep(1800)

    await shoot(win, 'setup', 'prepare.png')
    await shoot(win, 'history', 'history.png')
    await shoot(win, 'settings', 'settings.png')
    console.log('DONE')
  } catch (error) {
    console.error('FAILED', error)
  } finally {
    app.exit(0)
  }
})
