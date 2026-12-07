import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 900, height: 1200, deviceScaleFactor: 3 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
await p.select('#fixture', 'template7');
await new Promise(r => setTimeout(r, 1200));
// 滚到表格位置，再按表头+前4行的外框裁剪
const box = await p.evaluate(() => {
  const t = document.querySelector('.hp-page .hp-el-table table');
  const head = t.querySelector('thead').getBoundingClientRect();
  const rows = [...t.querySelectorAll('tbody tr')].slice(0, 4);
  const last = rows.at(-1).getBoundingClientRect();
  return { x: head.left, y: head.top, w: head.width, h: last.bottom - head.top };
});
await p.evaluate((y) => window.scrollTo(0, Math.max(0, y - 100)), box.y);
await new Promise(r => setTimeout(r, 300));
const b2 = await p.evaluate(() => {
  const t = document.querySelector('.hp-page .hp-el-table table');
  const t0 = t.querySelector('thead').getBoundingClientRect();
  const rows = [...t.querySelectorAll('tbody tr')].slice(0, 4);
  const last = rows.at(-1).getBoundingClientRect();
  return { x: t0.left + window.scrollX, y: t0.top + window.scrollY, w: t0.width, h: last.bottom - t0.top };
});
await p.screenshot({ path: 'fixtures/golden/_dbg-rows.png', clip: { x: b2.x, y: b2.y, width: b2.w, height: b2.h }, captureBeyondViewport: true });
console.log('clipped', b2);
await b.close();
