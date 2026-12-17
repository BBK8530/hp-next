import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 860, height: 1300 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
await p.select('#fixture', 'template7');
await new Promise(r => setTimeout(r, 1200));
const info = await p.evaluate(() => {
  const px2pt = 0.75;
  const pages = [...document.querySelectorAll('.hp-page')];
  const firstCell = (pg) => pg.querySelector('tbody tr td')?.innerText;
  const lastNum = (pg) => {
    const rows = [...pg.querySelectorAll('tbody tr')];
    return rows.at(-1)?.querySelector('td')?.innerText;
  };
  const p1 = pages[0], pr = p1.getBoundingClientRect();
  const lastRow = [...p1.querySelectorAll('tbody tr')].at(-1).getBoundingClientRect();
  return {
    pages: pages.length,
    page2FirstNo: firstCell(pages[1]),
    page1FirstNo: firstCell(p1),
    page1LastNo: lastNum(p1),
    page1LastRowBottom_pt: +((lastRow.bottom - pr.top) * px2pt).toFixed(2),
    pageH_pt: +(pr.height * px2pt).toFixed(2),
    pageBottomGap_pt: +((pr.bottom - lastRow.bottom) * px2pt).toFixed(2),
  };
});
console.log(info);
const pages = await p.$$('.hp-page');
const keep = await Promise.all(pages.slice(0, 2));
await p.evaluate(() => [...document.querySelectorAll('.hp-page')].slice(2).forEach(e => e.remove()));
await new Promise(r => setTimeout(r, 200));
await p.screenshot({ path: 'fixtures/golden/_m1-template7-2pages.png', fullPage: true });
await b.close();
