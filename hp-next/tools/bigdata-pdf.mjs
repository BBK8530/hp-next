import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';

const ROWS = Number(process.argv[2] ?? 2000);
const DL = `/tmp/hp-big-${ROWS}`;
await fs.rm(DL, { recursive: true, force: true });
await fs.mkdir(DL, { recursive: true });

const b = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  protocolTimeout: 900000,
  args: ['--no-sandbox', '--js-flags=--max-old-space-size=4096'],
});
const p = await b.newPage();
await p.setViewport({ width: 900, height: 1200 });
const c = await p.createCDPSession();
await c.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
p.on('pageerror', e => console.log('[pageerror]', e.message.slice(0, 160)));

const t0 = Date.now();
await p.goto(`http://localhost:5178/?rows=${ROWS}`, { waitUntil: 'networkidle0', timeout: 180000 });
await p.waitForSelector('.hp-page', { timeout: 180000 });
await p.select('#fixture', 'template7');
await new Promise(r => setTimeout(r, 1000));
await p.waitForFunction('document.querySelectorAll(".hp-page").length > 2', { timeout: 240000, polling: 500 });
const layout = await p.evaluate(() => ({
  pages: document.querySelectorAll('.hp-page').length,
  status: document.querySelector('#status')?.textContent,
  pagePx: (() => { const el = document.querySelector('.hp-page'); return el ? [el.offsetWidth, el.offsetHeight] : null; })(),
}));
console.log(`rows=${ROWS} 布局完成 ${Date.now() - t0}ms`, layout);

const t1 = Date.now();
await p.click('#pdf');

// 生成期间不要碰页面（html2canvas 会占满主线程，CDP 调用会排队超时），
// 直接等文件落盘。
let file = null;
for (let i = 0; i < 1200 && !file; i++) {
  const files = (await fs.readdir(DL)).filter(f => f.endsWith('.pdf'));
  if (files.length) file = `${DL}/${files[0]}`;
  else await new Promise(r => setTimeout(r, 500));
}
await new Promise(r => setTimeout(r, 1500));
console.log(`PDF 生成 ${Date.now() - t1}ms`);
try {
  console.log('status =', await p.evaluate(() => document.querySelector('#status').textContent));
} catch { console.log('status 读取超时（页面仍忙）'); }
if (file) {
  const buf = await fs.readFile(file);
  const pages = (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  // 白页检测：提取内嵌 JPEG 数量与总大小
  const jpegs = (buf.toString('latin1').match(/\/DCTDecode/g) ?? []).length;
  console.log({ file: file.split('/').pop(), MB: +(buf.length / 1048576).toFixed(1), pdfPages: pages, images: jpegs });
} else {
  console.log('没有下载到 PDF');
}
await b.close();
