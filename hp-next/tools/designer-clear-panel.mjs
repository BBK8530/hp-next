/**
 * 清空元素验收：清空本页 / 清空全部 / 撤销恢复画布。
 *
 * 覆盖 bug：多页在第 2 页执行「清空全部」后，面板数组缩成 1 页、原页码越界，
 * 旧 render() 用 pageEl.innerHTML='' 把 layerEl/overlayEl 从 DOM 树摘除，
 * 撤销后数据回来了但画布永远空白。现在越界改为钳到有效页，DOM 骨架不再被销毁。
 *
 * 运行前提：dev 在 5178。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 950 });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });
await page.evaluate(() => { window.confirm = () => true; });

const TPL = { panels: [
  { width: 210, height: 297, printElements: [
    { options: { left: 20, top: 20, width: 100, height: 30, field: 'a' }, printElementType: { type: 'text' } },
  ] },
  { width: 210, height: 297, printElements: [
    { options: { left: 20, top: 20, width: 100, height: 30, field: 'b' }, printElementType: { type: 'text' } },
    { options: { left: 20, top: 60, width: 100, height: 30, field: 'c' }, printElementType: { type: 'text' } },
  ] },
] };

const load = async () => {
  await page.evaluate((tpl) => window.__designer.importTemplate(tpl), TPL);
  await new Promise((r) => setTimeout(r, 220));
};
const state = () => page.evaluate(() => ({
  counts: window.__designerTemplate.panels.map((p) => p.printElements.length),
  panelSummary: document.querySelector('.hp-designer-pages-summary')?.textContent?.trim(),
  activeThumb: document.querySelector('.hp-designer-page-thumb.is-active')?.getAttribute('data-panel-index'),
  domEls: document.querySelectorAll('.hp-designer-layer .hp-designer-el').length,
  layerInDom: !!document.querySelector('.hp-designer-page .hp-designer-layer'),
  overlayInDom: !!document.querySelector('.hp-designer-page .hp-designer-overlay'),
  clearPanelBtn: !!document.querySelector('[data-act="clear-panel"]'),
  clearAllBtn: document.querySelector('[data-act="clear"]')?.textContent?.trim(),
}));

// —— 场景 1：清空本页只影响当前页，撤销恢复 ——
await load();
await page.evaluate(() => window.__designer.setPanel(1));
await new Promise((r) => setTimeout(r, 150));
await page.click('[data-act="clear-panel"]');
await new Promise((r) => setTimeout(r, 200));
let s = await state();
check('清空本页：当前页元素清零、其它页保留', s.counts[0] === 1 && s.counts[1] === 0, JSON.stringify(s.counts));
check('清空本页：DOM 只剩其它页的元素（当前页空）', s.domEls === 0, `domEls=${s.domEls}`);
await page.evaluate(() => window.__designer.undo());
await new Promise((r) => setTimeout(r, 200));
s = await state();
check('清空本页：撤销恢复本页元素与画布', s.counts[1] === 2 && s.domEls === 2, JSON.stringify(s));

// —— 场景 2：多页清空全部后撤销，画布恢复且回到原编辑页 ——
await load();
await page.evaluate(() => window.__designer.setPanel(1));
await new Promise((r) => setTimeout(r, 150));
await page.click('[data-act="clear"]');
await new Promise((r) => setTimeout(r, 200));
s = await state();
check('清空全部：所有页清零', s.counts.length === 1 && s.counts[0] === 0, JSON.stringify(s.counts));
check('清空全部：DOM 清空但 layer/overlay 骨架仍在', s.domEls === 0 && s.layerInDom && s.overlayInDom, JSON.stringify(s));
await page.evaluate(() => window.__designer.undo());
await new Promise((r) => setTimeout(r, 220));
s = await state();
check('清空全部撤销：数据恢复两页', s.counts.length === 2 && s.counts[0] === 1 && s.counts[1] === 2, JSON.stringify(s.counts));
check('清空全部撤销：画布重新出现元素（核心回归）', s.domEls === 2, `domEls=${s.domEls}`);
check('清空全部撤销：回到清空前编辑的第 2 页', /第\s*2\s*\/\s*2/.test(s.panelSummary ?? ''), `summary=${s.panelSummary}`);
check('清空全部撤销：layer/overlay 仍在 DOM 树', s.layerInDom && s.overlayInDom, JSON.stringify(s));

// —— 场景 3：按钮文案与可用性 ——
s = await state();
check('工具栏两个清空按钮都在', s.clearPanelBtn && s.clearAllBtn === '清空全部', `clearAll=${s.clearAllBtn}`);

await browser.close();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} 通过`);
process.exit(ok === results.length ? 0 : 1);
