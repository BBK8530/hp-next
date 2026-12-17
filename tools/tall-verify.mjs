import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 860, height: 1300 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
await p.select('#fixture', 'tall-row');
await new Promise(r => setTimeout(r, 1200));
const out = await p.evaluate(() => {
  const pages = [...document.querySelectorAll('.hp-page')];
  const perPage = pages.map(pg => {
    const tds = [...pg.querySelectorAll('tbody td')];
    return tds.map(td => td.innerText.replace(/\s/g, '').length);
  });
  const allRemark = pages.map(pg => pg.innerText.replace(/\s/g, '')).join('');
  return {
    pages: pages.length,
    cellsPerPage: perPage,
    totalChars: allRemark.length,
    hasBlock000: allRemark.includes('块') ,
    status: document.querySelector('#status')?.textContent,
  };
});
console.log(out);
await p.evaluate(() => [...document.querySelectorAll('.hp-page')].forEach((el, i) => { if (i < 1 || i > 2) el.remove(); }));
await new Promise(r => setTimeout(r, 200));
await p.screenshot({ path: 'fixtures/golden/_tall-row-split.png', fullPage: true });
await b.close();
