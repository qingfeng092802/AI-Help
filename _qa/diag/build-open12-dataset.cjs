const fs=require('fs'),path=require('path')
const base=JSON.parse(fs.readFileSync(path.join(__dirname,'..','e2e','ai-app-input.json'),'utf8'))
const qs=[
 '为什么你从上一家公司离职 / 为什么跨专业？',
 '你未来 1-3 年的职业规划是什么？',
 '你找工作最看重哪几个方面（业务、团队、薪资、技术栈）？怎么排序？',
 '为什么选择投递我们公司？你对我们公司了解多少？',
 '你的期望薪资是多少？如果预算比你预期低 20%，你怎么看？',
 '你觉得自己最大的缺点是什么？',
 '讲一个你和产品经理、或者老板意见不一致的经历，最后怎么解决的？',
 '如果你入职后发现分配给你的全是边缘业务，接触不到核心链路，你怎么调整？',
 '你对加班、单休或项目冲刺期的高强度怎么看？',
 '如果你发现同事在关键代码里犯了低级错误导致线上事故，但他求你隐瞒，你会怎么办？',
 '讲一个你做过最失败的项目/最惨痛的教训。当时怎么复盘的？',
 '如果明天就是世界末日，你今天会怎么度过？'
].map((question,i)=>({no:i+1,section:'开放题 '+['一','二','三','四','五','六','七','八','九','十','十一','十二'][i],kind:'开放题',question}))
const out={role:base.role,jd:base.jd,resume:base.resume,jdSource:base.jdSource,resumeSource:base.resumeSource,questions:qs}
fs.writeFileSync(path.join(__dirname,'..','e2e','ai-app-input-open12.json'),JSON.stringify(out,null,2),'utf8')
console.log('ok questions',qs.length)
