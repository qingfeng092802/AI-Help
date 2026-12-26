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

      <Section title="高级">
        <Row label="大库自动检索" hint="超过 30 条或 1.5 万字时启用">
          <span className="text-[13px] text-app-muted">
            {settings.kbRetrievalEnabled ? '已开启' : '已关闭'}
          </span>
          <Toggle
            on={Boolean(settings.kbRetrievalEnabled)}
            onChange={() => void toggleKbRetrieval()}
            label="切换大库自动检索"
          />
        </Row>
        <Row label="BM25 混合检索" hint="实验性，模糊分词召回">
          <span className="text-[13px] text-app-muted">
            {settings.enableBM25 ? '已开启' : '已关闭'}
          </span>
          <Toggle
            on={Boolean(settings.enableBM25)}
            onChange={() => void toggleBM25()}
            label="切换深度混合检索"
          />
        </Row>
        <Row label="火山 ASR 跳过 Gzip" hint="实验性">
          <span className="text-[13px] text-app-muted">
            {settings.volcanoDisableGzip ? '已开启' : '已关闭'}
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
        </p>
        <Row label="检查更新">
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
        <Row label="重启应用">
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
