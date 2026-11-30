const fs=require('fs'),path=require('path')
const p='C:/Users/15539/Documents/InterviewAssistantData/interview-assistant.json'
const bak=p.replace(/\.json$/,'')+'.before-2038.json'
fs.copyFileSync(p,bak)
const db=JSON.parse(fs.readFileSync(p,'utf8'))
const kb=db.knowledgeBases[0]
const zx=kb.entries.find(e=>e.id.startsWith('b80971c2'))
const before=zx.content.length
zx.content='这个问题我经常被问到。我转行不是一时冲动，也不是因为原专业不好，而是我在学习过程中逐步验证了自己更喜欢、也更适合做软件产品和 AI 工程。\n\n第一，时间线是清楚的。大二我先自学 HTML、CSS、JavaScript，把页面和交互做起来；大三转向 React、TypeScript 和工程化，开始接真实需求；到毕业前独立开源了 4 个 MIT 协议项目，其中两个有真实用户在持续使用。\n\n第二，能源与动力工程给了我工程底子。它训练的是系统建模、边界条件、安全约束和定量分析，比如守恒关系、约束优化、失效边界。这些思维我后来做多智能体状态机、权限门禁、SQL 只读沙箱和 MILP 约束时一直在用。我不是抛弃工程思维，而是把它迁移到了软件系统里。\n\n第三，转行有可验证的节点，不是一句\u201c感兴趣\u201d。我给这些项目配了 4800 多项自动化测试断言，在 1000 篇中文语料和 300 题基准上做过单变量消融，nDCG@5 从 0.9586 提升到 0.9952，成本为零；AgentDeck 里 11 节点状态机、PostgreSQL 唯一事实源和 React 控制台都是我自己交付的。我也愿意坦诚 Flutter 没有生产经验，但会快速补。\n\n所以总结一下：我不是逃离能源专业，而是把能源专业训练的工程思维，转向了我更有热情、也更有长期价值的 AI 产品和前端体验方向。比特鹰不卡专业、看重解决问题和产品理解，这也是我敢明确投这个岗位的原因。'
zx.updatedAt=Date.now()
console.log('entry19',before,'->',zx.content.length)
if(!kb.entries.some(e=>/加班|冲刺/.test(e.title))){
  kb.entries.push({
    id:'5f3c2a90-2038-4c11-9a77-'+Date.now().toString(16).slice(-12),
    title:'你对加班和项目冲刺期怎么看',
    content:'能接受，但我有前提。\n\n第一，冲刺期该顶就顶。我自己做开源项目也连续几周高强度推进，赶节点的时候周末也在写，这个强度我扛得住。\n\n第二，我的边界条件有两条：一是冲刺之后要有复盘和调休，不能把冲刺当常态；二是加班是在打磨真实产品，不是为了流程空转或者无效内耗。如果是长期单休又没有调整机制，我会先把节奏和优先级摊开跟团队对齐，把该砍的需求砍掉，而不是靠堆时长硬撑。\n\n第三，我更相信用工程手段减少加班：把 CI 门禁、自动化测试和可回滚的发布流程做扎实，把\u201c靠人熬夜盯\u201d换成\u201c靠流程兜住\u201d，这才是长期可持续的高强度。',
    source:'manual',createdAt:Date.now(),updatedAt:Date.now(),isEnabled:true,verbatim:true
  })
  kb.updatedAt=Date.now()
  console.log('added overtime entry')
}
fs.writeFileSync(p,JSON.stringify(db,null,2),'utf8')
console.log('saved; entries=',kb.entries.length,'bytes=',fs.statSync(p).size)
