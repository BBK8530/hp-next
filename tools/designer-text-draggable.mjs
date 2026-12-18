/**
 * 文本元素属性面板「允许拖动」回归。
 *
 * 回归的 bug：text 的四 Tab 在元素自身声明，兼容 schema 漏注入 advanced: [draggable]，
 * 属性面板「高级」Tab 里找不到「允许拖动」开关。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  ok ? pass++ : fail++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1000 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message ?? e)));
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

await page.evaluate(() => {
  window.__designer.importTemplate({
    panels: [{ width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: [
      { options: { left: 100, top: 100, width: 160, height: 40, title: '文本元素', text: '文本元素' }, printElementType: { type: 'text', title: '文本' } },
    ] }],
  });
});
await sleep(280);
const c = await page.evaluate(() => {
  const r = document.querySelector('.hp-designer-layer .hp-designer-el').getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
await page.mouse.click(c.x, c.y);
await sleep(200);

const tabs = await page.$$eval('.hp-designer-props .hp-designer-tab', (els) => els.map((e) => e.textContent.trim()));
check('文本元素属性面板有 基础/样式/边框/高级 四 Tab', JSON.stringify(tabs) === JSON.stringify(['基础', '样式', '边框', '高级']), JSON.stringify(tabs));

await page.evaluate(() => {
  [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((t) => t.textContent.trim() === '高级')?.click();
});
await sleep(180);
const field = () => page.evaluate(() => {
  const row = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')]
    .find((r) => r.querySelector('label')?.textContent === '允许拖动');
  const input = row?.querySelector('input[type="checkbox"]');
  return input ? { found: true, checked: input.checked } : { found: false };
});
let f = await field();
check('「高级」Tab 存在「允许拖动」开关且默认勾选', f.found && f.checked === true, JSON.stringify(f));
await page.click('.hp-designer-props .hp-designer-field input[type="checkbox"]');
await sleep(200);
let stored = await page.evaluate(() => window.__designer.template.panels[0].printElements[0].options.draggable);
f = await field();
check('关闭开关写回 options.draggable=false 且回显未勾选', stored === false && f.checked === false, `stored=${stored} checked=${f.checked}`);

// 锁定后真实拖动不移动
const before = await page.evaluate(() => ({ left: window.__designer.template.panels[0].printElements[0].options.left, top: window.__designer.template.panels[0].printElements[0].options.top }));
const el = await page.evaluate(() => {
  const r = document.querySelector('.hp-designer-layer .hp-designer-el').getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
await page.mouse.move(el.x, el.y);
await page.mouse.down();
await page.mouse.move(el.x + 60, el.y + 40, { steps: 6 });
await page.mouse.up();
await sleep(180);
const after = await page.evaluate(() => ({ left: window.__designer.template.panels[0].printElements[0].options.left, top: window.__designer.template.panels[0].printElements[0].options.top }));
check('允许拖动=否时文本元素不能被拖动', after.left === before.left && after.top === before.top, JSON.stringify({ before, after }));

// 撤销一次恢复 true 并回显勾选
await page.keyboard.down('Control');
await page.keyboard.press('z');
await page.keyboard.up('Control');
await sleep(220);
f = await field();
const restored = await page.evaluate(() => window.__designer.template.panels[0].printElements[0].options.draggable);
check('撤销恢复允许拖动（true 且回显勾选）', restored !== false && f.checked === true, `stored=${restored} checked=${f.checked}`);

check('无页面异常', errors.length === 0, errors.slice(0, 2).join(' | '));
await browser.close();
console.log(`\n${pass}/${pass + fail} 通过`);
if (fail) process.exitCode = 1;
