/**
 * 受限环境下的光栅 PDF 性能测量（HTML / 图片 / PDF 三环节耗时 + 内存）。
 *
 * 用法（建议用 Node 堆上限启动）：
 *   node --max-old-space-size=2048 tools/perf-limited.mjs
 *   node --max-old-space-size=2048 tools/perf-limited.mjs --timeout=300000 --max-rss=6144
 *
 * 资源限制与停止条件：
 *   - Chrome 渲染进程 JS 堆上限 2048MB，最多 2 个渲染进程，禁用 GPU
 *   - 单组截图最多 8 页（限制画布内存）
 *   - 单档超时默认 300000ms（5 分钟），或 Chrome 进程树 RSS 超过上限，或页面崩溃 / OOM
 *   - 达到任一停止条件即结束加压，保留已成功的各档 PDF 与完整记录
 *
 * 输出：
 *   perf-output/limited/raster-<N>p.pdf   各档 PDF 备查
 *   perf-output/limited/report.json       原始数据
 *   perf-output/limited/report.html       可视化页面（自包含，无外网依赖）
 */
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'perf-output/limited');
const BASE = process.env.PERF_BASE ?? 'http://127.0.0.1:5188';
const CHROME = findChrome();
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const ASYNC_DELAY = 120;

const argv = process.argv.slice(2);
const arg = (name, def) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? def;
const TIMEOUT_MS = Number(arg('timeout', '300000'));
const MAX_RSS_MB = Number(arg('max-rss', '6144'));
const CHROME_HEAP_MB = Number(arg('chrome-heap', '2048'));
const MAX_BATCH = Number(arg('max-batch', '8'));
const APPEND = argv.includes('--append');
const STEPS = arg('steps', '10,50,100,200,400,800,1200,1600,2000,2500,3000,4000').split(',').map(Number);

const LIMITS = {
  nodeHeapMb: Number(arg('node-heap', '2048')),
  chromeHeapMb: CHROME_HEAP_MB,
  rendererLimit: 2,
  maxBatchPages: MAX_BATCH,
  timeoutMs: TIMEOUT_MS,
  maxRssMb: MAX_RSS_MB,
  asyncImageDelayMs: ASYNC_DELAY,
};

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

/** 只统计本次启动的 Chrome 进程树工作集，避免把其它浏览器的内存算进来 */
function sampleChromeRss(rootPid) {
  return new Promise((resolve) => {
    execFile('powershell.exe', [
      '-NoProfile', '-Command',
      `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Select-Object ProcessId,ParentProcessId,WorkingSetSize | ConvertTo-Json -Compress`,
    ], { encoding: 'utf8', windowsHide: true }, (err, stdout) => {
      if (err || !rootPid) return resolve(0);
      let list;
      try { list = JSON.parse(stdout); } catch { return resolve(0); }
      if (!Array.isArray(list)) list = [list];
      const byParent = new Map();
      for (const p of list) {
        if (!byParent.has(p.ParentProcessId)) byParent.set(p.ParentProcessId, []);
        byParent.get(p.ParentProcessId).push(p);
      }
      const seen = new Set();
      let bytes = 0;
      const walk = (pid) => {
        if (seen.has(pid)) return;
        seen.add(pid);
        for (const c of byParent.get(pid) ?? []) {
          bytes += c.WorkingSetSize || 0;
          walk(c.ProcessId);
        }
      };
      walk(rootPid);
      resolve(Math.round(bytes / 1048576));
    });
  });
}

async function launch() {
  return puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: [
      '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
      `--js-flags=--max-old-space-size=${CHROME_HEAP_MB}`,
      '--renderer-process-limit=2',
      '--enable-precise-memory-info',
    ],
    protocolTimeout: TIMEOUT_MS + 60000,
  });
}

async function killTree(browser) {
  const pid = browser?.process()?.pid;
  if (pid) {
    try { execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true, stdio: 'ignore' }); } catch {}
  }
  try { await browser?.close(); } catch {}
}

