/**
 * 按全元素 UI 测试的场景清单，生成「预览 HTML / 光栅 PDF / 矢量 PDF」三方可视化报告。
 *
 * 场景直接取自 .tmp/props-ui/<元素>/report.json 里每个属性变体记录的 fixture，
 * 与 UI 测试一一对应（13 个元素、每个元素的所有属性及其扰动值）。
 * 每个场景输出：HTML 原图、光栅原图、矢量原图、HTML↔光栅 diff、HTML↔矢量 diff。
 * 三方先对齐页数、页面尺寸和裁切起点，再出图；不统计差异数字，供肉眼判断。
 *
 * 用法（先启动 npm run dev -- --host 127.0.0.1 --port 5188，且先跑过 UI 测试）：
 *   npx vite-node tools/props/ui/pdf-ui.mts
 *   npx vite-node tools/props/ui/pdf-ui.mts --only=text,image
 *   npx vite-node tools/props/ui/pdf-ui.mts --keys=color,fit
 *   npx vite-node tools/props/ui/pdf-ui.mts --workers=3 --limit=20
 *   npx vite-node tools/props/ui/pdf-ui.mts --html-only
 *
 * 输出：.tmp/pdf-consistency-ui/index.html、<元素>/index.html、对应图片与 PDF
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import puppeteer from 'puppeteer-core';
import { findChrome } from '../../chrome-path.mjs';
import { fitCanvas, shootPdfPages, writeDiffPng } from './_pdf-view.mts';
import type { Offset, Shot } from './_pdf-view.mts';
import { VIEWER_CSS, VIEWER_HTML, VIEWER_JS, viewerDataScript } from './_pdf-viewer.mts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const BASE = process.env.PDF_CONSISTENCY_BASE ?? 'http://127.0.0.1:5188';
const CHROME = findChrome();
const UI_DIR = path.join(ROOT, '.tmp/props-ui');
const OUT = path.join(ROOT, '.tmp/pdf-consistency-ui');

const ELEMENTS = [
  { key: 'text', name: '文本' },
  { key: 'longText', name: '长文本' },
  { key: 'seal', name: '电子印章' },
  { key: 'table', name: '表格' },
  { key: 'barcode', name: '条形码' },
  { key: 'qrcode', name: '二维码' },
  { key: 'image', name: '图片' },
  { key: 'hline', name: '横线' },
  { key: 'vline', name: '竖线' },
  { key: 'rect', name: '矩形' },
  { key: 'oval', name: '椭圆' },
  { key: 'html', name: 'HTML' },
  { key: 'page-lines', name: '页面/页眉页脚线' },
];

const argv = process.argv.slice(2);
const arg = (name: string, def: string) =>
  argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? def;
const ONLY = arg('only', '') ? arg('only', '').split(',').map((s) => s.trim()) : null;
const KEYS = arg('keys', '') ? arg('keys', '').split(',').map((s) => s.trim()) : null;
/** 默认用本机 CPU 核心数的 75% 并发，可用 --workers= 覆盖 */
const WORKERS = Math.max(1, Number(arg('workers', String(Math.max(1, Math.floor(os.cpus().length * 0.75))))));
const LIMIT = arg('limit', '') ? Number(arg('limit', '')) : Infinity;
const WAIT_MS = Number(arg('wait', '600'));
/** 只重建报告页面，复用上一次生成的图片，方便改版式时快速预览 */
const HTML_ONLY = argv.includes('--html-only');

interface UiCase {
  id: string;
  element: string;
  elementName: string;
  key: string;
  label: string;
  tab: string;
  variant: string;
  why: string;
  status: string;
  fixture: { json: any; printData: any };
}

interface PageFiles {
  html: string;
  raster: string;
  vector: string;
  diffHtmlRaster: string;
  diffHtmlVector: string;
}

interface CaseRecord {
  id: string;
  element: string;
  elementName: string;
  key: string;
  label: string;
  tab: string;
  variant: string;
  why: string;
  status: string;
  pages: number;
  size?: string;
  cropOffset?: string;
  error?: string;
  pageFiles?: PageFiles[];
}

