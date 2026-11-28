/**
 * 发布说明校验器（R11）。
 *
 * 起因：每个版本的说明原本只活在 CHANGELOG 里，发版时手工粘到 GitHub Release，
 * 漏写、写成单语、文件名叫错都不会有人发现 —— 用户看到的就是一片空白或者半截中文。
 *
 * 这里的口径（照抄原版 `.github/release-notes/vX.Y.Z.md` 的做法）：
 * - 一版一文件 `.github/release-notes/v<version>.md`，文件名必须等于当前 package.json 版本；
 * - 同一份文件必须同时含简体中文与英文两段（`## 简体中文` / `## English`），
 *   不能是中文原文贴两遍 —— 英文段里出现成片汉字即判失败；
 * - 下载表格里写的安装包文件名必须用真实产物名（`InterviewAssistant-<ver>-win-x64.exe`
 *   / `InterviewAssistant-<ver>-portable.exe`），不能写自己编的名字。
 *
 * 用法：
 *   node scripts/check-release-notes.js          校验当前版本
 *   node scripts/check-release-notes.js 2.0.26   校验指定版本
 *   node scripts/check-release-notes.js --all    校验目录下全部版本
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const NOTES_DIR = path.join(ROOT, '.github', 'release-notes');

/** 英文段里允许出现的汉字：译文里点名快捷键、产品界面文案时夹带的原词 */
const ALLOWED_CJK_IN_ENGLISH = /Alt|等待|检查更新/g;
/** 英文段汉字数量的容忍上限：超过就是整段没翻译 */
const MAX_CJK_IN_ENGLISH = 40;

function artifactNames(version) {
  return [
    `InterviewAssistant-${version}-win-x64.exe`,
    `InterviewAssistant-${version}-portable.exe`,
  ];
}

function checkNotes(version, text) {
  const problems = [];

  const zhIndex = text.indexOf('## 简体中文');
  const enIndex = text.indexOf('## English');
  if (zhIndex < 0) problems.push('缺少「## 简体中文」段');
  if (enIndex < 0) problems.push('缺少「## English」段');
  if (zhIndex >= 0 && enIndex >= 0 && enIndex < zhIndex) {
    problems.push('「## English」出现在「## 简体中文」之前，读者会先看到英文');
  }

  // 英文段必须真的是英文。只切到「Install & update」之前 —— 末尾的下载表是有意双语的
  // （`安装版 / Installer`、SmartScreen 提示），不该算进英文正文的汉字额度。
  if (enIndex >= 0) {
    const englishEnd = text.indexOf('### Install', enIndex);
    const english = text.slice(enIndex, englishEnd > enIndex ? englishEnd : undefined);
    const cjk = (english.replace(ALLOWED_CJK_IN_ENGLISH, '').match(/[\u4e00-\u9fa5]/g) || []).length;
    if (cjk > MAX_CJK_IN_ENGLISH) {
      problems.push(
        `英文段里还有 ${cjk} 个汉字（上限 ${MAX_CJK_IN_ENGLISH}），看起来是中文原文直接贴了两遍`
      );
    }
  }

  // 下载表必须用真实产物名
  const names = artifactNames(version);
  for (const name of names) {
    if (!text.includes(name)) problems.push(`下载表格里没有真实产物名 ${name}`);
  }
  const wrongName = /InterviewAssistant-(?:\d+\.\d+\.\d+|x\.y\.z)-(?:Windows|macOS|Setup|setup)/;
  if (wrongName.test(text)) {
    problems.push(`出现了不存在的安装包命名（匹配 ${wrongName.source}），产物名以 electron-builder.yml 为准`);
  }
  // 版本号写错的产物名（比如从上一版复制过来忘了改）
  const anyVersion = text.match(/InterviewAssistant-(\d+\.\d+\.\d+)-(?:win-x64|portable)\.exe/g) || [];
  for (const hit of anyVersion) {
    const inName = hit.slice('InterviewAssistant-'.length).split('-')[0];
    if (inName !== version) problems.push(`产物文件名写的是 ${inName}，当前版本是 ${version}`);
  }

  return problems;
}

function readNotes(version) {
  const file = path.join(NOTES_DIR, `v${version}.md`);
  if (!fs.existsSync(file)) return { file, text: null };
  return { file, text: fs.readFileSync(file, 'utf8') };
}

function main() {
  const args = process.argv.slice(2);
  const all = args.includes('--all');
  const explicit = args.find((arg) => /^\d+\.\d+\.\d+$/.test(arg));
  const current = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

  let versions;
  if (all) {
    if (!fs.existsSync(NOTES_DIR)) {
      console.error(`✗ 没有发布说明目录：${path.relative(ROOT, NOTES_DIR)}`);
      process.exit(1);
    }
    versions = fs
      .readdirSync(NOTES_DIR)
      .filter((name) => /^v\d+\.\d+\.\d+\.md$/.test(name))
      .map((name) => name.slice(1, -3))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (versions.length === 0) {
      console.error('✗ 发布说明目录是空的');
      process.exit(1);
    }
  } else {
    versions = [explicit ?? current];
  }

  let failed = false;
  for (const version of versions) {
    const { file, text } = readNotes(version);
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    if (text === null) {
      console.error(
        `✗ ${version}：缺少 ${rel}` + (version === current ? '（当前 package.json 版本必须有发布说明）' : '')
      );
      failed = true;
      continue;
    }
    const problems = checkNotes(version, text);
    if (problems.length > 0) {
      console.error(`✗ ${version}：${rel}`);
      for (const problem of problems) console.error(`    - ${problem}`);
      failed = true;
      continue;
    }
    console.log(`✓ ${version}：${rel}（双语齐全，产物名正确）`);
  }

  if (failed) process.exit(1);
}

main();
