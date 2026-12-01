// 冻结通知升版到 v3.0（避免 PowerShell 里 node -e 的反引号转义问题）
const fs = require('node:fs');
const path = require('node:path');
const FILE = path.resolve(__dirname, '..', '..', '项目正式冻结通知.md');
let t = fs.readFileSync(FILE, 'utf8');

const before = t;
t = t.replace(
  '**冻结版本：v2.0.40**（commit `0408d88`，tag `v2.0.40`）',
  '**冻结版本：v3.0**（代码与 v2.0.40 完全一致，以 3.0.0 大版本号发布；tag `v3.0`）'
);
t = t.replace(
  '| **v2.0.40** | **7.84**（同日基线 7.74） | **11 / 100**（最长 61 字） | 首句句式模板，终局 |',
  '| v2.0.40 | 7.84（同日基线 7.74） | 11 / 100（最长 61 字） | 首句句式模板 |\n| **v3.0** | **7.84**（零改动继承） | **11 / 100** | 冻结基线：代码与 Prompt 一字未改 |'
);
t = t.replace(
  '| 发版产物 | `dist/InterviewAssistant-2.0.40-*.exe` | 归档，不再重打 |',
  '| 发版产物 | `dist/InterviewAssistant-3.0.0-*.exe` | 归档，不再重打 |'
);

if (t === before) throw new Error('冻结通知未发生替换，检查原文');
fs.writeFileSync(FILE, t, 'utf8');
console.log('冻结通知已升版 v3.0');