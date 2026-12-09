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
    // 不传任何字体参数：验证「默认按钮」路径。
    const pdf = await renderVectorPdf(res.html, {
      widthPt: pan.width * 72 / 25.4, heightPt: pan.height * 72 / 25.4,
    }, { css: res.css });
    const bytes = new Uint8Array(await pdf.blob.arrayBuffer());
    let bin = ''; for (const x of bytes) bin += String.fromCharCode(x);
    return { b64: btoa(bin), pages: pdf.pages, html: res.html, css: res.css };
  }, fx);
  pdfBytes = new Uint8Array(Buffer.from(out.b64, 'base64'));
  pageCountExpected = out.pages;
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
if (problems.length) {
  console.error('PDF 视觉检查失败：\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log('PDF 视觉检查通过：文字已实际绘制（不只是可提取）');
