# 未入库改动归属清单

生成时间：2026-11-28T13:23:31.535Z

> 本文件由 `_qa/manual/uncommitted-inventory.js` 生成，只读不改代码。
> 目的：把工作区里「已发版但从未入库的内容」与「我的分析/跑测产物」分开，供人工决定提交边界。

## 一、已跟踪但未提交（工作区有改动）

| 归属 | 文件 | +/− | 修改时间 |
| --- | --- | --- | --- |
| 2.0.23 之前的基线（2.0.21） | `.workbuddy-ai/memory/2026-10-30.md` | +31/−0 | 2026-10-30 04:07 |
| 2.0.23 之前的基线（2.0.21） | `_qa/data/asr_samples_result.json` | +1/−1 | 2026-10-30 11:03 |
| 2.0.23 之前的基线（2.0.21） | `_qa/PROMPTS.md` | +45/−6 | 2026-11-09 10:53 |
| 2.0.23 之前的基线（2.0.21） | `docs/PROMPTS-EXPORT.md` | +72/−22 | 2026-11-09 12:45 |
| 2.0.23–2.0.27（已发版未入库；其中我的改动已另行提交） | `_qa/unit/tests.ts` | +71/−45 | 2026-11-27 08:07 |
| 2.0.23–2.0.27（已发版未入库；其中我的改动已另行提交） | `src/main/ai/prompts.ts` | +92/−25 | 2026-11-28 12:15 |
| 2.0.23–2.0.27（已发版未入库；其中我的改动已另行提交） | `src/main/ipc.ts` | +74/−32 | 2026-11-28 12:38 |
| 2.0.23–2.0.27（已发版未入库；其中我的改动已另行提交） | `src/main/windows.ts` | +98/−22 | 2026-11-27 09:16 |
| 2.0.23–2.0.27（已发版未入库；其中我的改动已另行提交） | `src/renderer/src/pages/SettingsPage.tsx` | +51/−27 | 2026-11-28 12:38 |
| 2.0.23 | `.workbuddy-ai/memory/2026-11-10.md` | +14/−0 | 2026-11-10 13:57 |
| 2.0.23 | `tests/evidence-ledger.test.ts` | +2/−1 | 2026-11-10 17:17 |
| 2.0.23 | `src/shared/promptTypes.ts` | +29/−8 | 2026-11-11 01:41 |
| 2.0.23 | `src/shared/rescueCards.ts` | +39/−4 | 2026-11-11 01:42 |
| 2.0.23 | `tests/intro-length.test.ts` | +2/−1 | 2026-11-11 01:45 |
| 2.0.25–2.0.27 | `src/renderer/src/pages/OverlayPage.tsx` | +1/−1 | 2026-11-11 14:13 |
| 2.0.25–2.0.27 | `src/preload/index.ts` | +7/−0 | 2026-11-11 14:33 |
| 2.0.25–2.0.27 | `src/renderer/src/styles.css` | +30/−65 | 2026-11-11 14:48 |
| 2.0.25–2.0.27 | `_qa/e2e/playwright/session-flow.spec.ts` | +5/−5 | 2026-11-11 14:49 |
| 2.0.25–2.0.27 | `src/renderer/src/components/OverlayAnswer.tsx` | +41/−50 | 2026-11-11 15:10 |
| 2.0.25–2.0.27 | `src/renderer/src/overlay/OverlayApp.tsx` | +260/−246 | 2026-11-11 15:11 |
| 2.0.25–2.0.27 | `_qa/e2e/playwright/overlay.spec.ts` | +339/−66 | 2026-11-11 15:12 |
| 2.0.25–2.0.27 | `CHANGELOG.md` | +433/−1 | 2026-11-11 15:14 |
| 2.0.25–2.0.27 | `docs/使用说明.txt` | +55/−2 | 2026-11-11 15:14 |
| 2.0.25–2.0.27 | `package-lock.json` | +2/−2 | 2026-11-11 15:14 |
| 2.0.25–2.0.27 | `README_EN.md` | +73/−3 | 2026-11-11 15:14 |
| 2.0.25–2.0.27 | `README.md` | +60/−3 | 2026-11-11 15:14 |
| 2.0.25–2.0.27 | `.workbuddy-ai/memory/2026-11-11.md` | +203/−0 | 2026-11-11 15:19 |
| 本轮跑测产物（会被覆盖） | `_qa/data/kb_recall_result.json` | +50/−56 | 2026-11-27 07:58 |
| 本轮跑测产物（会被覆盖） | `_qa/e2e/playwright/.artifacts/.last-run.json` | +2/−4 | 2026-11-11 15:17 |
| 本轮跑测产物（会被覆盖） | `_qa/e2e/retrieval-main-report.txt` | +3/−3 | 2026-11-28 12:40 |
| 生成产物（应 gitignore 或按需重建） | `_qa/unit/tests.cjs` | +2966/−95 | 2026-11-28 12:39 |

## 一之二、工作区已删除（HEAD 里还在）

- `_qa/e2e/playwright/.artifacts/overlay-收起成圆环再展开：尺寸回到收起前，不重置成默认值/error-context.md`

> 注意：`_qa/e2e/playwright/.artifacts/**` 是 Playwright 每次跑测自动清理的目录，属副产物。

## 二、未跟踪：建议入库

- `_qa/e2e/r14-loopback-report.txt`
- `_qa/export-prompts.ts`
- `_qa/manual/rescore-q4.cjs`
- `_qa/manual/uncommitted-inventory.js`
- `_qa/uncommitted-inventory.md`
- `docs/PROMPTS-EXPORT-2.0.21.md`
- `docs/PROMPTS-EXPORT-2.0.23.md`
- `docs/PROMPTS-EXPORT-2.0.24.md`
- `docs/知识库Markdown规范.md`
- `src/shared/overlaySize.ts`
- `tests/overlay-size.test.ts`
- `tests/prompt-v2023.test.ts`
- `tests/prompt-v2024.test.ts`

## 三、未跟踪：历史跑测数据（_qa/data，建议 gitignore）

共 91 个文件。按前缀：

| 前缀 | 数量 |
| --- | --- |
| hot- | 25 |
| public-course- | 14 |
| open-source- | 12 |
| agent-bank- | 6 |
| fe-hr- | 6 |
| first-sentence-check | 4 |
| first-sentence-project- | 4 |
| project-first-sentence- | 4 |
| real-resume- | 4 |
| super-agent- | 4 |
| super-agent-q | 3 |
| first-sentence-experience-results | 2 |
| concept-first-sentence | 1 |
| q | 1 |
| super-agent-weak-review | 1 |

抽检结论：文件顶层键为 `generatedAt / provider / role / jd / resumeHash / knowledgeBase / connection / items`，
`connection` 只是「✅ 连接成功」这类文案，**不含 API key / Bearer / 邮箱 / 本机路径**；
但 `items[].answer` 含真实评测答案原文，属研发资料而非密钥。

## 四、未跟踪：我的分析产物（不入库）

- `_qa/ab/`
- `_qa/fe10/`
- `_ref_AI-interview-Assistant/`
- `deliverables/engineering-assurance/`
- `deliverables/对比分析报告-本项目vs参考项目.md`
- `tmp/`

## 五、已跟踪的 _qa/data（对比基准）

- `_qa/data/asr_samples.json`
- `_qa/data/asr_samples_result.json`
- `_qa/data/kb_recall.json`
- `_qa/data/kb_recall_result.json`
- `_qa/data/ocr-mixed.png`
- `_qa/data/ocr_winrt_report.json`
- `_qa/data/real-preset-smoke.json`

