/**
 * 浏览器缩放回归：设计态/预览渲染 + 打印输出一致性。
 *
 * 场景：用户用浏览器 Ctrl +/- 缩放后，画布里的 pt 坐标、元素几何、预览布局、
 * 浏览器打印 PDF 与矢量 PDF 都不应跟着变形。本脚本用 CDP 的 deviceScaleFactor +
 * viewport 反向缩放来模拟浏览器缩放，在多个缩放档位下比对同源结果。
 *
 * 用法：
 *   npm run zoom:check
 *   ZOOM_FIXTURE=template4 npm run zoom:check
 *   ZOOM_LEVELS=0.8,1,1.5,2 npm run zoom:check
 *
 * 输出目录：.tmp/zoom-check/<fixture>/（截图、打印 PDF、矢量 PDF、report.json）
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import puppeteer from 'puppeteer-core';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = process.env.ZOOM_BASE ?? 'http://127.0.0.1:5178';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FIXTURE = process.env.ZOOM_FIXTURE ?? 'biz-delivery-note';
const LEVELS = (process.env.ZOOM_LEVELS ?? '0.75,1,1.25,1.5,2').split(',').map(Number).filter((z) => z > 0);
const INNER_ZOOMS = (process.env.ZOOM_INNER ?? '0.8,1,1.3').split(',').map(Number).filter((z) => z > 0);
const PHYSICAL_W = Number(process.env.ZOOM_PHYSICAL_W ?? 1280);
const PHYSICAL_H = Number(process.env.ZOOM_PHYSICAL_H ?? 800);
const OUT = path.resolve(ROOT, process.env.ZOOM_OUT ?? `.tmp/zoom-check/${FIXTURE}`);
const TAG = (z) => String(z).replace('.', 'p');
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
/** Chrome 每次打印都会写CreationDate/ModDate/ID，比对前先剥掉这些时间戳元数据。 */
const pdfContentHash = (buf) => sha(Buffer.from(
  buf.toString('latin1')
    .replace(/\/(CreationDate|ModDate)\s*\([^)]*\)/g, '')
    .replace(/\/ID\s*\[[^\]]*\]/g, ''),
  'latin1',
));
const round = (n, d = 3) => Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : n;

if (!LEVELS.includes(1)) throw new Error('ZOOM_LEVELS 必须包含 1 作为基准档位');
if (!INNER_ZOOMS.includes(1)) throw new Error('ZOOM_INNER 必须包含 1 作为基准档位');

await fs.mkdir(OUT, { recursive: true });

const fixtureRes = await fetch(`${BASE}/fixtures/templates/${FIXTURE}.json`);
if (!fixtureRes.ok) throw new Error(`读取 fixture 失败：${fixtureRes.status} ${FIXTURE}`);
const fx = await fixtureRes.json();
const panel = fx.json?.panels?.[0];
if (!panel) throw new Error('fixture 没有 panels[0]');

/** PDF 页尺寸与文字位置摘要，用于跨缩放档位比对 */
async function pdfInfo(bytes) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  const pages = [];
  const texts = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    pages.push({ width: round(vp.width, 2), height: round(vp.height, 2) });
    const tc = await page.getTextContent();
    texts.push(tc.items
      .filter((it) => typeof it.str === 'string' && it.str.trim())
      .map((it) => ({ s: it.str.trim(), x: round(it.transform[4], 2), y: round(it.transform[5], 2) })));
  }
  return { numPages: doc.numPages, pages, texts };
}

function viewportFor(z) {
  return {
    width: Math.round(PHYSICAL_W / z),
    height: Math.round(PHYSICAL_H / z),
    deviceScaleFactor: z,
  };
}

const problems = [];
function expect(cond, msg) {
  if (!cond) problems.push(msg);
}
function expectNum(actual, expected, tol, label, ctx) {
  const a = Number(actual);
  const e = Number(expected);
  if (!Number.isFinite(a) || Math.abs(a - e) > tol) {
    problems.push(`${ctx} ${label}：期望 ${round(e)}，实际 ${round(a)}（容差 ${tol}）`);
  }
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--force-color-profile=srgb'],
});

