/**
 * 流式生成光栅 PDF 的实测脚本（保留供后续优化参考）。
 * 同一套 12 类元素模板、同一套分组截图，只把「攒在 jsPDF 里最后拼」换成「按页写 PDF 字节」。
 * 写出实现见 tools/stream-pdf.mjs。
 * sink=parts：浏览器内把 Uint8Array 分片攒进数组，最后 new Blob(parts)
 * sink=disk ：浏览器每产出一页 JPEG 就发给 Node 直接追加到文件，浏览器不保留 PDF 字节
 */
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';
import { StreamPdfWriter, base64ToBytes } from './stream-pdf.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, '.tmp/perf');
const BASE = process.env.PERF_BASE ?? 'http://127.0.0.1:5188';
const CHROME = findChrome();
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const ASYNC_DELAY = 120;
const MAX_CANVAS_SIDE = 16384;
const MAX_CANVAS_AREA = 268_435_456;

const ARGS = process.argv.slice(2);
const arg = (name, def) => {
  const hit = ARGS.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
};
const PAGES_LIST = arg('pages-list', '1300,1600,2000').split(',').map(Number);
const SINK = arg('sink', 'parts');
const TIMEOUT_MS = Number(arg('timeout', '300000'));
const OUT_DIR = path.join(ROOT, arg('out-dir', 'perf-output/stream'));
const QUALITY = Number(arg('quality', '0.92'));

function makeTemplate() {
  const el = (type, options, title) => ({
    options: { fixed: 'true', ...options },
    printElementType: { type, title: title ?? type },
  });
  const columns = [
    { title: '序号', field: 'c1', width: 70, checked: true },
    { title: '品名', field: 'c2', width: 130, checked: true },
    { title: '规格', field: 'c3', width: 90, checked: true },
    { title: '数量', field: 'c4', width: 70, checked: true },
    { title: '单价', field: 'c5', width: 80, checked: true },
    { title: '金额', field: 'c6', width: 80, checked: true },
  ];
  return {
    panels: [{
      index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 780,
      printElements: [
        el('text', { left: 24, top: 16, width: 240, height: 24, title: '标题', fontSize: 14, fontWeight: '700', field: 'name', textAlign: 'left' }, '文本'),
        el('longText', { left: 280, top: 16, width: 280, height: 55, title: '备注', fontSize: 9, lineHeight: 13, field: 'remark', textAlign: 'left' }, '长文本'),
        el('image', { left: 24, top: 78, width: 70, height: 55, title: '静态图片', src: PNG, fit: 'contain' }, '图片'),
        el('image', { left: 104, top: 78, width: 70, height: 55, title: '异步图片', src: 'async://photo-0001', fit: 'contain' }, '图片'),
        el('barcode', { left: 190, top: 78, width: 140, height: 40, title: '条形码', field: 'code', barcodeType: 'code128', hideTitle: 'true' }, '条形码'),
        el('qrcode', { left: 345, top: 78, width: 70, height: 70, title: '二维码', field: 'url', hideTitle: 'true' }, '二维码'),
        el('seal', { left: 440, top: 68, width: 120, height: 100, title: '印章' }, '电子印章'),
        el('hline', { left: 24, top: 160, width: 540, height: 9, title: '横线', borderStyle: 'solid' }, '横线'),
        el('vline', { left: 24, top: 175, width: 9, height: 25, title: '竖线', borderStyle: 'solid' }, '竖线'),
        el('rect', { left: 45, top: 175, width: 100, height: 25, title: '矩形', borderWidth: 1 }, '矩形'),
        el('oval', { left: 160, top: 175, width: 60, height: 25, title: '椭圆', borderWidth: 1 }, '椭圆'),
        el('html', {
          left: 235, top: 168, width: 320, height: 40, title: 'HTML',
          formatter: 'function(){ return "<div style=\\"padding:4px;border:1px dashed #999;font-size:9pt\\">HTML 元素：常规配置</div>" }',
        }, 'html'),
        {
          options: {
            left: 36, top: 210, width: 520, title: '明细表', field: 'rows',
            fontSize: 9, borderColor: '#000000', tableHeaderRepeat: 'page', columns,
          },
          printElementType: { type: 'table', title: '表格' },
        },
      ],
    }],
  };
}

