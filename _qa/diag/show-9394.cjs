const fs=require('fs')
const D='_qa/interview-run/abc100'
const ds=JSON.parse(fs.readFileSync(D+'/dataset.json','utf8'))
const qs=ds.questions||ds
for(const q of qs){ if([93,94,15,16].includes(Number(q.no))) console.log(`#${q.no} [${q.kind}] ${q.question}`,'\n') }
const A=JSON.parse(fs.readFileSync(D+'/answers-A.json','utf8')).answers
for(const no of [93,94]){ const a=A.find(x=>Number(x.no)===Number(no)); console.log(`=== A #${no} ${a.chars}字 ${a.ms}ms ===\n${a.answer}\n`) }
