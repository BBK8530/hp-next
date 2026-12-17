import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 900, height: 1200 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
await p.select('#fixture', 'tall-row');
await new Promise(r => setTimeout(r, 1200));
const out = await p.evaluate(() => {
  const px2pt = 0.75;
  return [...document.querySelectorAll('.hp-page')].map((pg, i) => {
    const pr = pg.getBoundingClientRect();
    const el = pg.querySelector('.hp-el-table');
    if (!el) return { page: i + 1, note: 'no table' };
    const table = el.querySelector('table');
    const tr = table.getBoundingClientRect();
    const cs = getComputedStyle(pg);
    return {
      page: i + 1,
      pageH_pt: +(pr.height * px2pt).toFixed(1),
      tableH_pt: +(tr.height * px2pt).toFixed(1),
      tableBottom_pt: +((tr.bottom - pr.top) * px2pt).toFixed(1),
      beyondPage_pt: +((tr.bottom - pr.bottom) * px2pt).toFixed(1),
      pageOverflow: cs.overflow,
      clippedByPage: tr.bottom > pr.bottom + 1,
    };
  });
});
console.table(out);
await p.screenshot({ path: 'fixtures/golden/_tall-row-new-engine.png', fullPage: true });
await b.close();
