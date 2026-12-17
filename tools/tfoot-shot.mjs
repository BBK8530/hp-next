import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 860, height: 1300 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
await p.select('#fixture', 'template1');
await new Promise(r => setTimeout(r, 1300));
const info = await p.evaluate(() => {
  const pages = [...document.querySelectorAll('.hp-page')];
  return pages.map((pg, i) => ({
    page: i + 1,
    tfoot: pg.querySelector('tfoot')?.innerText.replace(/\n/g, ' | ') ?? '(无)',
    rows: pg.querySelectorAll('tbody tr').length,
  }));
});
console.table(info);
await p.evaluate(() => [...document.querySelectorAll('.hp-page')].forEach((el, i) => { if (i !== 0) el.remove(); }));
await p.screenshot({ path: 'fixtures/golden/_tfoot-template1.png', fullPage: true });
await b.close();
