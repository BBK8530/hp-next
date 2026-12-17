/**
 * 矢量 PDF 视觉回归：不只验证「文字写进了文本层」，还要验证「PDF 阅读器画面里真的有字」。
 *
 * 现行字体策略：矢量 PDF 默认不嵌字形，使用系统字体 + UniGB-UCS2-H 编码。
 * pdfjs（Node）没有系统字体，渲染不出中文；因此：
 *   - 画面/墨迹：用真实 Chrome 内置 PDF 阅读器（PDFium）逐页截图分析；
 *   - 文字层：直接解析未压缩内容流里的 Tm/Tj（UTF-16BE hex），核对锚点位置，
 *     并确认字体字典带 UniGB-UCS2-H 与 ToUnicode、内容流里无 0000 缺字占位；
 *   - 图形/图片：继续用 pdfjs 的 operatorList 做路径、f* 填充、图片比例检查。
 *
 * 前置：开发服务（默认 http://127.0.0.1:5188，PDF_CHECK_BASE 可覆盖）。
 * 用法：npm run pdf:visual
 *       PDF_FIXTURE=biz-delivery-note npm run pdf:visual   # 指定模板
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = process.env.PDF_CHECK_BASE ?? 'http://127.0.0.1:5188';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FIXTURE = process.env.PDF_FIXTURE ?? 'template1';
const OUT = path.join(ROOT, '.tmp/pdf-visual', FIXTURE);

/** 从 Chrome PDF 阅读器截图里找页面白底矩形并算墨迹占比（页面区非白像素 / 页面区面积） */
async function pageInkRatio(pngBuffer) {
  const img = await loadImage(pngBuffer);
  const c = createCanvas(img.width, img.height);
  const cx = c.getContext('2d');
  cx.drawImage(img, 0, 0);
  const { data, width, height } = cx.getImageData(0, 0, c.width, c.height);
  const isWhite = (i) => data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245;
  // 阅读器背景为深灰（行内无白像素），页面是白底（即使表格/文字密集的行也大量白像素）。
  // 按白像素数量切出最靠上的一段连续页面行；滚动条等窄条白像素量远小于页面。
  const whiteCount = new Array(height).fill(0);
  for (let y = 0; y < height; y++) {
    let n = 0;
    for (let x = 0; x < width; x++) if (isWhite((y * width + x) * 4)) n++;
    whiteCount[y] = n;
  }
  const pageRow = (y) => whiteCount[y] > width * 0.02;
  let y0 = -1, y1 = -1, darkRun = 0;
  for (let y = 0; y < height; y++) {
    if (pageRow(y)) { if (y0 < 0) y0 = y; y1 = y; darkRun = 0; }
    else if (y0 >= 0 && ++darkRun > 4) break; // 连续深灰行 = 页面间背景空隙
  }
  if (y0 < 0) return { ratio: 0, box: null };
  // 用页底附近的一行（通常是页边白带）取左右边界，避免表格/通栏色块干扰
  let rowPick = y1;
  for (let y = y1; y >= y0; y--) {
    if (whiteCount[y] > width * 0.5) { rowPick = y; break; }
  }
  let x0 = width, x1 = -1;
  for (let x = 0; x < width; x++) {
    if (isWhite((rowPick * width + x) * 4)) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
  }
  let ink = 0, area = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * width + x) * 4;
      area++;
      if (data[i] < 240 || data[i + 1] < 240 || data[i + 2] < 240) ink++;
    }
  }
  return { ratio: area ? ink / area : 0, box: { x0, y0, x1, y1 } };
}

/** 解析未压缩内容流里的文字：1 0 0 1 x y Tm <hex> Tj（hex 为 UTF-16BE 码元）。
 *  旋转元素的分组用 q / <a b c d e f> cm / Q 包裹，Tm 在局部坐标里；
 *  这里跟踪 cm 矩阵把文字原点换算回页面坐标，锚点 Y 才能和 DOM 对上。 */
function extractTextRuns(latin) {
  const runs = [];
  const ident = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  let ctm = ident;
  const stack = [];
  const apply = (m, x, y) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f });
  const re = /1 0 0 1 (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) Tm <([0-9A-Fa-f]+)> Tj/;
  for (const rawLine of latin.split('\n')) {
    const line = rawLine.trim();
    if (line === 'q') { stack.push(ctm); continue; }
    if (line === 'Q') { ctm = stack.pop() ?? ident; continue; }
    if (line.endsWith(' cm')) {
      const nums = line.slice(0, -3).trim().split(/\s+/).map(Number);
      if (nums.length === 6 && nums.every(Number.isFinite)) {
        const [a, b, c, d, e, f] = nums;
        // 当前坐标系再叠加本次 cm（顶层 q/cm 不嵌套，等价于直接替换）
        ctm = { a, b, c, d, e, f };
      }
      continue;
    }
    const m = re.exec(line);
    if (!m) continue;
    const hex = m[3];
    let text = '';
    for (let i = 0; i + 3 < hex.length; i += 4) text += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    const p = apply(ctm, Number(m[1]), Number(m[2]));
    runs.push({ x: p.x, y: p.y, text, hex });
  }
  return runs;
}