const cases: UiCase[] = [];
for (const el of ELEMENTS) {
  if (ONLY && !ONLY.includes(el.key)) continue;
  const p = path.join(UI_DIR, el.key, 'report.json');
  let data: any;
  try { data = JSON.parse(await fs.readFile(p, 'utf8')); } catch { continue; }
  const results: any[] = data.results ?? [];
  results.forEach((r, idx) => {
    if (!r.fixture) return;
    if (KEYS && !KEYS.includes(r.key)) return;
    cases.push({
      id: `${el.key}-${String(idx).padStart(3, '0')}`,
      element: el.key,
      elementName: el.name,
      key: r.key,
      label: r.label ?? r.key,
      tab: r.tab ?? '',
      variant: r.variant ?? '',
      why: r.why ?? '',
      status: r.status ?? '',
      fixture: r.fixture,
    });
  });
}

const selected = cases.slice(0, LIMIT);
console.log(`场景总数 ${cases.length}，本次运行 ${selected.length}，并发 ${WORKERS}`);
await fs.mkdir(OUT, { recursive: true });

let records: CaseRecord[] = [];
let started = Date.now();
if (!HTML_ONLY) {
records = selected.map((c) => ({
  id: c.id,
  element: c.element,
  elementName: c.elementName,
  key: c.key,
  label: c.label,
  tab: c.tab,
  variant: c.variant,
  why: c.why,
  status: c.status,
  pages: 0,
}));
const byId = new Map(records.map((r) => [r.id, r]));
const offsetCache = new Map<string, Offset>();
let done = 0;
started = Date.now();

async function renderOne(browser: any, c: UiCase, rec: CaseRecord) {
  const dir = path.join(OUT, c.element, c.id);
  await fs.mkdir(dir, { recursive: true });
  const page = await browser.newPage();
  await page.goto(`${BASE}/tools/_perf.html`, { waitUntil: 'domcontentloaded' });
  let rasterBytes = Buffer.alloc(0);
  let vectorBytes = Buffer.alloc(0);
  await page.exposeFunction('__uiConsistencyChunk', (kind: string, b64: string) => {
    const buf = Buffer.from(b64, 'base64');
    if (kind === 'raster') rasterBytes = Buffer.concat([rasterBytes, buf]);
    else vectorBytes = Buffer.concat([vectorBytes, buf]);
  });
  const gen = await page.evaluate(async (fixture) => {
    const imp = new Function('s', 'return import(s)') as (s: string) => Promise<any>;
    const { renderTemplate, renderPdf, renderVectorPdf } = await imp('/packages/render-html/src/index.ts');
    const { CanvasMeasurer, DomHtmlMeasurer, InlineRunner } = await imp('/packages/core/src/index.ts');
    await imp('/packages/elements/src/index.ts');
    const res = await renderTemplate(fixture.json, fixture.printData, {
      runner: new InlineRunner(), measurer: new CanvasMeasurer(),
      htmlMeasurer: new DomHtmlMeasurer(fixture.json?.extendCss), extendCss: fixture.json?.extendCss,
    });
    const size = { widthPt: res.pages[0].width, heightPt: res.pages[0].height };
    const save = async (kind: string, blob: Blob) => {
      const reader = blob.stream().getReader();
      for (;;) {
        const { done: d, value } = await reader.read();
        if (d) break;
        const u8 = new Uint8Array(value);
        let bin = '';
        for (let i = 0; i < u8.length; i += 32768) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 32768));
        await (window as any).__uiConsistencyChunk(kind, btoa(bin));
      }
    };
    const r = await renderPdf(res.html, size, { css: res.css });
    await save('raster', r.blob);
    const v = await renderVectorPdf(res.html, size, { css: res.css });
    await save('vector', v.blob);
    return { html: res.html, css: res.css, pages: res.pages.length, size, rasterPages: r.pages, vectorPages: v.pages };
  }, c.fixture);

  if (gen.pages !== gen.rasterPages || gen.pages !== gen.vectorPages) {
    await page.close();
    throw new Error(`页数不同：HTML ${gen.pages} / 光栅 ${gen.rasterPages} / 矢量 ${gen.vectorPages}`);
  }
  const rasterPdf = path.join(dir, 'raster.pdf');
  const vectorPdf = path.join(dir, 'vector.pdf');
  await fs.writeFile(rasterPdf, rasterBytes);
  await fs.writeFile(vectorPdf, vectorBytes);
  rec.pages = gen.pages;

  const W = Math.round((gen.size.widthPt * 96) / 72);
  const H = Math.round((gen.size.heightPt * 96) / 72);
  rec.size = `${W}×${H}`;

  // 预览 HTML 逐页截图
  const htmlShots: Shot[] = [];
  await page.evaluate(({ html, css }) => {
    document.body.innerHTML = `<style>${css}</style>${html}`;
  }, { html: gen.html, css: gen.css });
  await page.evaluate(() => document.fonts.ready);
  const handles = await page.$$('.hp-page');
  for (const h of handles) {
    const png = await h.screenshot({ type: 'png' });
    htmlShots.push({ png: await fitCanvas(png, W, H), width: W, height: H });
    await h.dispose();
  }
  await page.close();

  const cacheKey = `${W}x${H}`;
  let offset = offsetCache.get(cacheKey);
  const raster = await shootPdfPages(browser, rasterPdf, gen.rasterPages, gen.size.widthPt, gen.size.heightPt, W, H, {
    fixedOffset: offset,
    htmlFirst: offset ? undefined : htmlShots[0]?.png,
    waitMs: WAIT_MS,
  });
  if (!offset) { offset = raster.offset; offsetCache.set(cacheKey, offset); }
  rec.cropOffset = `(${offset.dx},${offset.dy})`;
  const vector = await shootPdfPages(browser, vectorPdf, gen.vectorPages, gen.size.widthPt, gen.size.heightPt, W, H, {
    fixedOffset: offset,
    waitMs: WAIT_MS,
  });
  if (htmlShots.length !== raster.shots.length || htmlShots.length !== vector.shots.length) {
    throw new Error(`画面页数不同：HTML ${htmlShots.length} / 光栅 ${raster.shots.length} / 矢量 ${vector.shots.length}`);
  }
  const pageFiles: PageFiles[] = [];
  for (let i = 0; i < htmlShots.length; i++) {
    const n = i + 1;
    const f: PageFiles = {
      html: `${n}/html.png`,
      raster: `${n}/raster.png`,
      vector: `${n}/vector.png`,
      diffHtmlRaster: `${n}/diff-html-raster.png`,
      diffHtmlVector: `${n}/diff-html-vector.png`,
    };
    const pdir = path.join(dir, String(n));
    await fs.mkdir(pdir, { recursive: true });
    await fs.writeFile(path.join(dir, f.html), htmlShots[i]!.png);
    await fs.writeFile(path.join(dir, f.raster), raster.shots[i]!.png);
    await fs.writeFile(path.join(dir, f.vector), vector.shots[i]!.png);
    await writeDiffPng(htmlShots[i]!.png, raster.shots[i]!.png, path.join(dir, f.diffHtmlRaster), W, H);
    await writeDiffPng(htmlShots[i]!.png, vector.shots[i]!.png, path.join(dir, f.diffHtmlVector), W, H);
    pageFiles.push(f);
  }
  rec.pageFiles = pageFiles;
}

