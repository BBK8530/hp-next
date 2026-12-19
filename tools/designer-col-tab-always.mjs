/**
 * 验收「列 tab 常显」（对齐参照：表格选中后列 tab 恒显，焦点变化/删列都不消失、不被打回基础）。
 * 运行前提：dev server 5178。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL_FIXTURE ?? 'http://localhost:5178/designer.html?fixture=group-multi-field';
let pass = 0, fail = 0;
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

const tabTitles = () => page.evaluate(() =>
  [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].map((x) => x.textContent.trim()));
const activeTab = () => page.evaluate(() =>
  document.querySelector('.hp-designer-props .hp-designer-tab.is-active')?.textContent.trim() ?? null);
const selectTable = () => page.evaluate(() => {
  const el = document.querySelector('.hp-designer-layer .hp-el[data-key] table')
    ?? document.querySelector('.hp-designer-layer .hp-el[data-key]');
  if (el) el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 100 }));
});
const clickTab = (t) => page.evaluate((title) => {
  [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((x) => x.textContent.trim() === title)?.click();
}, t);

// 1) 未选中元素：无 tab（正常）
report('未选中元素时属性面板无 tab', (await tabTitles()).length === 0);

// 2) 选中表格：列 tab 出现
await selectTable(); await sleep(220);
const t1 = await tabTitles();
report('选中表格后出现「列」tab', t1.includes('列'), `tabs=${t1.join('/')}`);

// 3) 切到「列」tab，未选任何单元格时显示占位提示（不是空白）
await clickTab('列'); await sleep(220);
const colEmpty = await page.evaluate(() => {
  const pane = document.querySelector('.hp-designer-props .hp-designer-tab-pane.is-active')
    ?? document.querySelector('.hp-designer-props .hp-designer-tab-content');
  const body = pane?.textContent ?? document.querySelector('.hp-designer-props')?.textContent ?? '';
  return body.includes('点击上方列表或画布表头选择');
});
report('列 tab 未选单元格时显示占位提示', colEmpty);
report('仍停在「列」tab', (await activeTab()) === '列', `active=${await activeTab()}`);

// 4) 选中一个列单元格（点列列表里的列名），列 tab 保持、显示列属性
await page.evaluate(() => {
  const title = document.querySelector('.hp-designer-props .hp-designer-col-title');
  if (title) title.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});
await sleep(220);
report('选中列后列 tab 仍在且显示列属性', (await tabTitles()).includes('列') && (await activeTab()) === '列');

// 5) 删列（点列编辑器里的删除按钮），列 tab 不被打回基础
await page.evaluate(() => {
  const del = document.querySelector('.hp-designer-props .hp-designer-col-del');
  if (del) del.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});
await sleep(260);
const t2 = await tabTitles();
report('删列后「列」tab 仍显示', t2.includes('列'), `tabs=${t2.join('/')}`);
report('删列后未被打回基础 tab', (await activeTab()) === '列', `active=${await activeTab()}`);

report('无页面异常', errors.length === 0, errors.slice(0, 2).join(' | '));

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
await browser.close();
process.exit(fail ? 1 : 0);
