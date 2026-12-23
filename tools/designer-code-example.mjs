/**
 * 代码属性「透明示例函数」完整流程验收。
 *
 * 覆盖点：
 *   1. 元素属性面板的 code 输入框：placeholder=示例函数、title=签名、初始为空
 *   2. 双击空框 → 填入示例并写回模板；非空时双击不覆盖
 *   3. 列属性面板的 code 输入框（formatter2）：与元素面板行为一致
 *   4. 无运行时错误
 *
 * 运行前提：dev server 已在 5178 端口启动。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = 'http://localhost:5178/designer.html';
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
await sleep(400);

// 查找指定 label 的 code textarea
const codeField = (label) => page.evaluate((label) => {
  const fields = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')];
  const f = fields.find((x) => x.querySelector('label')?.textContent.trim() === label);
  const ta = f?.querySelector('textarea.hp-designer-code');
  return ta ? { found: true, placeholder: ta.placeholder, title: ta.title, value: ta.value } : { found: false, labels: fields.map((x) => x.querySelector('label')?.textContent.trim()) };
}, label);

const dblclickCode = (label) => page.evaluate((label) => {
  const fields = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')];
  const ta = fields.find((x) => x.querySelector('label')?.textContent.trim() === label)?.querySelector('textarea.hp-designer-code');
  ta?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
}, label);

// ---------- 元素属性面板 ----------
await page.evaluate(() => {
  window.__designer.importTemplate({ panels: [{ index: 0, width: 210, height: 297, paperHeader: 79, paperFooter: 780, printElements: [
    { options: { left: 20, top: 100, width: 160, height: 40, title: '测试文本' }, printElementType: { type: 'text', title: '文本' } },
  ] }] });
});
await sleep(200);
await page.evaluate(() => {
  const el = document.querySelector('.hp-designer-layer [data-key]');
  if (el) el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 100 }));
});
await sleep(150);
await page.evaluate(() => {
  [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((t) => t.textContent.trim() === '高级')?.click();
});
await sleep(150);

const fmt = await codeField('格式化函数');
report('元素面板：格式化函数输入框存在', fmt.found, JSON.stringify(fmt).slice(0, 200));
report('元素面板：placeholder 是透明示例', !!fmt.placeholder && fmt.placeholder.includes('return value'), fmt.placeholder);
report('元素面板：title 保留签名', !!fmt.title && fmt.title.includes('value, options, data'), fmt.title);
report('元素面板：初始为空', fmt.value === '', JSON.stringify(fmt.value));

await dblclickCode('格式化函数');
await sleep(180);
const elemStored = await page.evaluate(() => window.__designerTemplate.panels[0].printElements[0].options.formatter || '');
report('元素面板：双击空框填入并写回', elemStored.includes('return value'), elemStored);

await page.evaluate(() => {
  const fields = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')];
  const ta = fields.find((x) => x.querySelector('label')?.textContent.trim() === '格式化函数')?.querySelector('textarea.hp-designer-code');
  if (ta) { ta.value = 'function(v){ return "自定义" }'; ta.dispatchEvent(new Event('change', { bubbles: true })); ta.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); }
});
await sleep(150);
const elemNoOverwrite = await page.evaluate(() => window.__designerTemplate.panels[0].printElements[0].options.formatter || '');
report('元素面板：非空双击不覆盖', elemNoOverwrite.includes('自定义'), elemNoOverwrite);

// ---------- 列属性面板 ----------
await page.evaluate(() => {
  window.__designer.importTemplate({ panels: [{ index: 0, width: 210, height: 297, paperHeader: 79, paperFooter: 780, printElements: [
    { options: { left: 20, top: 60, width: 400, field: 'rows', columns: [[{ title: '姓名', field: 'name', width: 200, checked: true }]] }, printElementType: { type: 'table' } },
  ] }] });
});
await sleep(200);
await page.evaluate(() => {
  const th = document.querySelector('.hp-designer-layer th[data-col]');
  if (th) th.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 50, clientY: 20 }));
});
await sleep(120);
await page.evaluate(() => {
  [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((t) => t.textContent.trim() === '列')?.click();
});
await sleep(150);

const colFmt = await codeField('单元格格式化函数');
report('列面板：单元格格式化函数输入框存在', colFmt.found, JSON.stringify(colFmt).slice(0, 200));
report('列面板：placeholder 是透明示例', !!colFmt.placeholder && colFmt.placeholder.includes('return value'), colFmt.placeholder);
report('列面板：title 保留签名', !!colFmt.title && colFmt.title.includes('value, row, index, options'), colFmt.title);

await dblclickCode('单元格格式化函数');
await sleep(150);
const colStored = await page.evaluate(() => window.__designerTemplate.panels[0].printElements[0].options.columns[0][0].formatter2 || '');
report('列面板：双击空框写回 formatter2', colStored.includes('return value'), colStored);

report('无运行时错误', errors.length === 0, errors.join(';'));
await browser.close();
console.log(`\n${pass}/${pass + fail} 通过`);
if (fail) process.exitCode = 1;
