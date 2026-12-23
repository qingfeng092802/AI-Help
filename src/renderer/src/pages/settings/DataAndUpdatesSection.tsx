import type { AppSettings } from '@shared/types'
import type { UpdaterState } from '@shared/updaterState'
import { Row, Section, Toggle } from '../../components/SettingsSection'
import { reopenUpdaterDialog } from '../../lib/updaterStore'

interface DataAndUpdatesSectionProps {
  settings: AppSettings
  version: string
  updater: UpdaterState
  updaterStatus: string
  checkError: string
  checkingForUpdate: boolean
  restarting: boolean
  changeDataDir: () => Promise<void>
  exportBackup: () => Promise<void>
  importBackup: () => Promise<void>
  clearAll: () => Promise<void>
  toggleKbRetrieval: () => Promise<void>
  toggleBM25: () => Promise<void>
  toggleVolcanoDisableGzip: () => Promise<void>
  checkForUpdates: () => Promise<void>
  restartApp: () => Promise<void>
}

export function DataAndUpdatesSection({
  settings,
  version,
  updater,
  updaterStatus,
  checkError,
  checkingForUpdate,
  restarting,
  changeDataDir,
  exportBackup,
  importBackup,
  clearAll,
  toggleKbRetrieval,
  toggleBM25,
  toggleVolcanoDisableGzip,
  checkForUpdates,
  restartApp
}: DataAndUpdatesSectionProps): JSX.Element {
  return (
    <div id="settings-cat-data" className="scroll-mt-6">
      <Section title="数据存储">
        <Row label="当前目录" hint={settings.dataDir}>
          <button
            type="button"
            className="btn-secondary shrink-0"
            onClick={() => void window.api.app.openDataDir()}
          >
            打开
          </button>
        </Row>
        <Row label="维护">
          <button type="button" className="btn-secondary" onClick={() => void changeDataDir()}>
            更改目录
          </button>
          <button type="button" className="btn-secondary" onClick={() => void exportBackup()}>
            导出备份
          </button>
          <button type="button" className="btn-secondary" onClick={() => void importBackup()}>
            从备份恢复
          </button>
          <button type="button" className="btn-danger" onClick={() => void clearAll()}>
            清空全部数据
          </button>
        </Row>
      </Section>

      <Section title="高级" description="实验性检索与传输能力，默认关闭">
        <Row
          label="大库自动检索"
          hint="资料库超过 30 条或 1.5 万字时，只挑最相关的 5 条注入（其余不进提示词）。资料少时不生效——整库注入的缓存命中率更高、也不会挑错条目。"
        >
          <span className="text-[13px] text-app-muted">
            {settings.kbRetrievalEnabled ? '已开启' : '已关闭（默认）'}
          </span>
          <Toggle
            on={Boolean(settings.kbRetrievalEnabled)}
            onChange={() => void toggleKbRetrieval()}
            label="切换大库自动检索"
          />
        </Row>
        <Row
          label="启用深度混合检索（BM25）"
          hint="启用深度混合检索（BM25）。当常规匹配找不到资料时，通过模糊分词尝试召回。可能会引入少量无关条目。"
        >
          <span className="text-[13px] text-app-muted">
            {settings.enableBM25 ? '已开启（实验性）' : '已关闭（默认）'}
          </span>
          <Toggle
            on={Boolean(settings.enableBM25)}
            onChange={() => void toggleBM25()}
            label="切换深度混合检索"
          />
        </Row>
        <Row
          label="火山 ASR 跳过音频 Gzip 压缩"
          hint="实验性：仅在确认豆包服务端支持未压缩帧时开启，可降低音频发送端的 CPU 与压缩延迟。"
        >
          <span className="text-[13px] text-app-muted">
            {settings.volcanoDisableGzip ? '已开启（实验性）' : '已关闭（默认）'}
          </span>
          <Toggle
            on={Boolean(settings.volcanoDisableGzip)}
            onChange={() => void toggleVolcanoDisableGzip()}
            label="切换火山 ASR Gzip 压缩"
          />
        </Row>
      </Section>

      <Section title="关于">
        <p className="mb-2 px-1 text-[13px] leading-relaxed text-app-muted">
          Notes · v{version || '—'}
          <br />
          实时面试辅助工具：语音转写 → 识别问题 → 生成口语化答案，全程在悬浮提示板里完成。
          <br />
          使用实时提示、录音、系统音频或屏幕捕获前，请确认符合面试方规则、当地法律与第三方服务条款。
        </p>
        <Row
          label="检查更新"
          hint="只在你点击时检查，不会后台自动下载或重启。发现新版本后可查看更新说明，选择「稍后提醒」或「立即更新」；下载完成后仍需你确认才会重启安装。"
        >
          <span className="text-[13px] text-app-muted" data-testid="updater-status">
            {updaterStatus}
          </span>
          {updater.dismissed && ['available', 'downloading', 'downloaded'].includes(updater.phase) && (
            <button
              type="button"
              className="text-[13px] text-accent underline underline-offset-2"
              onClick={reopenUpdaterDialog}
            >
              查看更新状态
            </button>
          )}
          <button
            type="button"
            className="btn-secondary shrink-0"
            data-testid="check-update-button"
            disabled={checkingForUpdate}
            onClick={() => void checkForUpdates()}
          >
            {checkingForUpdate ? '检查中...' : '检查更新'}
          </button>
        </Row>
        {checkError && (
          <p className="pb-4 text-[13px] leading-relaxed text-app-muted">{checkError}</p>
        )}
        <Row
          label="重启应用"
          hint="完全退出当前进程并重新启动。安装了新版本之后点这里，旧进程里的界面才会换成新版（「开始/结束面试」只是换会话，不会换进程）。"
        >
          <button
            type="button"
            className="btn-secondary shrink-0"
            disabled={restarting}
            onClick={() => void restartApp()}
          >
            {restarting ? '正在重启…' : '重启应用'}
          </button>
        </Row>
      </Section>
    </div>
  )
}
