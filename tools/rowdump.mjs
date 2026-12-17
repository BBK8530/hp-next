import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
await p.select('#fixture', 'template7');
await new Promise(r => setTimeout(r, 1200));
const out = await p.evaluate(() => {
  const t = document.querySelector('.hp-page .hp-el-table table');
  const th = [...t.querySelectorAll('thead th')].map(e => `${e.textContent}@${e.style.width}`);
  const tds = [...t.querySelectorAll('tbody tr')][0];
  const cells = [...tds.querySelectorAll('td')].map(e => `${JSON.stringify(e.textContent)}@${e.style.width}`);
  return { th, cells };
});
console.log('表头:', out.th);
console.log('首行:', out.cells);
await b.close();