const LAUNCH_ARGS = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none', '--force-device-scale-factor=1'];
const queue = [...selected];

async function worker(n: number) {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: LAUNCH_ARGS });
  try {
    while (true) {
      const c = queue.shift();
      if (!c) break;
      const rec = byId.get(c.id)!;
      try {
        await renderOne(browser, c, rec);
      } catch (e) {
        rec.error = String((e as any)?.message ?? e);
      }
      done++;
      if (done % 10 === 0 || done === selected.length) {
        const err = records.filter((r) => r.error).length;
        console.log(`[${done}/${selected.length}] ${((Date.now() - started) / 1000).toFixed(0)}s · 出错 ${err} · 最近 ${c.element}/${c.key} ${rec.error ?? 'OK'}`);
      }
    }
  } finally {
    await browser.close();
  }
}

// 先用首个场景单独校准裁切起点，之后所有场景共用这一组偏移，避免 1px 错位污染 diff 图
const first = queue.shift();
if (first) {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: LAUNCH_ARGS });
  try {
    await renderOne(browser, first, byId.get(first.id)!);
  } catch (e) {
    byId.get(first.id)!.error = String((e as any)?.message ?? e);
  } finally {
    await browser.close();
  }
  done++;
  console.log(`[校准 ${done}/${selected.length}] ${first.id} 裁切偏移 ${byId.get(first.id)!.cropOffset ?? '—'} · ${byId.get(first.id)!.error ?? 'OK'}`);
}
await Promise.all(Array.from({ length: WORKERS }, (_, i) => worker(i)));
} else {
  const old = JSON.parse(await fs.readFile(path.join(OUT, 'report.json'), 'utf8'));
  records = old.records;
  started = Date.now() - Number(old.elapsedMs || 0);
  console.log(`仅重建页面：${records.length} 组`);
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (ch) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!),
);

