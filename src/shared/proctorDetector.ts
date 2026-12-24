/**
 * B2-4：监考软件善意预警（纯只读进程名匹配，绝不做任何绕过/伪装/对抗）。
 */

export interface ProctorHit {
  processName: string
  label: string
  advice: string
}

const KNOWN_PROCTOR_PROCESSES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /^safeexambrowser/i, label: 'Safe Exam Browser (SEB)' },
  { pattern: /^lockdownbrowser/i, label: 'Respondus LockDown Browser' },
  { pattern: /^examplify/i, label: 'ExamSoft Examplify' },
  { pattern: /^proctorio/i, label: 'Proctorio' },
  { pattern: /^honorlock/i, label: 'Honorlock' },
  { pattern: /^proctoru/i, label: 'ProctorU / Meazure' },
  { pattern: /^mettl/i, label: 'Mercer Mettl' },
  { pattern: /^onvue/i, label: 'Pearson OnVUE' },
  { pattern: /^psi.*secure/i, label: 'PSI Secure Browser' },
  { pattern: /^ets.*browser/i, label: 'ETS Secure Browser' }
]

/**
 * 解析 Windows `tasklist /FO CSV /NH` 输出，返回命中的常见监考/锁屏软件列表。
 */
export function detectProctorProcesses(tasklistCsv: string): ProctorHit[] {
  const hits: ProctorHit[] = []
  const seen = new Set<string>()
  const lines = String(tasklistCsv ?? '').split(/\r?\n/)

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    // CSV 首列形如 "SafeExamBrowser.exe","1234",...
    const match = /^"([^"]+)"/.exec(trimmed)
    const procName = (match ? match[1] : trimmed.split(',')[0] ?? '').trim()
    if (!procName) continue
    const lower = procName.toLowerCase()
    if (seen.has(lower)) continue

    for (const rule of KNOWN_PROCTOR_PROCESSES) {
      if (rule.pattern.test(procName)) {
        seen.add(lower)
        hits.push({
          processName: procName,
          label: rule.label,
          advice: '检测到监考/锁屏客户端正在运行，请务必确认考试或面试合规规则，切勿违规使用辅助工具。'
        })
        break
      }
    }
  }

  return hits
}
