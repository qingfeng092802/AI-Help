/**
 * 只读指纹：为 A/B/C 三版各打一次包，打印各轨道的提示词常量指纹。
 *
 * 目的不是评价好坏，而是**证明路由真的切了** —— 否则「三版对抗」可能
 * 只是同一份提示词跑了三遍。
 */
const crypto = require('crypto')
import * as prompts from '../../src/main/ai/prompts'

const h = (s) => crypto.createHash('sha256').update(String(s || ''), 'utf8').digest('hex').slice(0, 16)
const chars = (s) => String(s || '').length

const blocks = prompts.QUESTION_TYPE_BLOCKS
const blockSig = Object.keys(blocks)
  .sort()
  .map((k) => h(blocks[k]))
  .join(',')

const out = {
  version: prompts.PROMPT_VERSION,
  roleAndFormatChars: chars(prompts.ROLE_AND_FORMAT),
  roleAndFormatHash: h(prompts.ROLE_AND_FORMAT),
  oralFormatChars: chars(prompts.ORAL_FORMAT_LINE),
  oralFormatHash: h(prompts.ORAL_FORMAT_LINE),
  factLockChars: chars(prompts.FACT_LOCK_BLOCK),
  factLockHash: h(prompts.FACT_LOCK_BLOCK),
  blocksChars: chars(blockSig) ? Object.values(blocks).reduce((a, b) => a + chars(b), 0) : 0,
  blocksHash: h(blockSig),
  hasFirstSentenceLine: chars(prompts.FIRST_SENTENCE_CONCLUSION_LINE) > 0,
  followUpChars: chars(prompts.FOLLOW_UP_HANDLING)
}

process.stdout.write(JSON.stringify(out))