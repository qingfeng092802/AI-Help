const fs=require('fs')
const MARK='<<< 动态段从这里开始'
function parse(f){
  const lines=fs.readFileSync(f,'utf8').split(/\r?\n/)
  const out=[]; let cur=null
  for(const line of lines){
    const m=line.match(/^## \d+\. #(\d+) · (.+)$/)
    if(m){ if(cur) out.push(cur); cur={no:Number(m[1]),meta:m[2].trim(),prefix:0,dyn:0,mark:false}; continue }
    if(!cur) continue
    if(line.includes(MARK)){ cur.mark=true; continue }
    const n=line.trim().length
    if(cur.mark) cur.dyn+=n; else cur.prefix+=n
  }
  if(cur) out.push(cur)
  return out
}
const a=parse('_qa/diag/out/prompt-dump-v2.0.32.md')
const b=parse('_qa/diag/out/prompt-dump-v2.0.33.md')
const byNo=new Map(b.map(x=>[x.no,x]))
const pad=(s,n)=>String(s).padEnd(n)
console.log(pad('题',4)+pad('题型 / 档位 / 预算',30)+pad('前缀32',8)+pad('前缀33',8)+pad('动态32',8)+pad('动态33',8)+pad('Δ',8)+'Δ%')
let tot32=0,tot33=0
for(const x of a){
  const y=byNo.get(x.no); if(!y) continue
  const d=y.dyn-x.dyn; tot32+=x.dyn; tot33+=y.dyn
  console.log(pad('#'+x.no,4)+pad(x.meta,30)+pad(x.prefix,8)+pad(y.prefix,8)+pad(x.dyn,8)+pad(y.dyn,8)+pad(d,8)+((d/x.dyn)*100).toFixed(1)+'%')
}
console.log('合计动态：'+tot32+' → '+tot33+'（'+((tot33-tot32)/tot32*100).toFixed(1)+'%）')
