import {
  applyHotwordBudget,
  estimateHotwordTokens,
  HOTWORD_PRESETS,
  HOTWORD_TOKEN_LIMIT,
  MAX_TERM_CHARS,
  mergeHotwords,
  parseCorrectionsDetailed,
  parseHotwordsDetailed,
  trimHotwordsToBudget
} from '@shared/hotwords'
import type { ASRProvider, AppSettings } from '@shared/types'
import { Field, Row, Section, Toggle } from '../../components/SettingsSection'

interface DraftControl<T> {
  value: T
  setValue: (next: T) => void
  flush: () => void
}

/** 术语表的实时状态条 + Token 预算进度条 */
function HotwordStatus({
  text,
  provider,
  onTrim
}: {
  text: string
  provider: ASRProvider
  onTrim: () => void
}): JSX.Element {
  const parsed = parseHotwordsDetailed(text)
  const budget = applyHotwordBudget(parsed.words)
  const isVolcano = provider === 'volcano'
  const dropped = budget.words.slice(budget.kept.length)
  const ratio = Math.min(1, budget.limit > 0 ? budget.tokens / budget.limit : 0)
  const barTone = budget.truncated
    ? 'bg-status-danger'
    : ratio >= 0.8
      ? 'bg-status-warning'
      : 'bg-status-success'

  return (
    <div className="mb-4 text-xs leading-relaxed text-app-muted">
      <div className="flex items-center justify-between gap-3">
        <span>
          已解析 <span className="font-medium text-app-text tabular-nums">{budget.words.length}</span>{' '}
          个热词，估算占用{' '}
          <span className="font-medium text-app-text tabular-nums">{budget.tokens}</span> /{' '}
          <span className="tabular-nums">{budget.limit}</span> tokens
          {!budget.truncated && ' · 在预算内'}
        </span>
        <span className="font-mono text-[11px] tabular-nums">{Math.round(ratio * 100)}%</span>
      </div>

      <div
        className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-app-border/15"
        role="progressbar"
        aria-valuenow={budget.tokens}
        aria-valuemin={0}
        aria-valuemax={budget.limit}
      >
        <div className={`h-full rounded-full ${barTone}`} style={{ width: `${ratio * 100}%` }} />
      </div>

      {parsed.truncated.length > 0 && (
        <div className="mt-2 rounded-lg border border-status-danger/30 bg-status-danger/10 px-2.5 py-2">
          <div className="text-status-danger">
            有 {parsed.truncated.length} 个词超过单条 {MAX_TERM_CHARS} 字符上限，已被截断。
            截断后的词大概率匹配不到真实术语，建议改写得更短：
          </div>
          <div className="mt-1 break-all text-app-text">
            {parsed.truncated.map((item) => `${item.original} → ${item.kept}`).join('；')}
          </div>
        </div>
      )}

      {budget.truncated && (
        <div className="mt-2 rounded-lg border border-status-warning/30 bg-status-warning/10 px-2.5 py-2">
          <div className="text-status-warning">
            超出预算：实际只发送前 {budget.kept.length} 个，下面这 {budget.dropped}{' '}
            个词<strong>不会</strong>发给服务端（截断按顺序进行，保留靠前的）。
          </div>
          <div className="mt-1 break-all text-app-text">{dropped.join('、')}</div>
          <button type="button" className="btn-secondary mt-2 px-2 py-1 text-xs" onClick={onTrim}>
            裁剪到预算内（移除上面这些词）
          </button>
        </div>
      )}

      <div className="mt-1.5">
        {isVolcano
          ? '豆包：走 request.context 直传（序列化 JSON，含 hotwords 与 correct_words），双向流式端点上限约 100 tokens。'
          : 'Whisper：没有结构化热词字段，只能拼进 initial_prompt 做偏置，效果弱于豆包。'}
      </div>
    </div>
  )
}

interface VoiceSectionProps {
  settings: AppSettings
  asrMasks: Record<string, string>
  volcanoApiKey: string
  setVolcanoApiKey: (v: string) => void
  volcanoAppId: string
  setVolcanoAppId: (v: string) => void
  volcanoToken: string
  setVolcanoToken: (v: string) => void
  whisperKey: string
  setWhisperKey: (v: string) => void
  whisperURLDraft: DraftControl<string>
  whisperModelDraft: DraftControl<string>
  hotwordsDraft: DraftControl<string>
  correctionsDraft: DraftControl<string>
  testing: 'ai' | 'asr' | null
  asrTestResult: { text: string; ok: boolean } | null
  patch: (value: Record<string, unknown>) => Promise<void>
  saveVolcano: () => Promise<void>
  saveWhisperKey: () => Promise<void>
  testASR: () => Promise<void>
}