function renderCard(r: CaseRecord) {
  const head = `<div class="case-head"><b>${esc(r.label)}</b> <code>${esc(r.key)}</code>
    <span class="variant">${esc(r.variant)}</span>${r.why ? `<span class="why">${esc(r.why)}</span>` : ''}
    <span class="meta">${r.pages || '—'} 页 · ${esc(r.size ?? '—')} · 裁切 ${esc(r.cropOffset ?? '—')}</span>
    ${r.pageFiles?.length ? `<button class="pv-open" data-case="${esc(r.id)}" data-page="1">放大对比</button>` : ''}
    ${r.error ? `<span class="err">${esc(r.error)}</span>` : ''}</div>`;
  if (!r.pageFiles?.length) return `<div class="case">${head}</div>`;
  const pages = r.pageFiles.map((f, i) => `<div class="page">
    ${r.pageFiles!.length > 1 ? `<h4>第 ${i + 1} 页</h4>` : ''}
    <div class="row">
      <figure data-page="${i + 1}"><figcaption>HTML 原图</figcaption><a href="${r.id}/${f.html}" target="_blank"><img src="${r.id}/${f.html}" loading="lazy"></a></figure>
      <figure data-page="${i + 1}"><figcaption>光栅原图</figcaption><a href="${r.id}/${f.raster}" target="_blank"><img src="${r.id}/${f.raster}" loading="lazy"></a></figure>
      <figure data-page="${i + 1}"><figcaption>矢量原图</figcaption><a href="${r.id}/${f.vector}" target="_blank"><img src="${r.id}/${f.vector}" loading="lazy"></a></figure>
      <figure data-page="${i + 1}"><figcaption>HTML ↔ 光栅</figcaption><a href="${r.id}/${f.diffHtmlRaster}" target="_blank"><img src="${r.id}/${f.diffHtmlRaster}" loading="lazy"></a></figure>
      <figure data-page="${i + 1}"><figcaption>HTML ↔ 矢量</figcaption><a href="${r.id}/${f.diffHtmlVector}" target="_blank"><img src="${r.id}/${f.diffHtmlVector}" loading="lazy"></a></figure>
    </div></div>`).join('');
  return `<div class="case" id="${esc(r.id)}">${head}${pages}</div>`;
}

const CSS = `body{font:13px/1.5 system-ui,sans-serif;color:#222;margin:20px;background:#fff}
h1{font-size:19px}h2{font-size:16px;margin:26px 0 6px;border-top:1px solid #ddd;padding-top:14px}
h4{font-size:12px;color:#666;margin:8px 0 4px}.lead{color:#555;max-width:900px}
.toc{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0 20px}.toc a{padding:3px 9px;background:#f3f4f6;border-radius:6px;text-decoration:none;color:#1a5fb4}
.case{border:1px solid #e5e7eb;border-radius:8px;padding:10px 12px;margin:10px 0;background:#fafafa}
.case-head{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;margin-bottom:6px;font-size:12px}
.variant{color:#b45309}.why{color:#6b7280}.meta{color:#888;margin-left:auto}.err{color:#b3261e;font-weight:600}
code{background:#eef0f3;padding:1px 5px;border-radius:4px;font-size:11px}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-start}
figure{margin:0;flex:1 1 160px;min-width:140px}figcaption{font-weight:600;margin-bottom:3px;color:#444;font-size:12px}
img{width:100%;height:auto;border:1px solid #ccc;display:block;background:#fff}
a{color:#1a5fb4}.grp{margin:14px 0 4px;font-weight:600;color:#374151;font-size:13px}${VIEWER_CSS}`;

