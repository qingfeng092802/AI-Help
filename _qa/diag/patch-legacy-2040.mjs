import fs from 'node:fs';

const f = '_qa/unit/tests.ts';
let t = fs.readFileSync(f, 'utf8');

const pairs = [
  [
    "    definitionPrompt.includes('FIRST SENTENCE (every question type except self-introduction)') &&\n      definitionPrompt.includes('首句不得超过 25 字') &&\n      definitionPrompt.includes('禁用「这个问题」')",
    "    definitionPrompt.includes('【首句句式模板】') &&\n      definitionPrompt.includes('概念/定义题：首句必须写成「X 是 Y。」') &&\n      definitionPrompt.includes('首句不许加「这个问题」')",
  ],
  [
    '    quantifiedPrompt.includes("An experience question\'s conclusion is the project plus its headline result") &&\n      quantifiedPrompt.includes(\'quantified details belong in the second or third sentence\')',
    "    quantifiedPrompt.includes('【首句句式模板】') &&\n      quantifiedPrompt.includes('观点/动机题：首句直接给核心态度')",
  ],
  [
    "      behavioralFirstPrompt.split('FIRST SENTENCE (every question type except self-introduction)').length === 2 &&\n      true",
    "      behavioralFirstPrompt.split('【首句句式模板】').length === 2 &&\n      true",
  ],
];

for (const [a, b] of pairs) {
  if (!t.includes(a)) {
    console.log('MISS: ' + a.slice(0, 50));
    continue;
  }
  t = t.replace(a, b);
}

fs.writeFileSync(f, t);
console.log('legacy patched');