const results = [];
try {
  for (const z of LEVELS) {
    const vp = viewportFor(z);
    const tag = `z${TAG(z)}`;
    const pageErrors = [];
    const page = await browser.newPage();
    await page.setViewport(vp);
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(m.text()); });

    await page.goto(`${BASE}/designer.html?fixture=${encodeURIComponent(FIXTURE)}`, {
      waitUntil: 'networkidle0', timeout: 60000,
    });
    await page.waitForFunction(() => window.__ready === true, { timeout: 30000 });
    await page.evaluate(() => document.fonts.ready);

    const env = await page.evaluate(() => ({
      dpr: devicePixelRatio,
      inner: [innerWidth, innerHeight],
    }));
    expectNum(env.dpr, z, 0.02, `devicePixelRatio(${tag})`, '浏览器缩放模拟');
    expectNum(env.inner[0], PHYSICAL_W / z, 2, `innerWidth(${tag})`, '浏览器缩放模拟');

    // 设计态：浏览器缩放 × 设计器内部缩放，页面与元素几何按 CSS px 归一化后必须一致。
    const designer = {};
    for (const iz of INNER_ZOOMS) {
      designer[`iz${TAG(iz)}`] = await page.evaluate((iz) => {
        window.__designer.setZoom(iz);
        const pg = document.querySelector('.hp-designer-page');
        if (!pg) throw new Error('找不到设计画布页面');
        const pr = pg.getBoundingClientRect();
        const els = Array.from(document.querySelectorAll('.hp-designer-layer .hp-el')).slice(0, 16).map((el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return {
            i: el.getAttribute('data-hp-i'),
            l: +((r.left - pr.left) / iz).toFixed(3),
            t: +((r.top - pr.top) / iz).toFixed(3),
            w: +(r.width / iz).toFixed(3),
            h: +(r.height / iz).toFixed(3),
            font: cs.fontSize,
            lh: cs.lineHeight,
            align: cs.textAlign,
          };
        });
        return {
          page: { w: +(pr.width / iz).toFixed(3), h: +(pr.height / iz).toFixed(3) },
          els,
        };
      }, iz);
    }

    // 内部缩放回到 100% 再截图，避免不同档位的截图因内部缩放不同而无法肉眼比对。
    // 截图前临时把视口放大到能完整容纳纸张：Chrome 的 captureBeyondViewport 在
    // 纸张超出视口时只画到可视区，下半截会变成灰底，肉眼看像内容被裁掉。
    await page.evaluate(() => window.__designer.setZoom(1));
    const designerShot = path.join(OUT, `designer-${tag}.png`);
    const dBox = await page.evaluate(() => {
      const r = document.querySelector('.hp-designer-page').getBoundingClientRect();
      return { w: r.width, h: r.height };
    });
    await page.setViewport({
      ...vp,
      width: Math.max(vp.width, Math.ceil(dBox.w) + 96),
      height: Math.max(vp.height, Math.ceil(dBox.h) + 96),
    });
    await page.evaluate((box) => {
      for (const sel of ['.hp-designer-pages', '.hp-designer-props']) {
        const el = document.querySelector(sel);
        if (el) el.style.setProperty('display', 'none', 'important');
      }
      // 画布滚动容器在高缩放档位会横向裁纸，截图时临时放开 overflow。
      for (const sel of ['.hp-designer-canvas-scroll', '#designer-root']) {
        const el = document.querySelector(sel);
        if (!el) continue;
        el.style.setProperty('overflow', 'visible', 'important');
        el.style.setProperty('width', `${Math.ceil(box.w) + 120}px`, 'important');
        el.style.setProperty('height', `${Math.ceil(box.h) + 120}px`, 'important');
      }
    }, dBox);
    const designerPage = await page.$('.hp-designer-page');
    if (designerPage) await designerPage.screenshot({ path: designerShot });
    await page.evaluate(() => {
      for (const sel of ['.hp-designer-pages', '.hp-designer-props']) {
        const el = document.querySelector(sel);
        if (el) el.style.removeProperty('display');
      }
      for (const sel of ['.hp-designer-canvas-scroll', '#designer-root']) {
        const el = document.querySelector(sel);
        if (!el) continue;
        for (const prop of ['overflow', 'width', 'height']) el.style.removeProperty(prop);
      }
    });
    await page.setViewport(vp);

    // 预览：走与打印同源的 renderTemplate 链路；geometry 与 HTML 都必须与缩放无关。
    await page.evaluate(() => window.__designer.onPreview?.());
    const printed = await page.evaluate(async (fx) => {
      await window.__renderPreview();
      const { renderTemplate } = await import('/packages/render-html/src/index.ts');
      const { CanvasMeasurer, DomHtmlMeasurer, InlineRunner } = await import('/packages/core/src/index.ts');
      const res = await renderTemplate(window.__designerTemplate, fx.printData, {
        runner: new InlineRunner(),
        measurer: new CanvasMeasurer(),
        htmlMeasurer: new DomHtmlMeasurer(fx.json?.extendCss),
        extendCss: fx.json?.extendCss,
      });
      const stage = document.querySelector('[data-p="stage"]');
      const pages = Array.from(stage?.querySelectorAll('.hp-page') ?? []).map((p) => {
        const r = p.getBoundingClientRect();
        return { w: +r.width.toFixed(3), h: +r.height.toFixed(3) };
      });
      const first = stage?.querySelector('.hp-page');
      if (first) {
        await Promise.all(Array.from(first.querySelectorAll('img')).map((im) =>
          im.complete ? Promise.resolve() : new Promise((r) => { im.onload = im.onerror = r; }),
        ));
      }
      return {
        pages, html: res.html, css: res.css,
        pageCount: res.pages.length,
        widthPt: res.pages[0]?.width,
        heightPt: res.pages[0]?.height,
      };
    }, fx);

    const previewShot = path.join(OUT, `preview-${tag}.png`);
    const pBox = await page.evaluate(() => {
      const r = document.querySelector('[data-p="stage"] .hp-page').getBoundingClientRect();
      return { w: r.width, h: r.height };
    });
    // 预览面板默认只有 520px 宽 / 100vh 高，截图前临时撑开，否则右侧列和下半页会被裁掉。
    await page.setViewport({
      ...vp,
      width: Math.max(vp.width, Math.ceil(pBox.w) + 96),
      height: Math.max(vp.height, Math.ceil(pBox.h) + 160),
    });
    await page.evaluate((box) => {
      const panel = document.querySelector('[data-p="stage"]')?.parentElement;
      if (!panel) return;
      panel.dataset.zoomShotCss = panel.getAttribute('style') ?? '';
      panel.style.width = `${Math.ceil(box.w) + 60}px`;
      panel.style.height = `${Math.ceil(box.h) + 120}px`;
      panel.style.overflow = 'visible';
    }, pBox);
    const previewPage = await page.$('[data-p="stage"] .hp-page');
    if (previewPage) await previewPage.screenshot({ path: previewShot });
    await page.evaluate(() => {
      const panel = document.querySelector('[data-p="stage"]')?.parentElement;
      if (!panel) return;
      const old = panel.dataset.zoomShotCss;
      if (old === undefined) panel.removeAttribute('style');
      else panel.setAttribute('style', old);
      delete panel.dataset.zoomShotCss;
    });
    await page.setViewport(vp);

    // 矢量 PDF：内部走 DOM 量测 + 抄录，验证浏览器 DPR 变化不会污染 pt 坐标。
    const vectorBytes = await page.evaluate(async (out) => {
      const { renderVectorPdf } = await import('/packages/render-html/src/index.ts');
      const pdf = await renderVectorPdf(out.html, { widthPt: out.widthPt, heightPt: out.heightPt }, { css: out.css });
      const bytes = new Uint8Array(await pdf.blob.arrayBuffer());
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin);
    }, printed);
    const vectorBuf = Buffer.from(vectorBytes, 'base64');
    const vectorPdfPath = path.join(OUT, `vector-${tag}.pdf`);
    await fs.writeFile(vectorPdfPath, vectorBuf);

    // 浏览器真实打印：独立文档 + @page，走 Chrome 的 print pipeline。
    const printPage = await browser.newPage();
    await printPage.setViewport(vp);
    await printPage.setContent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
