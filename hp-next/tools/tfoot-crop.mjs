import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 900, height: 1400, deviceScaleFactor: 2 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
await p.select('#fixture', 'template1');
await new Promise(r => setTimeout(r, 1300));
// 只截表格的「最后 3 行 + 汇总行」，避开上方绝对定位元素的遮挡
const box = await p.evaluate(() => {
  const pg = document.querySelector('.hp-page');
  const table = pg.querySelector('.hp-el-table table');
  const tfoot = table.querySelector('tfoot');
  const trs = [...table.querySelectorAll('tbody tr')].slice(-3);
  const first = trs[0].getBoundingClientRect();
  const last = tfoot.getBoundingClientRect();
  return { x: first.left + window.scrollX, y: first.top + window.scrollY, w: first.width, h: last.bottom - first.top };
});
await p.screenshot({ path: 'fixtures/golden/_tfoot-zoom.png', clip: { x: box.x, y: box.y, width: box.w, height: box.h }, captureBeyondViewport: true });
console.log('cropped', box);
await b.close();
