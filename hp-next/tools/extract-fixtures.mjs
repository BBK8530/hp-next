/**
 * 从 hiprint-src 官方 demo 抽取模板为 fixture。
 * 官方 8 个模板覆盖了 text/longText/image/table/barcode/qrcode/hline/vline/rect/oval/html
 * 以及 formatter / rowsColumnsMerge 的用法，直接作为黄金样本基线。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.resolve(ROOT, '../hiprint-src/src/demo/templates/template-files');
const OUT = path.resolve(ROOT, 'fixtures/templates');
const TMP = path.resolve(ROOT, '.tmp-esm');

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  await fs.mkdir(TMP, { recursive: true });
  // 官方文件是 ESM，但所在目录是 CJS 包；拷到带 type:module 的临时目录再 import
  await fs.writeFile(path.join(TMP, 'package.json'), '{"type":"module"}');

  const files = (await fs.readdir(SRC)).filter((f) => f.endsWith('.js')).sort();
  const index = [];

  // template7 用 lodash 的随机数造数据；黄金样本必须可复现，这里换成定种随机
  const lodash = (await import('lodash')).default;
  lodash.random = seededRandom(42);

  for (const file of files) {
    await fs.copyFile(path.join(SRC, file), path.join(TMP, file));
    const mod = await import(pathToFileURL(path.join(TMP, file)).href);
    const t = mod.default ?? mod;
    const fixture = {
      id: file.replace(/\.js$/, ''),
      name: t.name ?? file,
      desc: t.desc ?? '',
      extendCss: t.extendCss ?? '',
      json: t.json,
      printData: t.printData ?? {},
    };
    if (!fixture.json?.panels) {
      console.warn(`[skip] ${file}: 没有 panels`);
      continue;
    }
    await fs.writeFile(
      path.join(OUT, `${fixture.id}.json`),
      JSON.stringify(fixture, null, 2),
      'utf8',
    );
    index.push({
      id: fixture.id,
      name: fixture.name,
      panels: fixture.json.panels.length,
      elements: fixture.json.panels.reduce((n, p) => n + (p.printElements?.length ?? 0), 0),
      types: countTypes(fixture.json),
      codeOptions: countCodeOptions(fixture.json),
    });
    console.log(
      `[ok] ${fixture.id.padEnd(10)} panels=${index.at(-1).panels} elements=${index.at(-1).elements} types=${index.at(-1).types.join(',')}`,
    );
  }

  await fs.writeFile(
    path.join(OUT, '_index.json'),
    JSON.stringify(index, null, 2),
    'utf8',
  );
  await fs.rm(TMP, { recursive: true, force: true });

  const totals = index.reduce((acc, i) => {
    acc.elements += i.elements;
    for (const [k, v] of Object.entries(i.codeOptions)) acc.code[k] = (acc.code[k] ?? 0) + v;
    return acc;
  }, { elements: 0, code: {} });
  console.log('\n=== 汇总 ===');
  console.log('模板数', index.length, '元素总数', totals.elements);
  console.log('代码型属性使用次数', totals.code);
}

/** 定种随机：保证黄金样本每次生成的数据完全一致 */
function seededRandom(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return (min = 0, max = 1) => {
    if (max === undefined) { max = min; min = 0; }
    if (Number.isInteger(min) && Number.isInteger(max)) {
      return Math.floor(next() * (max - min + 1)) + min;
    }
    return next() * (max - min) + min;
  };
}

function countTypes(json) {
  const set = new Set();
  for (const p of json.panels) {
    for (const el of p.printElements ?? []) {
      set.add(el.printElementType?.type ?? el.type ?? '?');
    }
  }
  return [...set];
}

/** 统计 13 个代码型 option key 的实际使用次数 —— 直接决定 M1.5 的工作量 */
const CODE_KEYS = [
  'formatter', 'styler', 'footerFormatter', 'groupFormatter', 'groupFooterFormatter',
  'groupFieldsFormatter', 'rowStyler', 'rowsColumnsMerge',
  'formatter2', 'styler2', 'stylerHeader', 'renderFormatter', 'tableSummaryFormatter',
  'paperNumberFormat',
];

function countCodeOptions(json) {
  const out = {};
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    for (const [k, v] of Object.entries(node)) {
      if (CODE_KEYS.includes(k) && typeof v === 'string' && v.trim()) {
        out[k] = (out[k] ?? 0) + 1;
      } else {
        walk(v);
      }
    }
  };
  walk(json);
  return out;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
