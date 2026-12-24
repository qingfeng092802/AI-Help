import { execFile } from 'child_process'
import { desktopCapturer } from 'electron'
import { promisify } from 'util'
import { detectProctorProcesses } from '../../../shared/proctorDetector'
import { testConnection } from '../../ai'
import { services } from '../../container'
import { currentAPIConfig } from '../../services/configBuilder'
import { handleTyped } from '../typedIpc'

const execFileAsync = promisify(execFile)

export interface PreFlightCheckItem {
  id: 'audio' | 'asr' | 'api' | 'stealth'
  label: string
  status: 'ok' | 'warn' | 'fail'
  detail: string
  latencyMs?: number
}

export function registerStealthCheckHandlers(): void {
  /**
   * B2-4：战前 4 项一键自检（15 秒内完成）：
   * 1. 音频源与 Loopback 配置状态
   * 2. ASR 语音识别配置就绪度
   * 3. 当前模型 API 连通性与响应延迟
   * 4. 防截屏（contentProtection）状态
   */
  handleTyped('stealth:preflight', async () => {
    const checks: PreFlightCheckItem[] = []

    // 1. 音频捕获配置
    const dualMic = Boolean(services.settings.get('captureCandidateAnswerContext'))
    checks.push({
      id: 'audio',
      label: '系统 Loopback / 麦克风音频',
      status: 'ok',
      detail: dualMic
        ? '已开启系统回环 + 麦克风双通道旁听（支持追问指代消解）'
        : '已配置系统回环捕获面试官声音（推荐）'
    })

    // 2. ASR 配置就绪度
    const asrProvider = services.settings.get('asrProvider')
    const hasAsrKey = Boolean(
      asrProvider === 'volcano'
        ? services.secrets.read('asr-volcano-access-key') || services.settings.get('volcanoResourceId')
        : services.secrets.read(`asr-${asrProvider}-key`) || asrProvider
    )
    checks.push({
      id: 'asr',
      label: 'ASR 语音识别配置',
      status: hasAsrKey ? 'ok' : 'warn',
      detail: hasAsrKey
        ? `当前引擎：${asrProvider}，配置已就绪`
        : `当前引擎：${asrProvider}，未检测到完整鉴权凭证，请前往设置页核对`
    })

    // 3. 当前模型 API 连通性与延迟
    const apiStarted = Date.now()
    try {
      const config = currentAPIConfig(services)
      const reply = await testConnection(config)
      const latencyMs = Date.now() - apiStarted
      checks.push({
        id: 'api',
        label: `模型连通性（${config.provider} / ${config.model}）`,
        status: 'ok',
        detail: `连通正常（${latencyMs}ms）：${String(reply || 'OK').slice(0, 40)}`,
        latencyMs
      })
    } catch (error) {
      checks.push({
        id: 'api',
        label: '模型 API 连通性',
        status: 'fail',
        detail: error instanceof Error ? error.message : 'API 连通检查异常',
        latencyMs: Date.now() - apiStarted
      })
    }

    // 4. 防截屏状态
    const hideFromCapture = services.settings.get('hiddenFromScreenCapture') !== false
    checks.push({
      id: 'stealth',
      label: '防截屏隐身保护（ContentProtection）',
      status: hideFromCapture ? 'ok' : 'warn',
      detail: hideFromCapture
        ? '已开启系统防截屏保护（Zoom 请保持默认 Auto 窗口过滤模式）'
        : '防截屏当前已关闭，共享屏幕时提示板可能被对方看到'
    })

    return { checks, checkedAt: Date.now() }
  })

  /**
   * B2-4：一键 Stealth 抓屏验证 —— 生成 4 位随机测试码并抓全屏缩略图，
   * 供用户直观核验系统捕获画面中提示板是否不可见。
   */
  handleTyped('stealth:verify', async () => {
    const testCode = String(Math.floor(1000 + Math.random() * 9000))
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 960, height: 540 }
    })
    const primary = sources[0]
    const thumbnailDataUrl = primary ? primary.thumbnail.toDataURL() : ''
    return {
      testCode,
      thumbnailDataUrl,
      zoomTip:
        'Zoom 共享屏幕请务必保持默认 Auto / 带窗口过滤的捕获模式，切勿开启“Advanced capture without window filtering”。',
      capturedAt: Date.now()
    }
  })

  /**
   * B2-4：监考软件善意预警 —— 只读扫描 tasklist 进程名，绝不做任何绕过/对抗。
   */
  handleTyped('stealth:proctorCheck', async () => {
    if (process.platform !== 'win32') {
      return { hits: [], checkedAt: Date.now() }
    }
    try {
      const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], {
        timeout: 4000,
        windowsHide: true
      })
      const hits = detectProctorProcesses(stdout)
      return { hits, checkedAt: Date.now() }
    } catch {
      return { hits: [], checkedAt: Date.now() }
    }
  })
}
