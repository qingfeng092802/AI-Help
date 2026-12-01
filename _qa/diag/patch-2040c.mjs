import fs from 'node:fs';

const f = 'src/main/ai/prompts/v232.ts';
let t = fs.readFileSync(f, 'utf8');

const a =
  "  '· 首句（第一个句号之前）不许出现逗号、破折号、括号 —— 一个逗号就说明这句话该断成两句，补充内容另起句。' +";
const b =
  "  '· 首句（第一个句号之前）不许出现逗号、破折号、括号 —— 一个逗号就说明这句话该断成两句，补充内容另起句。这条只管首句，后面的句子照正常口语节奏写，不必句句求短。' +";

if (!t.includes(a)) throw new Error('miss');
t = t.replace(a, b);
fs.writeFileSync(f, t);
console.log('scoped');