const fs=require('fs'),path=require('path')
const root='_qa/interview-run/fde-temp'
const names=/AgentDeck|Trinity|StackPilot|SpecKit/g
for(const tg of ['t0.0','t0.5','t0.7','t1.0','t1.5']){
  const a=JSON.parse(fs.readFileSync(path.join(root,tg,'answers.json'),'utf8')).answers
  let hits=0,bare=0,detail=[]
  for(const x of a){
    const t=(x.answer||x.text||'')
    for(const m of t.matchAll(names)){
      hits++
      const win=t.slice(Math.max(0,m.index-10), m.index+45)
      const hasNum=/\d|[一二三四五六七八九十百千万两]{2,}|百分之/.test(win)
      if(!hasNum){bare++; detail.push(`Q${x.no}:${m[0]}`)}
    }
  }
  console.log(tg,'项目名提及',hits,'其中无数字',bare, detail.join(','))
}
