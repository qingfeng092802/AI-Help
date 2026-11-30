const fs=require('fs')
const db=JSON.parse(fs.readFileSync('C:/Users/15539/Documents/InterviewAssistantData/interview-assistant.json','utf8'))
for(const e of db.knowledgeBases[0].entries){
  if(/工况脚本|加班|冲刺/.test(e.content+e.title)) console.log('HIT',e.id.slice(0,8),e.verbatim,e.title,e.content.length)
}
console.log('sessions',(db.sessions||[]).length)