function makeData(rowCount) {
  const rows = [];
  for (let i = 0; i < rowCount; i++) {
    rows.push({ c1: String(i + 1), c2: `常规商品名称-${i + 1}`, c3: 'A4/标准', c4: '2', c5: '125.00', c6: '250.00' });
  }
  return {
    name: '性能测试单据',
    remark: '这是一段常规配置的长文本，用来触发换行与高度测量。包含中文、数字 12345 和英文 sample text。',
    code: 'HP202612230001',
    url: 'https://example.com/order/HP202612230001',
    rows,
  };
}

async function launch() {
  return puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--js-flags=--max-old-space-size=6144'],
    protocolTimeout: Math.max(TIMEOUT_MS + 60000, 120000),
  });
}

async function preparePage(browser, savePath) {
  const page = await browser.newPage();
  await page.goto(`${BASE}/tools/_perf.html`, { waitUntil: 'domcontentloaded' });
  if (savePath) fsSync.writeFileSync(savePath, '');
  return page;
}

async function probeLayout(page, rowCount) {
  const template = makeTemplate();
  const data = makeData(rowCount);
  return page.evaluate(async ({ template, data, png, delay }) => {
    const { renderTemplate } = await import('/packages/render-html/src/index.ts');
    const { CanvasMeasurer, DomHtmlMeasurer, InlineRunner } = await import('/packages/core/src/index.ts');
    await import('/packages/elements/src/index.ts');
    const res = await renderTemplate(template, data, {
      runner: new InlineRunner(),
      measurer: new CanvasMeasurer(),
      htmlMeasurer: new DomHtmlMeasurer(),
      resolveImageSrc: async (raw) => {
        await new Promise((r) => setTimeout(r, delay));
        return raw.startsWith('async://') ? png : raw;
      },
    });
    return { pages: res.pages.length };
  }, { template, data, png: PNG, delay: ASYNC_DELAY });
}

async function calibrateRows(page, target) {
  let rows = Math.round(target * 41.9);
  let best = { rows, pages: 0, exact: false };
  for (let i = 0; i < 4; i++) {
    const r = await probeLayout(page, rows);
    best = { rows, pages: r.pages, exact: r.pages === target };
    if (best.exact) return best;
    const next = Math.round(rows * target / Math.max(1, r.pages));
    if (next === rows) break;
    rows = next;
  }
  return best;
}

