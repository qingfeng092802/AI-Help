const fs=require('fs'),path=require('path')
const D=path.resolve('_qa/interview-run/abc100')
const V=['A','B','C']
const an={}
for(const v of V) an[v]=JSON.parse(fs.readFileSync(path.join(D,`answers-${v}.json`),'utf8')).answers
const g=(v,no)=>an[v].find(a=>Number(a.no)===Number(no))
for(const [v,no] of [['C',11],['C',22],['C',67],['C',16],['B',75],['B',33],['B',62],['A',67],['C',45],['C',76]]){
  const a=g(v,no); console.log(`\n===== ${v} #${no} ${a.chars}字 ${a.ms}ms =====\n`+String(a.answer).trim())
}
console.log('\n--- ms<200（疑似知识库直出）---')
for(const v of V){const f=an[v].filter(a=>a.ms<200);console.log(v,f.length,f.map(a=>`#${a.no}(${a.ms}ms,${a.chars}字)`).join(' '))}
