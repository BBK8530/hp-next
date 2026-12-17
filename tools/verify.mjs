import puppeteer from 'puppeteer-core';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL = process.env.URL || 'http://localhost:5178/';

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--force-device-scale-factor=1'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1000, height: 1300, deviceScaleFactor: 1 });

const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errs.push(m.text());
});

await page.goto(URL, { waitUntil: 'networkidle0', timeout: 60000 });
await page.waitForSelector('.hp-page', { timeout: 30000 });
await new Promise((r) => setTimeout(r, 400));

const info = await page.evaluate(() => ({
  status: document.querySelector('#status')?.textContent ?? '',
  pages: document.querySelectorAll('.hp-page').length,
  els: document.querySelectorAll('.hp-el').length,
}));
console.log('初始渲染:', info);

await page.screenshot({ path: 'fixtures/golden/_new-engine-all-elements.png', fullPage: true });

// 切到 template1
await page.select('#fixture', 'template1');
await new Promise((r) => setTimeout(r, 600));
const info2 = await page.evaluate(() => ({
  status: document.querySelector('#status')?.textContent ?? '',
  els: document.querySelectorAll('.hp-el').length,
}));
console.log('template1:', info2);
await page.screenshot({ path: 'fixtures/golden/_new-engine-template1.png', fullPage: true });

// 注入印章组件
await page.select('#fixture', 'all-elements');
await new Promise((r) => setTimeout(r, 400));
await page.click('#seal');
await new Promise((r) => setTimeout(r, 500));
const sealSvg = await page.evaluate(() => document.querySelectorAll('svg').length);
console.log('注入后 svg 数:', sealSvg);
await page.screenshot({ path: 'fixtures/golden/_new-engine-with-seal.png', fullPage: true });

if (errs.length) console.log('页面错误:', errs.slice(0, 5));
await browser.close();
