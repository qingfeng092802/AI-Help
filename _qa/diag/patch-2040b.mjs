import fs from 'node:fs';

const f = 'src/main/ai/prompts/v232.ts';
let t = fs.readFileSync(f, 'utf8');

const oldA = "  '· 概念/定义题：首句必须写成「X 是 Y。」（句号断开），紧接第二句写「它的机制/原因是 Z」。' +";
const newA =
  "  '· 概念/定义题：首句只写「X 是 Y。」，Y 是短语（不超过 15 字）；机制/原因另起一句写「它的机制/原因是 Z」。' +";

const oldB = "  '· 严禁用逗号把第一句写成超过 40 字的连环长句；一句话里逗号超过两个就断成两句。' +";
const newB =
  "  '· 首句（第一个句号之前）不许出现逗号、破折号、括号 —— 一个逗号就说明这句话该断成两句，补充内容另起句。' +\n" +
  "  '· 严禁用逗号把第一句写成超过 40 字的连环长句；一句话里逗号超过两个就断成两句。' +";

for (const [a, b] of [
  [oldA, newA],
  [oldB, newB],
]) {
  if (!t.includes(a)) {
    console.log('MISS ' + a.slice(0, 30));
    continue;
  }
  t = t.replace(a, b);
}

fs.writeFileSync(f, t);
console.log('patched');