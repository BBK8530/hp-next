import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 860, height: 1300 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
for (const [fx, keep, file] of [['template7', 2, '_m1-merge-template7.png'], ['template3', 1, '_m1-merge-template3.png']]) {
  await p.select('#fixture', fx);
  await new Promise(r => setTimeout(r, 1200));
  await p.evaluate((k) => [...document.querySelectorAll('.hp-page')].forEach((el, i) => { if (i >= k) el.remove(); }), keep);
  await new Promise(r => setTimeout(r, 250));
  await p.screenshot({ path: `fixtures/golden/${file}`, fullPage: true });
}
await b.close();
