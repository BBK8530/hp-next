/**
 * 框选多选后删除 + 一次撤销全部恢复（回归）。
 *
 * 回归的 bug：框选多个元素后删除，撤销一次只恢复一个元素，要连按多次才全部回来；
 * 删除应合并成一条批量命令，单次 Undo 按原顺序恢复全部选中元素。
 *
 * 覆盖：
 *   1) 框选 3 个元素 → Delete 键删除 → 一次 Ctrl+Z 全部恢复（顺序/引用不变）
 *   2) Redo 一次再次全部删除 → 再 Undo 一次全部恢复
 *   3) 框选 2 个元素 → 属性面板「删除这 2 个元素」按钮 → 一次 Undo 全部恢复
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1200 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message ?? e)));
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const TEMPLATE = {
  panels: [{
    width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: [
      { options: { left: 40, top: 60, width: 120, height: 30, title: '甲', text: '甲' }, printElementType: { type: 'text', title: '文本' } },
      { options: { left: 200, top: 120, width: 120, height: 30, title: '乙', text: '乙' }, printElementType: { type: 'text', title: '文本' } },
      { options: { left: 80, top: 220, width: 120, height: 30, title: '丙', text: '丙' }, printElementType: { type: 'text', title: '文本' } },
    ],
  }],
};
const load = async () => {
  await page.evaluate((tpl) => window.__designer.importTemplate(tpl), TEMPLATE);
  await sleep(280);
};
const titles = () => page.evaluate(() =>
  window.__designer.template.panels[0].printElements.map((e) => e.options.title));
const selected = () => page.evaluate(() => window.__designer.getSelected().map((e) => e.options.title));
const domCount = () => page.$$eval('.hp-designer-layer .hp-designer-el', (a) => a.length);

const ptToClient = (x, y) => page.evaluate(({ x, y }) => {
  const el = document.querySelector('.hp-designer-page');
  const r = el.getBoundingClientRect();
  const k = r.width / parseFloat(el.style.width);
  return { x: r.left + x * k, y: r.top + y * k };
}, { x, y });

/** 真实鼠标在页面内拖出选框 */
const marquee = async (x0, y0, x1, y1) => {
  const a = await ptToClient(x0, y0);
  const b = await ptToClient(x1, y1);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  await sleep(220);
};
const undo = async () => {
  await page.keyboard.down('Control');
  await page.keyboard.press('z');
  await page.keyboard.up('Control');
  await sleep(220);
};
const redo = async () => {
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  await page.keyboard.press('z');
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  await sleep(220);
};

// ——— 1. 框选 3 个 → Delete → 一次 Undo 全部恢复 ———
await load();
await marquee(15, 25, 360, 300);
let sel = await selected();
check('框选命中 3 个元素', sel.length === 3, JSON.stringify(sel));
await page.keyboard.press('Delete');
await sleep(240);
check('Delete 后元素全部删除', (await titles()).length === 0 && (await domCount()) === 0,
  ` titles=${JSON.stringify(await titles())} dom=${await domCount()}`);

await undo();
let ts = await titles();
check('一次 Undo 恢复全部 3 个元素且保持原顺序', JSON.stringify(ts) === JSON.stringify(['甲', '乙', '丙']) && (await domCount()) === 3,
  `titles=${JSON.stringify(ts)} dom=${await domCount()}`);

// ——— 2. Redo 一次再次全部删除 ———
await redo();
ts = await titles();
check('Redo 一次再次全部删除', ts.length === 0 && (await domCount()) === 0, JSON.stringify(ts));

await undo();
ts = await titles();
check('再次 Undo 一次全部恢复', JSON.stringify(ts) === JSON.stringify(['甲', '乙', '丙']), JSON.stringify(ts));

// ——— 3. 框选 2 个 → 属性面板「删除这 2 个元素」→ 一次 Undo 全部恢复 ———
await marquee(15, 25, 360, 175);
sel = await selected();
const delText = await page.$eval('.hp-designer-props-delete', (n) => n.textContent.trim()).catch(() => '');
check('框选命中甲/乙且面板出批量删除按钮', JSON.stringify(sel) === JSON.stringify(['甲', '乙']) && delText.includes('删除这 2 个元素'),
  `selected=${JSON.stringify(sel)} btn=${delText}`);
await page.click('.hp-designer-props-delete');
await sleep(240);
ts = await titles();
check('面板批量删除后只剩丙', JSON.stringify(ts) === JSON.stringify(['丙']), JSON.stringify(ts));
await undo();
ts = await titles();
check('面板删除后一次 Undo 恢复全部 3 个元素', JSON.stringify(ts) === JSON.stringify(['甲', '乙', '丙']), JSON.stringify(ts));

check('无页面异常', errors.length === 0, errors.slice(0, 2).join(' | '));

await browser.close();
const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} 通过`);
if (pass !== results.length) process.exitCode = 1;
