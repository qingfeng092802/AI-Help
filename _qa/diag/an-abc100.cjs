const fs=require('fs'),path=require('path')
const D=path.resolve('_qa/interview-run/abc100')
const V=['A','B','C']
const ds=JSON.parse(fs.readFileSync(path.join(D,'dataset.json'),'utf8'))
const sc={},an={}
for(const v of V){sc[v]=JSON.parse(fs.readFileSync(path.join(D,`scores-${v}.json`),'utf8')).items;an[v]=JSON.parse(fs.readFileSync(path.join(D,`answers-${v}.json`),'utf8')).answers}
const S=(v,no)=>{const x=sc[v].find(s=>Number(s.no)===Number(no));return x?x.total:null}
const dim=(v,no,k)=>{const x=sc[v].find(s=>Number(s.no)===Number(no));return x?x[k]:null}
const rows=ds.questions.map(q=>{const no=Number(q.no);return{no,q:q.question.slice(0,26),A:S('A',no),B:S('B',no),C:S('C',no),dAC:(S('C',no)-S('A',no)),dBA:(S('B',no)-S('A',no))}})
const sorted=[...rows].sort((a,b)=>b.dAC-a.dAC)
console.log('--- C 明显胜过 A（ΔC-A ≥ 0.6）---')
sorted.filter(r=>r.dAC>=0.6).forEach(r=>console.log(`#${r.no} A${r.A} B${r.B} C${r.C} Δ${r.dAC.toFixed(1)} | ${r.q}`))
console.log('--- A 明显胜过 C（Δ ≤ -0.6）---')
sorted.filter(r=>r.dAC<=-0.6).forEach(r=>console.log(`#${r.no} A${r.A} B${r.B} C${r.C} Δ${r.dAC.toFixed(1)} | ${r.q}`))
const sortedB=[...rows].sort((a,b)=>b.dBA-a.dBA)
console.log('--- B vs A 极值 ---')
console.log('B 最好:',sortedB.slice(0,5).map(r=>`#${r.no}(+${r.dBA.toFixed(1)})`).join(' '))
console.log('B 最差:',sortedB.slice(-5).map(r=>`#${r.no}(${r.dBA.toFixed(1)})`).join(' '))
// 维度剖面：最差 10 题
const worst=[...rows].sort((a,b)=>(a.A+a.B+a.C)-(b.A+b.B+b.C)).slice(0,10)
console.log('--- 最差 10 题的维度剖面（A/B/C 各自的 correct/depth）---')
for(const r of worst){
  const line=V.map(v=>`${v}:${dim(v,r.no,'correct')}/${dim(v,r.no,'depth')}/${dim(v,r.no,'usable')}`).join('  ')
  console.log(`#${r.no} ${line} | ${r.q}`)
}
// 首句超长 offender
console.log('--- 首句 > 45 字的样本 ---')
for(const v of V){
  const long=an[v].map(a=>({no:a.no,s:(String(a.answer).trim().match(/^[^。！？\n]{1,200}[。！？]?/)||[''])[0]})).filter(x=>x.s.length>45)
  console.log(v, long.length, long.slice(0,6).map(x=>`#${x.no}(${x.s.length})`).join(' '))
}
