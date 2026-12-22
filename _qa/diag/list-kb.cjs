const { readDatabase } = require('../../scripts/read-db.cjs')
const db = readDatabase()
const kb=db.knowledgeBases[0]
kb.entries.forEach((e,i)=>{ console.log(`#${i+1} id=${e.id.slice(0,8)} len=${(e.content||'').length} title=${e.title}`); console.log('   ', String(e.content||'').replace(/\n/g,' ⏎ ').slice(0,110)); })