/** 浏览器内：分组截图 + 流式组装（sink=parts 或 disk） */
async function generateStream(page, { rowCount, sink, savePath }) {
  const template = makeTemplate();
  const data = makeData(rowCount);
  let writer = null;
  let fd = null;

  if (sink === 'disk') {
    writer = new StreamPdfWriter(595.28, 841.89, async (u8) => {
      await fs.appendFile(savePath, u8);
    });
    await writer.start();
    await page.exposeFunction('__streamJpeg', async (b64, w, h) => {
      await writer.addJpegPage(base64ToBytes(b64), w, h);
    });
  } else {
    await page.exposeFunction('__perfSaveChunk', (b64) => {
      fsSync.appendFileSync(savePath, Buffer.from(b64, 'base64'));
    });
  }

  const r = await page.evaluate(async ({ template, data, png, delay, sink, quality, maxSide, maxArea }) => {
    const { renderTemplate } = await import('/packages/render-html/src/index.ts');
    const { CanvasMeasurer, DomHtmlMeasurer, InlineRunner } = await import('/packages/core/src/index.ts');
    const { StreamPdfWriter } = await import('/tools/stream-pdf.mjs');
    const { fitImageIntoBox, objectPositionOf } = await import('/packages/render-html/src/image-fit.ts');
    const { default: html2canvas } = await import('/@id/html2canvas');
    await import('/packages/elements/src/index.ts');

    const t0 = performance.now();
    const res = await renderTemplate(template, data, {
      runner: new InlineRunner(),
      measurer: new CanvasMeasurer(),
      htmlMeasurer: new DomHtmlMeasurer(),
      resolveImageSrc: async (raw) => {
        await new Promise((r) => setTimeout(r, delay));
        return raw.startsWith('async://') ? png : raw;
      },
    });
    const layoutMs = performance.now() - t0;
    const pageSize = { widthPt: res.pages[0].width, heightPt: res.pages[0].height };
    const scale = res.pages.length >= 50 ? 1.5 : 2;

    const tPdf = performance.now();
    let parts = [];
    let writer = null;
    if (sink === 'parts') {
      writer = new StreamPdfWriter(pageSize.widthPt, pageSize.heightPt, async (u8) => { parts.push(u8); });
      await writer.start();
    }

    const host = document.createElement('div');
    host.id = '__hp_pdf_host__';
    host.style.cssText = 'position:fixed;left:-10000px;top:0;background:#fff;z-index:-1;pointer-events:none;';
    host.innerHTML = `<style>${res.css}</style>${res.html}`;
    document.body.appendChild(host);

    // 与 pdf.ts 相同的表格边框处理
    for (const table of host.querySelectorAll('table')) {
      const rows = Array.from(table.rows);
      if (!rows.length) continue;
      const colgroupCols = table.querySelectorAll(':scope > colgroup > col').length;
      const rowCols = rows.map((tr) => Array.from(tr.children).reduce((n, el) => n + (el instanceof HTMLTableCellElement ? Math.max(1, el.colSpan || 1) : 0), 0));
      const colCount = Math.max(colgroupCols, ...rowCols, 1);
      const grid = rows.map(() => Array(colCount).fill(null));
      const placed = [];
      rows.forEach((tr, r) => {
        const trStyle = tr.style;
        const trEdge = trStyle.border || '';
        let c = 0;
        for (const child of Array.from(tr.children)) {
          if (!(child instanceof HTMLTableCellElement)) continue;
          while (c < colCount && grid[r][c]) c++;
          const rowSpan = Math.max(1, child.rowSpan || 1);
          const colSpan = Math.max(1, child.colSpan || 1);
          placed.push({ cell: child, row: r, col: c, rowSpan, colSpan,
            left: child.style.borderLeft || trStyle.borderLeft || trEdge,
            right: child.style.borderRight || trStyle.borderRight || trEdge,
            top: child.style.borderTop || trStyle.borderTop || trEdge,
            bottom: child.style.borderBottom || trStyle.borderBottom || trEdge });
          for (let rr = r; rr < Math.min(r + rowSpan, rows.length); rr++)
            for (let cc = c; cc < Math.min(c + colSpan, colCount); cc++) grid[rr][cc] = child;
          c += colSpan;
        }
        trStyle.border = trStyle.borderLeft = trStyle.borderRight = trStyle.borderTop = trStyle.borderBottom = '';
      });
      for (const p of placed) {
        const s = p.cell.style;
        s.border = s.borderLeft = s.borderRight = s.borderTop = s.borderBottom = '';
        if (p.left) s.borderLeft = p.left;
        if (p.top) s.borderTop = p.top;
        if (p.col + p.colSpan === colCount && p.right) s.borderRight = p.right;
        if (Math.min(p.row + p.rowSpan, rows.length) === rows.length && p.bottom) s.borderBottom = p.bottom;
      }
    }

    if (document.fonts) await document.fonts.ready;
    await Promise.all(Array.from(host.querySelectorAll('img')).map((img) => img.complete ? Promise.resolve() : new Promise((r) => { img.onload = img.onerror = r; })));
    const pages = Array.from(host.querySelectorAll('.hp-page'));

    // 图片 fit 预渲染（与 pdf.ts 相同，复制精简版）
    const pending = [];
    for (const img of Array.from(host.querySelectorAll('img'))) {
      const natW = img.naturalWidth, natH = img.naturalHeight;
      if (!natW || !natH) continue;
      const rect = img.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const cs = getComputedStyle(img);
      const fit = cs.objectFit || 'fill';
      const [posX, posY] = objectPositionOf(cs.objectPosition || undefined, rect.width, rect.height);
      const factor = Math.max(1, Math.min(3, scale));
      const box = fitImageIntoBox(natW, natH, rect.width, rect.height, fit, posX, posY);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(rect.width * factor));
      canvas.height = Math.max(1, Math.round(rect.height * factor));
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      try {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, box.x * factor, box.y * factor, box.width * factor, box.height * factor);
        const dataUrl = canvas.toDataURL('image/png');
        img.style.objectFit = 'fill';
        pending.push(new Promise((resolve) => {
          img.onload = img.onerror = () => resolve();
          img.src = dataUrl;
          if (img.complete && img.naturalWidth) resolve();
        }));
      } catch {}
    }
    await Promise.all(pending);

    const dims = pages.map((p) => ({ w: p.offsetWidth || 1, h: p.offsetHeight || 1 }));
    host.querySelector('.hp-root')?.remove();

    let i = 0, groups = 0, maxBatch = 0;
    while (i < pages.length) {
      const first = pages[i];
      const cw = dims[i].w, ch = dims[i].h;
      const byArea = Math.sqrt(maxArea / (cw * ch));
      const bySide = Math.min(maxSide / cw, maxSide / ch);
      const effective = Math.max(0.5, Math.min(scale, byArea, bySide));
      const pw = Math.ceil(cw * effective), ph = Math.ceil(ch * effective);
      const cols = Math.max(1, Math.floor((maxSide - 2) / pw));
      const rows = Math.max(1, Math.floor((maxSide - 2) / ph));
      const byCanvasArea = Math.max(1, Math.floor((maxArea * 0.96) / (pw * ph)));
      const capacity = Math.min(cols * rows, byCanvasArea, pages.length - i);
      let count = 1;
      while (count < capacity && Math.abs(dims[i + count].w - cw) <= 1 && Math.abs(dims[i + count].h - ch) <= 1) count++;

      const batchPages = pages.slice(i, i + count);
      let canvas, colsUsed = 1, rowsUsed = 1;
      if (count > 1) {
        colsUsed = Math.min(cols, count);
        rowsUsed = Math.ceil(count / colsUsed);
        const batchEl = document.createElement('div');
        batchEl.style.cssText = `display:grid;grid-template-columns:repeat(${colsUsed},${cw}px);grid-auto-rows:${ch}px;gap:0;width:${colsUsed * cw}px;height:${rowsUsed * ch}px;margin:0;padding:0;`;
        for (const p of batchPages) { p.style.margin = '0'; p.style.boxShadow = 'none'; batchEl.appendChild(p); }
        host.appendChild(batchEl);
        try {
          canvas = await html2canvas(batchEl, { scale: effective, backgroundColor: '#ffffff', useCORS: true, logging: false, width: colsUsed * cw, height: rowsUsed * ch });
        } finally { batchEl.remove(); }
      } else {
        canvas = await html2canvas(first, { scale: effective, backgroundColor: '#ffffff', useCORS: true, logging: false, width: cw, height: ch });
      }
      groups++;
      if (count > maxBatch) maxBatch = count;
      const cellW = Math.floor(canvas.width / colsUsed);
      const cellH = Math.floor(canvas.height / rowsUsed);
      const cell = count > 1 ? document.createElement('canvas') : canvas;
      const cellCtx = count > 1 ? cell.getContext('2d') : null;
      if (count > 1) { cell.width = cellW; cell.height = cellH; }

      try {
        for (let k = 0; k < count; k++) {
          if (count > 1 && cellCtx) {
            cellCtx.clearRect(0, 0, cellW, cellH);
            cellCtx.drawImage(canvas, (k % colsUsed) * cellW, Math.floor(k / colsUsed) * cellH, cellW, cellH, 0, 0, cellW, cellH);
          }
          const b64 = cell.toDataURL('image/jpeg', quality).slice('data:image/jpeg;base64,'.length);
          if (sink === 'disk') {
            await window.__streamJpeg(b64, cellW, cellH);
          } else {
            const s = atob(b64);
            const u8 = new Uint8Array(s.length);
            for (let x = 0; x < s.length; x++) u8[x] = s.charCodeAt(x);
            await writer.addJpegPage(u8, cellW, cellH);
          }
          if (pages.length > 20) batchPages[k].innerHTML = '';
        }
      } finally {
        if (count > 1) { cell.width = 0; cell.height = 0; }
        canvas.width = 0; canvas.height = 0;
      }
      i += count;
    }
    host.innerHTML = '';
    const pdfMs = performance.now() - tPdf;

    let bytes = 0;
    if (sink === 'parts') {
      await writer.finish();
      const blob = new Blob(parts, { type: 'application/pdf' });
      bytes = blob.size;
      const reader = blob.stream().getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = new Uint8Array(value);
        let bin = '';
        for (let j = 0; j < chunk.length; j += 32768) bin += String.fromCharCode.apply(null, chunk.subarray(j, j + 32768));
        await window.__perfSaveChunk(btoa(bin));
      }
      parts = [];
    }
    return {
      pageCount: res.pages.length, layoutMs, pdfMs, bytes,
      groups, maxBatch,
      usedHeapMB: (performance.memory?.usedJSHeapSize ?? 0) / 1048576,
    };
  }, { template, data, png: PNG, delay: ASYNC_DELAY, sink, quality: QUALITY, maxSide: MAX_CANVAS_SIDE, maxArea: MAX_CANVAS_AREA });

  if (sink === 'disk') {
    const fin = await writer.finish();
    r.bytes = fin.bytes;
    r.objects = fin.objects;
  }
  return r;
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  await fs.mkdir(OUT_DIR, { recursive: true });
  const records = [];
  let browser = await launch();
  let page = await preparePage(browser, null);

  for (const target of PAGES_LIST) {
    const label = `stream-${SINK}-${target}p`;
    const savePath = path.join(OUT_DIR, `${label}.pdf`);
    const cal = await calibrateRows(page, target);
    await page.close().catch(() => {});
    page = await preparePage(browser, savePath);
    const start = Date.now();
    let killer;
    try {
      const r = await Promise.race([
        generateStream(page, { rowCount: cal.rows, sink: SINK, savePath }),
        new Promise((_, reject) => {
          killer = setTimeout(() => {
            try { browser.process()?.kill('SIGKILL'); } catch {}
            reject(new Error(`TIMEOUT ${TIMEOUT_MS}ms`));
          }, TIMEOUT_MS);
        }),
      ]);
      clearTimeout(killer);
      records.push({ label, target, calRows: cal.rows, ...r, wallMs: Date.now() - start });
      console.log(`${label}: rows=${cal.rows} pages=${r.pageCount} layout=${r.layoutMs.toFixed(0)}ms pdf=${r.pdfMs.toFixed(0)}ms bytes=${r.bytes} groups=${r.groups} maxBatch=${r.maxBatch} heap=${r.usedHeapMB?.toFixed(0)}MB wall=${Date.now() - start}ms`);
    } catch (e) {
      clearTimeout(killer);
      const msg = String(e?.message ?? e);
      records.push({ label, target, calRows: cal.rows, error: msg, wallMs: Date.now() - start });
      console.log(`${label}: FAILED ${msg} wall=${Date.now() - start}ms`);
      break;
    }
  }
  await fs.writeFile(path.join(OUT, `probe-stream-${SINK}.json`), JSON.stringify({ sink: SINK, records }, null, 2));
  await browser.close().catch(() => {});
}

main().catch((e) => { console.error(e); process.exit(1); });