export function VoiceSection({
  settings,
  asrMasks,
  volcanoApiKey,
  setVolcanoApiKey,
  volcanoAppId,
  setVolcanoAppId,
  volcanoToken,
  setVolcanoToken,
  whisperKey,
  setWhisperKey,
  whisperURLDraft,
  whisperModelDraft,
  hotwordsDraft,
  correctionsDraft,
  testing,
  asrTestResult,
  patch,
  saveVolcano,
  saveWhisperKey,
  testASR
}: VoiceSectionProps): JSX.Element {
  return (
    <div id="settings-cat-voice" className="scroll-mt-6">
      <Section
        title="语音识别"
        description="可在豆包流式识别与 Whisper 之间选择，前者延迟更低，后者对专有名词更宽容"
      >
        <Row label="识别服务">
          <div className="segmented">
            {(
              [
                ['volcano', '豆包语音识别 2.0'],
                ['whisper', 'Whisper API']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                data-active={settings.asrProvider === value}
                className="segmented-item"
                onClick={() => void patch({ asrProvider: value as ASRProvider })}
              >
                {label}
              </button>
            ))}
          </div>
        </Row>

        <Row label="识别语言">
          <select
            className="input w-[220px]"
            value={settings.asrLanguage}
            onChange={(event) => void patch({ asrLanguage: event.target.value })}
          >
            <option value="zh-CN">中文（普通话）</option>
            <option value="en-US">English</option>
            <option value="auto">自动（跟随面试官，中英）</option>
          </select>
        </Row>

        {settings.asrProvider === 'volcano' ? (
          <>
            <Row
              label="API Key（推荐）"
              hint={
                asrMasks['asr-volcano-api-key']
                  ? `已保存：${asrMasks['asr-volcano-api-key']}（优先于下面的 App ID）`
                  : '控制台「快捷 API 接入 → 获取API Key」处复制，只需这一个值'
              }
            >
              <input
                className="input w-[260px]"
                type="password"
                placeholder="新控制台的 API Key"
                value={volcanoApiKey}
                onChange={(event) => setVolcanoApiKey(event.target.value)}
              />
            </Row>
            <Row label="App ID（旧版控制台，可选）">
              <input
                className="input w-[260px]"
                placeholder="旧版控制台「应用管理」里的 App ID"
                value={volcanoAppId}
                onChange={(event) => setVolcanoAppId(event.target.value)}
              />
            </Row>
            <Row label="Access Token（旧版控制台，可选）">
              <input
                className="input w-[260px]"
                type="password"
                placeholder="旧版控制台的 Access Token"
                value={volcanoToken}
                onChange={(event) => setVolcanoToken(event.target.value)}
              />
            </Row>
            <Field
              label="资源 ID"
              hint="需与控制台开通的套餐一致，否则握手会失败。推荐 2.0 小时版（seedasr）。"
            >
              <select
                className="input"
                value={settings.volcanoResourceId}
                onChange={(event) => void patch({ volcanoResourceId: event.target.value })}
              >
                <option value="volc.seedasr.sauc.duration">
                  volc.seedasr.sauc.duration（2.0 小时版 · 推荐）
                </option>
                <option value="volc.seedasr.sauc.concurrent">
                  volc.seedasr.sauc.concurrent（2.0 并发版）
                </option>
                <option value="volc.bigasr.sauc.duration">
                  volc.bigasr.sauc.duration（1.0 小时版 · 旧）
                </option>
                <option value="volc.bigasr.sauc.concurrent">
                  volc.bigasr.sauc.concurrent（1.0 并发版 · 旧）
                </option>
              </select>
            </Field>
            <Row label="保存">
              <button type="button" className="btn-secondary" onClick={() => void saveVolcano()}>
                保存豆包语音凭证
              </button>
            </Row>

            <div className="my-4 rounded-xl border border-status-warning/30 bg-status-warning/10 p-4 text-[13px] leading-relaxed">
              <div className="mb-1 font-semibold text-status-warning">接入三步</div>
              <ol className="list-decimal space-y-1 pl-4 text-app-text">
                <li>
                  控制台 <b>「快捷 API 接入」</b>，模型选
                  <b>豆包流式语音识别模型 2.0</b>（必须带「流式」二字）。
                  别选成 <b>「录音文件识别」</b>：那套走 HTTP 提交/轮询、且要求公网可访问的音频 URL，
                  与本项目的实时流式接口不通用，只开它一定连不上。
                </li>
                <li>
                  在同一页点 <b>「获取 API Key」</b>，把 Key 填到上面的
                  <b>API Key</b> 一栏即可，<b>不需要</b>再填 App ID 和 Access Token。
                  （实测：从新控制台开通的服务，授权只认 API Key；填旧版那套即使显示「已开通」也会被拒。）
                </li>
                <li>点下面的「测试语音识别连接」。失败时文案会直接显示服务端返回的原始原因。</li>
              </ol>
            </div>
          </>
        ) : (
          <>
            <Row label="Whisper API 地址">
              <input
                className="input w-[320px]"
                value={whisperURLDraft.value}
                onChange={(event) => whisperURLDraft.setValue(event.target.value)}
                onBlur={whisperURLDraft.flush}
              />
            </Row>
            <Row label="Whisper 模型">
              <input
                className="input w-[320px]"
                value={whisperModelDraft.value}
                onChange={(event) => whisperModelDraft.setValue(event.target.value)}
                onBlur={whisperModelDraft.flush}
              />
            </Row>
            <Row
              label="Whisper API Key"
              hint={
                asrMasks['asr-whisper-api-key']
                  ? `已保存：${asrMasks['asr-whisper-api-key']}`
                  : undefined
              }
            >
              <input
                className="input w-[260px]"
                type="password"
                value={whisperKey}
                onChange={(event) => setWhisperKey(event.target.value)}
              />
              <button
                type="button"
                className="btn-secondary shrink-0"
                disabled={!whisperKey.trim()}
                onClick={() => void saveWhisperKey()}
              >
                保存
              </button>
            </Row>
          </>
        )}

        <Field
          label="术语表（ASR 热词）"
          hint={`一行一条，支持「中文=English」或「中文 | English」对照写法，两边都会各自成为热词。越重要的越往上写。单条超过 ${MAX_TERM_CHARS} 字符会被截断，截断时下方会明确列出是哪几个词。`}
        >
          <textarea
            className="input"
            rows={7}
            spellCheck={false}
            placeholder={'Kubernetes\ngRPC\nRedis\n服务间通信 | inter-service communication'}
            value={hotwordsDraft.value}
            onChange={(event) => hotwordsDraft.setValue(event.target.value)}
            onBlur={hotwordsDraft.flush}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-[13px] text-app-muted">一键填入：</span>
            {HOTWORD_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="btn-secondary px-2 py-1 text-xs"
                title={`新增约 ${estimateHotwordTokens(preset.terms)} tokens（已存在的词不会重复添加）`}
                onClick={() => hotwordsDraft.setValue(mergeHotwords(hotwordsDraft.value, preset.terms))}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </Field>

        <HotwordStatus
          text={hotwordsDraft.value}
          provider={settings.asrProvider}
          onTrim={() => hotwordsDraft.setValue(trimHotwordsToBudget(hotwordsDraft.value))}
        />

        {settings.asrProvider === 'volcano' && (
          <Field
            label="误听纠正（correct_words）"
            hint="一行一条「误听词=正确词」。识别完成后服务端精确替换——热词救不了发音跑偏的词（如英文专名被听成中文），这里能根治。与热词共享 100 token 预算，优先保留；每改一次只在下次开始识别时生效。"
          >
            <textarea
              className="input"
              rows={4}
              spellCheck={false}
              placeholder={'试驾物流=失效物理\n前去逼近=弦逼近\n陈岩=陈延'}
              value={correctionsDraft.value}
              onChange={(event) => correctionsDraft.setValue(event.target.value)}
              onBlur={correctionsDraft.flush}
            />
            {(() => {
              const { pairs, skipped } = parseCorrectionsDetailed(correctionsDraft.value)
              const tokens = pairs.reduce(
                (sum, p) => sum + estimateHotwordTokens([p.from, p.to]) + 1,
                0
              )
              return (
                <div className="mt-2 text-[13px] leading-relaxed text-app-muted">
                  已解析 <span className="font-medium text-app-text tabular-nums">{pairs.length}</span>{' '}
                  条纠正，估算占用{' '}
                  <span className="font-medium text-app-text tabular-nums">{tokens}</span> /{' '}
                  <span className="tabular-nums">{HOTWORD_TOKEN_LIMIT}</span> tokens（与热词共享，优先保留）
                  {skipped.length > 0 &&
                    ` · ${skipped.length} 行格式不对已跳过（需要「误听词=正确词」）`}
                </div>
              )
            })()}
          </Field>
        )}

        <Row
          label="双通道旁听（麦克风上下文）"
          hint="系统音频照常听面试官；麦克风只收集你自己的话，用于理解「那个项目」这类追问的指代。不触发回答、不写入历史、不参与导出。"
        >
          <Toggle
            on={Boolean(settings.captureCandidateAnswerContext)}
            onChange={() =>
              void patch({
                captureCandidateAnswerContext: !settings.captureCandidateAnswerContext
              })
            }
            label="切换双通道旁听"
          />
        </Row>

        <Row label="连接测试">
          <button
            type="button"
            className="btn-secondary"
            disabled={testing === 'asr'}
            onClick={() => void testASR()}
          >
            {testing === 'asr' ? '测试中…' : '测试语音识别连接'}
          </button>
        </Row>

        {asrTestResult && (
          <div
            className={`my-4 rounded-xl border px-4 py-3 text-[13px] leading-relaxed text-app-text ${
              asrTestResult.ok
                ? 'border-status-success/30 bg-status-success/10'
                : 'border-status-danger/30 bg-status-danger/10'
            }`}
          >
            {asrTestResult.text}
          </div>
        )}
      </Section>
    </div>
  )
}
