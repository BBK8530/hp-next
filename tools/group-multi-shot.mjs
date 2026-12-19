import fs from 'node:fs/promises';
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE_URL ?? 'http://localhost:5178';
const FIXTURE = 'group-multi-field';
const OUT = 'fixtures/golden/group-multi-field.png';
const OUT_HTML = 'fixtures/golden/group-multi-field.html';
const chrome = findChrome();

const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 900, height: 1300, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${BASE}/designer.html?fixture=${FIXTURE}`, { waitUntil: 'networkidle0' });
// 等设计器就绪
await page.waitForFunction(() => typeof (window).__renderPreview === 'function', { timeout: 15000 });
await page.evaluate(() => window.__renderPreview());
await page.waitForSelector('[data-p="stage"] .hp-page', { timeout: 15000 });
await new Promise((r) => setTimeout(r, 300));

const stage = await page.evaluate(() => {
  const el = document.querySelector('[data-p="stage"]');
  return { html: el.innerHTML, status: el.querySelector('[data-p="status"]')?.textContent };
});
console.log('render status:', stage.status, 'pageerrors:', errors.length);

// 组装独立 HTML：只保留 stage 的 style + 打印页
const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff}</style>${stage.html}</head><body></body></html>`;
await fs.writeFile(OUT_HTML, doc, 'utf8');

// 用独立 HTML 新开一页截图（预览面板默认 display:none，元素不可见）
const shotPage = await browser.newPage();
await shotPage.setViewport({ width: 900, height: 1300, deviceScaleFactor: 2 });
await shotPage.goto(`file://${process.cwd()}/${OUT_HTML}`, { waitUntil: 'networkidle0' });
await shotPage.waitForSelector('.hp-page', { timeout: 15000 });
await new Promise((r) => setTimeout(r, 200));
const firstPage = await shotPage.$('.hp-page');
await firstPage.screenshot({ path: OUT });
console.log('screenshot:', OUT);
await browser.close();
