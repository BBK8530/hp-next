import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import path from 'node:path';

const DL = path.resolve('/tmp/hp-pdf');
await fs.rm(DL, { recursive: true, force: true });
await fs.mkdir(DL, { recursive: true });

const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 900, height: 1200 });
const client = await p.createCDPSession();
await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');

for (const fx of ['all-elements', 'template1', 'template7']) {
  await p.select('#fixture', fx);
  await new Promise(r => setTimeout(r, 1300));
  const expectPages = await p.evaluate(() => document.querySelectorAll('.hp-page').length);
  await p.click('#pdf');
  await p.waitForFunction('!document.querySelector("#status").textContent.includes("正在生成")', { timeout: 120000 });
  // 等文件落盘
  let file = null;
  for (let i = 0; i < 60 && !file; i++) {
    const files = (await fs.readdir(DL)).filter(f => f.endsWith('.pdf'));
    if (files.length) file = path.join(DL, files[0]);
    else await new Promise(r => setTimeout(r, 500));
  }
  if (!file) { console.log(fx, '下载未出现'); continue; }
  const buf = await fs.readFile(file);
  const head = buf.subarray(0, 5).toString('latin1');
  const pages = (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  console.log(fx, { expectPages, bytesKB: Math.round(buf.length / 1024), head, pdfPages: pages });
  await fs.rm(file);
}
await b.close();
