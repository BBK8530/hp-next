import puppeteer from 'puppeteer-core';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const b = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 900, height: 1200 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
await p.select('#fixture', 'template7');
await new Promise(r => setTimeout(r, 1200));
const out = await p.evaluate(() => {
  const px2pt = 0.75;
  const pages = [...document.querySelectorAll('.hp-page')];
  return pages.slice(0, 3).map((pg, i) => {
    const pr = pg.getBoundingClientRect();
    const el = pg.querySelector('.hp-el-table');
    const er = el?.getBoundingClientRect();
    const rows = [...(el?.querySelectorAll('tbody tr') ?? [])];
    const last = rows.at(-1)?.getBoundingClientRect();
    const first = rows[0]?.getBoundingClientRect();
    return {
      page: i + 1,
      pageH_pt: +(pr.height * px2pt).toFixed(2),
      elTop_pt: er ? +((er.top - pr.top) * px2pt).toFixed(2) : null,
      elDeclaredH_pt: el ? +(parseFloat(el.style.height) || 0).toFixed(2) : null,
      elRenderedH_pt: er ? +(er.height * px2pt).toFixed(2) : null,
      elScrollH_pt: el ? +(el.scrollHeight * px2pt).toFixed(2) : null,
      rowH_pt: first && last ? +((last.height) * px2pt).toFixed(2) : null,
      rows: rows.length,
      lastRowBottom_pt: last ? +((last.bottom - pr.top) * px2pt).toFixed(2) : null,
      overflowPage_pt: last ? +((last.bottom - pr.bottom) * px2pt).toFixed(2) : null,
    };
  });
});
console.table(out);
await b.close();
