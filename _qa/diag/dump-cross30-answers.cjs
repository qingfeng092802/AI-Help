// 把 30 题真实回答导出为可读 Markdown（含分数、四维、首句、字数）
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const D = JSON.parse(fs.readFileSync(path.join(ROOT, '_qa', 'e2e', 'ai-app-input-cross30.json'), 'utf8'));
const A = JSON.parse(fs.readFileSync(path.join(ROOT, '_qa/interview-run/abc100/run-cross30/answers.json'), 'utf8')).answers;
const S1 = JSON.parse(fs.readFileSync(path.join(ROOT, '_qa/interview-run/abc100/run-cross30/scores.json'), 'utf8')).items;
const S2 = JSON.parse(fs.readFileSync(path.join(ROOT, '_qa/interview-run/abc100/run-cross30-rescore/scores.json'), 'utf8')).items;
const OUT = path.join(ROOT, '_qa/interview-run/abc100/30题真实回答全文-v2.0.40.md');

const s1 = new Map(S1.map((x) => [x.no, x]));
const s2 = new Map(S2.map((x) => [x.no, x]));
const q = new Map(D.questions.map((x) => [x.no, x]));

const first = (t) => {
  const m = String(t || '').replace(/\s+/g, ' ').match(/^[^。！？!?]*[。！？!?]/);
  return m ? m[0] : String(t || '');
};
const chars = (t) => [...String(t || '').replace(/\s/g, '')].length;

const lines = [];
lines.push('# 全领域通用性测试 · 30 题真实回答全文');
lines.push('');
lines.push('版本 v2.0.40（`0408d88`）｜模型 `DeepSeek-V4.1-Flash-1017-Event`｜隔离 profile、真实 API、无对话历史');
lines.push('判分：两轮盲评均 **7.33**（零漂移）｜分数列 = 两轮 total 均值，四维取第一轮');
lines.push('每个回答都是模型逐字输出，未做任何删改（含它的病句与串场）。');
lines.push('');

const order = [...A].sort((x, y) => x.no - y.no);
for (const a of order) {
  const qq = q.get(a.no);
  const x = s1.get(a.no) || {};
  const y = s2.get(a.no) || {};
  const total = ((Number(x.total) + Number(y.total)) / 2).toFixed(2);
  const f = first(a.answer);
  lines.push('---');
  lines.push('');
  lines.push(`## #${a.no}　${qq.question}`);
  lines.push('');
  lines.push(`> ${qq.section} · ${qq.kind}｜**${total}**（correct ${x.correct} / depth ${x.depth} / usable ${x.usable} / delivery ${x.delivery}）｜${chars(a.answer)} 字｜首句 ${[...f].length} 字｜耗时 ${a.ms}ms`);
  lines.push('');
  lines.push('```text');
  lines.push(String(a.answer).trim());
  lines.push('```');
  lines.push('');
}

fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
console.log(`已写 ${OUT}（${order.length} 题，${fs.statSync(OUT).size} 字节）`);