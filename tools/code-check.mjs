import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 860, height: 1300 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
for (const fx of ['template1', 'all-elements']) {
  await p.select('#fixture', fx);
  await new Promise(r => setTimeout(r, 1200));
  const info = await p.evaluate(() => ({
    svgTotal: document.querySelectorAll('.hp-page svg').length,
    codeSvgs: document.querySelectorAll('.hp-page svg[viewBox]').length,
    failed: [...document.querySelectorAll('.hp-page *')].filter(e => (e.textContent || '').includes('码生成失败')).length,
    status: document.querySelector('#status')?.textContent,
  }));
  console.log(fx, info);
}
await p.select('#fixture', 'all-elements');
await new Promise(r => setTimeout(r, 1000));
await p.evaluate(() => [...document.querySelectorAll('.hp-page')].forEach((el, i) => { if (i > 0) el.remove(); }));
await p.screenshot({ path: 'fixtures/golden/_codes-all-elements.png', fullPage: true });
await b.close();
