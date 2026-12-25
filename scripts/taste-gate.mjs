#!/usr/bin/env node
// Offline editorial checks, file integrity and transfer budgets. Browser timing lives in benchmark-preview.py.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const pub = join(root, 'public');

const failures = [];
const metrics = {};

function fail(id, msg) {
  failures.push(`[${id}] ${msg}`);
}

const htmlPath = join(pub, 'index.html');
const cssPath = join(pub, 'styles.css');
const jsPath = join(pub, 'app.js');
const dataPath = join(pub, 'data', 'chapters.json');
const reportPath = join(pub, 'data', 'qianyu.json');

const modules = readdirSync(pub).filter(name => name.endsWith('.js') && name !== 'app.js');
const art = [
  'brand/seal-64.png', 'brand/seal-96.webp', 'brand/portraits.webp', 'brand/atlas-title.ttf', 'brand/guide-brush.ttf', 'brand/OFL.txt',
  'media/overture-shanshui-960.webp', 'media/overture-shanshui-1536.webp',
];
for (const p of [htmlPath, cssPath, jsPath, dataPath, reportPath, join(pub, 'online-map.js'),
  ...modules.map(name => join(pub, name)), ...art.map(name => join(pub, 'assets', name))]) {
  if (!existsSync(p)) {
    console.error(`GATE: SETUP (缺少构建文件: ${p})`);
    process.exit(1);
  }
}

const html = readFileSync(htmlPath, 'utf8');
const css = readFileSync(cssPath, 'utf8');
const js = readFileSync(jsPath, 'utf8');
const dataRaw = readFileSync(dataPath, 'utf8');
const data = JSON.parse(dataRaw);
const reportsRaw = readFileSync(reportPath, 'utf8');
const reports = JSON.parse(reportsRaw);
const expected = data.chapters.flatMap(c => c.events.filter(e => e.spatialInsight.qianyuEnriched).map(e => e.id));
if (expected.length !== Object.keys(reports).length || expected.some(id => !reports[id])) {
  fail('qianyu-data', '章节与千舆报告不匹配，请重新构建');
}
const optional = modules.map(name => [name, readFileSync(join(pub, name), 'utf8')]);

// 1. Zero-Emoji Gate
const emojiRegex = /\p{Extended_Pictographic}/gu;
for (const [name, content] of [
  ['index.html', html],
  ['styles.css', css],
  ['app.js', js],
  ...optional,
  ['chapters.json', dataRaw],
  ['qianyu.json', reportsRaw],
]) {
  const hits = content.match(emojiRegex);
  if (hits && hits.length > 0) {
    fail('no-emoji-slop', `${name} 检测到 ${hits.length} 处 Emoji (${[...new Set(hits)].slice(0, 6).join(' ')})`);
  }
}

// 2. Copy-Tells & Punctuation Slop Gate
const bannedPhrases = [
  '【地理老师敲黑板】',
  '秒懂',
  '王炸',
  '一秒通透',
  '千年误区',
  '太棒了',
  '赋能',
  '抓手',
  '闭环生态',
  'lorem ipsum',
  '{{',
];
for (const phrase of bannedPhrases) {
  if (html.includes(phrase) || dataRaw.includes(phrase) || js.includes(phrase) || optional.some(([, code]) => code.includes(phrase))) {
    fail('copy-slop-phrase', `检测到 AI 模板套话或残余词: "${phrase}"`);
  }
}

// Exclamation marks banned in editorial copy
for (const ch of data.chapters || []) {
  for (const ev of ch.events || []) {
    for (const field of ['title', 'geoThesis', 'historicalRecord']) {
      if (/[!！]/.test(ev[field] || '')) {
        fail('copy-exclaim', `节点 ${ev.id}.${field} 含有感叹号（违背博物志平实语调）`);
      }
    }
  }
}

// 3. Typography Floor Gate (Nothing under 13px)
const fontSizeMatches = [...css.matchAll(/font(?:-size)?:\s*(?:[a-z0-9 ]*?\s)?(\d+(?:\.\d+)?)px/gi)];
for (const m of fontSizeMatches) {
  const px = Number(m[1]);
  if (px < 13) {
    fail('type-floor-13px', `styles.css 存在小于 13px 的字号声明: ${m[0]}`);
  }
}

// 4. Spatial Cinema Controls & Palette Gate (Zero native ugly <select>, zero pure #000, zero violet)
if (/<select\b/i.test(html)) {
  fail('no-native-select', 'index.html 包含原生 <select> 下拉框（须使用定制星轨分段拨片）');
}
if (/#000(?:000)?\b/i.test(css)) {
  fail('no-pure-black', 'styles.css 使用了死黑 #000');
}
if (/#(?:7c3aed|8b5cf6|6366f1|a855f7|9333ea)\b/i.test(css)) {
  fail('no-violet', 'styles.css 包含 AI 常见蓝紫渐变色系');
}