@page { size: ${printed.widthPt}pt ${printed.heightPt}pt; margin: 0; }
html, body { margin: 0; padding: 0; }
</style><style>${printed.css}</style></head><body>${printed.html}</body></html>`, {
      waitUntil: 'networkidle0',
    });
    await printPage.evaluate(() => document.fonts.ready);
    const printBuf = Buffer.from(await printPage.pdf({ preferCSSPageSize: true, printBackground: true }));
    const browserPdfPath = path.join(OUT, `browser-print-${tag}.pdf`);
    await fs.writeFile(browserPdfPath, printBuf);
    await printPage.close();

    results.push({
      zoom: z,
      tag,
      env,
      designer,
      preview: printed.pages,
      htmlHash: sha(Buffer.from(printed.html)),
      cssHash: sha(Buffer.from(printed.css)),
      pageCount: printed.pageCount,
      widthPt: printed.widthPt,
      heightPt: printed.heightPt,
      designerShot,
      previewShot,
      vectorPdfPath,
      browserPdfPath,
      vector: { hash: pdfContentHash(vectorBuf), info: await pdfInfo(vectorBuf) },
      browser: { hash: pdfContentHash(printBuf), info: await pdfInfo(printBuf) },
      pageErrors,
    });
    await page.close();
  }
} finally {
  await browser.close();
}

const base = results.find((r) => r.zoom === 1);
const expectedPageW = panel.width * 96 / 25.4;
const expectedPageH = panel.height * 96 / 25.4;

for (const r of results) {
  const ctx = `缩放 ${r.zoom * 100}%`;
  if (r.pageErrors.length) problems.push(`${ctx} 页面报错：${r.pageErrors[0]}`);

  for (const [key, d] of Object.entries(r.designer)) {
    expectNum(d.page.w, expectedPageW, 0.6, `${key} 页宽`, ctx);
    expectNum(d.page.h, expectedPageH, 0.6, `${key} 页高`, ctx);
    const b = base.designer[key];
    if (!b) continue;
    expectNum(d.page.w, b.page.w, 0.6, `${key} 页宽相对基准`, ctx);
    expectNum(d.page.h, b.page.h, 0.6, `${key} 页高相对基准`, ctx);
    expect(d.els.length === b.els.length, `${ctx} ${key} 元素数量变化：${b.els.length} → ${d.els.length}`);
    for (let i = 0; i < Math.min(d.els.length, b.els.length); i++) {
      for (const prop of ['l', 't', 'w', 'h']) {
        expectNum(d.els[i][prop], b.els[i][prop], 0.6, `元素#${i} ${prop}`, `${ctx} ${key}`);
      }
      for (const prop of ['font', 'lh', 'align']) {
        expect(d.els[i][prop] === b.els[i][prop], `${ctx} ${key} 元素#${i} ${prop} 变化：${b.els[i][prop]} → ${d.els[i][prop]}`);
      }
    }
  }

  expect(r.htmlHash === base.htmlHash, `${ctx} 打印 HTML 变化：${base.htmlHash} → ${r.htmlHash}`);
  expect(r.cssHash === base.cssHash, `${ctx} 打印 CSS 变化：${base.cssHash} → ${r.cssHash}`);
  expect(r.pageCount === base.pageCount, `${ctx} 页数变化：${base.pageCount} → ${r.pageCount}`);
  expectNum(r.widthPt, base.widthPt, 0.1, '纸张宽度 pt', ctx);
  expectNum(r.heightPt, base.heightPt, 0.1, '纸张高度 pt', ctx);
  expect(r.preview.length === base.preview.length, `${ctx} 预览页数变化`);
  for (let i = 0; i < Math.min(r.preview.length, base.preview.length); i++) {
    expectNum(r.preview[i].w, base.preview[i].w, 0.6, `预览页${i + 1}宽`, ctx);
    expectNum(r.preview[i].h, base.preview[i].h, 0.6, `预览页${i + 1}高`, ctx);
  }

  for (const kind of ['browser', 'vector']) {
    expect(r[kind].hash === base[kind].hash,
      `${ctx} ${kind} PDF 内容变化：${base[kind].hash} → ${r[kind].hash}`);
    const cur = r[kind].info;
    const ref = base[kind].info;
    expect(cur.numPages === ref.numPages, `${ctx} ${kind} PDF 页数变化：${ref.numPages} → ${cur.numPages}`);
    for (let i = 0; i < Math.min(cur.pages.length, ref.pages.length); i++) {
      expectNum(cur.pages[i].width, ref.pages[i].width, 0.8, `${kind} PDF页${i + 1}宽`, ctx);
      expectNum(cur.pages[i].height, ref.pages[i].height, 0.8, `${kind} PDF页${i + 1}高`, ctx);
      expect(cur.texts[i].length === ref.texts[i].length,
        `${ctx} ${kind} PDF页${i + 1} 文本项数变化：${ref.texts[i].length} → ${cur.texts[i].length}`);
      for (let j = 0; j < Math.min(cur.texts[i].length, ref.texts[i].length); j++) {
        const a = cur.texts[i][j];
        const b = ref.texts[i][j];
        if (a.s !== b.s) {
          problems.push(`${ctx} ${kind} PDF页${i + 1} 文本#${j} 变化：「${b.s}」→「${a.s}」`);
          break;
        }
        if (Math.abs(a.x - b.x) > 1.2 || Math.abs(a.y - b.y) > 1.2) {
          problems.push(`${ctx} ${kind} PDF页${i + 1} 文本#${j}「${a.s}」坐标偏移：(${b.x},${b.y}) → (${a.x},${a.y})`);
          break;
        }
      }
    }
  }
}

