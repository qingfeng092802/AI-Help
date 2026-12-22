const { readDatabase } = require('../../scripts/read-db.cjs')
const db = readDatabase()
for(const e of db.knowledgeBases[0].entries){
  if(/工况脚本|加班|冲刺/.test(e.content+e.title)) console.log('HIT',e.id.slice(0,8),e.verbatim,e.title,e.content.length)
}
console.log('sessions',(db.sessions||[]).length)
