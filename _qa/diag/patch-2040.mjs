import fs from 'node:fs';

const f = 'src/main/ai/prompts/v232.ts';
let t = fs.readFileSync(f, 'utf8');

const start = t.indexOf('export const FIRST_SENTENCE_CONCLUSION_LINE =');
const m = t.slice(start).match(/\r?\n\/\*\*\r?\n \* 口播硬格式/); if (!m) throw new Error('end anchor miss'); const end = start + m.index + 1;
if (start < 0 || end < 0 || end <= start) throw new Error('anchor miss');

const neu = [
  "export const FIRST_SENTENCE_CONCLUSION_LINE =",
  "  '【首句句式模板】' +",
  "  '· 概念/定义题：首句必须写成「X 是 Y。」（句号断开），紧接第二句写「它的机制/原因是 Z」。' +",
  "  '· 方案/架构题：首句必须写成「这个方案分 N 步。」或「核心可以从三个维度下手。」，第二句再开始念「第一、第二、第三」。' +",
  "  '· 观点/动机题：首句直接给核心态度（不超过 20 字），第二句再展开。' +",
  "  '· 严禁用逗号把第一句写成超过 40 字的连环长句；一句话里逗号超过两个就断成两句。' +",
  "  '· 首句不许加「这个问题」「针对您提到的」「我们先来看」这类铺垫，也不许把题目念回来。' +",
  "  '· 自我介绍是唯一例外：首句是「面试官好，我叫…」，结论放第二句。'",
  '',
  '',
].join('\n');

t = t.slice(0, start) + neu + t.slice(end);

const pairs = [
  [
    "'① 首句 25 字以内、独立成句给结论，不加「这个问题」「针对您提到的」这类铺垫；定义题先写「X 是 Y。」，第二句再写「它的机制是 Z」，不许用逗号缝成一句长句；'",
    "'① 首句按【首句句式模板】写：概念题「X 是 Y。」、方案题「这个方案分 N 步。」、观点题一句话态度（≤20 字），首句自成一句，不加铺垫；'",
  ],
  [
    "'③ 分点念「第一、第二、第三」，答案正文里不许出现「1.」「- 」「* 」；写到「第二」「第三」就必须把内容讲完，绝对不允许停在分点开头（只答了「一是」就断掉算失败）；'",
    "'③ 分点念「第一、第二、第三」，答案正文里不许出现「1.」「- 」「* 」；分点前允许先用一句话总起，随后写到「第二」「第三」必须把内容讲完，不允许停在分点开头（只答了「一是」就断掉算失败）；'",
  ],
];

for (const [a, b] of pairs) {
  if (!t.includes(a)) throw new Error('pair miss: ' + a.slice(0, 20));
  t = t.replace(a, b);
}

fs.writeFileSync(f, t);
console.log('patched');