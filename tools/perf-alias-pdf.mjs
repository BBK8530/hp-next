/**
 * 光栅 PDF 两种组内图片做法的耗时与体积对比。
 *
 *   slice         = 现有做法：一组截一张大画布，按格切小画布，每页编一张 JPEG，每页一个 alias
 *   shared       = 同组做法：整组只编一张 JPEG（toBlob → Uint8Array），每页用 x/y 偏移取自己那格，同组共用 alias
 *   shared-url   = 同组做法，但用 canvas.toDataURL 把整组大图交给 jsPDF
 *
 * 用法：
 *   node tools/perf-alias-pdf.mjs
 *   node tools/perf-alias-pdf.mjs --pages=10,50,100 --max-batch=8
 *
 * 输出：
 *   perf-output/alias/slice-<N>p.pdf
 *   perf-output/alias/shared-<N>p.pdf
 *   perf-output/alias/report.json
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'perf-output/alias');
const BASE = process.env.PERF_BASE ?? 'http://127.0.0.1:5178';
const CHROME = findChrome();
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const ASYNC_DELAY = 120;

const argv = process.argv.slice(2);
const arg = (name, def) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? def;
const STEPS = arg('pages', '10,50,100,200').split(',').map(Number);
const MAX_BATCH = arg('max-batch', '') ? Number(arg('max-batch', '')) : undefined;
const TIMEOUT_MS = Number(arg('timeout', '300000'));
const SAMPLE_PAGES = Number(arg('samples', '8'));
const MODES = arg('modes', 'slice,shared,shared-url').split(',');
const REPORT = path.join(OUT, 'report.json');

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
  const t = await page.evaluate(async ({ template, data, png, delay, mode, maxBatchPages, name }) => {
    const { renderTemplate, renderPdf } = await import('/packages/render-html/src/index.ts');
    const { CanvasMeasurer, DomHtmlMeasurer, InlineRunner } = await import('/packages/core/src/index.ts');
    await import('/packages/elements/src/index.ts');

    const t0 = performance.now();
    const res = await renderTemplate(template, data, {
      runner: new InlineRunner(),
      measurer: new CanvasMeasurer(),
      htmlMeasurer: new DomHtmlMeasurer(),
      resolveImageSrc: async (raw) => { await new Promise((r) => setTimeout(r, delay)); return raw.startsWith('async://') ? png : raw; },
    });
    const htmlMs = performance.now() - t0;
    const pageSize = { widthPt: res.pages[0].width, heightPt: res.pages[0].height };

    const phaseLog = [];
    const tPdf = performance.now();
    const pdf = await renderPdf(res.html, pageSize, {
      css: res.css,
      maxBatchPages,
      sharedGroupImage: mode !== 'slice',
      sharedGroupImageDataUrl: mode === 'shared-url',
      onPhase: (phase, ms) => phaseLog.push({ phase, ms, at: performance.now() - tPdf }),
    });
    const pdfMs = performance.now() - tPdf;

    const bytes = new Uint8Array(await pdf.blob.arrayBuffer());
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
      prepareMs: Math.round(phaseLog.find((x) => x.phase === 'prepare')?.ms ?? 0),
      rasterMs: Math.round(phaseLog.find((x) => x.phase === 'raster')?.ms ?? 0),
      assembleMs: Math.round(phaseLog.find((x) => x.phase === 'assemble')?.ms ?? 0),
      bytes: bytes.length,
      notes: pdf.notes,
      clampedPages: pdf.clampedPages.length,
    };
  }, { template: makeTemplate(), data: makeData(rowCount), png: PNG, delay: ASYNC_DELAY, mode, maxBatchPages: MAX_BATCH, name });

  const file = path.join(OUT, `${name}.pdf`);
  const fileBytes = await fs.readFile(file);
  const imageObjects = (fileBytes.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length;
  return { ...t, imageObjects, file: path.relative(ROOT, file) };
}

/** 用 pdfjs 量打开 PDF 和抽页渲染的耗时，用来看阅读器解图的代价 */
async function measureReader(page, name, samples) {
  return page.evaluate(async ({ name, samples }) => {
    const { getDocument } = await import('/node_modules/pdfjs-dist/build/pdf.mjs');
    const bytes = window.__lastPdfBytes;
    const t0 = performance.now();
    const doc = await getDocument({ data: bytes, useSystemFonts: true }).promise;
    const openMs = performance.now() - t0;
    const total = doc.numPages;
    const idx = new Set();
    for (let i = 0; i < Math.min(samples, total); i++) {
      idx.add(Math.min(total, Math.max(1, Math.round(1 + i * (total - 1) / Math.max(1, Math.min(samples, total) - 1)))));
    }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const renderMs = [];
    for (const n of idx) {
      const p = await doc.getPage(n);
      const vp = p.getViewport({ scale: 0.5 });
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      const s = performance.now();
      await p.render({ canvasContext: ctx, viewport: vp }).promise;
      renderMs.push(performance.now() - s);
    }
    await doc.destroy();
    return {
      openMs: Math.round(openMs),
      renderAvgMs: Math.round(renderMs.reduce((a, b) => a + b, 0) / renderMs.length),
      renderMaxMs: Math.round(Math.max(...renderMs)),
      samples: renderMs.length,
    };
  }, { name, samples: SAMPLE_PAGES });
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
          const reader = await measureReader(page, name, SAMPLE_PAGES);
          r.reader = reader;
          console.log(
            `${mode}: pages=${r.pageCount} prepare=${r.prepareMs}ms raster=${r.rasterMs}ms ` +
            `assemble=${r.assembleMs}ms pdf=${r.pdfMs}ms size=${(r.bytes / 1e6).toFixed(2)}MB ` +
            `images=${r.imageObjects} open=${reader.openMs}ms renderAvg=${reader.renderAvgMs}ms renderMax=${reader.renderMaxMs}ms`,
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

  let oldRecords = [];
  try { oldRecords = JSON.parse(await fs.readFile(REPORT, 'utf8')).records ?? []; } catch {}
  const merged = new Map();
  for (const r of [...oldRecords, ...records]) {
    if (!r.error) merged.set(`${r.target}|${r.maxBatchPages ?? 'auto'}|${r.mode}`, r);
  }
  const all = [...merged.values()].sort((a, b) =>
    (a.maxBatchPages ?? 0) - (b.maxBatchPages ?? 0) || a.target - b.target || a.mode.localeCompare(b.mode));
  await fs.writeFile(REPORT, JSON.stringify({
    at: new Date().toISOString(),
    samples: SAMPLE_PAGES,
    records: all,
  }, null, 2));
  console.log(`\n报告：${path.relative(ROOT, REPORT)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
