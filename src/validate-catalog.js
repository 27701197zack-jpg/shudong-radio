#!/usr/bin/env node
/**
 * 校验 src/catalog.json（如存在 src/bubble_overrides.json 也会一并做防剧透检查）
 * 用法：node src/validate-catalog.js
 */
const fs = require('fs');
const path = require('path');

const CATALOG_PATH = path.join(__dirname, 'catalog.json');
const BUBBLES_PATH = path.join(__dirname, 'bubble_overrides.json');

const VALID_SLOTS = new Set(['day', 'evening', 'night', 'late']);
const VALID_AMBIENCE = new Set(['tape', 'rain', 'fan']);

const errors = [];
const warnings = [];

if (!fs.existsSync(CATALOG_PATH)) {
  console.error(`找不到 ${CATALOG_PATH}`);
  process.exit(1);
}

const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
const bubbles = fs.existsSync(BUBBLES_PATH)
  ? JSON.parse(fs.readFileSync(BUBBLES_PATH, 'utf8'))
  : null;

if (!Array.isArray(catalog) || catalog.length === 0) {
  console.error('catalog.json 必须是非空数组');
  process.exit(1);
}

function extractArtistTokens(artist) {
  return artist
    .replace(/（.*?）|\(.*?\)/g, '')
    .split(/[,，/、&]+/)
    .map(s => s.trim())
    .filter(s => s.length >= 2);
}

function checkSpoiler(text, song, fieldName) {
  if (!text) return;
  const lower = text.toLowerCase();
  if (lower.includes(song.title.toLowerCase())) {
    errors.push(`[#${song.no}] ${fieldName} 剧透了歌名「${song.title}」: ${text}`);
  }
  for (const token of extractArtistTokens(song.artist)) {
    if (lower.includes(token.toLowerCase())) {
      errors.push(`[#${song.no}] ${fieldName} 剧透了艺人「${token}」: ${text}`);
    }
  }
}

const seenNo = new Set();
const quadrants = {
  '低能量+偏酸楚 (深夜/遗憾)': 0,
  '低能量+偏温暖 (松弛/治愈)': 0,
  '高能量+偏激昂 (提气/合唱)': 0,
  '高能量+偏宣泄 (烦躁/释放)': 0,
};

catalog.forEach((song, idx) => {
  const expectedNo = String(idx + 1).padStart(3, '0');

  if (!/^\d{3}$/.test(song.no)) {
    errors.push(`[索引 ${idx}] no 格式非法: ${song.no}`);
  } else if (seenNo.has(song.no)) {
    errors.push(`[#${song.no}] no 重复`);
  } else if (song.no !== expectedNo) {
    warnings.push(`[#${song.no}] 顺序号与位置不连续（期望 ${expectedNo}）`);
  }
  seenNo.add(song.no);

  if (!song.title || !song.artist) {
    errors.push(`[#${song.no}] 缺少 title 或 artist`);
  }
  if (typeof song.year !== 'number' || song.year < 1970 || song.year > 2030) {
    errors.push(`[#${song.no}] year 非法: ${song.year}`);
  }
  if (!Array.isArray(song.dims) || song.dims.length === 0) {
    errors.push(`[#${song.no}] dims 必须是非空数组`);
  }

  if (typeof song.valence !== 'number' || song.valence < -1 || song.valence > 1) {
    errors.push(`[#${song.no}] valence 必须在 [-1, 1] 之间: ${song.valence}`);
  }
  if (typeof song.energy !== 'number' || song.energy < 0 || song.energy > 1) {
    errors.push(`[#${song.no}] energy 必须在 [0, 1] 之间: ${song.energy}`);
  }
  if (!Array.isArray(song.slots) || song.slots.length === 0 || !song.slots.every(s => VALID_SLOTS.has(s))) {
    errors.push(`[#${song.no}] slots 包含非法时段: ${JSON.stringify(song.slots)}`);
  }
  if (!VALID_AMBIENCE.has(song.ambience)) {
    errors.push(`[#${song.no}] ambience 非法: ${song.ambience}`);
  }

  if (typeof song.sender !== 'string' || song.sender.length < 6 || song.sender.length > 20) {
    errors.push(`[#${song.no}] sender 长度建议 6~20 字（当前 ${song.sender?.length || 0}）`);
  }
  checkSpoiler(song.sender, song, 'sender');

  if (bubbles && bubbles[song.no]) {
    checkSpoiler(bubbles[song.no], song, 'bubble');
  }

  if (song.energy < 0.5 && song.valence < 0) quadrants['低能量+偏酸楚 (深夜/遗憾)']++;
  else if (song.energy < 0.5 && song.valence >= 0) quadrants['低能量+偏温暖 (松弛/治愈)']++;
  else if (song.energy >= 0.5 && song.valence >= 0) quadrants['高能量+偏激昂 (提气/合唱)']++;
  else quadrants['高能量+偏宣泄 (烦躁/释放)']++;
});

console.log(`=== FM 19.82 曲库校验报告（共 ${catalog.length} 首）===`);
for (const [name, count] of Object.entries(quadrants)) {
  const pct = ((count / catalog.length) * 100).toFixed(1);
  const bar = '█'.repeat(Math.round((count / catalog.length) * 20));
  console.log(`  ${name.padEnd(20)} ${String(count).padStart(2)} 首 (${pct.padStart(5)}%) ${bar}`);
  if (count / catalog.length > 0.45) {
    warnings.push(`象限失衡：「${name}」占比 ${pct}% > 45%，后续补歌建议避开此象限`);
  }
}

if (warnings.length) {
  console.log('\n[警告]');
  warnings.forEach(w => console.warn('  ⚠ ' + w));
}

if (errors.length) {
  console.error('\n[失败]');
  errors.forEach(e => console.error('  ✖ ' + e));
  process.exit(1);
}

console.log('\n✅ 全部校验通过，零错误。');