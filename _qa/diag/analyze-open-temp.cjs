const fs=require('fs'),path=require('path')
const root='_qa/interview-run/open-temp'
const temps=['t0.0','t0.1','t0.3','t0.5','t0.6','t0.7','t0.8','t0.9','t1.0','t1.3']
const FILLER=/(说白了|其实呢|总的来说|总的来讲|也就是说|归根结底|本质上|从某种意义上|简单来说|换句话说|这里面|这块的话|怎么说呢|你会发现|大家可能)/g
const TEMPLATE_OPEN=/(这个问题|针对您提到的|我们先来看|首先我想说|关于这个问题)/
const rows=[]
for(const t of temps){
  const f=path.join(root,t,'answers.json')
  if(!fs.existsSync(f)) {console.log('skip',t);continue}
  const data=JSON.parse(fs.readFileSync(f,'utf8'))
  const list=data.answers||data
  const agg={temp:t,n:list.length,err:0,chars:0,firstLen:0,firstLong:0,firstComma:0,md:0,filler:0,tplOpen:0,trunc:0,garbled:0,dup:0,maxFirst:0,maxChars:0}
  for(const a of list){
    const txt=(a.answer||'').trim()
    if(!txt){agg.err++;continue}
    agg.chars+=a.chars||0
    const m=txt.match(/^[^。！？!?\n]*[。！？!?]/)
    const first=(m?m[0]:txt.split('\n')[0]).replace(/[。！？!?]$/,'')
    const fl=(first.match(/[\u4e00-\u9fa5]/g)||[]).length
    agg.firstLen+=fl; if(fl>agg.maxFirst)agg.maxFirst=fl; if(fl>25)agg.firstLong++
    if(/[，,、—：:]/.test(first))agg.firstComma++
    if(/^\s*([-*•]|\d+[.)]|#|\|)/m.test(txt))agg.md++
    const fill=(txt.match(FILLER)||[]).length; agg.filler+=fill
    if(TEMPLATE_OPEN.test(first))agg.tplOpen++
    if((a.chars||0)>agg.maxChars)agg.maxChars=a.chars||0
    if(!/[。！？!?]$/.test(txt))agg.trunc++
    if(/[\uFFFD\u00C0-\u02FF\u2500-\u257F]/.test(txt))agg.garbled++
    const sents=txt.split(/[。！？!?]/).filter(x=>x.trim().length>6)
    const seen=new Set(); let dup=0
    for(const s of sents){const k=s.trim().slice(0,8); if(seen.has(k))dup++; seen.add(k)}
    if(dup>0)agg.dup++
  }
  agg.avgChars=Math.round(agg.chars/(agg.n-agg.err||1))
  agg.avgFirst=+(agg.firstLen/(agg.n-agg.err||1)).toFixed(1)
  rows.push(agg)
}
fs.writeFileSync(path.join(root,'structure-open-temp.json'),JSON.stringify(rows,null,2),'utf8')
for(const r of rows){
  console.log(`${r.temp} 题${r.n} 失败${r.err} 均字${r.avgChars} 均首句${r.avgFirst}(最长${r.maxFirst} >25:${r.firstLong} 含标点:${r.firstComma}) markdown:${r.md} 套话${r.filler} 模板开头:${r.tplOpen} 未收尾:${r.trunc} 乱码:${r.garbled} 重复句:${r.dup} 最长答${r.maxChars}`)
}

