/**
 * 核对 renderPdf 接入 Worker 后的产物：
 *   worker       = 默认，主线程截图 + Worker 逐页写 PDF
 *   main         = worker:false，主线程逐页写 PDF
 *   jspdf        = sharedGroupImage:true，原来的 jsPDF 路径
 * 比较三者的页数、体积，以及抽样页的像素差异。
 */
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = process.env.PERF_BASE ?? 'http://127.0.0.1:5178';
const CHROME = findChrome();
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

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
        el('barcode', { left: 190, top: 78, width: 140, height: 40, title: '条形码', field: 'code', barcodeType: 'code128', hideTitle: 'true' }, '条形码'),
        el('qrcode', { left: 345, top: 78, width: 70, height: 70, title: '二维码', field: 'url', hideTitle: 'true' }, '二维码'),
        el('hline', { left: 24, top: 160, width: 540, height: 9, title: '横线', borderStyle: 'solid' }, '横线'),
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

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
});
const page = await browser.newPage();
await page.goto(`${BASE}/designer.html`, { waitUntil: 'domcontentloaded' });

try {
  const result = await page.evaluate(async ({ template, data, png }) => {
    const { renderTemplate, renderPdf } = await import('/packages/render-html/src/index.ts');
    const { CanvasMeasurer, DomHtmlMeasurer, InlineRunner } = await import('/packages/core/src/index.ts');
    await import('/packages/elements/src/index.ts');
    const { getDocument, GlobalWorkerOptions } = await import('/node_modules/pdfjs-dist/build/pdf.mjs');
    GlobalWorkerOptions.workerSrc = '/node_modules/pdfjs-dist/build/pdf.worker.mjs';

    const res = await renderTemplate(template, data, {
      runner: new InlineRunner(),
      measurer: new CanvasMeasurer(),
      htmlMeasurer: new DomHtmlMeasurer(),
      resolveImageSrc: async (raw) => (raw.startsWith('async://') ? png : raw),
    });
    const pageSize = { widthPt: res.pages[0].width, heightPt: res.pages[0].height };
    const modes = [
      { name: 'worker', opts: {} },
      { name: 'main', opts: { worker: false } },
      { name: 'jspdf', opts: { sharedGroupImage: true } },
    ];
    const samples = [1, Math.ceil(res.pages.length / 2), res.pages.length];
    const out = {};
    const diff = (a, b) => {
      let sum = 0;
      const n = a.data.length;
      for (let i = 0; i < n; i++) sum += Math.abs(a.data[i] - b.data[i]);
      return +(sum / n).toFixed(3);
    };

    // 第一轮预热按需加载的模块，第二轮再记录耗时和像素
    for (let round = 0; round < 2; round++) {
      for (const m of modes) {
        const t = performance.now();
        const pdf = await renderPdf(res.html, pageSize, { css: res.css, ...m.opts });
        const ms = Math.round(performance.now() - t);
        if (round === 0) continue;
        const bytes = new Uint8Array(await pdf.blob.arrayBuffer());
        const doc = await getDocument({ data: bytes.slice(), useSystemFonts: true }).promise;
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const images = [];
        for (const n of samples) {
          const p = await doc.getPage(n);
          const vp = p.getViewport({ scale: 0.6 });
          canvas.width = Math.ceil(vp.width);
          canvas.height = Math.ceil(vp.height);
          await p.render({ canvasContext: ctx, viewport: vp }).promise;
          images.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
        }
        const numPages = doc.numPages;
        await doc.destroy();
        out[m.name] = { ms, numPages, bytes: bytes.length, images };
      }
    }
    const report = {};
    for (const name of ['worker', 'main', 'jspdf']) {
      const { ms, numPages, bytes: size } = out[name];
      report[name] = {
        ms, numPages, bytes: size,
        diffVsWorker: out[name].images.map((img, i) => diff(img, out.worker.images[i])),
      };
    }
    return { pages: res.pages.length, report };
  }, { template: makeTemplate(), data: makeData(381), png: PNG });

  console.log(`模板页数：${result.pages}`);
  for (const [name, r] of Object.entries(result.report)) {
    console.log(`${name}: ${r.ms}ms ${r.numPages}页 ${(r.bytes / 1e6).toFixed(2)}MB 与 worker 的抽样页平均像素差 [${r.diffVsWorker.join(', ')}]`);
  }
} finally {
  await browser.close();
}
