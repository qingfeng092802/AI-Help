const fs=require('fs')
const p='C:/Users/15539/Documents/InterviewAssistantData/interview-assistant.json'
const db=JSON.parse(fs.readFileSync(p,'utf8'))
console.log('top keys:',Object.keys(db))
const kbs=db.knowledgeBases||db.kbs||[]
console.log('kb count',kbs.length)
for(const kb of kbs){
  console.log('\n## KB',kb.id,kb.name,'entries',(kb.entries||[]).length)
  for(const e of (kb.entries||[])){
    if(/转行|加班/.test(e.title+ (e.content||''))){
      console.log('\n--- entry',e.id,'|',e.title,'| src',e.source,'| enabled',e.isEnabled)
      console.log(e.content)
    }
  }
}
