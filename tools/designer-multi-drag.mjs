/**
 * 多选拖动回归：拖组中任一元素，整组按同一位移移动、保持相对位置。
 *
 * 回归的 bug：在已多选元素上 mousedown 时无条件单选，多选组被拆掉；
 * 只拖了被按下的那个，其它元素留在原地。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({
  executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1100 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

await page.evaluate(() => window.__designer.importTemplate({
  panels: [{
    width: 210, height: 297, printElements: [
      { options: { left: 40, top: 60, width: 120, height: 30, title: '甲' }, printElementType: { type: 'text' } },
      { options: { left: 200, top: 120, width: 120, height: 30, title: '乙' }, printElementType: { type: 'text' } },
      { options: { left: 80, top: 220, width: 120, height: 30, title: '丙' }, printElementType: { type: 'text' } },
    ],
  }],
}));
await new Promise((r) => setTimeout(r, 300));

const state = () => page.evaluate(() => {
  const model = window.__designer.template.panels[0].printElements.map((e) => ({
    text: e.options.title, left: e.options.left, top: e.options.top,
  }));
  const dom = Object.fromEntries([...document.querySelectorAll('.hp-designer-el')].map((n) => [n.textContent.trim(), {
    left: parseFloat(n.style.left), top: parseFloat(n.style.top),
  }]));
  return {
    model, dom,
    selected: window.__designer.getSelected().map((e) => e.options.title),
    frames: document.querySelectorAll('.hp-designer-sel').length,
    frameBoxes: [...document.querySelectorAll('.hp-designer-sel')].map((n) => ({
      left: parseFloat(n.style.left), top: parseFloat(n.style.top),
    })),
  };
});
const centerOf = (label) => page.evaluate((label) => {
  const n = [...document.querySelectorAll('.hp-designer-el')].find((el) => el.textContent.trim() === label);
  const r = n.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, label);
const drag = async (label, dx, dy) => {
  const c = await centerOf(label);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + dx, c.y + dy, { steps: 12 });
  await page.mouse.up();
  await new Promise((r) => setTimeout(r, 250));
};

// Ctrl 点选两个元素
const a = await centerOf('甲'), b = await centerOf('乙');
await page.keyboard.down('Control');
await page.mouse.click(a.x, a.y);
await page.mouse.click(b.x, b.y);
await page.keyboard.up('Control');
await new Promise((r) => setTimeout(r, 200));
const before = await state();
check('前置：多选 2 个元素', before.selected.length === 2 && before.frames === 2,
  `selected=${before.selected.join(',')} frames=${before.frames}`);

const byText = (s, t) => s.model.find((e) => e.text === t);
const relBefore = byText(before, '甲').left - byText(before, '乙').left;

// 拖动组中第二个元素（非主选中）
await drag('乙', 40, 30);
const after = await state();
check('拖动后：多选保持', after.selected.length === 2 && after.frames === 2,
  `selected=${after.selected.join(',')} frames=${after.frames}`);

const dA = { x: byText(after, '甲').left - byText(before, '甲').left, y: byText(after, '甲').top - byText(before, '甲').top };
const dB = { x: byText(after, '乙').left - byText(before, '乙').left, y: byText(after, '乙').top - byText(before, '乙').top };
check('拖动后：两个元素都移动了', Math.abs(dA.x) > 5 && Math.abs(dB.x) > 5,
  `甲=${JSON.stringify(dA)} 乙=${JSON.stringify(dB)}`);
check('拖动后：相对位置不变', Math.abs(dA.x - dB.x) < 0.6 && Math.abs(dA.y - dB.y) < 0.6
  && Math.abs((byText(after, '甲').left - byText(after, '乙').left) - relBefore) < 0.6,
  `甲=${JSON.stringify(dA)} 乙=${JSON.stringify(dB)}`);
check('拖动后：DOM 与模型几何一致（未拖动的元素也同步）',
  after.model.every((e) => Math.abs(after.dom[e.text].left - e.left) < 0.6
    && Math.abs(after.dom[e.text].top - e.top) < 0.6),
  JSON.stringify(after.dom));

// 撤销 / 重做整组
await page.keyboard.down('Control');
await page.keyboard.press('z');
await page.keyboard.up('Control');
await new Promise((r) => setTimeout(r, 200));
const undone = await state();
check('撤销：两个元素一起回到原位',
  undone.model.every((e) => Math.abs(e.left - byText(before, e.text).left) < 0.6
    && Math.abs(e.top - byText(before, e.text).top) < 0.6),
  JSON.stringify(undone.model));

await page.keyboard.down('Control');
await page.keyboard.down('Shift');
await page.keyboard.press('z');
await page.keyboard.up('Shift');
await page.keyboard.up('Control');
await new Promise((r) => setTimeout(r, 200));
const redone = await state();
check('重做：两个元素一起回到拖动后位置',
  redone.model.every((e) => Math.abs(e.left - byText(after, e.text).left) < 0.6
    && Math.abs(e.top - byText(after, e.text).top) < 0.6),
  JSON.stringify(redone.model));

// 纯点击组内元素：现在由多选选框盖住接收点击，保持多选（不再误落回单选）
const c = await centerOf('甲');
await page.mouse.click(c.x, c.y);
await new Promise((r) => setTimeout(r, 200));
const clicked = await state();
check('点击选框内元素：保持多选不误落回单选', clicked.selected.length === 2 && clicked.frames === 2,
  `selected=${clicked.selected.join(',')} frames=${clicked.frames}`);

// 混合锁定：锁定元素留在原位，不参与位移，选中框也不错位
await page.evaluate(() => window.__designer.importTemplate({
  panels: [{
    width: 210, height: 297, printElements: [
      { options: { left: 40, top: 60, width: 120, height: 30, title: '甲' }, printElementType: { type: 'text' } },
      { options: { left: 200, top: 120, width: 120, height: 30, title: '乙', draggable: false }, printElementType: { type: 'text' } },
      { options: { left: 80, top: 220, width: 120, height: 30, title: '丙' }, printElementType: { type: 'text' } },
    ],
  }],
}));
await new Promise((r) => setTimeout(r, 300));
const la = await centerOf('甲'), lb = await centerOf('乙');
await page.keyboard.down('Control');
await page.mouse.click(la.x, la.y);
await page.mouse.click(lb.x, lb.y);
await page.keyboard.up('Control');
await new Promise((r) => setTimeout(r, 200));
const lockedBefore = await state();
await drag('甲', 40, 30);
const lockedAfter = await state();
check('混合锁定：选中组仍为 2 个', lockedAfter.selected.length === 2 && lockedAfter.frames === 2,
  `selected=${lockedAfter.selected.join(',')} frames=${lockedAfter.frames}`);
check('混合锁定：锁定元素不动、可动元素移动',
  byText(lockedAfter, '甲').left > byText(lockedBefore, '甲').left
  && byText(lockedAfter, '乙').left === byText(lockedBefore, '乙').left,
  `甲=${byText(lockedBefore, '甲').left}->${byText(lockedAfter, '甲').left} 乙=${byText(lockedBefore, '乙').left}->${byText(lockedAfter, '乙').left}`);
check('混合锁定：选中框跟随模型（锁定框仍在原位）',
  lockedAfter.model.filter((e) => lockedAfter.selected.includes(e.text)).every((e) =>
    lockedAfter.frameBoxes.some((f) =>
      Math.abs(f.left - e.left) < 0.6 && Math.abs(f.top - e.top) < 0.6)),
  `model=${JSON.stringify(lockedAfter.model)} frames=${JSON.stringify(lockedAfter.frameBoxes)}`);

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
if (failed) process.exitCode = 1;
