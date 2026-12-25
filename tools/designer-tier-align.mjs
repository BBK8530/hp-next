/**
 * 共有属性档位对齐参照（第 4 项）：
 *  - longTextIndent：默认 + 6~36（41 档，number value）
 *  - 长文本 textAlign：默认/左/中/右/justify
 *  - 表格 lineHeight：默认 + 6~36
 *  - 列 align/halign/tableSummaryAlign：+justify
 *  - 列 vAlign：+默认档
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
    return { x: Math.round(r.left + Math.min(r.width * 0.4, 40)), y: Math.round(r.top + Math.min(r.height * 0.4, 40)) };
  });
  if (!pt) return false;
  await page.mouse.click(pt.x, pt.y);
  await sleep(250);
  return true;
};
const openTab = async (name) => {
  await page.evaluate((n) => {
    [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((t) => t.textContent.trim() === n)?.click();
  }, name);
  await sleep(180);
};
const selOpts = (label) => page.evaluate((l) => {
  const sel = [...document.querySelectorAll('.hp-designer-props select')]
    .find((s) => { const f = s.closest('.hp-designer-field'); return f?.querySelector('label')?.textContent.trim().replace(/\?$/, '') === l; });
  return sel ? [...sel.options].map((o) => o.value) : null;
}, label);
const setSel = (label, value) => page.evaluate(({ l, v }) => {
  const sel = [...document.querySelectorAll('.hp-designer-props select')]
    .find((s) => { const f = s.closest('.hp-designer-field'); return f?.querySelector('label')?.textContent.trim().replace(/\?$/, '') === l; });
  if (!sel) return false;
  sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })); return true;
}, { l: label, v: value });
const elOpts = () => page.evaluate(() => {
  const d = JSON.parse(window.__designer.toJSON());
  return d.panels?.[0]?.printElements?.[0]?.options ?? {};
});

// === 长文本：缩进 + 对齐 ===
await load({ panels: [{ width: 210, height: 297, printElements: [{
  options: { left: 20, top: 20, width: 160, height: 60, text: '第一行\n第二行' },
  printElementType: { type: 'longText', title: '长文本' },
}] }] });
await selectEl();
await openTab('样式');
const indentOpts = await selOpts('每行缩进');
report('长文本每行缩进为默认+6~36（42 档）', indentOpts && indentOpts.length === 42 && indentOpts[0] === '' && indentOpts[1] === '6' && indentOpts[41] === '36', `n=${indentOpts?.length} first=${indentOpts?.[1]} last=${indentOpts?.[41]}`);
const alignOpts = await selOpts('左右对齐');
report('长文本左右对齐含默认与 justify', alignOpts && alignOpts.join(',') === ',left,center,right,justify', JSON.stringify(alignOpts));
await setSel('每行缩进', '20.25');
await sleep(260);
let o = await elOpts();
report('选 20.25 写 number 20.25（参照 parseFloat）', o.longTextIndent === 20.25 && typeof o.longTextIndent === 'number', `val=${JSON.stringify(o.longTextIndent)} type=${typeof o.longTextIndent}`);

// === 表格：lineHeight 41 档 ===
await load({ panels: [{ width: 210, height: 297, printElements: [{
  options: { left: 20, top: 20, width: 180, height: 80, field: 'rows', columns: [[{ title: '值', field: 'v', width: 180, checked: true }]] },
  printElementType: { type: 'table', title: '表格' },
}] }] });
await selectEl();
await openTab('样式');
const lhOpts = await selOpts('字体行高');
report('表格字体行高为默认+6~36（42 档）', lhOpts && lhOpts.length === 42 && lhOpts[41] === '36', `n=${lhOpts?.length} last=${lhOpts?.[41]}`);

// === 列对齐：justify + vAlign 默认档 ===
const thPt = await page.evaluate(() => {
  const th = document.querySelector('.hp-designer-layer .hp-el[data-key] thead th');
  if (!th) return null;
  const r = th.getBoundingClientRect();
  return { x: Math.round(r.left + Math.min(r.width * 0.55, 60)), y: Math.round(r.top + r.height / 2) };
});
if (thPt) { await page.mouse.click(thPt.x, thPt.y); await sleep(250); }
await openTab('列');
for (const label of ['单元格左右对齐', '表格头单元格左右对齐', '底部聚合类型左右对齐']) {
  const opts = await selOpts(label);
  report(`列「${label}」含 justify`, opts && opts.includes('justify'), JSON.stringify(opts));
}
const vaOpts = await selOpts('单元格上下对齐');
report('列「单元格上下对齐」含默认档（4 项）', vaOpts && vaOpts.length === 4 && vaOpts[0] === '', JSON.stringify(vaOpts));

report('无页面异常', errors.length === 0, errors.slice(0, 2).join('；'));
console.log(`\n${pass}/${pass + fail} 通过`);
await browser.close();
process.exit(fail ? 1 : 0);
