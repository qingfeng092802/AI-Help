const fs=require('fs'),path=require('path')
const root='_qa/interview-run/fde-temp'
const tags=['t0.0','t0.5','t0.7','t1.0','t1.5']
const firstLen=t=>{const s=(t||'').split(/[。！？!?\n]/)[0]||'';return s.replace(/[，,、；;：:]/g,'').length}
const rows={}
const perTemp={}
for(const tg of tags){
  const a=JSON.parse(fs.readFileSync(path.join(root,tg,'answers.json'),'utf8')).answers
  const s=JSON.parse(fs.readFileSync(path.join(root,tg,'scores.json'),'utf8'))
  const items=s.items||s.scores||[]
  const map={}
  for(const it of items){ map[it.no]=it }
  perTemp[tg]={chars:[],first:[],items}
  for(const x of a){
    const t=x.answer||x.text||''
    const sc=map[x.no]||{}
    rows[x.no]=rows[x.no]||{}
    rows[x.no][tg]={total:sc.total,correct:sc.correct,depth:sc.depth,usable:sc.usable,delivery:sc.delivery,chars:t.length,first:firstLen(t),ms:x.ms||x.elapsedMs}
    perTemp[tg].chars.push(t.length); perTemp[tg].first.push(firstLen(t))
  }
}
const avg=a=>a.reduce((x,y)=>x+y,0)/a.length
console.log('题号 | ' + tags.map(t=>t+' 分/字/首句').join(' | '))
for(const no of Object.keys(rows).sort((a,b)=>a-b)){
  console.log('Q'+no+' | '+tags.map(t=>{const r=rows[no][t];return `${r.total} / ${r.chars} / ${r.first}`}).join(' | '))
}
console.log('---')
for(const tg of tags){const it=perTemp[tg].items
  console.log(tg, 'avgTotal', avg(it.map(i=>i.total)).toFixed(2), 'correct', avg(it.map(i=>i.correct)).toFixed(2), 'depth', avg(it.map(i=>i.depth)).toFixed(2), 'usable', avg(it.map(i=>i.usable)).toFixed(2), 'delivery', avg(it.map(i=>i.delivery)).toFixed(2), 'chars', avg(perTemp[tg].chars).toFixed(0), 'first', avg(perTemp[tg].first).toFixed(1), '超45字首句', perTemp[tg].first.filter(x=>x>45).length)
}
fs.writeFileSync('_qa/interview-run/fde-temp/summary.json',JSON.stringify({rows,perTemp},null,2),'utf8')
