import { DEFAULT_FIRST_TOKEN_TIMEOUT_MS, MAX_FALLBACK_PROVIDERS } from '@shared/providerFallback'
import { PROVIDERS } from '@shared/providers'
import {
  DEFAULT_ANSWER_TEMPERATURE,
  MAX_ANSWER_TEMPERATURE,
  MIN_ANSWER_TEMPERATURE
} from '@shared/answerSampling'
import { AI_PROVIDER_ORDER } from '@shared/types'
import type { AIProvider, SearchProvider } from '@shared/types'
import { Field, Row, Section } from '../../components/SettingsSection'
import type { SettingsWithMasks } from '../../lib/store'

interface DraftControl<T> {
  value: T
  setValue: (next: T) => void
  flush: () => void
}

interface ModelsSectionProps {
  settings: SettingsWithMasks
  apiModelDraft: DraftControl<string>
  apiURLDraft: DraftControl<string>
  temperatureDraft: DraftControl<number>
  apiKeyInput: string
  setApiKeyInput: (v: string) => void
  searchKeyInput: string
  setSearchKeyInput: (v: string) => void
  testing: 'ai' | 'asr' | null
  patch: (value: Record<string, unknown>) => Promise<void>
  saveApiKey: () => Promise<void>
  saveSearchKey: () => Promise<void>
  testAI: () => Promise<void>
  toggleFallbackProvider: (provider: AIProvider) => Promise<void>
  updateFirstTokenTimeout: (ms: number) => Promise<void>
}