async function preparePage(browser, savePath) {
  const page = await browser.newPage();
  await page.goto(`${BASE}/tools/_perf.html`, { waitUntil: 'domcontentloaded' });
  if (savePath) {
    fsSync.writeFileSync(savePath, '');
    await page.exposeFunction('__perfSaveChunk', (b64) => {
      fsSync.appendFileSync(savePath, Buffer.from(b64, 'base64'));
    });
  }
  return page;
}

async function probePages(page, rowCount) {
  const template = makeTemplate();
  const data = makeData(rowCount);
  return page.evaluate(async ({ template, data, png, delay }) => {
    const { renderTemplate } = await import('/packages/render-html/src/index.ts');
    const { CanvasMeasurer, DomHtmlMeasurer, InlineRunner } = await import('/packages/core/src/index.ts');
    await import('/packages/elements/src/index.ts');
    const res = await renderTemplate(template, data, {
      runner: new InlineRunner(), measurer: new CanvasMeasurer(), htmlMeasurer: new DomHtmlMeasurer(),
      resolveImageSrc: async (raw) => { await new Promise((r) => setTimeout(r, delay)); return raw.startsWith('async://') ? png : raw; },
    });
    return res.pages.length;
  }, { template, data, png: PNG, delay: ASYNC_DELAY });
}

/** 用上一次的每页行数推算，最多 5 次完整布局校准到目标页数 */
async function calibrateRows(page, target, rowsPerPage) {
  let rows = Math.max(1, Math.round(target * rowsPerPage));
  let pages = 0;
  for (let i = 0; i < 5; i++) {
    pages = await probePages(page, rows);
    if (pages === target || pages < 1) break;
    const next = Math.max(1, Math.round(rows * target / pages));
    if (next === rows) break;
    rows = next;
  }
  return { rows, pages, rowsPerPage: rows / Math.max(1, pages) };
}

async function generatePdf(page, rowCount, savePath) {
  const template = makeTemplate();
  const data = makeData(rowCount);
  return page.evaluate(async ({ template, data, png, delay, maxBatchPages }) => {
    const { renderTemplate, renderPdf } = await import('/packages/render-html/src/index.ts');
    const { CanvasMeasurer, DomHtmlMeasurer, InlineRunner } = await import('/packages/core/src/index.ts');
    await import('/packages/elements/src/index.ts');

    const t0 = performance.now();
    const heapSamples = [];
    if (performance.memory) {
      heapSamples.push([0, performance.memory.usedJSHeapSize / 1048576]);
      setInterval(() => {
        heapSamples.push([performance.now() - t0, performance.memory.usedJSHeapSize / 1048576]);
      }, 50);
    }
    const phaseLog = [];
    let asyncCalls = 0;
    let asyncMs = 0;

    const res = await renderTemplate(template, data, {
      runner: new InlineRunner(),
      measurer: new CanvasMeasurer(),
      htmlMeasurer: new DomHtmlMeasurer(),
      resolveImageSrc: async (raw) => {
        asyncCalls++;
        const s = performance.now();
        await new Promise((r) => setTimeout(r, delay));
        asyncMs += performance.now() - s;
        return raw.startsWith('async://') ? png : raw;
      },
    });
    const htmlEnd = performance.now() - t0;
    const pageSize = { widthPt: res.pages[0].width, heightPt: res.pages[0].height };

    const pdf = await renderPdf(res.html, pageSize, {
      css: res.css,
      maxBatchPages,
      onPhase: (phase, ms) => phaseLog.push({ phase, ms, at: performance.now() - t0 }),
    });
    const totalMs = performance.now() - t0;
    if (performance.memory) heapSamples.push([totalMs, performance.memory.usedJSHeapSize / 1048576]);

    const reader = pdf.blob.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = new Uint8Array(value);
      let bin = '';
      for (let i = 0; i < chunk.length; i += 32768) {
        bin += String.fromCharCode.apply(null, chunk.subarray(i, i + 32768));
      }
      await window.__perfSaveChunk(btoa(bin));
    }
    return {
      pageCount: res.pages.length,
      rowCount: data.rows.length,
      htmlChars: res.html.length,
      asyncCalls, asyncMs, warnings: res.warnings.length,
      htmlMs: htmlEnd,
      totalMs,
      phaseLog,
      heapSamples,
      bytes: pdf.blob.size,
      notes: pdf.notes,
    };
  }, { template, data, png: PNG, delay: ASYNC_DELAY, maxBatchPages: MAX_BATCH });
}

