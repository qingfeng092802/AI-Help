const fs=require('fs'),path=require('path')
const D=path.resolve('_qa/interview-run/abc100')
const V=['A','B','C']
const an={},sc={}
for(const v of V){an[v]=JSON.parse(fs.readFileSync(path.join(D,`answers-${v}.json`),'utf8')).answers;sc[v]=JSON.parse(fs.readFileSync(path.join(D,`scores-${v}.json`),'utf8')).items}
const first=(t)=>{const s=String(t).trim();const m=s.match(/^[^。！？\n]{1,200}[。！？]?/);return (m?m[0]:s).replace(/[「」*#]/g,'').trim()}
console.log('--- B 超长首句样例 ---')
for(const a of an['B']){const f=first(a.answer);if(f.length>60)console.log(`#${a.no}(${f.length}) `+f)}
const g=(v,no)=>{const x=sc[v].find(s=>Number(s.no)===Number(no));return x?x.total:0}
const open=[86,87,88,89,90,91,92,95,96,97,98,99,100]
for(const v of V){const arr=open.map(n=>g(v,n));console.log(`开放题(排除93/94) ${v} = ${(arr.reduce((a,b)=>a+b,0)/arr.length).toFixed(2)}`)}
