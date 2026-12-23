/**
 * 自动页码可编辑性验收：拖动改位置 + 宽度自适应。
 *
 * 覆盖：
 *  1. 长格式文本单行显示，不折行、不溢出纸张右侧
 *  2. 宽度随文本长度变化（打印侧 w 同步）
 *  3. 拖动页码写回 paperNumberLeft/Top，不误选画布元素
 *  4. Ctrl+Z 撤销 / Ctrl+Shift+Z 重做恢复位置
 *  5. 单击仍进页面设置、双击切换显示隐藏
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';
let pass = 0, fail = 0;
const check = (name, ok, info = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${info ? ` — ${info}` : ''}`);
  ok ? pass++ : fail++;
};

const browser = await puppeteer.launch({
  executablePath: findChrome(), headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage();
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const load = async (format) => {
  await page.evaluate((f) => window.__designer.importTemplate({
    panels: [{ width: 210, height: 297, paperNumberFormat: f, paperNumberLeft: 0, paperNumberTop: 0,
      printElements: [] }],
  }), format);
  await new Promise((r) => setTimeout(r, 200));
};

const info = () => page.evaluate(() => {
  const n = document.querySelector('.hp-designer-pagenum');
  const page = document.querySelector('.hp-designer-page');
  const cs = getComputedStyle(n);
  const nr = n.getBoundingClientRect(), pr = page.getBoundingClientRect();
  return {
    text: n.textContent, left: parseFloat(n.style.left), top: parseFloat(n.style.top),
    boxW: nr.width, boxH: nr.height, nowrap: cs.whiteSpace,
    rightGap: pr.right - nr.right,
    modelLeft: window.__designer.template.panels[0].paperNumberLeft,
    modelTop: window.__designer.template.panels[0].paperNumberTop,
    disabled: window.__designer.template.panels[0].paperNumberDisabled,
    selected: document.querySelectorAll('.hp-designer-sel').length,
    els: document.querySelectorAll('.hp-designer-layer .hp-designer-el').length,
  };
});

// ——— 宽度 ———
await load('1-1');
const short = await info();
await load('合同编号第 ${paperNo} 页 / 共 ${paperCount} 页（归档专用）');
const long = await info();

check('短格式：页码单行显示', short.nowrap === 'nowrap', `white-space=${short.nowrap}`);
check('长格式：页码单行显示（不折行）', long.nowrap === 'nowrap', `white-space=${long.nowrap}`);
check('长格式：单行高度不超 20px', long.boxH <= 20, `height=${long.boxH.toFixed(1)}px`);
check('长格式：宽度随文本变长', long.boxW > short.boxW + 20,
  `short=${short.boxW.toFixed(1)}px long=${long.boxW.toFixed(1)}px`);
check('长格式：右边缘不超出纸张（留 15pt 余量）', long.rightGap >= 15 * 1.333 - 1,
  `rightGap=${long.rightGap.toFixed(1)}px`);

// 显式 X（例如拖动后）再换成长格式：整块仍要留在纸张内
await page.evaluate((f) => window.__designer.importTemplate({
  panels: [{ width: 210, height: 297, paperNumberFormat: f, paperNumberLeft: 500,
    paperNumberTop: 100, printElements: [] }],
}), '合同编号第 ${paperNo} 页 / 共 ${paperCount} 页（归档专用）');
await new Promise((r) => setTimeout(r, 200));
const longAtRight = await info();
check('显式 X + 长格式：不越出纸张', longAtRight.rightGap >= -1 && longAtRight.left >= -0.6,
  `left=${longAtRight.left} rightGap=${longAtRight.rightGap.toFixed(1)}px`);

// ——— 拖动 ———
await load('');
const before = await info();
const dragResult = await page.evaluate(() => {
  const n = document.querySelector('.hp-designer-pagenum');
  const r = n.getBoundingClientRect();
  const sx = r.x + r.width / 2, sy = r.y + r.height / 2;
  const mk = (type, x, y, target) => target.dispatchEvent(new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX: x, clientY: y,
  }));
  mk('mousedown', sx, sy, n);
  mk('mousemove', sx - 80, sy - 60, window);
  mk('mouseup', sx - 80, sy - 60, window);
  return { sx, sy };
});
await new Promise((r) => setTimeout(r, 200));
const after = await info();

check('拖动：写回 paperNumberLeft（=DOM 落点）',
  typeof after.modelLeft === 'number' && Math.abs(after.modelLeft - after.left) < 0.6,
  `model=${after.modelLeft} dom=${after.left}`);
check('拖动：写回 paperNumberTop（=DOM 落点）',
  typeof after.modelTop === 'number' && Math.abs(after.modelTop - after.top) < 0.6,
  `model=${after.modelTop} dom=${after.top}`);
check('拖动：DOM 位置跟随', after.left < before.left && after.top < before.top,
  `(${before.left},${before.top}) -> (${after.left},${after.top})`);
check('拖动：不误选画布元素', after.selected === 0 && after.els === 0,
  `sel=${after.selected} els=${after.els}`);

// 撤销 / 重做
await page.keyboard.down('Control');
await page.keyboard.press('z');
await page.keyboard.up('Control');
await new Promise((r) => setTimeout(r, 150));
const undone = await info();
check('撤销：恢复拖动前位置', undone.modelLeft === before.modelLeft && undone.modelTop === before.modelTop,
  `(${undone.modelLeft},${undone.modelTop})`);

await page.keyboard.down('Control');
await page.keyboard.down('Shift');
await page.keyboard.press('z');
await page.keyboard.up('Shift');
await page.keyboard.up('Control');
await new Promise((r) => setTimeout(r, 150));
const redone = await info();
check('重做：恢复拖动后位置', redone.modelLeft === after.modelLeft && redone.modelTop === after.modelTop,
  `(${redone.modelLeft},${redone.modelTop})`);

// 单击 / 双击行为不变
await load('');
await page.evaluate(() => {
  const n = document.querySelector('.hp-designer-pagenum');
  const r = n.getBoundingClientRect();
  const opt = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
  n.dispatchEvent(new MouseEvent('mousedown', opt));
  window.dispatchEvent(new MouseEvent('mouseup', opt));
  n.dispatchEvent(new MouseEvent('click', opt));
});
await new Promise((r) => setTimeout(r, 150));
const clicked = await page.evaluate(() => {
  const p = document.querySelector('.hp-designer-props');
  return { hasFormat: !!p && p.textContent.includes('格式'), pageTitle: p?.textContent.includes('页面设置') || !!p?.querySelector('[data-key="paperNumberFormat"]') };
});
check('单击：仍进页面设置（页码字段可见）', clicked.pageTitle, JSON.stringify(clicked));
check('单击：未误写坐标', (await info()).modelLeft === 0, `modelLeft=${(await info()).modelLeft}`);

const fmtInput = await page.evaluate(() => {
  const i = document.querySelector('.hp-designer-props [data-panel-key="paperNumberFormat"]');
  return i ? { placeholder: i.placeholder, value: i.value, type: i.type } : null;
});
check('格式输入框：空值时显示默认格式 placeholder',
  fmtInput?.type === 'text' && fmtInput.value === '' && fmtInput.placeholder === '${paperNo}-${paperCount}',
  JSON.stringify(fmtInput));
check('格式输入框：placeholder 不写回模板',
  (await page.evaluate(() => window.__designer.template.panels[0].paperNumberFormat)) === '');

await load('第 ${paperNo} 页');
await page.evaluate(() => {
  const n = document.querySelector('.hp-designer-pagenum');
  const r = n.getBoundingClientRect();
  const opt = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
  n.dispatchEvent(new MouseEvent('mousedown', opt));
  window.dispatchEvent(new MouseEvent('mouseup', opt));
  n.dispatchEvent(new MouseEvent('click', opt));
});
await new Promise((r) => setTimeout(r, 150));
const fmtFilled = await page.evaluate(() => {
  const i = document.querySelector('.hp-designer-props [data-panel-key="paperNumberFormat"]');
  return i ? { placeholder: i.placeholder, value: i.value } : null;
});
check('格式输入框：已设格式时显示实际值（placeholder 仍为提示）',
  fmtFilled?.value === '第 ${paperNo} 页' && fmtFilled.placeholder === '${paperNo}-${paperCount}',
  JSON.stringify(fmtFilled));

await load('');
await page.evaluate(() => {
  const n = document.querySelector('.hp-designer-pagenum');
  n.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
});
await new Promise((r) => setTimeout(r, 150));
check('双击：切换隐藏页码', (await info()).disabled === true, `disabled=${(await info()).disabled}`);

console.log(`\n结果：${pass}/${pass + fail} 通过`);
await browser.close();
if (fail > 0) process.exitCode = 1;
