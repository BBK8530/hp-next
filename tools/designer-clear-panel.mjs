/**
 * 清空元素验收：清空本页 / 清空全部 / 撤销恢复画布。
 *
 * 覆盖 bug：多页在第 2 页执行「清空全部」后，面板数组缩成 1 页、原页码越界，
 * 旧 render() 用 pageEl.innerHTML='' 把 layerEl/overlayEl 从 DOM 树摘除，
 * 撤销后数据回来了但画布永远空白。现在越界改为限制到有效页，DOM 骨架不再被销毁。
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
  { width: 210, height: 297, paperHeader: 20, paperFooter: 780, paperNumberFormat: 'P${paperNo}/${paperCount}', paperNumberLeft: 100, paperNumberTop: 60, watermarkOptions: { content: '第1页水印', rotate: 30, width: 200, height: 160 }, printElements: [
    { options: { left: 20, top: 20, width: 100, height: 30, field: 'a' }, printElementType: { type: 'text' } },
  ] },
  { width: 210, height: 297, paperHeader: 30, paperFooter: 700, paperNumberFormat: 'N${paperNo}', paperNumberLeft: 40, paperNumberTop: 50, watermarkOptions: { content: '第2页水印', rotate: 15, width: 180, height: 140 }, printElements: [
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
  // 页面配置（去掉元素）：清空后必须与清空前逐字段相同
  configs: window.__designerTemplate.panels.map((p) => { const q = JSON.parse(JSON.stringify(p)); delete q.printElements; return q; }),
  panelSummary: document.querySelector('.hp-designer-pages-summary')?.textContent?.trim(),
  activeThumb: document.querySelector('.hp-designer-page-thumb.is-active')?.getAttribute('data-panel-index'),
  domEls: document.querySelectorAll('.hp-designer-layer .hp-designer-el').length,
  layerInDom: !!document.querySelector('.hp-designer-page .hp-designer-layer'),
  overlayInDom: !!document.querySelector('.hp-designer-page .hp-designer-overlay'),
  headerTop: document.querySelector('.hp-designer-headerline')?.style.top,
  footerTop: document.querySelector('.hp-designer-footerline')?.style.top,
  pageNumText: document.querySelector('.hp-designer-pagenum')?.textContent?.trim(),
  watermarkHtml: document.querySelector('.hp-designer-watermark')?.innerHTML ?? '',
  clearPanelBtn: !!document.querySelector('[data-act="clear-panel"]'),
  clearAllBtn: document.querySelector('[data-act="clear"]')?.textContent?.trim(),
}));

// —— 场景 1：清空本页只影响当前页，页面配置不变，撤销恢复 ——
await load();
const base = await state();
await page.evaluate(() => window.__designer.setPanel(1));
await new Promise((r) => setTimeout(r, 150));
await page.click('[data-act="clear-panel"]');
await new Promise((r) => setTimeout(r, 200));
let s = await state();
check('清空本页：当前页元素清零、其它页保留', s.counts[0] === 1 && s.counts[1] === 0, JSON.stringify(s.counts));
check('清空本页：DOM 只剩其它页的元素（当前页空）', s.domEls === 0, `domEls=${s.domEls}`);
check('清空本页：本页配置不变（页眉/页脚/页码/水印/纸张）', JSON.stringify(s.configs) === JSON.stringify(base.configs), JSON.stringify(s.configs[1]));
check('清空本页：页眉/页脚线仍按本页配置显示', s.headerTop === '30pt' && s.footerTop === '700pt', `${s.headerTop} / ${s.footerTop}`);
check('清空本页：页码格式仍生效', s.pageNumText === 'N1', `pageNum=${s.pageNumText}`);
check('清空本页：水印仍在渲染', /hp-watermark/.test(s.watermarkHtml), s.watermarkHtml.slice(0, 40));
await page.evaluate(() => window.__designer.undo());
await new Promise((r) => setTimeout(r, 200));
s = await state();
check('清空本页：撤销恢复本页元素与画布', s.counts[1] === 2 && s.domEls === 2, JSON.stringify(s));

// —— 场景 2：清空全部只清元素：页数与逐页配置保留，撤销恢复 ——
await load();
await page.evaluate(() => window.__designer.setPanel(1));
await new Promise((r) => setTimeout(r, 150));
await page.click('[data-act="clear"]');
await new Promise((r) => setTimeout(r, 200));
s = await state();
check('清空全部：页数不变、每页元素清零', s.counts.length === 2 && s.counts.every((n) => n === 0), JSON.stringify(s.counts));
check('清空全部：DOM 清空但 layer/overlay 骨架仍在', s.domEls === 0 && s.layerInDom && s.overlayInDom, JSON.stringify(s));
check('清空全部：每页配置原样保留（两种页码格式/水印都不丢）', JSON.stringify(s.configs) === JSON.stringify(base.configs), JSON.stringify(s.configs));
check('清空全部：当前页装饰不变', s.headerTop === '30pt' && s.footerTop === '700pt' && s.pageNumText === 'N1', `${s.headerTop}/${s.footerTop}/${s.pageNumText}`);
check('清空全部：当前页水印仍在渲染', /hp-watermark/.test(s.watermarkHtml), s.watermarkHtml.slice(0, 40));
check('清空全部：仍停在第 2 页（页数不变、不跳页）', /第\s*2\s*\/\s*2/.test(s.panelSummary ?? ''), `summary=${s.panelSummary}`);
await page.evaluate(() => window.__designer.undo());
await new Promise((r) => setTimeout(r, 220));
s = await state();
check('清空全部撤销：数据恢复两页', s.counts.length === 2 && s.counts[0] === 1 && s.counts[1] === 2, JSON.stringify(s.counts));
check('清空全部撤销：画布重新出现元素（核心回归）', s.domEls === 2, `domEls=${s.domEls}`);
check('清空全部撤销：回到清空前编辑的第 2 页', /第\s*2\s*\/\s*2/.test(s.panelSummary ?? ''), `summary=${s.panelSummary}`);
check('清空全部撤销：layer/overlay 仍在 DOM 树', s.layerInDom && s.overlayInDom, JSON.stringify(s));
check('清空全部撤销：配置仍与清空前一致', JSON.stringify(s.configs) === JSON.stringify(base.configs), JSON.stringify(s.configs));
await page.evaluate(() => window.__designer.redo());
await new Promise((r) => setTimeout(r, 220));
s = await state();
check('清空全部重做：再次清零且配置仍保留', s.counts.length === 2 && s.counts.every((n) => n === 0) && JSON.stringify(s.configs) === JSON.stringify(base.configs), JSON.stringify(s.counts));

// —— 场景 3：按钮文案与可用性 ——
s = await state();
check('工具栏两个清空按钮都在', s.clearPanelBtn && s.clearAllBtn === '清空全部', `clearAll=${s.clearAllBtn}`);

await browser.close();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} 通过`);
process.exit(ok === results.length ? 0 : 1);
