const fs=require('fs'),path=require('path')
const root='_qa/interview-run/fde-temp'
const tags=['t0.0','t0.5','t0.7','t1.0','t1.5']
const lines=['# FDE 10 题 · 各温度真实回答全文（未经删改）','']
for(const tg of tags){
  const p=path.join(root,tg,'answers.json')
  if(!fs.existsSync(p)) continue
  const j=JSON.parse(fs.readFileSync(p,'utf8'))
  lines.push(`## 温度 ${tg.replace('t','')}（${j.answers.length} 题）`,'')
  for(const a of j.answers){
    const t=a.answer||a.text||''
    lines.push(`### Q${a.no} ${a.section||''}`,'')
    lines.push(`> 题干：${(a.question||'').trim()}`,'')
    lines.push(`题面字数：${t.length} 字 · 耗时：${a.ms||a.elapsedMs||'?'} ms`,'')
    lines.push('```text',t,'```','')
  }
}
fs.writeFileSync('_qa/interview-run/fde-temp/回答全文-五档.md',lines.join('\n'),'utf8')
console.log('ok', lines.length)
