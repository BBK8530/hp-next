import puppeteer from 'puppeteer-core';
const [fx, sel, out, pad] = [process.argv[2], process.argv[3] ?? '.hp-el-table', process.argv[4] ?? '_crop.png', Number(process.argv[5] ?? 6)];
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 900, height: 1300, deviceScaleFactor: 3 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
await p.select('#fixture', fx);
await new Promise(r => setTimeout(r, 1400));
const box = await p.evaluate((s, d) => {
  const el = document.querySelector(s);
  const r = el.getBoundingClientRect();
  return { x: r.left + window.scrollX - d, y: r.top + window.scrollY - d, w: r.width + d * 2, h: r.height + d * 2 };
}, sel, pad);
await p.screenshot({ path: `fixtures/golden/${out}`, clip: { x: box.x, y: box.y, width: box.w, height: box.h }, captureBeyondViewport: true });
console.log('cropped', JSON.stringify(box));
await b.close();
