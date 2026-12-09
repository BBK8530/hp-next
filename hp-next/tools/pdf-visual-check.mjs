/**
 * 矢量 PDF 视觉回归：不只验证「文字能提取」，还要验证「画面上真的有字」。
 *
 * 历史教训：早期版本 ToUnicode 正确，pdfjs 能提取「姓名：黄磊」，但画面上
 * 中文整片消失（不嵌字形）或变成随机符号（CID 当成 GID）。这些 bug 只验
 * getTextContent() 永远发现不了。本脚本把 PDF 逐页渲染成 PNG 再做断言。
 *
 * 前置：5188 端口的开发服务（npm run dev -- --port 5188，或用对比工作台）。
 * 用法：npm run pdf:visual
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, Image } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import puppeteer from 'puppeteer-core';

globalThis.Image = Image;

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = process.env.PDF_CHECK_BASE ?? 'http://127.0.0.1:5188';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(ROOT, '.tmp/pdf-visual');

class CanvasFactory {
  create(width, height) {
    const canvas = createCanvas(width, height);
    return { canvas, context: canvas.getContext('2d') };
  }
  reset(canvasAndContext, width, height) {
    canvasAndContext.canvas.width = width;
    canvasAndContext.canvas.height = height;
  }
  destroy() {}
}

await fs.mkdir(OUT, { recursive: true });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
let pdfBytes;
let pageCountExpected;
let expectedAnchors;
try {
  const page = await browser.newPage();
  await page.goto(`${BASE}/index.html`, { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
  const fx = await (await fetch(`${BASE}/fixtures/templates/template1.json`)).json();
  const out = await page.evaluate(async (fx) => {
    const { renderTemplate, renderVectorPdf } = await import('/packages/render-html/src/index.ts');
    const { CanvasMeasurer, DomHtmlMeasurer, InlineRunner } = await import('/packages/core/src/index.ts');
    await import('/packages/elements/src/index.ts');
    const res = await renderTemplate(fx.json, fx.printData, {
      runner: new InlineRunner(), measurer: new CanvasMeasurer(),
      htmlMeasurer: new DomHtmlMeasurer(fx.json?.extendCss), extendCss: fx.json?.extendCss,
    });
    const pan = fx.json.panels[0];
    // 先在临时 DOM 上量锚点文字的真实 y（pt，原点左下）。renderVectorPdf 会清空
    // 它自己的 host，所以必须在调用前测。回归：曾多翻转一次 Y 导致整页上下颠倒，
    // 但文本提取和墨迹占比都正常，只有位置核对能抓到。
    const anchorTexts = ['HiPrint', '计数', '页眉线'];
    const anchors = {};
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;left:-10000px;top:0;background:#fff';
    probe.innerHTML = `<style>${res.css}</style>${res.html}`;
    document.body.appendChild(probe);
    try {
      const pg = probe.querySelector('.hp-page');
      if (pg) {
        const pr = pg.getBoundingClientRect();
        const walker = document.createTreeWalker(pg, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode())) {
          const t = (n.textContent ?? '').trim();
          const key = anchorTexts.find((a) => t.includes(a));
          if (!key || anchors[key] !== undefined) continue;
          const r = document.createRange();
          r.setStart(n, 0);
          r.setEnd(n, 1);
          const rr = r.getBoundingClientRect();
          anchors[key] = (pr.bottom - (rr.top + rr.height * 0.8)) * 0.75;
        }
      }
    } finally { probe.remove(); }

    // 不传任何字体参数：验证「默认按钮」路径。
    const pdf = await renderVectorPdf(res.html, {
      widthPt: pan.width * 72 / 25.4, heightPt: pan.height * 72 / 25.4,
    }, { css: res.css });
    const bytes = new Uint8Array(await pdf.blob.arrayBuffer());
    let bin = ''; for (const x of bytes) bin += String.fromCharCode(x);
    return { b64: btoa(bin), pages: pdf.pages, anchors, html: res.html, css: res.css };
  }, fx);
  pdfBytes = new Uint8Array(Buffer.from(out.b64, 'base64'));
  pageCountExpected = out.pages;
  expectedAnchors = out.anchors;
  await fs.writeFile(path.join(OUT, 'default.pdf'), pdfBytes);
} finally {
  await browser.close(); // 只关自己启动的实例，绝不 taskkill chrome
}

const doc = await pdfjs.getDocument({
  data: pdfBytes, canvasFactory: new CanvasFactory(), useSystemFonts: true,
}).promise;

const problems = [];
const glyphWarnings = [];
const origWarn = console.warn;
console.warn = (...args) => {
  const s = args.map(String).join(' ');
  if (s.includes('getPathGenerator') && s.includes('ignoring character')) glyphWarnings.push(s);
  else origWarn(...args);
};

if (doc.numPages !== pageCountExpected) {
  problems.push(`页数不一致：渲染器 ${pageCountExpected} / PDF ${doc.numPages}`);
}
for (let i = 1; i <= doc.numPages; i++) {
  const page = await doc.getPage(i);
  const viewport = page.getViewport({ scale: 1 });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({
    canvasContext: canvas.getContext('2d'), viewport, canvasFactory: new CanvasFactory(),
  }).promise;
  const png = path.join(OUT, `page-${i}.png`);
  await fs.writeFile(png, await canvas.encode('png'));

  const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  let ink = 0;
  for (let p = 0; p < data.length; p += 4) {
    if (data[p] < 200 || data[p + 1] < 200 || data[p + 2] < 200) ink++;
  }
  const ratio = ink / (width * height);
  // 只有表格线/边框时墨迹占比极低；有整页文字时明显更高。
  if (ratio < 0.01) problems.push(`第 ${i} 页墨迹占比 ${(ratio * 100).toFixed(2)}%，疑似没有文字`);
  console.log(`第 ${i} 页：墨迹 ${(ratio * 100).toFixed(2)}% → ${png}`);
}
console.warn = origWarn;

if (glyphWarnings.length) {
  problems.push(`有 ${glyphWarnings.length} 个字形解析失败（画面会缺字）: ${glyphWarnings[0]}`);
}

// 位置核对：PDF 里锚点文字的 y 必须接近离屏 DOM 里的真实 y。
// 直接抓「Y 多翻转一次 → 整页上下颠倒」——那种情况下文本提取、墨迹占比都正常。
const page1 = await doc.getPage(1);
const tc = await page1.getTextContent();
const actualAnchors = {};
for (const item of tc.items) {
  for (const [key, label] of Object.entries({ HiPrint: 'HiPrint', 计数: '计数', 页眉线: '页眉线' })) {
    if (actualAnchors[key] !== undefined || !item.str.includes(label)) continue;
    actualAnchors[key] = item.transform[5]; // PDF y，原点左下
  }
}
for (const [key, expected] of Object.entries(expectedAnchors)) {
  const actual = actualAnchors[key];
  if (actual === undefined) {
    problems.push(`PDF 里找不到锚点文字「${key}」`);
  } else if (Math.abs(actual - expected) > 15) {
    problems.push(`锚点「${key}」Y 错位 ${(actual - expected).toFixed(1)}pt（DOM ${expected.toFixed(1)} / PDF ${actual.toFixed(1)}）——疑似上下翻转或坐标偏移`);
  } else {
    console.log(`锚点「${key}」Y 对齐：DOM ${expected.toFixed(1)} / PDF ${actual.toFixed(1)} pt`);
  }
}
if (problems.length) {
  console.error('PDF 视觉检查失败：\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log('PDF 视觉检查通过：文字已实际绘制（不只是可提取）');
