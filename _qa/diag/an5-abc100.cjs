const fs=require('fs'),path=require('path')
const D=path.resolve('_qa/interview-run/abc100')
const V=['A','B','C']
const an={},sc={}
for(const v of V){an[v]=JSON.parse(fs.readFileSync(path.join(D,`answers-${v}.json`),'utf8')).answers;sc[v]=JSON.parse(fs.readFileSync(path.join(D,`scores-${v}.json`),'utf8')).items}
const g=(v,no)=>an[v].find(a=>Number(a.no)===Number(no))
const t=(v,no)=>sc[v].find(s=>Number(s.no)===Number(no))
for(const no of [91,92,88,54]){
  for(const v of ['B','C']){
    const a=g(v,no),s=t(v,no)
    console.log(`\n===== ${v} #${no} ${s.total}分 ${a.chars}字 =====\n`+String(a.answer).trim().slice(0,420))
  }
}
