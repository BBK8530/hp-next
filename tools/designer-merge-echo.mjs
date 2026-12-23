/**
 * template7 行列合并函数显示验收。
 *
 * template7 把 rowsColumnsMerge 写在 options 上（参照模板库原样），
 * 属性面板「高级」Tab 的「行/列合并函数」code 输入框必须显示这段函数。
 * 同时验证：编辑后写回的位置能被渲染侧读到（options 优先）。
 *
 * 运行前提：dev server 已在 5178 端口启动。
 *   node tools/designer-merge-echo.mjs
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL_FIXTURE
  ?? 'http://localhost:5178/designer.html?fixture=template7';
let pass = 0;
let fail = 0;
const report = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`✗ ${name}${detail ? ' — ' + detail : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1680, height: 1100 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready === true', { timeout: 15000 }).catch(() => {});
await sleep(400);

// 找到表格元素并点选（template7 只有一个 table）
await page.evaluate(() => {
  const el = document.querySelector('.hp-designer-layer .hp-el[data-key] table')
    ?? document.querySelector('.hp-designer-layer .hp-el[data-key]');
  if (el) el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 100 }));
});
await sleep(200);
await page.evaluate(() => {
  [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')]
    .find((t) => t.textContent.trim() === '高级')?.click();
});
await sleep(200);

const mergeField = await page.evaluate(() => {
  const fields = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')];
  const f = fields.find((x) => x.querySelector('label')?.textContent.trim() === '行/列合并函数');
  const ta = f?.querySelector('textarea.hp-designer-code');
  return { found: !!ta, value: ta?.value ?? '', len: (ta?.value ?? '').length };
});
report('高级 Tab 有「行/列合并函数」输入框', mergeField.found, JSON.stringify(mergeField));
report('template7 合并函数显示到输入框', mergeField.value.includes('keyValueMap') && mergeField.len > 100,
  `len=${mergeField.len} head=${mergeField.value.slice(0, 60).replace(/\n/g, ' ')}`);

// 模板里 options.rowsColumnsMerge 的长度作为对照
const optLen = await page.evaluate(() => {
  const j = window.__designer.toJSON ? JSON.parse(window.__designer.toJSON()) : window.__designerTemplate;
  for (const p of j.panels) for (const e of p.printElements ?? []) {
    if (e.options?.rowsColumnsMerge) return e.options.rowsColumnsMerge.length;
  }
  return 0;
});
report('输入框长度与模板 options 一致', mergeField.len === optLen, `ui=${mergeField.len} tpl=${optLen}`);

// 编辑后必须写回 options（渲染侧 options 优先）；写进 printElementType 会被旧值盖住、改了不生效
const editedFn = '(row, col, colIndex, rowIndex) => [1, 1]';
await page.evaluate((v) => {
  const fields = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')];
  const ta = fields.find((x) => x.querySelector('label')?.textContent.trim() === '行/列合并函数')?.querySelector('textarea.hp-designer-code');
  if (ta) { ta.value = v; ta.dispatchEvent(new Event('change', { bubbles: true })); }
}, editedFn);
await sleep(220);
const writeBack = await page.evaluate(() => {
  const j = window.__designer.toJSON ? JSON.parse(window.__designer.toJSON()) : window.__designerTemplate;
  const e = j.panels[0].printElements[0];
  return {
    inOptions: e.options?.rowsColumnsMerge ?? '',
    inType: e.printElementType?.rowsColumnsMerge ?? null,
  };
});
report('编辑合并函数写回 options', writeBack.inOptions === editedFn, `opt=${writeBack.inOptions.slice(0, 40)}`);
report('编辑不污染 printElementType', writeBack.inType === null, `type=${String(writeBack.inType).slice(0, 40)}`);

// 撤销也要能回到原始的 options 值
await page.evaluate(() => window.__designer.undo?.());
await sleep(220);
const undo = await page.evaluate(() => {
  const j = window.__designer.toJSON ? JSON.parse(window.__designer.toJSON()) : window.__designerTemplate;
  return (j.panels[0].printElements[0].options?.rowsColumnsMerge ?? '').length;
});
report('撤销后 options 恢复原函数', undo === optLen, `len=${undo}`);

report('无页面异常', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(`\n${pass}/${pass + fail} 通过`);
if (fail) process.exitCode = 1;
