import fs from 'node:fs';

let t = fs.readFileSync('CHANGELOG.md', 'utf8');

t = t.replace('**当前版本 2.0.39**（2026-12-01）', '**当前版本 2.0.40**（2026-12-01）');

const oldRow =
  '| [2.0.39](#2039--方案题豁免--方案完整性) | 12-01 | 方案题豁免 / 方案完整性 | 656 + 1058 |';
const newRow =
  '| [2.0.40](#2040--首句句式模板--终极毕业考) | 12-01 | 首句句式模板 / 终极毕业考 | 656 + 1058 |\n' + oldRow;

if (!t.includes(oldRow)) throw new Error('row miss');
t = t.replace(oldRow, newRow);

const anchor = '## 2.0.39 · 方案题豁免 · 方案完整性';
if (!t.includes(anchor)) throw new Error('anchor miss');
t = t.replace(anchor, fs.readFileSync('_qa/diag/changelog-2040.md', 'utf8') + '\n---\n\n' + anchor);

fs.writeFileSync('CHANGELOG.md', t);
console.log('OK');