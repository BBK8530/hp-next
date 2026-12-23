/**
 * 跨引擎写出对齐：barAutoWidth 写字符串、text.barcodeMode 写参照大写 value。
 *
 * 参照：barAutoWidth.getValue 返回字符串 "true"/"false"（bundle L2793-2795）；
 * barcodeMode.getValue 返回大写 value（bundle L2745-2747）。
 *
 * 运行前提：`npx vite --port 5178` 已启动。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const report = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`✗ ${name}${detail ? ' — ' + detail : ''}`); }
};

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
await page.setViewport({ width: 1600, height: 950 });
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready===true');

const load = async (t) => { await page.evaluate((x) => window.__designer.importTemplate(x), t); await sleep(340); };
const selectEl = async () => {
  const pt = await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-layer .hp-el[data-key]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  if (!pt) return false;
  await page.mouse.click(pt.x, pt.y);
  await sleep(260);
  return true;
};
const setSelect = async (label, value) => page.evaluate(({ label, value }) => {
  const sel = [...document.querySelectorAll('.hp-designer-props select')]
    .find((s) => { const lab = s.closest('.hp-designer-field')?.querySelector('label')?.textContent.trim().replace(/\?$/, ''); return lab === label; });
  if (!sel) return false;
  sel.value = value;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}, { label, value });
const textOpts = () => page.evaluate(() => {
  const d = JSON.parse(window.__designer.toJSON());
  return d.panels?.[0]?.printElements?.[0]?.options ?? {};
});

// === barAutoWidth（barcode 元素）===
const barcodeTpl = (auto) => ({
  panels: [{ width: 210, height: 297, printElements: [{
    options: { left: 20, top: 20, width: 160, height: 60, field: 'code', title: 'HP-0001', ...(auto === undefined ? {} : { barAutoWidth: auto }) },
    printElementType: { type: 'barcode', title: '条码' },
  }] }],
});
await load(barcodeTpl(undefined));
await selectEl();
const baOpts = await page.evaluate(() => {
  const sel = [...document.querySelectorAll('.hp-designer-props select')]
    .find((s) => { const lab = s.closest('.hp-designer-field')?.querySelector('label')?.textContent.trim().replace(/\?$/, ''); return lab === '条码自动增宽'; });
  return sel ? [...sel.options].map((o) => o.value) : null;
});
report('barAutoWidth 面板三档', baOpts && baOpts.join(',') === ',true,false', JSON.stringify(baOpts));
await setSelect('条码自动增宽', 'true');
await sleep(260);
let o = await textOpts();
report('面板改「自动」写字符串 "true"（非 boolean）', o.barAutoWidth === 'true' && typeof o.barAutoWidth === 'string', `val=${JSON.stringify(o.barAutoWidth)} type=${typeof o.barAutoWidth}`);
await setSelect('条码自动增宽', 'false');
await sleep(260);
o = await textOpts();
report('面板改「不自动」写字符串 "false"', o.barAutoWidth === 'false', `val=${JSON.stringify(o.barAutoWidth)}`);

// === barcodeMode（text 元素）===
const textTpl = {
  panels: [{ width: 210, height: 297, printElements: [{
    options: { left: 20, top: 20, width: 160, height: 40, title: 'HP-0001', textType: 'barcode' },
    printElementType: { type: 'text', title: '文本' },
  }] }],
};
await load(textTpl);
await selectEl();
// barcodeMode 在「高级」tab
await page.evaluate(() => {
  [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((t) => t.textContent.trim() === '高级')?.click();
});
await sleep(200);
const bmOpts = await page.evaluate(() => {
  const sel = [...document.querySelectorAll('.hp-designer-props select')]
    .find((s) => { const lab = s.closest('.hp-designer-field')?.querySelector('label')?.textContent.trim().replace(/\?$/, ''); return lab === '条形码格式'; });
  return sel ? [...sel.options].map((o) => o.value) : null;
});
report('text.barcodeMode 面板写大写 value', bmOpts && bmOpts.includes('CODE128A') && bmOpts.includes('UPC') && bmOpts.includes('ITF14') && !bmOpts.includes('code128a'), JSON.stringify(bmOpts?.slice(0, 6)));
await setSelect('条形码格式', 'UPC');
await sleep(260);
o = await textOpts();
report('面板选 UPC 写出大写 "UPC"', o.barcodeMode === 'UPC', `val=${JSON.stringify(o.barcodeMode)}`);
// 渲染不退回纯文本：用写出的 UPC 值重新加载，确认码图真实生成（viewBox 宽 96 = upca，非 code128 的 101）
await load({ panels: [{ width: 210, height: 297, printElements: [{
  options: { left: 20, top: 20, width: 160, height: 40, title: '123456789012', textType: 'barcode', barcodeMode: 'UPC' },
  printElementType: { type: 'text', title: '文本' },
}] }] });
const bmHtml = await page.evaluate(() => {
  const el = document.querySelector('.hp-designer-layer .hp-el[data-key]');
  return el ? el.innerHTML : '';
});
const vb = bmHtml.match(/viewBox="0 0 (\d+)/);
report('UPC 写出后渲染为 upca（viewBox 96，非 code128 的 101）', bmHtml.includes('<svg') && !bmHtml.includes('此格式不支持该文本') && vb?.[1] === '96', `viewBox宽=${vb?.[1]}`);

report('无页面异常', errors.length === 0, errors.slice(0, 2).join('；'));
console.log(`\n${pass}/${pass + fail} 通过`);
await browser.close();
process.exit(fail ? 1 : 0);