export function ModelsSection({
  settings,
  apiModelDraft,
  apiURLDraft,
  temperatureDraft,
  apiKeyInput,
  setApiKeyInput,
  searchKeyInput,
  setSearchKeyInput,
  testing,
  patch,
  saveApiKey,
  saveSearchKey,
  testAI,
  toggleFallbackProvider,
  updateFirstTokenTimeout
}: ModelsSectionProps): JSX.Element {
  const provider = settings.apiProvider
  const meta = PROVIDERS[provider]

  return (
    <div id="settings-cat-models" className="scroll-mt-6">
      <Section title="API 配置" description="正式面试、截图问答与公司调研共用这套全局配置">
        <Field label="服务商">
          <div className="flex flex-wrap gap-2">
            {AI_PROVIDER_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => void patch({ apiProvider: id as AIProvider })}
                className={`rounded-xl border px-3.5 py-2 text-xs font-medium ${
                  provider === id
                    ? 'border-accent bg-accent/12 text-app-text'
                    : 'border-app-border/10 bg-app-border/[0.03] text-app-muted hover:bg-app-surface-2'
                }`}
              >
                {PROVIDERS[id].shortLabel}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[13px] text-app-muted">{meta.help}</p>
        </Field>

        <Row
          label="当前模型"
          hint="可以直接输入。下拉里只是常见模型，聚合平台（超算互联网等）的模型名往往带后缀，例如 DeepSeek-V4.1-Flash-1017-Event。"
        >
          <input
            className="input w-[320px]"
            list="api-model-options"
            value={apiModelDraft.value}
            onChange={(event) => apiModelDraft.setValue(event.target.value)}
            onBlur={apiModelDraft.flush}
            placeholder={meta.defaultModel}
          />
          <datalist id="api-model-options">
            {meta.models.map((model) => (
              <option key={model} value={model} />
            ))}
          </datalist>
        </Row>

        <Row label="API 地址">
          <input
            className="input w-[320px]"
            value={apiURLDraft.value}
            onChange={(event) => apiURLDraft.setValue(event.target.value)}
            onBlur={apiURLDraft.flush}
          />
        </Row>

        <Row
          label="API Key"
          hint={
            settings.apiKeyMasked[provider]
              ? `已保存：${settings.apiKeyMasked[provider]}（留空则不修改）`
              : meta.requiresKey
                ? '该服务商必须填写 API Key'
                : '本地 Ollama 通常不需要 API Key'
          }
        >
          <div className="flex gap-2">
            <input
              className="input w-[260px]"
              type="password"
              placeholder="粘贴 API Key 后点击保存"
              value={apiKeyInput}
              onChange={(event) => setApiKeyInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void saveApiKey()
              }}
            />
            <button
              type="button"
              className="btn-secondary shrink-0"
              disabled={!apiKeyInput.trim()}
              onClick={() => void saveApiKey()}
            >
              保存
            </button>
          </div>
        </Row>

        <Row
          label="回答温度"
          hint="越低越稳定、越高越有变化。0 = 每次几乎一致，适合复盘与复现；0.7 = 出厂默认，口语自然又不飘。⚠️ 最高级别警告：1.3 以上会导致模型乱码、中英混杂、语无伦次（实测 12 题十档：1.3 档总分从 7.2 掉到 5.83，Q11 出现多语种乱码），禁止用于正式作答。只改采样，不改提示词与知识库。"
        >
          <input
            type="range"
            min={MIN_ANSWER_TEMPERATURE}
            max={MAX_ANSWER_TEMPERATURE}
            step={0.1}
            className="w-[220px]"
            value={temperatureDraft.value}
            onChange={(event) => temperatureDraft.setValue(Number(event.target.value))}
            onPointerUp={temperatureDraft.flush}
            onBlur={temperatureDraft.flush}
          />
          <span className="w-12 text-right font-mono text-[13px] tabular-nums text-app-muted">
            {Number(temperatureDraft.value).toFixed(1)}
          </span>
          <button
            type="button"
            className="btn-secondary shrink-0"
            onClick={() => {
              temperatureDraft.setValue(DEFAULT_ANSWER_TEMPERATURE)
              temperatureDraft.flush()
            }}
          >
            恢复默认
          </button>
        </Row>

        <Row label="连接测试" hint="用当前地址、模型与 Key 发一个小请求，确认能通。">
          <button
            type="button"
            className="btn-secondary"
            disabled={testing === 'ai'}
            onClick={() => void testAI()}
          >
            {testing === 'ai' ? '测试中…' : '测试连接'}
          </button>
        </Row>

        <Row
          label="备用模型故障转移"
          hint={`可选最多 ${MAX_FALLBACK_PROVIDERS} 个备用服务商。主模型遇 429/5xx/网络故障或首字超时且尚未吐字时自动切换（需先为备机保存 API Key）。`}
        >
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {AI_PROVIDER_ORDER.filter((p) => p !== settings.apiProvider).map((p) => {
              const selected = (settings.fallbackProviders ?? []).includes(p)
              const orderIndex = (settings.fallbackProviders ?? []).indexOf(p)
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => void toggleFallbackProvider(p)}
                  className={`rounded-md border px-2 py-1 text-xs ${
                    selected
                      ? 'border-accent/50 bg-accent/15 text-app-text'
                      : 'border-app-border/15 bg-app-surface-2 text-app-muted hover:text-app-text'
                  }`}
                >
                  {selected ? `${orderIndex + 1}. ` : ''}
                  {PROVIDERS[p].shortLabel}
                </button>
              )
            })}
          </div>
        </Row>

        {(settings.fallbackProviders?.length ?? 0) > 0 && (
          <Row
            label="首字超时切换阈值"
            hint="仅当配置了备用服务商时生效：主模型在此时间内未返回首个字，立即中止并切换备机。"
          >
            <input
              type="range"
              min={2000}
              max={15000}
              step={500}
              className="w-[180px]"
              value={settings.fallbackFirstTokenTimeoutMs ?? DEFAULT_FIRST_TOKEN_TIMEOUT_MS}
              onChange={(event) => void updateFirstTokenTimeout(Number(event.target.value))}
            />
            <span className="w-12 text-right font-mono text-[13px] tabular-nums text-app-muted">
              {((settings.fallbackFirstTokenTimeoutMs ?? DEFAULT_FIRST_TOKEN_TIMEOUT_MS) / 1000).toFixed(1)}s
            </span>
          </Row>
        )}
      </Section>

      <Section
        title="联网搜索"
        description="只用于「公司调研」，答题时不联网（答题走知识库 + 模型自身知识）"
      >
        <Row
          label="搜索服务"
          hint="DeepSeek 搜索 ¥5 / 千次，一次公司调研约 ¥0.03（6 条结果算 6 次）。失败、无结果、超时都不计费。"
        >
          <div className="segmented">
            {(
              [
                ['deepseek', 'DeepSeek 搜索'],
                ['off', '关闭']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                data-active={settings.searchProvider === value}
                className="segmented-item"
                onClick={() => void patch({ searchProvider: value as SearchProvider })}
              >
                {label}
              </button>
            ))}
          </div>
        </Row>

        <Row
          label="搜索 API Key"
          hint={
            settings.searchKeyMasked
              ? `已保存：${settings.searchKeyMasked}（留空则不修改）`
              : settings.apiKeyMasked.deepseek
                ? `未单独配置，将复用 DeepSeek 的模型 Key（${settings.apiKeyMasked.deepseek}）`
                : '未配置。填 DeepSeek 的 Key 即可，和上面模型那把是同一个'
          }
        >
          <div className="flex gap-2">
            <input
              className="input w-[260px]"
              type="password"
              placeholder="粘贴 Key 后点击保存（可留空复用模型 Key）"
              value={searchKeyInput}
              onChange={(event) => setSearchKeyInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void saveSearchKey()
              }}
            />
            <button
              type="button"
              className="btn-secondary shrink-0"
              disabled={!searchKeyInput.trim()}
              onClick={() => void saveSearchKey()}
            >
              保存
            </button>
          </div>
        </Row>
      </Section>
    </div>
  )
}
