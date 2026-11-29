#!/usr/bin/env node
/**
 * 一次性脚本：统一 4 个不符合 NNN_歌名_32和弦.md 规范的文件名
 * 用法：
 *   node src/fix-md-filenames.js <md目录路径>           # 仅预览
 *   node src/fix-md-filenames.js <md目录路径> --apply   # 执行重命名
 */
const fs = require('fs');
const path = require('path');

const targetDir = process.argv[2] || '.';
const apply = process.argv.includes('--apply');

const RENAME_MAP = [
  ['Amani_32和弦.md（修订版）.md', '055_Amani_32和弦.md'],
  ['小冤家_32和弦.md', '056_小冤家_32和弦.md'],
  ['当年情_32和弦.md（修订版）.md', '057_当年情_32和弦.md'],
  ['梁静茹《我喜欢》.md', '058_喜欢你_32和弦.md'],
];

if (!fs.existsSync(targetDir)) {
  console.error(`目录不存在: ${targetDir}`);
  process.exit(1);
}

console.log(apply ? '=== 执行模式 (--apply) ===' : '=== 预览模式 (加 --apply 执行) ===');

let changed = 0;
for (const [oldName, newName] of RENAME_MAP) {
  const oldPath = path.join(targetDir, oldName);
  const newPath = path.join(targetDir, newName);

  if (!fs.existsSync(oldPath)) {
    console.log(`[跳过] 未找到源文件: ${oldName}`);
    continue;
  }
  if (fs.existsSync(newPath)) {
    console.warn(`[冲突] 目标文件已存在，跳过: ${newName}`);
    continue;
  }

  console.log(`[重命名] ${oldName}  -->  ${newName}`);
  if (apply) {
    fs.renameSync(oldPath, newPath);
  }
  changed++;
}

console.log(`完成，共匹配 ${changed} 个文件。`);