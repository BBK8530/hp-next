/**
 * 对比三种 PDF 组装方式（截图部分完全相同）：
 *
 *   jspdf  = 现有做法：主线程 jsPDF 逐页 addImage，最后 output('blob')
 *   stream = 主线程 StreamPdfWriter 逐页追加字节，最后 new Blob(parts)
 *   worker = 主线程切出每页 JPEG 交给 Worker，Worker 里 StreamPdfWriter 逐页追加并回传 Blob
 *
 * 三者都不落盘写流，最终都在浏览器里拿到完整 Blob 再下载。
 * 用法：
 *   node tools/perf-worker-pdf.mjs
 *   node tools/perf-worker-pdf.mjs --pages=50,100,200 --modes=jspdf,stream,worker
 *
 * 输出：perf-output/worker/report.json 与对应 pdf 文件
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'perf-output/worker');
const BASE = process.env.PERF_BASE ?? 'http://127.0.0.1:5178';
const CHROME = findChrome();
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const ASYNC_DELAY = 120;
const QUALITY = 0.92;
const MAX_CANVAS_SIDE = 16384;
const MAX_CANVAS_AREA = 268_435_456;
const LARGE_DOC_PAGES = 50;
const LARGE_DOC_SCALE = 1.5;

const argv = process.argv.slice(2);
const arg = (name, def) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? def;
const STEPS = arg('pages', '50,100,200').split(',').map(Number);
const MODES = arg('modes', 'jspdf,stream,worker').split(',');
const MAX_BATCH = arg('max-batch', '') ? Number(arg('max-batch', '')) : undefined;
const TIMEOUT_MS = Number(arg('timeout', '300000'));
const SAMPLE_PAGES = Number(arg('samples', '8'));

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

async function initPage(browser, saveFn) {
  const page = await browser.newPage();
  await page.goto(`${BASE}/designer.html`, { waitUntil: 'domcontentloaded' });
  await page.exposeFunction('__perfSavePdf', saveFn);
  await page.evaluate(async () => {
    const { GlobalWorkerOptions } = await import('/node_modules/pdfjs-dist/build/pdf.mjs');
    GlobalWorkerOptions.workerSrc = '/node_modules/pdfjs-dist/build/pdf.worker.mjs';
  });
  return page;
}

async function calibrateRows(page, target, rowsPerPage) {
  let rows = Math.max(1, Math.round(target * rowsPerPage));
  let pages = 0;
  for (let i = 0; i < 5; i++) {
    pages = await page.evaluate(async ({ template, data, png, delay }) => {
      const { renderTemplate } = await import('/packages/render-html/src/index.ts');
      const { CanvasMeasurer, DomHtmlMeasurer, InlineRunner } = await import('/packages/core/src/index.ts');
      await import('/packages/elements/src/index.ts');
      const res = await renderTemplate(template, data, {
        runner: new InlineRunner(), measurer: new CanvasMeasurer(), htmlMeasurer: new DomHtmlMeasurer(),
        resolveImageSrc: async (raw) => { await new Promise((r) => setTimeout(r, delay)); return raw.startsWith('async://') ? png : raw; },
      });
      return res.pages.length;
    }, { template: makeTemplate(), data: makeData(rows), png: PNG, delay: ASYNC_DELAY });
    if (pages === target || pages < 1) break;
    const next = Math.max(1, Math.round(rows * target / pages));
    if (next === rows) break;
    rows = next;
  }
  return { rows, pages, rowsPerPage: rows / Math.max(1, pages) };
}

async function generate(page, rowCount, mode, name) {
  const r = await page.evaluate(async (cfg) => {
    const { template, data, png, delay, mode, maxBatchPages, name, quality, maxSide, maxArea, largePages, largeScale } = cfg;
    const { renderTemplate, renderPdf } = await import('/packages/render-html/src/index.ts');
    const { CanvasMeasurer, DomHtmlMeasurer, InlineRunner } = await import('/packages/core/src/index.ts');
    await import('/packages/elements/src/index.ts');
    const { StreamPdfWriter } = await import('/tools/stream-pdf.mjs');

    const t0 = performance.now();
    const res = await renderTemplate(template, data, {
      runner: new InlineRunner(),
      measurer: new CanvasMeasurer(),
      htmlMeasurer: new DomHtmlMeasurer(),
      resolveImageSrc: async (raw) => { await new Promise((r) => setTimeout(r, delay)); return raw.startsWith('async://') ? png : raw; },
    });
    const htmlMs = performance.now() - t0;
    const pageSize = { widthPt: res.pages[0].width, heightPt: res.pages[0].height };

    const tPdf = performance.now();
    let blob;
    const timing = { prepareMs: 0, shotMs: 0, encodeMs: 0, appendMs: 0, workerAppendMs: 0, handoffMs: 0, outputMs: 0 };
    let groups = 0;
    let maxBatch = 0;
    let notes = [];
    let clampedPages = 0;

    if (mode === 'jspdf') {
      const phaseLog = [];
      const out = await renderPdf(res.html, pageSize, {
        css: res.css,
        maxBatchPages,
        onPhase: (phase, ms) => phaseLog.push({ phase, ms }),
      });
      blob = out.blob;
      notes = out.notes;
      clampedPages = out.clampedPages.length;
      timing.prepareMs = phaseLog.find((x) => x.phase === 'prepare')?.ms ?? 0;
      timing.rasterMs = phaseLog.find((x) => x.phase === 'raster')?.ms ?? 0;
      timing.assembleMs = phaseLog.find((x) => x.phase === 'assemble')?.ms ?? 0;
    } else {
      const cssText = `${res.css}\n.hp-page{margin:0}`;
      const host = document.createElement('div');
      host.id = '__hp_pdf_host__';
      host.style.cssText = 'background:#fff;';
      const wrap = document.createElement('div');
      wrap.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;z-index:-1;pointer-events:none;';
      wrap.appendChild(host);
      document.body.appendChild(wrap);
      host.innerHTML = `<style>${cssText}</style>${res.html}`;

      let writer = null;
      let parts = [];
      let worker = null;
      let waitPageDone = null;
      let waitTimer = null;
      const waitWorker = (timeoutMs) => new Promise((resolve, reject) => {
        waitPageDone = () => { clearTimeout(waitTimer); resolve(); };
        waitTimer = setTimeout(() => reject(new Error('等待 Worker 响应超时')), timeoutMs);
      });

      const rasterizeForeignObject = async (element, css, width, height, scale) => {
        const w = Math.max(1, Math.floor(width * scale));
        const h = Math.max(1, Math.floor(height * scale));
        const content = new XMLSerializer().serializeToString(element);
        const escapedCss = css.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const markup =
          `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px;height:${height}px">` +
          `<style>${escapedCss}</style>${content}</div>`;
        const svg =
          `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
          `<foreignObject width="100%" height="100%" x="${scale}" y="${scale}" externalResourcesRequired="true">` +
          `${markup}</foreignObject></svg>`;
        const img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        await new Promise((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('SVG 光栅化失败'));
        });
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('无法创建 2D context');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        return canvas;
      };

      try {
        if (document.fonts) await document.fonts.ready;
        await Promise.all(
          Array.from(host.querySelectorAll('img')).map((img) =>
            img.complete ? Promise.resolve() : new Promise((r) => { img.onload = img.onerror = r; }),
          ),
        );
        const pages = Array.from(host.querySelectorAll('.hp-page'));
        if (!pages.length) throw new Error('没有可输出的页面');

        let scale = 2;
        if (!maxBatchPages && pages.length >= largePages && scale > largeScale) {
          scale = largeScale;
          notes.push(`${pages.length} 页大文档，光栅倍率降到 ${largeScale}`);
        }
        const dims = pages.map((p) => ({ w: p.offsetWidth || 1, h: p.offsetHeight || 1 }));
        host.querySelector('.hp-root')?.remove();
        timing.prepareMs = performance.now() - tPdf;

        if (mode === 'stream') {
          writer = new StreamPdfWriter(pageSize.widthPt, pageSize.heightPt, async (u8) => { parts.push(u8); });
          await writer.start();
        } else {
          worker = new Worker('/tools/perf-pdf-worker.mjs', { type: 'module' });
          await new Promise((resolve, reject) => {
            worker.onmessage = (e) => {
              const msg = e.data;
              if (msg.type === 'started') resolve();
              else if (msg.type === 'pageDone') {
                timing.workerAppendMs = msg.appendMs;
                waitPageDone?.();
              } else if (msg.type === 'done') {
                timing.workerAppendMs = msg.appendMs;
                timing.outputMs = msg.outputMs;
                blob = msg.blob;
                waitPageDone?.();
              } else if (msg.type === 'error') reject(new Error(msg.message));
            };
            worker.onerror = (e) => reject(new Error(e.message || 'Worker 出错'));
            worker.postMessage({ type: 'start', pageSize });
          });
        }

        let i = 0;
        while (i < pages.length) {
          const first = pages[i];
          const cw = dims[i]?.w ?? (first.offsetWidth || 1);
          const ch = dims[i]?.h ?? (first.offsetHeight || 1);
          const byArea = Math.sqrt(maxArea / (cw * ch));
          const bySide = Math.min(maxSide / cw, maxSide / ch);
          const effective = Math.max(0.5, Math.min(scale, byArea, bySide));
          if (effective < scale - 1e-6) clampedPages++;
          const pw = Math.ceil(cw * effective);
          const ph = Math.ceil(ch * effective);
          const cols = Math.max(1, Math.floor((maxSide - 2) / pw));
          const rows = Math.max(1, Math.floor((maxSide - 2) / ph));
          const byCanvasArea = Math.max(1, Math.floor((maxArea * 0.96) / (pw * ph)));
          const capacity = Math.min(
            cols * rows, byCanvasArea,
            maxBatchPages ?? Number.POSITIVE_INFINITY,
            pages.length - i,
          );
          let count = 1;
          if (capacity > 1) {
            while (count < capacity && i + count < pages.length) {
              const p = pages[i + count];
              if (Math.abs((dims[i + count]?.w ?? 1) - cw) > 1 || Math.abs((dims[i + count]?.h ?? 1) - ch) > 1) break;
              count++;
            }
          }
          const batchPages = pages.slice(i, i + count);
          let colsUsed = 1;
          let rowsUsed = 1;
          let batchEl = null;
          if (count > 1) {
            colsUsed = Math.min(cols, count);
            rowsUsed = Math.ceil(count / colsUsed);
            batchEl = document.createElement('div');
            batchEl.style.cssText =
              `display:grid;grid-template-columns:repeat(${colsUsed},${cw}px);` +
              `grid-auto-rows:${ch}px;gap:0;width:${colsUsed * cw}px;height:${rowsUsed * ch}px;margin:0;padding:0;`;
            for (const p of batchPages) {
              p.style.margin = '0';
              p.style.boxShadow = 'none';
              batchEl.appendChild(p);
            }
            host.appendChild(batchEl);
          }
          const shotEl = batchEl ?? first;
          const shotW = batchEl ? colsUsed * cw : cw;
          const shotH = batchEl ? rowsUsed * ch : ch;
          const tShot = performance.now();
          let canvas;
          try {
            canvas = await rasterizeForeignObject(shotEl, cssText, shotW, shotH, effective);
          } finally {
            batchEl?.remove();
          }
          timing.shotMs += performance.now() - tShot;
          groups++;
          if (count > maxBatch) maxBatch = count;

          const cellW = Math.floor(canvas.width / colsUsed);
          const cellH = Math.floor(canvas.height / rowsUsed);
          const cell = count > 1 ? document.createElement('canvas') : canvas;
          const cellCtx = count > 1 ? cell.getContext('2d') : null;
          if (count > 1) { cell.width = cellW; cell.height = cellH; }

          try {
            for (let k = 0; k < count; k++) {
              const globalIdx = i + k;
              if (count > 1 && cellCtx) {
                cellCtx.clearRect(0, 0, cellW, cellH);
                cellCtx.drawImage(canvas, (k % colsUsed) * cellW, Math.floor(k / colsUsed) * cellH, cellW, cellH, 0, 0, cellW, cellH);
              }
              const tEnc = performance.now();
              const jpegBlob = await new Promise((resolve) => cell.toBlob(resolve, 'image/jpeg', quality));
              const jpeg = new Uint8Array(await jpegBlob.arrayBuffer());
              timing.encodeMs += performance.now() - tEnc;

              const tApp = performance.now();
              if (mode === 'stream') {
                await writer.addJpegPage(jpeg, cellW, cellH);
              } else {
                const p = waitWorker(30000);
                worker.postMessage({ type: 'page', index: globalIdx, jpeg, imgW: cellW, imgH: cellH }, [jpeg.buffer]);
                await p;
              }
              timing.appendMs += performance.now() - tApp;
              if (pages.length > 20) batchPages[k].innerHTML = '';
            }
          } finally {
            if (count > 1) { cell.width = 0; cell.height = 0; }
            canvas.width = 0;
            canvas.height = 0;
          }
          i += count;
        }
        notes.push(`分 ${groups} 组截图，单组最多 ${maxBatch} 页`);
        if (mode === 'stream') {
          const tOut = performance.now();
          await writer.finish();
          blob = new Blob(parts, { type: 'application/pdf' });
          timing.outputMs = performance.now() - tOut;
          parts = [];
          writer = null;
        } else {
          const p = waitWorker(30000);
          worker.postMessage({ type: 'finish' });
          await p;
          worker.terminate();
          worker = null;
        }
      } finally {
        worker?.terminate();
        host.innerHTML = '';
        wrap.remove();
      }
    }

    const pdfMs = performance.now() - tPdf;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    window.__lastPdfBytes = bytes;
    let bin = '';
    for (let j = 0; j < bytes.length; j += 32768) {
      bin += String.fromCharCode.apply(null, bytes.subarray(j, j + 32768));
    }
    await window.__perfSavePdf(name, btoa(bin));

    return {
      pageCount: res.pages.length,
      htmlMs: Math.round(htmlMs),
      pdfMs: Math.round(pdfMs),
      ...Object.fromEntries(Object.entries(timing).map(([k, v]) => [k, Math.round(v)])),
      bytes: bytes.length,
      groups,
      maxBatch,
      notes,
      clampedPages,
      heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576),
    };
  }, {
    template: makeTemplate(), data: makeData(rowCount), png: PNG, delay: ASYNC_DELAY,
    mode, maxBatchPages: MAX_BATCH, name, quality: QUALITY,
    maxSide: MAX_CANVAS_SIDE, maxArea: MAX_CANVAS_AREA,
    largePages: LARGE_DOC_PAGES, largeScale: LARGE_DOC_SCALE,
  });

  const file = path.join(OUT, `${name}.pdf`);
  const fileBytes = await fs.readFile(file);
  const imageObjects = (fileBytes.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length;
  return { ...r, imageObjects, file: path.relative(ROOT, file) };
}

/** 用 pdfjs 确认生成的 PDF 页数正确、能正常打开和渲染 */
async function measureReader(page) {
  return page.evaluate(async () => {
    const { getDocument } = await import('/node_modules/pdfjs-dist/build/pdf.mjs');
    const bytes = window.__lastPdfBytes;
    const t0 = performance.now();
    const doc = await getDocument({ data: bytes, useSystemFonts: true }).promise;
    const openMs = performance.now() - t0;
    const total = doc.numPages;
    const n = Math.min(8, total);
    const idx = new Set();
    for (let i = 0; i < n; i++) {
      idx.add(Math.min(total, Math.max(1, Math.round(1 + i * (total - 1) / Math.max(1, n - 1)))));
    }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const renderMs = [];
    for (const pno of idx) {
      const p = await doc.getPage(pno);
      const vp = p.getViewport({ scale: 0.5 });
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      const s = performance.now();
      await p.render({ canvasContext: ctx, viewport: vp }).promise;
      renderMs.push(performance.now() - s);
    }
    await doc.destroy();
    return {
      numPages: total,
      openMs: Math.round(openMs),
      renderAvgMs: Math.round(renderMs.reduce((a, b) => a + b, 0) / renderMs.length),
      renderMaxMs: Math.round(Math.max(...renderMs)),
    };
  });
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--enable-precise-memory-info'],
    protocolTimeout: TIMEOUT_MS + 60000,
  });
  const saveFn = async (name, b64) => {
    await fs.writeFile(path.join(OUT, `${name}.pdf`), Buffer.from(b64, 'base64'));
  };
  const page = await initPage(browser, saveFn);
  let rowsPerPage = 41.9;
  const records = [];

  try {
    for (const target of STEPS) {
      const cal = await calibrateRows(page, target, rowsPerPage);
      if (cal.pages === target) rowsPerPage = cal.rowsPerPage;
      console.log(`\n=== ${target} 页（${cal.rows} 行，校准得到 ${cal.pages} 页） ===`);

      for (const mode of MODES) {
        const name = `${mode}-${target}p`;
        let r;
        try {
          r = await generate(page, cal.rows, mode, name);
          r.reader = await measureReader(page);
          console.log(
            `${mode}: pages=${r.pageCount} html=${r.htmlMs}ms pdf=${r.pdfMs}ms ` +
            `prepare=${r.prepareMs}ms shot=${r.shotMs ?? r.rasterMs}ms encode=${r.encodeMs ?? '-'}ms ` +
            `append=${r.appendMs ?? '-'}ms(worker=${r.workerAppendMs ?? '-'}ms) output=${r.outputMs ?? '-'}ms ` +
            `size=${(r.bytes / 1e6).toFixed(2)}MB images=${r.imageObjects} heap=${r.heapMB}MB ` +
            `reader=${r.reader.numPages}p/${r.reader.openMs}ms/${r.reader.renderAvgMs}ms`,
          );
        } catch (e) {
          r = { mode, error: String(e?.message ?? e) };
          console.log(`${mode}: FAILED ${r.error}`);
        }
        records.push({ target, rows: cal.rows, mode, maxBatchPages: MAX_BATCH ?? null, ...r });
      }
    }
  } finally {
    await browser.close();
  }

  const REPORT = path.join(OUT, 'report.json');
  await fs.writeFile(REPORT, JSON.stringify({ at: new Date().toISOString(), records }, null, 2));
  console.log(`\n报告：${path.relative(ROOT, REPORT)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
