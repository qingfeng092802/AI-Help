const fs=require('fs')
const s=fs.readFileSync('src/shared/rescueCards.ts','utf8')
for(const id of ['career-switch','hr-overtime']){
  const m=s.split(`id: '${id}'`)[1]
  const ans=m.split('answer:')[1].split('cues:')[0]
  const body=ans.split("'")[1]||''
  console.log(id, 'chars=', [...body].length)
}
