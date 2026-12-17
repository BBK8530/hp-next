/** 导出现场印章渲染截图，肉眼复核文字与圆环的位置关系。 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const OUT = process.argv[2] || '.tmp/seal-after.png';
const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 950 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });
await page.evaluate(() => {
  window.__designer.importTemplate({ panels: [{ width: 110, height: 110, printElements: [
    { options: { left: 15, top: 15, width: 280, height: 280, text: '苏州科技有限公司', bottomText: '合同专用章', star: true },
      printElementType: { type: 'seal' } },
  ] }] });
});
await new Promise((r) => setTimeout(r, 320));
await (await page.$('.hp-designer-el')).screenshot({ path: OUT });
await browser.close();
console.log('截图:', OUT);
