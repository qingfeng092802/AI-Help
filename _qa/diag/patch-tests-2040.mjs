import fs from 'node:fs';

function patch(file, pairs) {
  let t = fs.readFileSync(file, 'utf8');
  for (const [a, b] of pairs) {
    if (!t.includes(a)) {
      console.log('MISS ' + file + ': ' + a.slice(0, 50));
      continue;
    }
    t = t.split(a).join(b);
  }
  fs.writeFileSync(file, t);
}

patch('tests/prompt-v2023.test.ts', [
  [
    "expect(technicalPrompt).toContain('FIRST SENTENCE (every question type except self-introduction)')",
    "expect(technicalPrompt).toContain('【首句句式模板】')",
  ],
]);

patch('tests/prompt-v2030.test.ts', [
  ["expect(prompt).toContain('首句不得超过 25 字')", "expect(prompt).toContain('【首句句式模板】')"],
  [
    "const firstIdx = prompt.indexOf('FIRST SENTENCE (every question type except self-introduction)')",
    "const firstIdx = prompt.indexOf('【首句句式模板】')",
  ],
  ["'FIRST SENTENCE (every question type except self-introduction)',", "'【首句句式模板】',"],
  [
    "expect(ORAL_FORMAT_LINE).toContain('定义题先写「X 是 Y。」')",
    "expect(ORAL_FORMAT_LINE).toContain('首句按【首句句式模板】写')",
  ],
]);

console.log('done');