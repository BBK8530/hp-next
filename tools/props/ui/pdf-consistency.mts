/**
 * 预览 HTML / 光栅 PDF / 矢量 PDF 三方画面核对。
 *
 * 同一份模板和数据生成三份画面：
 *   - 预览 HTML：Chrome 渲染 .hp-page 逐页截图
 *   - 光栅 PDF / 矢量 PDF：Chrome 内置 PDF 阅读器逐页显示，按页面边界精确裁出同尺寸画面
 * 先保证页数、尺寸、裁切位置完全一样，再为每一页输出三张 diff 图（HTML↔光栅、HTML↔矢量、光栅↔矢量），供肉眼判断。
 * 不做差异数量统计：文字边缘、字形等绘制差别留到后面单独看。
 *
 * 用法（先启动 npm run dev -- --host 127.0.0.1 --port 5188）：
 *   npx vite-node tools/props/ui/pdf-consistency.mts
 *   npx vite-node tools/props/ui/pdf-consistency.mts --only=text,table,image
 *   npx vite-node tools/props/ui/pdf-consistency.mts --fixtures=biz-delivery-note,deco-demo
 *
 * 输出：.tmp/pdf-consistency/<case>/ 与 .tmp/pdf-consistency/index.html、report.json
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { findChrome } from '../../chrome-path.mjs';
import { SCENES, templateOf } from './_scenes.mts';
import { fitCanvas, shootPdfPages, writeDiffPng } from './_pdf-view.mts';
import type { Shot } from './_pdf-view.mts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const BASE = process.env.PDF_CONSISTENCY_BASE ?? 'http://127.0.0.1:5188';
const CHROME = findChrome();
const OUT = path.join(ROOT, '.tmp/pdf-consistency');

const argv = process.argv.slice(2);
const arg = (name: string, def: string) =>
  argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? def;
const ONLY = arg('only', '') ? arg('only', '').split(',').map((s) => s.trim()) : null;
const FIXTURES = arg('fixtures', '') ? arg('fixtures', '').split(',').map((s) => s.trim()) : [];

interface Case {
  id: string;
  label: string;
  fixture: { json: any; printData: any };
}

const cases: Case[] = [];
const keys = ONLY ?? Object.keys(SCENES);
for (const key of keys) {
  const sc = (SCENES as Record<string, any>)[key];
  if (!sc) {
    console.warn(`未知场景 ${key}，跳过`);
    continue;
  }
  cases.push({ id: `scene-${key}`, label: `元素 · ${key}`, fixture: templateOf(sc, sc.options, key, sc.typeOptions, sc.paperFooter ?? 840) });
}
for (const fx of FIXTURES) {
  const raw = JSON.parse(await fs.readFile(path.join(ROOT, 'fixtures/templates', `${fx}.json`), 'utf8'));
  cases.push({ id: `fixture-${fx}`, label: `模板 · ${fx}`, fixture: { json: raw.json ?? raw, printData: raw.printData ?? {} } });
}

await fs.mkdir(OUT, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none', '--force-device-scale-factor=1'],
});

interface PageFiles {
  html: string;
  raster: string;
  vector: string;
  diffHtmlRaster: string;
  diffHtmlVector: string;
  diffRasterVector: string;
}

interface TripleResult {
  id: string;
  label: string;
  pages: number;
  size?: string;
  cropOffset?: string;
  viewerRect?: string;
  error?: string;
  pageFiles?: PageFiles[];
}

const records: TripleResult[] = [];

for (const c of cases) {
  const dir = path.join(OUT, c.id);
  await fs.mkdir(dir, { recursive: true });
  const rec: TripleResult = { id: c.id, label: c.label, pages: 0 };
  records.push(rec);
  console.log(`\n=== ${c.label} (${c.id}) ===`);
  try {
    const page = await browser.newPage();
    await page.goto(`${BASE}/tools/_perf.html`, { waitUntil: 'domcontentloaded' });
    let rasterBytes = Buffer.alloc(0);
    let vectorBytes = Buffer.alloc(0);
    await page.exposeFunction('__consistencyChunk', (kind: string, b64: string) => {
      const buf = Buffer.from(b64, 'base64');
      if (kind === 'raster') rasterBytes = Buffer.concat([rasterBytes, buf]);
      else vectorBytes = Buffer.concat([vectorBytes, buf]);
    });
    const gen = await page.evaluate(async (fixture) => {
      // vite-node 会改写源码里的动态 import，这里让浏览器自己解析模块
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
          const { done, value } = await reader.read();
          if (done) break;
          const u8 = new Uint8Array(value);
          let bin = '';
          for (let i = 0; i < u8.length; i += 32768) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 32768));
          await (window as any).__consistencyChunk(kind, btoa(bin));
        }
      };
      const r = await renderPdf(res.html, size, { css: res.css });
      await save('raster', r.blob);
      const v = await renderVectorPdf(res.html, size, { css: res.css });
      await save('vector', v.blob);
      return { html: res.html, css: res.css, pages: res.pages.length, size, rasterPages: r.pages, vectorPages: v.pages };
    }, c.fixture);

    if (gen.pages !== gen.rasterPages || gen.pages !== gen.vectorPages) {
      throw new Error(`页数不同：HTML ${gen.pages} / 光栅 ${gen.rasterPages} / 矢量 ${gen.vectorPages}`);
    }
    const rasterPdf = path.join(dir, 'raster.pdf');
    const vectorPdf = path.join(dir, 'vector.pdf');
    await fs.writeFile(rasterPdf, rasterBytes);
    await fs.writeFile(vectorPdf, vectorBytes);
    rec.pages = gen.pages;

    // 三方共用的目标像素尺寸：PDF 页面按 96dpi 换算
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

    const raster = await shootPdfPages(browser, rasterPdf, gen.rasterPages, gen.size.widthPt, gen.size.heightPt, W, H, {
      htmlFirst: htmlShots[0]?.png,
    });
    const vector = await shootPdfPages(browser, vectorPdf, gen.vectorPages, gen.size.widthPt, gen.size.heightPt, W, H, {
      fixedOffset: raster.offset,
    });
    rec.cropOffset = `(${raster.offset.dx},${raster.offset.dy})`;
    rec.viewerRect = `阅读器页面 ${raster.rect}`;
    if (htmlShots.length !== raster.shots.length || htmlShots.length !== vector.shots.length) {
      throw new Error(`画面页数不同：HTML ${htmlShots.length} / 光栅 ${raster.shots.length} / 矢量 ${vector.shots.length}`);
    }
    const pageFiles: PageFiles[] = [];
    for (let i = 0; i < htmlShots.length; i++) {
      const n = i + 1;
      const htmlPng = htmlShots[i]!.png;
      const rasterPng = raster.shots[i]!.png;
      const vectorPng = vector.shots[i]!.png;
      const f: PageFiles = {
        html: `${n}/html.png`,
        raster: `${n}/raster.png`,
        vector: `${n}/vector.png`,
        diffHtmlRaster: `${n}/diff-html-raster.png`,
        diffHtmlVector: `${n}/diff-html-vector.png`,
        diffRasterVector: `${n}/diff-raster-vector.png`,
      };
      const pdir = path.join(dir, String(n));
      await fs.mkdir(pdir, { recursive: true });
      await fs.writeFile(path.join(dir, f.html), htmlPng);
      await fs.writeFile(path.join(dir, f.raster), rasterPng);
      await fs.writeFile(path.join(dir, f.vector), vectorPng);
      await writeDiffPng(htmlPng, rasterPng, path.join(dir, f.diffHtmlRaster), W, H);
      await writeDiffPng(htmlPng, vectorPng, path.join(dir, f.diffHtmlVector), W, H);
      await writeDiffPng(rasterPng, vectorPng, path.join(dir, f.diffRasterVector), W, H);
      pageFiles.push(f);
    }
    rec.pageFiles = pageFiles;
    console.log(`页数 ${rec.pages} · 三方尺寸 ${rec.size} · 裁切偏移 ${rec.cropOffset} · ${rec.viewerRect}`);
  } catch (e) {
    rec.error = String((e as any)?.message ?? e);
    console.log(`出错：${rec.error}`);
  }
}

await browser.close();

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (ch) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!),
);

const sections = records.map((r) => {
  const head = `<h2>${esc(r.label)} <small>${esc(r.id)}</small></h2>
  <p class="meta">页数 ${r.pages || '—'} · 三方尺寸 ${esc(r.size ?? '—')} · 裁切偏移 ${esc(r.cropOffset ?? '—')} · ${esc(r.viewerRect ?? '')}${r.error ? ` · <b class="err">${esc(r.error)}</b>` : ''}</p>`;
  if (!r.pageFiles?.length) return `<section>${head}</section>`;
  const pages = r.pageFiles.map((f, i) => `<div class="page">
    <h3>第 ${i + 1} 页</h3>
    <div class="diffs">
      <figure><figcaption>HTML ↔ 光栅</figcaption><a href="${r.id}/${f.diffHtmlRaster}" target="_blank"><img src="${r.id}/${f.diffHtmlRaster}" loading="lazy"></a></figure>
      <figure><figcaption>HTML ↔ 矢量</figcaption><a href="${r.id}/${f.diffHtmlVector}" target="_blank"><img src="${r.id}/${f.diffHtmlVector}" loading="lazy"></a></figure>
      <figure><figcaption>光栅 ↔ 矢量</figcaption><a href="${r.id}/${f.diffRasterVector}" target="_blank"><img src="${r.id}/${f.diffRasterVector}" loading="lazy"></a></figure>
    </div>
    <div class="origin">
      <a href="${r.id}/${f.html}" target="_blank">HTML 原图</a> ·
      <a href="${r.id}/${f.raster}" target="_blank">光栅原图</a> ·
      <a href="${r.id}/${f.vector}" target="_blank">矢量原图</a>
    </div>
  </div>`).join('\n');
  return `<section>${head}${pages}</section>`;
}).join('\n');

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>三方画面 diff</title>
<style>
body{font:13px/1.5 system-ui,sans-serif;color:#222;margin:24px;background:#fff}
h1{font-size:18px}h2{font-size:16px;margin:28px 0 4px;border-top:1px solid #ddd;padding-top:16px}h2 small{font-weight:400;color:#888;font-size:12px}
h3{font-size:13px;margin:12px 0 4px;color:#555}
.meta{color:#555;margin:0 0 8px}.err{color:#b3261e}
.diffs{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start}
figure{margin:0;flex:1 1 240px;max-width:340px}figcaption{font-weight:600;margin-bottom:4px;color:#444}
img{width:100%;height:auto;border:1px solid #ccc;display:block;background:#fff}
.origin{margin-top:6px}a{color:#1a5fb4}
</style></head>
<body><h1>预览 HTML / 光栅 PDF / 矢量 PDF 三方 diff 图</h1>
<p>三方先对齐页数、页面尺寸和裁切位置；每页输出三张 diff 图，白色表示一致，红色表示有差别，供肉眼判断。</p>
${sections}
</body></html>`;
await fs.writeFile(path.join(OUT, 'index.html'), html);
await fs.writeFile(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), records }, null, 2));
console.log(`\n报告：.tmp/pdf-consistency/index.html`);
