import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 900, height: 1200 });
await p.goto('http://localhost:5178/', { waitUntil: 'networkidle0' });
await p.waitForSelector('.hp-page');
await p.select('#fixture', 'template7');
await new Promise(r => setTimeout(r, 1200));
const out = await p.evaluate(() => {
  const t = document.querySelector('.hp-page .hp-el-table table');
  const rows = [...t.querySelectorAll('tbody tr')].slice(0, 4);
  return rows.map(tr => [...tr.querySelectorAll('td')].map(td => ({
    text: td.innerText.replace(/\n/g, '\\n'),
    lines: td.innerText.split('\n').length,
    w: +(td.getBoundingClientRect().width * 0.75).toFixed(1),
    h: +(td.getBoundingClientRect().height * 0.75).toFixed(1),
    clipped: td.scrollHeight > td.clientHeight + 1,
  })));
});
for (const [i, row] of out.entries()) {
  console.log(`row${i}:`, row.map(c => `[${c.lines}行 w${c.w} h${c.h}${c.clipped ? ' CLIP' : ''}] ${c.text}`).join(' | '));
}
await b.close();