const report = {
  fixture: FIXTURE,
  base: { zoom: 1, htmlHash: base.htmlHash, cssHash: base.cssHash },
  results: results.map((r) => ({
    zoom: r.zoom,
    dpr: r.env.dpr,
    innerWidth: r.env.inner[0],
    pageGeometry: r.designer.iz1.page,
    previewPages: r.preview.length,
    htmlHash: r.htmlHash,
    browserPdf: { hash: r.browser.hash, pages: r.browser.info.numPages },
    vectorPdf: { hash: r.vector.hash, pages: r.vector.info.numPages },
    designerShot: path.relative(ROOT, r.designerShot),
    previewShot: path.relative(ROOT, r.previewShot),
    browserPdfPath: path.relative(ROOT, r.browserPdfPath),
    vectorPdfPath: path.relative(ROOT, r.vectorPdfPath),
  })),
  problems,
};
await fs.writeFile(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));

console.log(`浏览器缩放回归：${FIXTURE}，档位 ${LEVELS.map((z) => `${z * 100}%`).join(' / ')}`);
console.table(report.results.map((r) => ({
  缩放: `${r.zoom * 100}%`,
  DPR: r.dpr,
  视口宽: r.innerWidth,
  页面宽px: r.pageGeometry.w,
  页面高px: r.pageGeometry.h,
  预览页: r.previewPages,
  HTML: r.htmlHash,
  打印PDF内容: r.browserPdf.hash,
  矢量PDF内容: r.vectorPdf.hash,
})));
console.log(`产物目录：${path.relative(ROOT, OUT)}`);

if (problems.length) {
  console.error(`缩放回归失败（${problems.length} 项）：\n- ${problems.slice(0, 30).join('\n- ')}`);
  process.exit(1);
}
console.log('缩放回归通过：渲染几何、打印 HTML、浏览器打印 PDF、矢量 PDF 均与基准一致');
