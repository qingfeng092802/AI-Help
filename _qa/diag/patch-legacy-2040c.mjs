import fs from 'node:fs';

const f = '_qa/unit/tests.ts';
let t = fs.readFileSync(f, 'utf8');

const a = "definitionPrompt.includes('概念/定义题：首句必须写成「X 是 Y。」')";
const b = "definitionPrompt.includes('概念/定义题：首句只写「X 是 Y。」')";

if (!t.includes(a)) {
  console.log('MISS');
} else {
  t = t.split(a).join(b);
  fs.writeFileSync(f, t);
  console.log('fixed');
}