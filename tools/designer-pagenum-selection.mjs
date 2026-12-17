/**
 * 页码交互与选中态回归：点/拖/双击页码要先取消其它元素选中。
 *
 * 回归的 bug：
 *   已选中元素时点击页码，属性面板显示页面设置，但 canvas.selection 仍留着旧元素：
 *   - 拖动页码释放后文档变更触发 syncProps，属性面板又跳回旧元素属性；
 *   - 之后 Ctrl/⌘ 框选新元素会把旧选中一起带进来。
 * 点页码必须清掉画布选中（含选框/手柄与列表批量面板）。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';
let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  ok ? pass++ : fail++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: findChrome(), headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage();
// 视口要能完整显示整张 A4 纸，页码在右下角，否则真实鼠标点不到
await page.setViewport({ width: 1500, height: 1500 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message ?? e)));
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const load = async () => {
  await page.evaluate(() => window.__designer.importTemplate({
    panels: [{
      width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: [
        { options: { left: 60, top: 80, width: 180, height: 40, title: 'A', text: 'A' }, printElementType: { type: 'text', title: '文本' } },
        { options: { left: 60, top: 200, width: 180, height: 40, title: 'B', text: 'B' }, printElementType: { type: 'text', title: '文本' } },
      ],
    }],
  }));
  await sleep(250);
};

const state = () => page.evaluate(() => {
  const props = document.querySelector('.hp-designer-props');
  return {
    selected: window.__designer.getSelected().map((e) => e.options.title || e.options.text),
    marked: [...document.querySelectorAll('.hp-designer-layer .hp-el.is-selected')].map((n) => n.textContent.trim()),
    frames: document.querySelectorAll('.hp-designer-sel').length,
    pageSettings: !!props?.querySelector('[data-panel-key="paperNumberFormat"]'),
    propsText: (props?.innerText ?? '').replace(/\s+/g, ' '),
    numLeft: window.__designer.template.panels[0].paperNumberLeft,
    numTop: window.__designer.template.panels[0].paperNumberTop,
  };
});

const centerOfText = (label) => page.evaluate((label) => {
  const n = [...document.querySelectorAll('.hp-designer-el')].find((e) => e.textContent.trim() === label);
  const r = n.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, label);

const pageNumPoint = () => page.evaluate(() => {
  const n = document.querySelector('.hp-designer-pagenum');
  const r = n.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});

const selectA = async () => {
  const a = await centerOfText('A');
  await page.mouse.click(a.x, a.y);
  await sleep(150);
};

const marqueeOverB = async ({ ctrl = false } = {}) => {
  const b = await centerOfText('B');
  if (ctrl) await page.keyboard.down('Control');
  await page.mouse.move(b.x - 130, b.y - 40);
  await page.mouse.down();
  await page.mouse.move(b.x + 130, b.y + 40, { steps: 6 });
  await page.mouse.up();
  if (ctrl) await page.keyboard.up('Control');
  await sleep(250);
};

// ——— 1. 单击页码：取消元素选中并显示页面设置 ———
await load();
await selectA();
let s = await state();
check('前置：选中元素 A', s.selected.length === 1 && s.selected[0] === 'A' && s.frames === 1, JSON.stringify(s.selected));
let pn = await pageNumPoint();
await page.mouse.click(pn.x, pn.y);
await sleep(200);
s = await state();
check('单击页码：取消元素选中（含高亮与选框）', s.selected.length === 0 && s.marked.length === 0 && s.frames === 0,
  `selected=${JSON.stringify(s.selected)} marked=${JSON.stringify(s.marked)} frames=${s.frames}`);
check('单击页码：属性面板显示页面设置', s.pageSettings, s.propsText.slice(0, 40));

// ——— 2. 选中后拖动页码：释放后面板仍是页面设置 ———
await load();
await selectA();
pn = await pageNumPoint();
await page.mouse.move(pn.x, pn.y);
await page.mouse.down();
await page.mouse.move(pn.x - 40, pn.y - 30, { steps: 6 });
await page.mouse.up();
await sleep(300);
s = await state();
check('拖动页码：写回新位置', typeof s.numLeft === 'number' && typeof s.numTop === 'number' && s.numLeft > 0 && s.numTop > 0,
  `left=${s.numLeft} top=${s.numTop}`);
check('拖动页码释放后：选中保持为空', s.selected.length === 0 && s.marked.length === 0 && s.frames === 0,
  `selected=${JSON.stringify(s.selected)} frames=${s.frames}`);
check('拖动页码释放后：面板仍是页面设置（不跳回旧元素属性）', s.pageSettings, s.propsText.slice(0, 40));

// ——— 3. 点页码后再 Ctrl/⌘ 框选：旧元素不能被带进多选 ———
await load();
await selectA();
pn = await pageNumPoint();
await page.mouse.click(pn.x, pn.y);
await sleep(180);
await marqueeOverB({ ctrl: true });
s = await state();
check('点页码后 Ctrl 框选 B：只选中 B（不带旧元素 A）',
  s.selected.length === 1 && s.selected[0] === 'B' && !s.propsText.includes('2 个元素'),
  `selected=${JSON.stringify(s.selected)}`);

// ——— 4. 点页码后普通框选：选中新元素并显示其元素属性 ———
await load();
await selectA();
pn = await pageNumPoint();
await page.mouse.click(pn.x, pn.y);
await sleep(180);
await marqueeOverB();
s = await state();
check('点页码后框选 B：只选中 B 且面板回到元素属性', s.selected.length === 1 && s.selected[0] === 'B' && !s.pageSettings,
  `selected=${JSON.stringify(s.selected)} pageSettings=${s.pageSettings}`);

// ——— 5. 选中后双击页码：切换隐藏也取消其它选中 ———
await load();
await selectA();
pn = await pageNumPoint();
await page.mouse.click(pn.x, pn.y, { clickCount: 2 });
await sleep(250);
s = await state();
const disabled = await page.evaluate(() => window.__designer.template.panels[0].paperNumberDisabled);
check('双击页码：取消元素选中并切换隐藏', s.selected.length === 0 && s.frames === 0 && disabled === true && s.pageSettings,
  `selected=${JSON.stringify(s.selected)} disabled=${disabled}`);

check('全程无页面异常', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
console.log(`\n${pass}/${pass + fail} 通过`);
if (fail > 0) process.exitCode = 1;
