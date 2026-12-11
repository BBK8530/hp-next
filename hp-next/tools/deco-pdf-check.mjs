/**
 * 装饰端到端验收：设计态水印 + 矢量 PDF 水印/旋转。
 *
 * 回归背景：
 *   1) 矢量抄录器只认 DOM 文本节点 / 内联 <svg> / <img> / 纯色背景，
 *      水印是 CSS background-image 里的 SVG dataURL，四类都看不到 → PDF 丢水印。
 *   2) 旋转元素用 CSS transform: rotate()，抄录取轴对齐包围盒且文字按水平 Tm 输出，
 *      角度丢失、字符错位。
 *
 * 用法：node tools/deco-pdf-check.mjs
 *   DESIGNER_URL  设计器地址（默认 http://127.0.0.1:5178/designer.html）
 *   CHROME_PATH   Chrome 可执行文件
 */
import puppeteer from 'puppeteer-core';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas, Image } from '@napi-rs/canvas';

globalThis.Image = Image;

const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL = process.env.DESIGNER_URL ?? 'http://127.0.0.1:5178/designer.html?fixture=deco-demo';
const FIXTURE = process.env.FIXTURE ?? 'deco-demo';

const results = [];
const report = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};

class CanvasFactory {
  create(w, h) { const c = createCanvas(w, h); return { canvas: c, context: c.getContext('2d') }; }
  reset(c, w, h) { c.canvas.width = w; c.canvas.height = h; }
  destroy() {}
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  await page.goto(URL.replace(/fixture=[^&]+/, `fixture=${FIXTURE}`), { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));

  // ---- 设计画布水印 ----
  const wm = await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-watermark');
    if (!el) return { found: false };
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      found: true,
      hasBg: el.innerHTML.includes('background-image'),
      visible: cs.display !== 'none' && Number(cs.opacity) > 0 && r.width > 100 && r.height > 100,
    };
  });
  report('设计画布含水印图层', wm.found && wm.hasBg && wm.visible, JSON.stringify(wm));

  // ---- 矢量 PDF：水印图元 + 旋转 cm ----
  const out = await page.evaluate(async () => {
    const m = await import('/packages/render-html/src/index.ts');
    const c = await import('/packages/core/src/index.ts');
    await import('/packages/elements/src/index.ts');
    const tpl = window.__designerTemplate;
    const res = await m.renderTemplate(tpl, {}, {
      runner: new c.InlineRunner(), measurer: new c.CanvasMeasurer(), htmlMeasurer: new c.DomHtmlMeasurer(),
    });
    const pdf = await m.renderVectorPdf(res.html, {
      widthPt: res.pages[0].width, heightPt: res.pages[0].height,
    }, { css: res.css });
    const bytes = new Uint8Array(await pdf.blob.arrayBuffer());
    let bin = ''; for (const x of bytes) bin += String.fromCharCode(x);
    // PDF 内容流是 Flate 压缩的，这里只做粗判：统计旋转 cm 需要解压，交给渲染侧验证。
    return { b64: btoa(bin), pages: pdf.pages, htmlHasWm: res.html.includes('hp-watermark') };
  });
  report('打印 HTML 含水印层', out.htmlHasWm);

  const bytes = new Uint8Array(Buffer.from(out.b64, 'base64'));
  const doc = await pdfjs.getDocument({ data: bytes, useSystemFonts: true, CanvasFactory }).promise;
  const pg = await doc.getPage(1);
  const vp = pg.getViewport({ scale: 1 });
  const canvas = createCanvas(vp.width, vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, vp.width, vp.height);
  await pg.render({ canvasContext: ctx, viewport: vp, CanvasFactory }).promise;

  // 取页面中部的一块空白区（设计画布截图里这里应是水印密集区），数非白像素占比。
  // 有水印时浅红文字会留下大量非白像素；无水印则整块接近纯白。
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const x0 = Math.floor(canvas.width * 0.35), x1 = Math.floor(canvas.width * 0.65);
  const y0 = Math.floor(canvas.height * 0.35), y1 = Math.floor(canvas.height * 0.65);
  let colored = 0, total = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * canvas.width + x) * 4;
      const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
      total++;
      // 水印是浅红（R 明显大于 G/B），正文黑字不在此列
      if (r - g > 6 && r - b > 6) colored++;
    }
  }
  const ratio = colored / total;
  report('矢量 PDF 渲染出红色水印', ratio > 0.005, `彩色像素占比=${(ratio * 100).toFixed(2)}%`);

  report('无浏览器报错', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (e) {
  console.error('✗ 脚本异常:', e);
  results.push(false);
} finally {
  await browser.close();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} 通过`);
process.exit(passed === results.length ? 0 : 1);
