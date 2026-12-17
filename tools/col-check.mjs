import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 900, height: 1200 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
const grab = async (fx) => {
  await p.select('#fixture', fx);
  await new Promise(r => setTimeout(r, 1100));
  return p.evaluate(() => {
    const rows = [...document.querySelectorAll('.hp-page tbody tr')].slice(0, 3);
    return {
      status: document.querySelector('#status')?.textContent,
      rows: rows.map(tr => [...tr.querySelectorAll('td')].map(td => td.innerText.trim())),
    };
  });
};
console.log('template7 前3行:', JSON.stringify((await grab('template7')).rows));
console.log('template3 前2行:', JSON.stringify((await grab('template3')).rows));
await b.close();
