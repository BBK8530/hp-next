import puppeteer from 'puppeteer-core';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const b = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 860, height: 1300, deviceScaleFactor: 1 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
await p.select('#fixture', 'template7');
await new Promise(r => setTimeout(r, 1200));
const info = await p.evaluate(() => {
  const pages = [...document.querySelectorAll('.hp-page')];
  const firstRows = pages[0]?.querySelectorAll('tbody tr').length ?? 0;
  const firstHasHead = !!pages[0]?.querySelector('thead');
  // 只留前两页截图，避免几万像素高
  pages.slice(2).forEach(el => el.remove());
  return { pages: pages.length, firstRows, firstHasHead, status: document.querySelector('#status')?.textContent };
});
console.log('template7:', info);
await new Promise(r => setTimeout(r, 300));
await p.screenshot({ path: 'fixtures/golden/_m1-template7-2pages.png', fullPage: true });
await b.close();
