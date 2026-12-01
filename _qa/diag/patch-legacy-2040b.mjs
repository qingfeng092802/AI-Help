import fs from 'node:fs';

const f = '_qa/unit/tests.ts';
let t = fs.readFileSync(f, 'utf8');

function rep(re, b) {
  if (!re.test(t)) {
    console.log('MISS ' + re);
    return;
  }
  t = t.replace(re, b);
}

rep(
  /definitionPrompt\.includes\('FIRST SENTENCE \(every question type except self-introduction\)'\)\s*&&\s*definitionPrompt\.includes\('首句不得超过 25 字'\)\s*&&\s*definitionPrompt\.includes\('禁用「这个问题」'\)/,
  "definitionPrompt.includes('【首句句式模板】') &&\n      definitionPrompt.includes('概念/定义题：首句必须写成「X 是 Y。」') &&\n      definitionPrompt.includes('首句不许加「这个问题」')",
);

rep(
  /quantifiedPrompt\.includes\("An experience question's conclusion is the project plus its headline result"\)\s*&&\s*quantifiedPrompt\.includes\('quantified details belong in the second or third sentence'\)/,
  "quantifiedPrompt.includes('【首句句式模板】') &&\n      quantifiedPrompt.includes('观点/动机题：首句直接给核心态度')",
);

rep(
  /behavioralFirstPrompt\.split\('FIRST SENTENCE \(every question type except self-introduction\)'\)\.length === 2/,
  "behavioralFirstPrompt.split('【首句句式模板】').length === 2",
);

fs.writeFileSync(f, t);
console.log('legacy patched');