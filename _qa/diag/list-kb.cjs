const fs=require('fs')
const db=JSON.parse(fs.readFileSync('C:/Users/15539/Documents/InterviewAssistantData/interview-assistant.json','utf8'))
const kb=db.knowledgeBases[0]
kb.entries.forEach((e,i)=>{ console.log(`#${i+1} id=${e.id.slice(0,8)} len=${(e.content||'').length} title=${e.title}`); console.log('   ', String(e.content||'').replace(/\n/g,' ⏎ ').slice(0,110)); })
