import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 900, height: 1200 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
for (const fx of ['template7', 'template3', 'template1']) {
  await p.select('#fixture', fx);
  await new Promise(r => setTimeout(r, 1200));
  const out = await p.evaluate(() => {
    const px2pt = 0.75;
    const pages = [...document.querySelectorAll('.hp-page')];
    let totalRows = 0, totalTds = 0;
    const rows = pages.map((pg) => {
      const trs = pg.querySelectorAll('tbody tr').length;
      totalRows += trs;
      totalTds += pg.querySelectorAll('tbody td').length;
      return trs;
    });
    const spans = [...document.querySelectorAll('tbody td[rowspan]')].map(td => +td.getAttribute('rowspan'));
    const overflow = pages.map(pg => {
      const pr = pg.getBoundingClientRect();
      const trs = [...pg.querySelectorAll('tbody tr')];
      const last = trs.at(-1)?.getBoundingClientRect();
      return last ? +((last.bottom - pr.bottom) * px2pt).toFixed(0) : null;
    });
    return { pages: pages.length, rowsPerPage: rows, totalRows, totalTds, maxSpan: spans.length ? Math.max(...spans) : 0, overflow };
  });
  console.log(fx, JSON.stringify(out));
}
await b.close();
