// 生成 30 题全领域通用性测试题库（继承 ai-app-input.json 的 role/jd/resume）
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const BASE = path.join(ROOT, '_qa', 'e2e', 'ai-app-input.json');
const OUT = path.join(ROOT, '_qa', 'e2e', 'ai-app-input-cross30.json');

const base = JSON.parse(fs.readFileSync(BASE, 'utf8'));

const blocks = [
  ['商业、产品与运营', [
    '如果你负责一款正在衰退的社交产品，你会从哪些维度做增长破局？',
    '什么是「护城河」？互联网公司的护城河通常由哪些要素构成？',
    '如果让你策划一场双十一的促销活动，你会怎么设定目标、预算和复盘指标？',
    '你的团队设计了一款定价远高于市场平均水平的咖啡机，你会怎么向消费者推销？',
    '如果发现竞争对手抄袭了你们的核心玩法，你会建议老板怎么做？',
    '为什么说「做产品其实就是做人性」？请结合例子说明。',
  ]],
  ['金融、经济与理财', [
    '用最通俗的话解释一下什么是通货膨胀？它对普通人的生活有什么影响？',
    '什么是复利效应？它在商业和生活中有什么常见应用？',
    '解释一下供需关系如何决定商品的价格。',
    '如果给你 100 万启动资金，让你去一个二线城市创业，你会怎么分配这笔钱？',
    '为什么央行降息会对股市产生利好？其中的传导机制是什么？',
  ]],
  ['职场情商、沟通与心理学', [
    '如果老板在公开会议上严厉批评了你的方案，但其实是他误解了，你会怎么回应？',
    '跨部门沟通时，对方部门总是以「没资源、排期满了」为由推脱，你怎么推进项目？',
    '同事在项目中犯了一个低级错误导致延期，并在私下求你帮他隐瞒，你会怎么处理？',
    '什么是「情绪价值」？在职场中，如何为自己和团队提供情绪价值？',
    '解释一下著名的「达克效应（Dunning-Kruger effect）」。',
    '如果让你带一个刚毕业的新人，你会怎么给他安排第一个月的任务？',
    '你如何看待职场中的「办公室政治」？你会怎么应对？',
    '假如你是一个客服主管，遇到了一位极其愤怒、甚至带脏话的客户，你会怎么沟通？',
  ]],
  ['法律、社会与常识', [
    '什么是正当防卫？在司法实践中，正当防卫认定的难点在哪里？',
    '解释一下「合同中的定金和订金有什么区别」，在买房时有什么注意事项？',
    '简述一下婚姻法中的「夫妻共同财产」概念，哪些属于个人财产？',
    '如果在网购时买到了假货，你应该如何维权？流程是什么？',
    '解释一下什么是「斯德哥尔摩综合征」。',
    '为什么会发生「通货膨胀」和「通货紧缩」？哪一种对经济伤害更大？',
  ]],
  ['高维解释与脑洞题', [
    '如何向一个 5 岁的小孩解释什么是「区块链」？',
    '如果地球突然停止自转，会发生什么？',
    '如果让你给唐朝的皇帝推荐一款现代的发明，你会推荐什么？为什么？',
    '解释一下「薛定谔的猫」，它在哲学上对我们有什么启示？',
    '如果明天就是世界末日，你今天会怎么度过？为什么？',
  ]],
];

const isConcept = (q) => /什么是|解释|简述|区别|如何决定|为什么说/.test(q);
const questions = [];
let no = 0;
for (const [section, list] of blocks) {
  for (const question of list) {
    no += 1;
    questions.push({
      no,
      section,
      domain: section,
      kind: isConcept(question) ? '概念题' : '开放题',
      question,
    });
  }
}

const payload = {
  role: base.role,
  jd: base.jd,
  resume: base.resume,
  questions,
  meta: {
    purpose: 'v2.0.40 全领域通用性极限测试（30 题跨界盲评）',
    created: '2026-12-01',
    sections: blocks.map(([s, l]) => ({ section: s, count: l.length })),
  },
};

fs.writeFileSync(OUT, JSON.stringify(payload, null, 2), 'utf8');
console.log(`已写 ${OUT}：${questions.length} 题，5 个模块 ${blocks.map(([s, l]) => `${s}×${l.length}`).join(' / ')}`);