const fs=require('fs'),path=require('path')
const root='_qa/interview-run/fde-temp'
for(const tg of ['t0.0','t0.5','t0.7','t1.0','t1.5']){
  const a=JSON.parse(fs.readFileSync(path.join(root,tg,'answers.json'),'utf8')).answers
  const ms=a.map(x=>x.ms||x.elapsedMs||0)
  const texts=a.map(x=>(x.answer||x.text||'').trim())
  const trunc=texts.filter(t=>!/[。！？…”」』]$/.test(t)).length
  const garbage=texts.filter(t=>/[\u0400-\u04FF]|[\u0600-\u06FF]|[\u0E00-\u0E7F]|[\uAC00-\uD7AF]|[\u3040-\u30FF]/.test(t)).length
  console.log(tg,'avgMs',Math.round(ms.reduce((x,y)=>x+y,0)/ms.length),'minMs',Math.min(...ms),'maxMs',Math.max(...ms),'未收尾句',trunc,'含非中英文字符(乱码)',garbage)
}