// 每个元素一份报告
for (const el of ELEMENTS) {
  const rs = records.filter((r) => r.element === el.key);
  if (!rs.length) continue;
  const byKey = new Map<string, CaseRecord[]>();
  for (const r of rs) {
    if (!byKey.has(r.key)) byKey.set(r.key, []);
    byKey.get(r.key)!.push(r);
  }
  const toc = [...byKey.keys()].map((k) => `<a href="#k-${esc(k)}">${esc(k)}</a>`).join('');
  const body = [...byKey.entries()].map(([k, list]) =>
    `<div class="grp" id="k-${esc(k)}">${esc(k)} · ${esc(list[0]!.label)}（${list.length} 组）</div>` + list.map(renderCard).join('\n'),
  ).join('\n');
  const err = rs.filter((r) => r.error).length;
  await fs.writeFile(path.join(OUT, el.key, 'index.html'), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(el.name)} · 三方可视化</title><style>${CSS}</style></head>
<body><p><a href="../index.html">← 返回总览</a></p>
<h1>${esc(el.name)}（${esc(el.key)}）· 全属性三方可视化</h1>
<p class="lead">场景与 UI 测试一致，共 ${rs.length} 组；每组五栏：HTML 原图、光栅原图、矢量原图、HTML↔光栅、HTML↔矢量。白色表示一致，红色表示有差别。出错 ${err} 组。</p>
<div class="toc">${toc}</div>${body}${VIEWER_HTML}${viewerDataScript(rs, '../')}${VIEWER_JS}</body></html>`);
}

// 总览
const overview = ELEMENTS.map((el) => {
  const rs = records.filter((r) => r.element === el.key);
  if (!rs.length) return '';
  const err = rs.filter((r) => r.error).length;
  return `<tr><td><a href="${esc(el.key)}/index.html">${esc(el.name)} <small>${esc(el.key)}</small></a></td>
<td>${rs.length}</td><td>${new Set(rs.map((r) => r.key)).size}</td><td class="${err ? 'bad' : ''}">${err}</td>
<td>${esc(rs[0]!.size ?? '—')}</td></tr>`;
}).filter(Boolean).join('');
const errTotal = records.filter((r) => r.error).length;
await fs.writeFile(path.join(OUT, 'index.html'), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>全元素全属性 · 三方可视化</title><style>
${CSS}table{border-collapse:collapse;width:100%;max-width:900px}th,td{padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:left}
th{color:#555;font-size:12px}td.bad{color:#b3261e;font-weight:600}small{color:#888}
</style></head><body>
<h1>全元素 · 全属性 三方可视化</h1>
<p class="lead">场景直接取自全元素 UI 测试（.tmp/props-ui）的每个属性变体。每个场景按同一页数、同一页面尺寸、同一起点输出 HTML 原图、光栅原图、矢量原图，以及两种 PDF 与 HTML 原图的 diff 图，供肉眼判断。共 ${records.length} 组，出错 ${errTotal} 组，耗时 ${((Date.now() - started) / 1000).toFixed(0)}s。</p>
<table><thead><tr><th>元素</th><th>场景数</th><th>属性数</th><th>出错</th><th>页面尺寸</th></tr></thead><tbody>${overview}</tbody></table>
${VIEWER_HTML}${viewerDataScript(records, '')}${VIEWER_JS}</body></html>`);
if (!HTML_ONLY) {
  await fs.writeFile(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), count: records.length, elapsedMs: Date.now() - started, records }, null, 2));
}
console.log(`\n完成 ${records.length} 组，出错 ${errTotal}，耗时 ${((Date.now() - started) / 1000).toFixed(0)}s`);
console.log(`报告：.tmp/pdf-consistency-ui/index.html`);
