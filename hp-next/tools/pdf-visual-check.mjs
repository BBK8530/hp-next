/**
 * 矢量 PDF 视觉回归：不只验证「文字能提取」，还要验证「画面上真的有字」。
 *
 * 历史教训：早期版本 ToUnicode 正确，pdfjs 能提取「姓名：黄磊」，但画面上
 * 中文整片消失（不嵌字形）或变成随机符号（CID 当成 GID）。这些 bug 只验
 * getTextContent() 永远发现不了。本脚本把 PDF 逐页渲染成 PNG 再做断言。
 *
 * 前置：5188 端口的开发服务（npm run dev -- --port 5188，或用对比工作台）。
 * 用法：npm run pdf:visual
 *       PDF_FIXTURE=biz-delivery-note npm run pdf:visual   # 指定模板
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
const FIXTURE = process.env.PDF_FIXTURE ?? 'template1';
const OUT = path.join(ROOT, '.tmp/pdf-visual', FIXTURE);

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
let expectedGraphics;
try {
  const page = await browser.newPage();
  await page.goto(`${BASE}/playground.html`, { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
  const fx = await (await fetch(`${BASE}/fixtures/templates/${FIXTURE}.json`)).json();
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
    // 通用锚点：取 DOM 第一页里 y 最大（最靠上）和最小（最靠下）的若干独特文字。
    // 不写死具体文字，任意模板都能验证"上下没颠倒"。
    const anchors = [];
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
        const seen = new Set();
        while ((n = walker.nextNode())) {
          const t = (n.textContent ?? '').trim();
          // 足够长（能在 PDF 文本里唯一匹配）、非纯数字编号
          if (t.length < 4 || seen.has(t)) continue;
          seen.add(t);
          const r = document.createRange();
          r.setStart(n, 0);
          r.setEnd(n, 1);
          const rr = r.getBoundingClientRect();
          anchors.push({ text: t, y: (pr.bottom - (rr.top + rr.height * 0.8)) * 0.75 });
        }
      }
    } finally { probe.remove(); }

    // 采集图形统计：DOM 里有 SVG path / img，PDF 里必须有对应图元。
    // 回归：(1) SVG 的 Y 变换因运算符优先级 bug 把路径压成横线；(2) 图片
    // data:image/svg+xml 被当 JPEG 嵌入导致解码失败。两者文字/锚点都正常。
    const gp = document.createElement('div');
    gp.style.cssText = 'position:fixed;left:-10000px;top:0';
    gp.innerHTML = `<style>${res.css}</style>${res.html}`;
    document.body.appendChild(gp);
    let domSvgPaths = 0, domImages = 0, domEvenOddFilledPaths = 0;
    const imageFits = [];
    try {
      domSvgPaths = gp.querySelectorAll('svg path,svg rect,svg line').length;
      domImages = gp.querySelectorAll('img').length;
      // 等图片加载完再取 natural 尺寸；renderVectorPdf 内部也等，否则这里拿到 0 无法核对比例。
      await Promise.all(Array.from(gp.querySelectorAll('img')).map((im) =>
        im.complete ? Promise.resolve() : new Promise((r) => { im.onload = im.onerror = r; }),
      ));
      // 图片 fill 方式：旧代码忽略 object-fit，把图直接拉伸到 CSS 盒，
      // 非正方形的 contain/cover/none 会被压扁。这里带出计算值供 PDF 侧核对。
      for (const im of gp.querySelectorAll('img')) {
        const r = im.getBoundingClientRect();
        if (!r.width || !r.height) continue; // collectPage 也跳过零尺寸图，保持一致顺序
        const cs = getComputedStyle(im);
        imageFits.push({
          fit: cs.objectFit || 'fill', natW: im.naturalWidth, natH: im.naturalHeight,
          boxW: r.width, boxH: r.height,
        });
      }
      // bwip-js 的二维码 path 没有 fill 属性，靠 CSS 默认 fill:black + fill-rule:evenodd。
      // 旧抄录器只读属性，把它当描边 → 二维码变成线条轮廓。这里把"必须填充"的路径数带出来。
      for (const p of gp.querySelectorAll('svg path')) {
        const cs = getComputedStyle(p);
        const attr = p.getAttribute('fill');
        const fill = attr && !/^(currentcolor|inherit)$/i.test(attr) ? attr : cs.fill;
        const rule = p.getAttribute('fill-rule') ?? cs.fillRule;
        if (fill && fill !== 'none' && rule === 'evenodd') domEvenOddFilledPaths++;
      }
    } finally { gp.remove(); }
    const graphicStats = { svgPaths: domSvgPaths, images: domImages, evenOddFilledPaths: domEvenOddFilledPaths, imageFits };

    // 不传任何字体参数：验证「默认按钮」路径。
    const pdf = await renderVectorPdf(res.html, {
      widthPt: pan.width * 72 / 25.4, heightPt: pan.height * 72 / 25.4,
    }, { css: res.css });
    const bytes = new Uint8Array(await pdf.blob.arrayBuffer());
    let bin = ''; for (const x of bytes) bin += String.fromCharCode(x);
    return { b64: btoa(bin), pages: pdf.pages, anchors, graphicStats, html: res.html, css: res.css };
  }, fx);
  pdfBytes = new Uint8Array(Buffer.from(out.b64, 'base64'));
  pageCountExpected = out.pages;
  expectedAnchors = out.anchors;
  expectedGraphics = out.graphicStats;
  await fs.writeFile(path.join(OUT, 'default.pdf'), pdfBytes);

  // 同模板的 HTML 对照截图：与 page-1.png 并排看，能直接发现图片被拉伸、
  // 图形变形等「PDF 与页面不一致」的问题（光看 PDF 截图容易把 bug 当成设计）。
  const htmlPage = await browser.newPage();
  try {
    await htmlPage.setViewport({ width: 1200, height: 1200 });
    await htmlPage.setContent(`<style>${out.css}</style>${out.html}`, { waitUntil: 'networkidle0' });
    await htmlPage.evaluate(async () => {
      if (document.fonts) await document.fonts.ready;
      await Promise.all(Array.from(document.querySelectorAll('img')).map((im) =>
        im.complete ? Promise.resolve() : new Promise((r) => { im.onload = im.onerror = r; }),
      ));
    });
    const first = await htmlPage.$('.hp-page');
    if (first) {
      await first.screenshot({ path: path.join(OUT, 'html-page-1.png') });
      console.log(`HTML 对照截图 → ${path.join(OUT, 'html-page-1.png')}`);
    }
  } finally {
    await htmlPage.close();
  }
} finally {
  await browser.close(); // 只关自己启动的实例，绝不 taskkill chrome
}

// pdfjs.getDocument 会 transfer/detach pdfBytes 的底层 buffer，后续字节级检查要用副本。
const rawBytes = pdfBytes.slice();

const doc = await pdfjs.getDocument({
  data: pdfBytes, canvasFactory: new CanvasFactory(), useSystemFonts: true,
}).promise;

const problems = [];
const glyphWarnings = [];
const imageWarnings = [];
const origWarn = console.warn;
console.warn = (...args) => {
  const s = args.map(String).join(' ');
  if (s.includes('getPathGenerator') && s.includes('ignoring character')) glyphWarnings.push(s);
  // 图片解码失败（如把 SVG/PNG 当 JPEG 塞进 DCTDecode）会让图片整块丢失，
  // 但文字/锚点/墨迹仍可能过关，必须单独抓 warning。
  else if (/Unable to decode image|SOI not found|Dependent image/i.test(s)) imageWarnings.push(s);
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
  // 阈值只抓「整片空白」（如 template1 文字消失时）。尾部签字页本就稀疏（~0.4%），
  // 属正常；位置/字形由锚点和 glyphWarnings 单独校验。
  if (ratio < 0.002) problems.push(`第 ${i} 页墨迹占比 ${(ratio * 100).toFixed(2)}%，疑似整页空白`);
  console.log(`第 ${i} 页：墨迹 ${(ratio * 100).toFixed(2)}% → ${png}`);
}
console.warn = origWarn;

if (imageWarnings.length) {
  problems.push(`有 ${imageWarnings.length} 个图片解码失败（图片会整块丢失）: ${imageWarnings[0]}`);
}

// PDF 里的 DCTDecode 图片流必须以 JPEG SOI(FFD8) 开头。若把 data:image/svg+xml / png
 // 原样塞进去，pdfjs worker 会报 "SOI not found" 且图片丢失；worker 的 warning 不经过
 // 主线程 console.warn，所以直接查字节更可靠。
if (expectedGraphics?.images > 0) {
  const latin = Buffer.from(rawBytes).toString('latin1');
  const dctIdx = latin.indexOf('/Filter /DCTDecode');
  if (dctIdx >= 0) {
    const after = latin.slice(dctIdx);
    const streamAt = after.indexOf('stream');
    if (streamAt >= 0) {
      let p = dctIdx + streamAt + 6;
      if (latin[p] === '\r') p++;
      if (latin[p] === '\n') p++;
      const b0 = rawBytes[p], b1 = rawBytes[p + 1];
      console.log(`图形：DOM ${expectedGraphics.images} 个 img / PDF DCTDecode 首字节 ${b0?.toString(16)}${b1?.toString(16)}`);
      if (b0 !== 0xff || b1 !== 0xd8) {
        problems.push(`PDF 图片流不是合法 JPEG（首字节 ${b0?.toString(16)}${b1?.toString(16)}，应为 ffd8）——SVG/PNG 未转成 JPEG，图片会丢失`);
      }
    }
  }
}

if (glyphWarnings.length) {
  problems.push(`有 ${glyphWarnings.length} 个字形解析失败（画面会缺字）: ${glyphWarnings[0]}`);
}

// SVG 路径健康度：DOM 里有 SVG 图形，PDF 的路径点必须有足够的 y 跨度。
// 回归：SVG Y 变换写成 `(vb.height || sr.height - y)` 时 y 被 || 吃掉，
// 所有路径点压成同一 y —— 条码只剩横线、二维码消失，但文字/锚点仍过关。
if (expectedGraphics?.svgPaths > 4) {
  // 统计「单个路径操作内部有垂直跨度」的数量。压平 bug 时每个条码竖线两端
  // y 相同，该值骤降（codes-demo 好版本 87 / 坏版本 29），比全局 y 集合更灵敏。
  let pathPoints = 0, pathsWithVerticalSpan = 0, pdfEoFills = 0;
  const ys = new Set();
  for (let i = 1; i <= doc.numPages; i++) {
    const ops = await (await doc.getPage(i)).getOperatorList();
    for (let j = 0; j < ops.fnArray.length; j++) {
      // f*（evenodd 填充）是二维码能否画成实心矩阵的关键；S（描边）会变成线条轮廓。
      if (ops.fnArray[j] === pdfjs.OPS.eoFill) pdfEoFills++;
      if (ops.fnArray[j] !== pdfjs.OPS.constructPath) continue;
      const args = ops.argsArray[j];
      const py = [];
      for (let k = 1; k < args.length; k++) {
        const a = args[k];
        if (!Array.isArray(a)) continue;
        for (let m = 1; m < a.length; m += 2) {
          ys.add(Math.round(a[m])); py.push(a[m]); pathPoints++;
        }
      }
      if (py.length >= 2 && Math.max(...py) - Math.min(...py) > 1) pathsWithVerticalSpan++;
    }
  }
  const minSpan = Math.max(10, Math.floor(expectedGraphics.svgPaths * 0.8));
  console.log(`图形：DOM ${expectedGraphics.svgPaths} 个 SVG 图元 / PDF ${pathPoints} 路径点、${ys.size} 个不同 y、${pathsWithVerticalSpan} 个有垂直跨度的路径`);
  if (pathsWithVerticalSpan < minSpan) {
    problems.push(`SVG 路径疑似被压平：仅 ${pathsWithVerticalSpan} 个路径有垂直跨度（期望 ≥${minSpan}，DOM 有 ${expectedGraphics.svgPaths} 个 SVG 图元）——检查 SVG → PDF 的 Y 坐标变换`);
  }
  if (pathPoints < expectedGraphics.svgPaths) {
    problems.push(`SVG 路径点过少：PDF ${pathPoints} / DOM 图元 ${expectedGraphics.svgPaths}，可能有路径未被抄录`);
  }
  if (expectedGraphics.evenOddFilledPaths > 0) {
    console.log(`图形：DOM ${expectedGraphics.evenOddFilledPaths} 个 evenodd 填充路径 / PDF ${pdfEoFills} 次 f* 填充`);
    if (pdfEoFills < expectedGraphics.evenOddFilledPaths) {
      problems.push(`二维码被描边而非填充：DOM 有 ${expectedGraphics.evenOddFilledPaths} 个 evenodd 路径，PDF 只用了 ${pdfEoFills} 次 f*（f* 写成 S 会让二维码变成线条轮廓）`);
    }
  }
}

// 图片比例核对：contain/cover/none 必须保持原始宽高比，fill 才允许拉伸。
// 回归：抄录器曾把图片按 CSS 盒尺寸直接画（w 0 0 h cm），2:1 图塞进 1:1 盒子被压扁，
// 而图片解码、墨迹占比、文字锚点全部正常 —— 只有核对绘制矩阵能抓到。
if (expectedGraphics?.imageFits?.length) {
  const fits = expectedGraphics.imageFits;
  let idx = 0;
  for (let i = 1; i <= doc.numPages; i++) {
    const ops = await (await doc.getPage(i)).getOperatorList();
    let lastTransform = null;
    for (let j = 0; j < ops.fnArray.length; j++) {
      if (ops.fnArray[j] === pdfjs.OPS.transform) lastTransform = ops.argsArray[j];
      if (ops.fnArray[j] !== pdfjs.OPS.paintImageXObject) continue;
      const info = fits[idx++];
      if (!info || !lastTransform) continue;
      const [a, , , d] = lastTransform;
      const drawRatio = Math.abs(a) / Math.abs(d);
      if (!info.natW || !info.natH || !Number.isFinite(drawRatio) || !d) continue;
      const natRatio = info.natW / info.natH;
      const boxRatio = info.boxW / info.boxH;
      const expected = info.fit === 'fill' ? boxRatio : natRatio;
      if (!Number.isFinite(expected) || expected <= 0) continue;
      const diff = Math.abs(drawRatio - expected);
      if (diff > 0.03) {
        problems.push(`图片 #${idx} fit=${info.fit} 被拉伸：PDF 绘制宽高比 ${drawRatio.toFixed(2)}，期望 ${expected.toFixed(2)}（原图 ${natRatio.toFixed(2)} / 盒 ${boxRatio.toFixed(2)}）`);
      } else {
        console.log(`图片 #${idx} fit=${info.fit} 比例正确：${drawRatio.toFixed(2)}（原图 ${natRatio.toFixed(2)} / 盒 ${boxRatio.toFixed(2)}）`);
      }
    }
  }
}

// 位置核对：PDF 里锚点文字的 y 必须接近离屏 DOM 里的真实 y。
// 直接抓「Y 多翻转一次 → 整页上下颠倒」——那种情况下文本提取、墨迹占比都正常。
const page1 = await doc.getPage(1);
const tc = await page1.getTextContent();
const pdfItems = tc.items.filter((it) => it.str?.trim());

// 从 DOM 锚点里取最靠上和最靠下的各 2 个（通用，不写死文字）
const sorted = [...expectedAnchors].sort((a, b) => b.y - a.y);
// 只取最靠上 2 个 + 最靠下 2 个；跳过太短的（容易误匹配）
const edge = [sorted[0], sorted[1], sorted[sorted.length - 2], sorted[sorted.length - 1]]
  .filter((a) => a && a.text.length >= 8);
let checked = 0;
for (const pick of edge) {
  const needle = pick.text.slice(0, 12);
  // 先精确前缀匹配；不成再用更短的前 6 字包含匹配（应对 PDF 里被拆开的文本）
  let match = pdfItems.find((it) => it.str.trim().startsWith(needle));
  if (!match && pick.text.length >= 6) {
    const short = pick.text.slice(0, 6);
    match = pdfItems.find((it) => it.str.includes(short));
  }
  if (!match) {
    console.log(`  锚点「${pick.text.slice(0, 16)}」在 PDF 文本里未匹配（跳过）`);
    continue;
  }
  checked++;
  const actual = match.transform[5]; // PDF y，原点左下
  const diff = Math.abs(actual - pick.y);
  if (diff > 15) {
    problems.push(`锚点「${pick.text.slice(0, 16)}」Y 偏差 ${diff.toFixed(1)}pt（DOM ${pick.y.toFixed(1)} / PDF ${actual.toFixed(1)}）——疑似上下翻转或坐标错位`);
  } else {
    console.log(`锚点「${pick.text.slice(0, 16)}」Y 对齐：DOM ${pick.y.toFixed(1)} / PDF ${actual.toFixed(1)} pt`);
  }
}
if (checked === 0) problems.push('没有任何锚点能在 PDF 文本里匹配，无法核对位置');
if (problems.length) {
  console.error('PDF 视觉检查失败：\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log('PDF 视觉检查通过：文字已实际绘制（不只是可提取）');
