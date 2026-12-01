import fs from 'node:fs';

function patch(file, pairs) {
  let t = fs.readFileSync(file, 'utf8');
  for (const [a, b] of pairs) {
    if (!t.includes(a)) {
      console.log('MISS ' + file + ': ' + a.slice(0, 60));
      continue;
    }
    t = t.split(a).join(b);
  }
  fs.writeFileSync(file, t);
}

patch('tests/prompt-v2023.test.ts', [
  [
    "expect(technicalPrompt).toContain('quantified details belong in the second or third sentence')",
    "expect(technicalPrompt).toContain('观点/动机题：首句直接给核心态度')",
  ],
]);

patch('tests/prompt-v2030.test.ts', [
  ["expect(prompt).toContain('禁用「这个问题」')", "expect(prompt).toContain('首句不许加「这个问题」')"],
  ["expect(ORAL_FORMAT_LINE).toContain('首句 25 字以内')", "expect(ORAL_FORMAT_LINE).toContain('概念题「X 是 Y。」')"],
]);

console.log('done');