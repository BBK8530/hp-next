import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
const ids = process.argv.slice(2);
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1000, height: 1400 });
for (const id of ids) {
  const html = await fs.readFile(`fixtures/golden/${id}/full.html`, 'utf8');
  await p.setContent(html, { waitUntil: 'load' });
  await new Promise(r => setTimeout(r, 600));
  const out = await p.evaluate(() => {
    const px2pt = 0.75;
    const papers = [...document.querySelectorAll('.hiprint-printPaper')];
    const paper = papers[0];
    const table = paper?.querySelector('table');
    if (!table) return { pages: papers.length, note: 'no table' };
    const trs = [...table.querySelectorAll('tbody tr')];
    const hs = trs.map((tr) => +(tr.getBoundingClientRect().height * px2pt).toFixed(1));
    const dist = {};
    hs.forEach((h) => { dist[h] = (dist[h] || 0) + 1; });
    const head = table.querySelector('thead tr');
    return {
      pages: papers.length,
      rowsOnPage1: trs.length,
      rowHeightTop2: Object.entries(dist).sort((a, b) => b[1] - a[1]).slice(0, 2),
      headerHeight_pt: head ? +(head.getBoundingClientRect().height * px2pt).toFixed(1) : null,
    };
  });
  console.log(id, JSON.stringify(out));
}
await b.close();