/** 把时间窗口内的堆采样与 RSS 采样汇总成峰值 */
function peak(samples, from, to, fallback = 0) {
  const hit = samples.filter(([t]) => t >= from - 30 && t <= to + 30);
  return hit.length ? Math.max(...hit.map(([, v]) => v)) : fallback;
}

function buildPhases(r, nodeStart, rssSamples) {
  const byPhase = Object.fromEntries(r.phaseLog.map((x) => [x.phase, x]));
  const prep = byPhase.prepare ?? { ms: 0, at: r.htmlMs };
  const raster = byPhase.raster ?? { ms: 0, at: r.totalMs };
  const assemble = byPhase.assemble ?? { ms: 0, at: r.totalMs };
  const imageStart = prep.at;
  const imageMs = prep.ms + raster.ms;
  const pdfStart = Math.max(imageStart + imageMs, assemble.at - assemble.ms);
  const win = (a, b) => [nodeStart + a, nodeStart + b];
  const heap = r.heapSamples;
  const split = (key, ms, a, b) => {
    const [na, nb] = win(a, b);
    return { ms: Math.round(ms), heapPeakMb: +peak(heap, a, b).toFixed(1), rssPeakMb: peak(rssSamples, na, nb) };
  };
  return {
    html: split('html', r.htmlMs, 0, imageStart),
    image: split('image', imageMs, imageStart, imageStart + imageMs),
    pdf: split('pdf', Math.max(0, r.totalMs - r.htmlMs - imageMs), pdfStart, r.totalMs),
    prepareMs: Math.round(prep.ms),
    rasterMs: Math.round(raster.ms),
    assembleMs: Math.round(assemble.ms),
  };
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  console.log(`受限性能测试：限制 ${JSON.stringify(LIMITS)}`);
  console.log(`阶梯：${STEPS.join(' → ')} 页，10 页跑 3 次`);

  const rssSamples = [];
  let rssBusy = false;
  let rssTimer = setInterval(async () => {
    if (rssBusy) return;
    rssBusy = true;
    try {
      const mb = await sampleChromeRss(browser?.process()?.pid);
      rssSamples.push([Date.now(), mb]);
    } finally { rssBusy = false; }
  }, 1000);

  let browser = await launch();
  let page = await preparePage(browser, null);
  let rowsPerPage = 41.9;
  let records = [];
  let limitHistory = [];
  let oldSteps = [];
  if (APPEND) {
    try {
      const old = JSON.parse(await fs.readFile(path.join(OUT, 'report.json'), 'utf8'));
      records = old.records ?? [];
      oldSteps = old.steps ?? [];
      limitHistory = old.limitHistory ?? [{ at: old.at, maxRssMb: old.limits?.maxRssMb, timeoutMs: old.limits?.timeoutMs }];
      const lastOk = [...records].reverse().find((r) => !r.error && r.pageCount);
      if (lastOk) rowsPerPage = lastOk.rows / lastOk.pageCount;
    } catch {}
  }
  limitHistory.push({ at: new Date().toISOString(), maxRssMb: MAX_RSS_MB, timeoutMs: TIMEOUT_MS });
  let stopReason = null;

  const runOne = async (target, runNo, savePath) => {
    const label = `raster-${target}p${runNo > 1 ? `-run${runNo}` : ''}`;
    let cal;
    try {
      cal = await calibrateRows(page, target, rowsPerPage);
      if (cal.pages === target) rowsPerPage = cal.rowsPerPage;
      await page.close().catch(() => {});
      page = await preparePage(browser, savePath);
    } catch (e) {
      const msg = String(e?.message ?? e);
      stopReason = `校准行数失败（${target} 页）：${msg}`;
      const rec = { label, target, run: runNo, error: msg, oom: /memory|crash|closed/i.test(msg), at: new Date().toISOString() };
      records.push(rec);
      console.log(`${label}: 校准失败 ${msg}`);
      return rec;
    }
    rssSamples.length = 0;
    const nodeStart = Date.now();
    let killer;
    try {
      const r = await Promise.race([
        generatePdf(page, cal.rows, savePath),
        new Promise((_, reject) => {
          killer = setTimeout(() => reject(new Error(`TIMEOUT ${TIMEOUT_MS / 1000}s`)), TIMEOUT_MS);
        }),
      ]);
      clearTimeout(killer);
      const phases = buildPhases(r, nodeStart, rssSamples);
      const rssPeak = peak(rssSamples, nodeStart, Date.now());
      const rec = {
        label, target, run: runNo, rows: cal.rows, pageCount: r.pageCount,
        htmlChars: r.htmlChars, asyncCalls: r.asyncCalls, asyncMs: Math.round(r.asyncMs),
        totalMs: Math.round(r.totalMs), wallMs: Date.now() - nodeStart,
        phases, rssPeakMb: rssPeak, rssLimitMb: MAX_RSS_MB, bytes: r.bytes, notes: r.notes, file: path.relative(ROOT, savePath),
        at: new Date().toISOString(),
      };
      records.push(rec);
      console.log(`${label}: pages=${r.pageCount} html=${phases.html.ms}ms/${phases.html.heapPeakMb}MB image=${phases.image.ms}ms/${phases.image.heapPeakMb}MB pdf=${phases.pdf.ms}ms/${phases.pdf.heapPeakMb}MB total=${rec.totalMs}ms rss=${rssPeak}MB size=${(r.bytes / 1e6).toFixed(1)}MB`);
      if (rssPeak >= MAX_RSS_MB) stopReason = `Chrome 进程树 RSS 达到 ${rssPeak}MB（上限 ${MAX_RSS_MB}MB）`;
      return rec;
    } catch (e) {
      clearTimeout(killer);
      const msg = String(e?.message ?? e);
      const oom = /heap out of memory|allocation failed|target closed|page crashed|out of memory/i.test(msg);
      const rec = {
        label, target, run: runNo, rows: cal.rows, error: msg, oom,
        wallMs: Date.now() - nodeStart, rssPeakMb: peak(rssSamples, nodeStart, Date.now()), rssLimitMb: MAX_RSS_MB,
        at: new Date().toISOString(),
      };
      records.push(rec);
      stopReason = oom ? `内存不足或页面崩溃：${msg}` : msg;
      console.log(`${label}: FAILED ${msg} wall=${rec.wallMs}ms rss=${rec.rssPeakMb}MB`);
      return rec;
    }
  };

  for (const target of STEPS) {
    const runs = target === 10 ? 3 : 1;
    for (let runNo = 1; runNo <= runs; runNo++) {
      const savePath = path.join(OUT, `raster-${target}p${runNo > 1 ? `-run${runNo}` : ''}.pdf`);
      const rec = await runOne(target, runNo, savePath);
      if (rec.error || stopReason) break;
    }
    if (stopReason) break;
    if (STEPS.indexOf(target) < STEPS.length - 1) {
      // 每次重开浏览器，释放上一档的堆与 GPU/画布缓存
      await killTree(browser);
      browser = await launch();
      page = await preparePage(browser, null);
    }
  }

  clearInterval(rssTimer);
  await killTree(browser);
  const merged = new Map();
  for (const r of records) merged.set(r.label, r);
  const report = {
    at: new Date().toISOString(),
    limits: LIMITS,
    limitHistory,
    steps: [...new Set([...oldSteps, ...STEPS])].sort((a, b) => a - b),
    stopReason,
    records: [...merged.values()],
  };
  await fs.writeFile(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  const { renderHtml } = await import('./perf-limited-report.mjs');
  await fs.writeFile(path.join(OUT, 'report.html'), renderHtml(report));
  console.log(`\n完成，停止原因：${stopReason ?? '跑完所有档位'}`);
  console.log(`可视化报告：${path.relative(ROOT, path.join(OUT, 'report.html'))}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
