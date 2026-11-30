const fs=require('fs'),path=require('path')
const D=path.resolve('_qa/interview-run/abc100')
const V=['A','B','C']
const sc={},an={}
for(const v of V){sc[v]=JSON.parse(fs.readFileSync(path.join(D,`scores-${v}.json`),'utf8')).items;an[v]=JSON.parse(fs.readFileSync(path.join(D,`answers-${v}.json`),'utf8')).answers}
const g=(v,no,k='total')=>{const x=sc[v].find(s=>Number(s.no)===Number(no));return x?x[k]:null}
const nos=[...Array(100)].map((_,i)=>i+1)
function paired(a,b){
  const d=nos.map(n=>g(a,n)-g(b,n))
  const m=d.reduce((x,y)=>x+y,0)/d.length
  const sd=Math.sqrt(d.reduce((s,x)=>s+(x-m)**2,0)/(d.length-1))
  const se=sd/Math.sqrt(d.length)
  return {m:+m.toFixed(3),se:+se.toFixed(3),t:+(m/se).toFixed(2),win:d.filter(x=>x>0).length,lose:d.filter(x=>x<0).length,tie:d.filter(x=>x===0).length}
}
console.log('C - B :',JSON.stringify(paired('C','B')))
console.log('C - A :',JSON.stringify(paired('C','A')))
console.log('B - A :',JSON.stringify(paired('B','A')))
for(const k of ['correct','depth','usable','delivery']){
  const d=nos.map(n=>g('C',n,k)-g('B',n,k)); console.log(k,'C-B mean',(d.reduce((a,b)=>a+b,0)/100).toFixed(2))
}
// 开放题(排除93/94) 配对
const open=[86,87,88,89,90,91,92,95,96,97,98,99,100]
for(const [x,y] of [['C','B'],['B','A'],['C','A']]){
  const d=open.map(n=>g(x,n)-g(y,n)); console.log(`开放题 ${x}-${y} = ${(d.reduce((a,b)=>a+b,0)/d.length).toFixed(2)}`)
}
// C 落后 >=0.5 的题
const bad=nos.map(n=>({n,d:g('C',n)-g('B',n)})).filter(x=>x.d<=-0.6).sort((a,b)=>a.d-b.d)
console.log('C 比 B 差 >=0.6 的题:',bad.map(x=>`#${x.n}(${x.d})`).join(' '))
