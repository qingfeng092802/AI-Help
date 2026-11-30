const fs=require('fs')
const read=(f)=>{const j=JSON.parse(fs.readFileSync(f,'utf8'));return j.items||[]}
const base='_qa/interview-run/ai-app/'
const v30=read(base+'scores-v2030.json'), v31=read(base+'scores-v2031.json')
const v33=read('_qa/interview-run/ai-app-45-2033/scores.json')
const idx=(a)=>new Map(a.map(x=>[x.no,x]))
const m30=idx(v30), m31=idx(v31), m33=idx(v33)
const avg=(a,k)=>a.reduce((s,x)=>s+(x[k]||0),0)/a.length
const dims=['correct','depth','usable','delivery','total']
console.log('== 维度均值 ==')
for(const k of dims){
  console.log(k.padEnd(9), avg(v30,k).toFixed(2), avg(v31,k).toFixed(2), avg(v33,k).toFixed(2))
}
console.log('\n== 下滑最多的 8 题（2.0.30 → 2.0.33）==')
const rows=[...m33.values()].map(x=>{
  const a=m30.get(x.no), b=m31.get(x.no)
  return {no:x.no, t30:a?a.total:null, t31:b?b.total:null, t33:x.total, d:x.total-(a?a.total:0), reason:x.reason, missing:x.missing}
})
rows.sort((p,q)=>p.d-q.d)
for(const r of rows.slice(0,8)) console.log(`#${r.no}`, r.t30, r.t31, r.t33, (r.d>=0?'+':'')+r.d.toFixed(1), '|', (r.missing||'').slice(0,40))
console.log('\n== 上升最多的 6 题 ==')
for(const r of rows.slice(-6).reverse()) console.log(`#${r.no}`, r.t30, r.t31, r.t33, (r.d>=0?'+' : '')+r.d.toFixed(1))
console.log('\n== 重点题 ==')
for(const no of [10,24,40,4,6,21,22,29,35,38]){
  const a=m30.get(no), b=m31.get(no), c=m33.get(no)
  if(!c) { console.log(`#${no} 缺评分`); continue }
  console.log(`#${no}`, a?a.total:'-', b?b.total:'-', c.total, '| dims', [c.correct,c.depth,c.usable,c.delivery].join('/'), '|', (c.reason||'').slice(0,70))
}
const fails=rows.filter(r=>r.t33<6).map(r=>'#'+r.no+'='+r.t33)
console.log('\n低于 6 分的：', fails.join(' ') || '无')