await fs.mkdir(OUT, { recursive: true });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
let pdfBytes;
let pageCountExpected;
let expectedAnchors;
let expectedGraphics;
let viewerShots = [];
try {
  const page = await browser.newPage();
  await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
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
    return { b64: btoa(bin), pages: pdf.pages, anchors, graphicStats, html: res.html, css: res.css, pageW: pan.width * 72 / 25.4, pageH: pan.height * 72 / 25.4 };
  }, fx);
  pdfBytes = new Uint8Array(Buffer.from(out.b64, 'base64'));
  pageCountExpected = out.pages;
  expectedAnchors = out.anchors;
  expectedGraphics = out.graphicStats;
  const pdfPath = path.join(OUT, 'default.pdf');
  await fs.writeFile(pdfPath, pdfBytes);

  // 画面验证：用真实 Chrome 内置 PDF 阅读器（PDFium）逐页打开 system-font PDF 截图。
  // 默认矢量 PDF 不嵌字形，pdfjs(Node) 没有系统字体会渲染成空白，不能代表阅读器效果。
  viewerShots = [];
  for (let i = 1; i <= out.pages; i++) {
    const vp = await browser.newPage();
    try {
      await vp.setViewport({
        width: Math.ceil((out.pageW * 96) / 72) + 100,
        height: Math.ceil((out.pageH * 96) / 72) + 100,
      });
      const url = 'file:///' + pdfPath.replace(/\\/g, '/') + `#page=${i}&zoom=100&toolbar=0`;
      await vp.goto(url, { waitUntil: 'networkidle0' }).catch(() => {});
      await new Promise((r) => setTimeout(r, 1800));
      const shot = await vp.screenshot({ type: 'png' });
      await fs.writeFile(path.join(OUT, `page-${i}.png`), shot);
      viewerShots.push({ index: i, shot });
    } finally {
      await vp.close();
    }
  }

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

// pdfjs 仅用于 operatorList（图形路径 / 图片比例），不用于渲染文字或提取文本
// （默认系统字体模式无嵌入字形，pdfjs(Node) 无法渲染中文，提取文本也不可靠）。
const doc = await pdfjs.getDocument({ data: pdfBytes }).promise;

const problems = [];

if (doc.numPages !== pageCountExpected) {
  problems.push(`页数不一致：渲染器 ${pageCountExpected} / PDF ${doc.numPages}`);
}
for (const { index, shot } of viewerShots) {
  const { ratio } = await pageInkRatio(shot);
  // 阈值只抓「整片空白」（如中文整页消失）。尾部签字页本就稀疏（~0.4%），属正常；
  // 布局上下颠倒与否由后面的内容流锚点 Y 核对。
  if (ratio < 0.002) problems.push(`第 ${index} 页墨迹占比 ${(ratio * 100).toFixed(2)}%，疑似整页空白`);
  console.log(`第 ${index} 页（Chrome 阅读器）：墨迹 ${(ratio * 100).toFixed(2)}% → ${path.join(OUT, `page-${index}.png`)}`);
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

// 位置核对：直接解析内容流里的 Tm/Tj（UTF-16BE hex），y 必须接近离屏 DOM 的真实 y。
// 直接抓「Y 多翻转一次 → 整页上下颠倒」——那种情况下墨迹占比正常，只有位置核对能抓到。
const latinBytes = Buffer.from(rawBytes).toString('latin1');
const runs = extractTextRuns(latinBytes);
if (!runs.length) problems.push('PDF 内容流里没有任何文字 run（Tm/Tj）');
if (runs.some((r) => r.text.includes('\u0000'))) {
  problems.push('PDF 文本层出现 NUL 占位（0000）：有字符未编码，阅读器里会是空白');
}
if (!/\/Encoding \/UniGB-UCS2-H/.test(latinBytes)) problems.push('字体缺少 UniGB-UCS2-H 编码（中文无法按标准方式显示）');
if (!/\/ToUnicode/.test(latinBytes)) problems.push('字体缺少 ToUnicode（文本不可复制 / 搜索）');
if (/\/FontFile2/.test(latinBytes)) problems.push('默认矢量 PDF 不应内嵌字体子集（FontFile2）');

// 从 DOM 锚点里取最靠上和最靠下的各 2 个（通用，不写死文字）。
// 优先取 ≥8 字的独特文本；全是短单元格的模板（如 template7）退而取 ≥4 字。
const sorted = [...expectedAnchors].sort((a, b) => b.y - a.y);
let edge = [sorted[0], sorted[1], sorted[sorted.length - 2], sorted[sorted.length - 1]]
  .filter((a) => a && a.text.length >= 8);
if (!edge.length) {
  edge = [sorted[0], sorted[1], sorted[sorted.length - 2], sorted[sorted.length - 1]]
    .filter((a) => a && a.text.length >= 4);
}
let checked = 0;
for (const pick of edge) {
  const needle = pick.text.slice(0, 12);
  let match = runs.find((r) => r.text.trim().startsWith(needle));
  if (!match && pick.text.length >= 6) {
    const short = pick.text.slice(0, 6);
    match = runs.find((r) => r.text.includes(short));
  }
  if (!match) {
    console.log(`  锚点「${pick.text.slice(0, 16)}」在内容流文本里未匹配（跳过）`);
    continue;
  }
  checked++;
  const actual = match.y; // PDF y，原点左下
  const diff = Math.abs(actual - pick.y);
  if (diff > 15) {
    problems.push(`锚点「${pick.text.slice(0, 16)}」Y 偏差 ${diff.toFixed(1)}pt（DOM ${pick.y.toFixed(1)} / PDF ${actual.toFixed(1)}）——疑似上下翻转或坐标错位`);
  } else {
    console.log(`锚点「${pick.text.slice(0, 16)}」Y 对齐：DOM ${pick.y.toFixed(1)} / PDF ${actual.toFixed(1)} pt`);
  }
}
if (checked === 0) problems.push('没有任何锚点能在内容流文本里匹配，无法核对位置');
if (problems.length) {
  console.error('PDF 视觉检查失败：\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log('PDF 视觉检查通过：Chrome 阅读器画面非空白，文本层完整且位置正确');