// 5. Payload & Performance Limit Gate (Brotli / Gzip transfer budget aligned with tasteskill perf.md)
const kb = (bytes) => Number((bytes / 1024).toFixed(1));
const brSize = (str, quality = 11) =>
  brotliCompressSync(Buffer.from(str, 'utf8'), {
    params: { [zlibConstants.BROTLI_PARAM_QUALITY]: quality },
  }).length;

metrics.htmlRawKiB = kb(Buffer.byteLength(html));
metrics.htmlBrotliKiB = kb(brSize(html));
metrics.cssBrotliKiB = kb(brSize(css));
metrics.jsBrotliKiB = kb(brSize(js));
metrics.dataJsonRawKiB = kb(Buffer.byteLength(dataRaw));
metrics.dataJsonBrotliKiB = kb(brSize(dataRaw));
metrics.chapterReportsBrKiB = kb(brSize(reportsRaw));
const initialText = [html, css, js, dataRaw, ...optional
  .filter(([name]) => name === 'amap-runtime-config.js' || js.includes("from './" + name + "'"))
  .map(([, code]) => code)];
const brBytes = initialText.reduce((sum, file) => sum + brSize(file), 0);
metrics.firstLoadTextTransferBrKiB = kb(brBytes);
metrics.previewTextBr6KiB = kb(initialText.reduce((sum, file) => sum + brSize(file, 6), 0));
metrics.optionalJsBrKiB = kb(optional.filter(([, code]) => !initialText.includes(code)).reduce((sum, [, code]) => sum + brSize(code), 0));
metrics.firstLoadTextTransferGzipKiB = kb(initialText.reduce((sum, file) => sum + gzipSync(file).length, 0));

if (Buffer.byteLength(html) > 20 * 1024) {
  fail('perf-html-weight', `index.html 原始体积 ${metrics.htmlRawKiB} KiB 超过 20 KiB 预算`);
}
const FIRST_LOAD_BR_BUDGET_KIB = 35;
if (brBytes > FIRST_LOAD_BR_BUDGET_KIB * 1024) {
  fail('perf-br-transfer', `首屏全部代码+数据 Brotli 传输体积 ${metrics.firstLoadTextTransferBrKiB} KiB 超过 ${FIRST_LOAD_BR_BUDGET_KIB} KiB 预算`);
}
if (Buffer.byteLength(dataRaw) > 60 * 1024) {
  fail('perf-json-weight', `chapters.json 原始体积 ${metrics.dataJsonRawKiB} KiB 超过 60 KiB 预算`);
}
if (/data:image\//i.test(dataRaw)) {
  fail('no-base64-bloat', 'chapters.json 混入了内联 Base64 图像');
}

// Check media weights (< 250 KiB per image, tasteskill perf.md)
const mediaDir = join(pub, 'assets');
if (existsSync(mediaDir)) {
  const mediaFiles = ['media', 'brand'].flatMap(dir =>
    readdirSync(join(mediaDir, dir)).filter(name => !name.endsWith('.txt')).map(name => join(dir, name)));
  let totalMediaBytes = 0;
  let maxSingleKiB = 0;
  for (const f of mediaFiles) {
    const size = statSync(join(mediaDir, f)).size;
    totalMediaBytes += size;
    const fKiB = kb(size);
    if (fKiB > maxSingleKiB) maxSingleKiB = fKiB;
    if (size > 250 * 1024) {
      fail('perf-image-250k', `图片 ${f} 体积 ${fKiB} KiB 超过 tasteskill 250 KiB 上限`);
    }
  }
  metrics.mediaCount = mediaFiles.length;
  metrics.mediaTotalKiB = kb(totalMediaBytes);
  metrics.largestImageKiB = maxSingleKiB;
}

// 6. Asset & Vector QR Integrity Gate
for (const ch of data.chapters || []) {
  const qrRel = ch.personalStudyMap?.qrCodeImageUrl;
  if (!qrRel || !qrRel.endsWith('.svg')) {
    fail('qr-vector-svg', `篇章 ${ch.id} 缺少纯矢量 .svg 研学二维码`);
  } else {
    const qrAbs = resolve(pub, qrRel);
    if (!existsSync(qrAbs)) {
      fail('qr-missing-file', `二维码文件不存在: ${qrRel}`);
    } else if (statSync(qrAbs).size > 5 * 1024) {
      fail('qr-weight', qrRel + ' 超过 5 KiB');
    }
  }
  for (const ev of ch.events || []) {
    if (!ev.mediaUrl) {
      fail('media-missing-url', ev.id + ' 缺少本地插画');
    } else {
      const mAbs = resolve(pub, ev.mediaUrl);
      if (!existsSync(mAbs)) {
        fail('media-missing-file', `节点 ${ev.id} 引用了不存在的图像: ${ev.mediaUrl}`);
      }
    }
  }
}

console.log('=== TASTE & PERFORMANCE LIMIT AUDIT ===');
console.log(JSON.stringify(metrics, null, 2));

if (failures.length > 0) {
  console.error('\nFAILURES:');
  for (const f of failures) console.error(' -', f);
  console.error('\nGATE: FAIL');
  process.exit(1);
}

console.log('GATE: PASS');
