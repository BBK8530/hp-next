/**
 * 多选选框回归：框选后选框保留并盖在选中元素上方，拖动选框整组移动，
 * 不会因误点元素/空白而把多选打回单选。
 *
 * 参照实现的 .mouseRect：框选矩形留在画面上，拖动它移动框内元素；点击元素才换单选。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({
  executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1100 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const load = async (elements) => {
  await page.evaluate((printElements) => window.__designer.importTemplate({
    panels: [{ width: 210, height: 297, printElements }],
  }), elements);
  await sleep(300);
};

const TEMPLATE = [
  { options: { left: 40, top: 60, width: 120, height: 30, title: '甲' }, printElementType: { type: 'text' } },
  { options: { left: 200, top: 120, width: 120, height: 30, title: '乙' }, printElementType: { type: 'text' } },
  { options: { left: 80, top: 220, width: 120, height: 30, title: '丙' }, printElementType: { type: 'text' } },
];
await load(TEMPLATE);

/** pt 坐标 → 视口坐标（按页面实际渲染宽度换算缩放） */
const ptToClient = (x, y) => page.evaluate(({ x, y }) => {
  const el = document.querySelector('.hp-designer-page');
  const r = el.getBoundingClientRect();
  const k = r.width / parseFloat(el.style.width);
  return { x: r.left + x * k, y: r.top + y * k, k };
}, { x, y });

const state = () => page.evaluate(() => {
  const model = window.__designer.template.panels[0].printElements.map((e) => ({
    title: e.options.title, left: e.options.left, top: e.options.top,
    width: e.options.width, height: e.options.height,
  }));
  const g = document.querySelector('.hp-designer-group');
  const group = g ? {
    left: parseFloat(g.style.left), top: parseFloat(g.style.top),
    width: parseFloat(g.style.width), height: parseFloat(g.style.height),
  } : null;
  return {
    model,
    selected: window.__designer.getSelected().map((e) => e.options.title),
    frames: document.querySelectorAll('.hp-designer-sel').length,
    handles: document.querySelectorAll('.hp-designer-overlay [data-h]').length,
    marked: document.querySelectorAll('.hp-designer-el.is-selected').length,
    groupCount: document.querySelectorAll('.hp-designer-group').length,
    group,
  };
});
const byTitle = (s, t) => s.model.find((e) => e.title === t);
const unionOf = (s) => {
  const els = s.model.filter((e) => s.selected.includes(e.title));
  const xs = els.map((e) => e.left);
  const ys = els.map((e) => e.top);
  const rs = els.map((e) => e.left + e.width);
  const bs = els.map((e) => e.top + e.height);
  return { left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...rs) - Math.min(...xs), height: Math.max(...bs) - Math.min(...ys) };
};
const near = (a, b, tol = 0.8) => Math.abs(a - b) <= tol;
const groupMatches = (s, expect) => !!s.group && near(s.group.left, expect.left)
  && near(s.group.top, expect.top) && near(s.group.width, expect.width) && near(s.group.height, expect.height);

const dragClient = async (from, dxPt, dyPt, steps = 12) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dxPt * from.k, from.y + dyPt * from.k, { steps });
  await page.mouse.up();
  await sleep(260);
};
const centerOfTitle = async (title) => {
  const p = await page.evaluate((title) => {
    const n = [...document.querySelectorAll('.hp-designer-el')].find((el) => el.textContent.trim() === title);
    const r = n.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, title);
  return p;
};

// ============ 1) 框选：选框保留并盖在选中元素上方 ============
const p0 = await ptToClient(20, 30);
const p1 = await ptToClient(350, 170);
await page.mouse.move(p0.x, p0.y);
await page.mouse.down();
await page.mouse.move(p1.x, p1.y, { steps: 14 });
await page.mouse.up();
await sleep(260);
let s = await state();
check('框选后选中甲、乙', s.selected.length === 2 && s.selected.includes('甲') && s.selected.includes('乙'),
  `selected=${s.selected.join(',')}`);
check('框选后不渲染默认选中细框与手柄', s.frames === 0 && s.handles === 0,
  `frames=${s.frames} handles=${s.handles}`);
check('框选后元素不带默认选中描边', s.marked === 0, `marked=${s.marked}`);
check('框选后显示多选选框（1 个）', s.groupCount === 1, `groupCount=${s.groupCount}`);
check('选框几何等于选区包围盒', groupMatches(s, { left: 40, top: 60, width: 280, height: 90 }), JSON.stringify(s.group));
check('选框可交互（pointer-events:auto / cursor:move）', await page.evaluate(() => {
  const g = document.querySelector('.hp-designer-group');
  const cs = getComputedStyle(g);
  return cs.pointerEvents === 'auto' && cs.cursor === 'move';
}), '');

// ============ 2) 点击选框内元素：不落回单选 ============
const cA = await centerOfTitle('甲');
await page.mouse.click(cA.x, cA.y);
await sleep(220);
s = await state();
check('点击选框内元素：仍保持多选', s.selected.length === 2 && s.groupCount === 1,
  `selected=${s.selected.join(',')} group=${s.groupCount}`);

// ============ 3) 拖动选框内空白间隙：整组移动 ============
const beforeGap = await state();
const gap = await ptToClient(170, 100);
await dragClient(gap, 40, 25);
const afterGap = await state();
const dA1 = {
  x: byTitle(afterGap, '甲').left - byTitle(beforeGap, '甲').left,
  y: byTitle(afterGap, '甲').top - byTitle(beforeGap, '甲').top,
};
const dB1 = {
  x: byTitle(afterGap, '乙').left - byTitle(beforeGap, '乙').left,
  y: byTitle(afterGap, '乙').top - byTitle(beforeGap, '乙').top,
};
check('拖选框空隙：两个元素一起移动', Math.abs(dA1.x) > 5 && Math.abs(dB1.x) > 5,
  `甲=${JSON.stringify(dA1)} 乙=${JSON.stringify(dB1)}`);
check('拖选框空隙：位移一致、相对位置不变', near(dA1.x, dB1.x) && near(dA1.y, dB1.y),
  `甲=${JSON.stringify(dA1)} 乙=${JSON.stringify(dB1)}`);
check('拖选框空隙：未选中的丙不动',
  byTitle(afterGap, '丙').left === byTitle(beforeGap, '丙').left
  && byTitle(afterGap, '丙').top === byTitle(beforeGap, '丙').top, '');
check('拖选框空隙：多选保持', afterGap.selected.length === 2 && afterGap.groupCount === 1,
  `selected=${afterGap.selected.join(',')} group=${afterGap.groupCount}`);
check('拖选框空隙：选框跟随整组移动', groupMatches(afterGap, unionOf(afterGap)), JSON.stringify(afterGap.group));

// 撤销：整组回到原位，选框跟随重算
await page.keyboard.down('Control');
await page.keyboard.press('KeyZ');
await page.keyboard.up('Control');
await sleep(260);
s = await state();
check('撤销整组：甲、乙回到原位',
  near(byTitle(s, '甲').left, byTitle(beforeGap, '甲').left)
  && near(byTitle(s, '乙').top, byTitle(beforeGap, '乙').top), JSON.stringify(s.model));
check('撤销整组：选框回到原包围盒', groupMatches(s, { left: 40, top: 60, width: 280, height: 90 }),
  JSON.stringify(s.group));
check('撤销整组：多选仍保持', s.selected.length === 2 && s.groupCount === 1,
  `selected=${s.selected.join(',')} group=${s.groupCount}`);

// ============ 4) 直接按住选中元素（被选框盖住）拖动：也整组移动 ============
const beforeEl = await state();
const cB = await centerOfTitle('乙');
const cBpt = await page.evaluate(({ x, y }) => {
  const el = document.querySelector('.hp-designer-page');
  const r = el.getBoundingClientRect();
  return { k: r.width / parseFloat(el.style.width) };
}, cB);
await dragClient({ x: cB.x, y: cB.y, k: cBpt.k }, 25, -12);
const afterEl = await state();
const dA2 = {
  x: byTitle(afterEl, '甲').left - byTitle(beforeEl, '甲').left,
  y: byTitle(afterEl, '甲').top - byTitle(beforeEl, '甲').top,
};
const dB2 = {
  x: byTitle(afterEl, '乙').left - byTitle(beforeEl, '乙').left,
  y: byTitle(afterEl, '乙').top - byTitle(beforeEl, '乙').top,
};
check('按住选中元素拖动：整组一起移动', Math.abs(dA2.x) > 5 && near(dA2.x, dB2.x) && near(dA2.y, dB2.y),
  `甲=${JSON.stringify(dA2)} 乙=${JSON.stringify(dB2)}`);
check('按住选中元素拖动：多选保持、选框跟随', afterEl.selected.length === 2
  && afterEl.groupCount === 1 && groupMatches(afterEl, unionOf(afterEl)),
  `selected=${afterEl.selected.join(',')} group=${JSON.stringify(afterEl.group)}`);

// 撤销后回到原布局，再测缩放/旋转手柄不被选框挡住
await page.keyboard.down('Control');
await page.keyboard.press('KeyZ');
await page.keyboard.up('Control');
await sleep(260);
s = await state();
check('再次撤销：回到原始位置', groupMatches(s, { left: 40, top: 60, width: 280, height: 90 }),
  JSON.stringify(s.group));

// ============ 5) 框选态：没有逐元素细框/手柄，仅整体选框 ============
s = await state();
check('框选态：不渲染逐元素细框与手柄',
  s.frames === 0 && s.handles === 0 && s.marked === 0,
  `frames=${s.frames} handles=${s.handles} marked=${s.marked}`);
check('框选态：仅保留 1 个整体选框', s.groupCount === 1 && s.selected.length === 2,
  `group=${s.groupCount} selected=${s.selected.join(',')}`);

// ============ 6) Ctrl 点选选中元素：仍可移出多选 ============
const cBCtrl = await centerOfTitle('乙');
await page.keyboard.down('Control');
await page.mouse.click(cBCtrl.x, cBCtrl.y);
await page.keyboard.up('Control');
await sleep(240);
s = await state();
check('Ctrl 点选选框内元素：从多选中移出', s.selected.length === 1 && s.selected[0] === '甲',
  `selected=${s.selected.join(',')}`);
check('只剩单选：多选选框消失并回到默认选中态',
  s.groupCount === 0 && s.frames === 1 && s.handles === 9,
  `group=${s.groupCount} frames=${s.frames} handles=${s.handles}`);

// 再 Ctrl 点选乙加回多选（乙在选框外，正常命中元素路径）
const cBCtrl2 = await centerOfTitle('乙');
await page.keyboard.down('Control');
await page.mouse.click(cBCtrl2.x, cBCtrl2.y);
await page.keyboard.up('Control');
await sleep(240);
s = await state();
check('Ctrl 点选框外元素：加回多选并显示选框', s.selected.length === 2 && s.groupCount === 1,
  `selected=${s.selected.join(',')} groupCount=${s.groupCount}`);

// 点击空白：清空选中与选框
const blank = await ptToClient(20, 300);
await page.mouse.click(blank.x, blank.y);
await sleep(240);
s = await state();
check('点击空白：清空选中并隐藏选框', s.selected.length === 0 && s.groupCount === 0 && s.frames === 0,
  `selected=${s.selected.length} group=${s.groupCount} frames=${s.frames}`);

// ============ 7) 锁定元素可被框选：选中但不参与整组移动 ============
await load([
  { options: { left: 40, top: 60, width: 120, height: 30, title: '甲' }, printElementType: { type: 'text' } },
  { options: { left: 200, top: 120, width: 120, height: 30, title: '乙', draggable: false }, printElementType: { type: 'text' } },
]);
const m0 = await ptToClient(20, 30);
const m1 = await ptToClient(340, 170);
await page.mouse.move(m0.x, m0.y);
await page.mouse.down();
await page.mouse.move(m1.x, m1.y, { steps: 12 });
await page.mouse.up();
await sleep(260);
const lockedBefore = await state();
check('混合锁定：框选选中相交元素（含锁定元素）',
  lockedBefore.selected.length === 2 && lockedBefore.selected.includes('甲') && lockedBefore.selected.includes('乙')
  && lockedBefore.groupCount === 1 && lockedBefore.frames === 0 && lockedBefore.handles === 0,
  `selected=${lockedBefore.selected.join(',')} group=${lockedBefore.groupCount} frames=${lockedBefore.frames} handles=${lockedBefore.handles}`);
check('混合锁定：选框覆盖全部相交元素',
  groupMatches(lockedBefore, { left: 40, top: 60, width: 280, height: 90 }),
  JSON.stringify(lockedBefore.group));
const lockedGap = await ptToClient(100, 75);
await dragClient(lockedGap, 30, 20);
const lockedAfter = await state();
check('混合锁定：拖选框只移动可动元素，锁定元素始终不动',
  byTitle(lockedAfter, '甲').left > byTitle(lockedBefore, '甲').left
  && byTitle(lockedAfter, '乙').left === byTitle(lockedBefore, '乙').left
  && byTitle(lockedAfter, '乙').top === byTitle(lockedBefore, '乙').top,
  `甲=${byTitle(lockedBefore, '甲').left}->${byTitle(lockedAfter, '甲').left} 乙=${byTitle(lockedBefore, '乙').left}->${byTitle(lockedAfter, '乙').left}`);
check('混合锁定：拖完保持框选态、选框跟随移动且无手柄',
  lockedAfter.selected.length === 2 && lockedAfter.groupCount === 1
  && lockedAfter.frames === 0 && lockedAfter.handles === 0
  && groupMatches(lockedAfter, unionOf(lockedAfter)),
  `selected=${lockedAfter.selected.join(',')} group=${JSON.stringify(lockedAfter.group)}`);

// 只框住锁定元素：同样可选中、显示选框，只是拖动不会移动它
await load([
  { options: { left: 80, top: 80, width: 120, height: 30, title: '锁', draggable: false }, printElementType: { type: 'text' } },
]);
const l0 = await ptToClient(40, 50);
const l1 = await ptToClient(240, 140);
await page.mouse.move(l0.x, l0.y);
await page.mouse.down();
await page.mouse.move(l1.x, l1.y, { steps: 10 });
await page.mouse.up();
await sleep(240);
const lockedOnly = await state();
check('仅框住锁定元素：可选中并显示选框',
  lockedOnly.selected.length === 1 && lockedOnly.selected[0] === '锁'
  && lockedOnly.groupCount === 1 && lockedOnly.frames === 0,
  `selected=${lockedOnly.selected.join(',')} group=${lockedOnly.groupCount} frames=${lockedOnly.frames}`);

// ============ 8) 单元素框选：同样按框选算，只有选框没有手柄 ============
await load([
  { options: { left: 40, top: 60, width: 120, height: 30, title: '甲' }, printElementType: { type: 'text' } },
]);
const q0 = await ptToClient(20, 30);
const q1 = await ptToClient(200, 130);
await page.mouse.move(q0.x, q0.y);
await page.mouse.down();
await page.mouse.move(q1.x, q1.y, { steps: 12 });
await page.mouse.up();
await sleep(260);
s = await state();
check('单元素框选：选中元素但无手柄/细框',
  s.selected.length === 1 && s.selected[0] === '甲'
  && s.frames === 0 && s.handles === 0 && s.marked === 0,
  `selected=${s.selected.join(',')} frames=${s.frames} handles=${s.handles} marked=${s.marked}`);
check('单元素框选：仍显示整体选框且贴合元素',
  s.groupCount === 1 && groupMatches(s, { left: 40, top: 60, width: 120, height: 30 }),
  JSON.stringify(s.group));

const qBefore = await state();
const qg = await ptToClient(100, 75);
await dragClient(qg, 30, 20);
const qAfter = await state();
check('单元素框选：拖选框可移动元素且仍无手柄',
  Math.abs(byTitle(qAfter, '甲').left - byTitle(qBefore, '甲').left) > 5
  && qAfter.selected.length === 1 && qAfter.frames === 0 && qAfter.handles === 0
  && qAfter.groupCount === 1 && groupMatches(qAfter, unionOf(qAfter)),
  JSON.stringify(qAfter.group));

// 点空白再点元素：才回到默认选中态（有细框与手柄）
const qc = await ptToClient(100, 280);
await page.mouse.click(qc.x, qc.y);
await sleep(200);
const qClear = await state();
check('单元素框选后点空白：清空选中与选框', qClear.selected.length === 0 && qClear.groupCount === 0, '');
const qEl = await ptToClient(70 + 30, 80 + 20);
await page.mouse.click(qEl.x, qEl.y);
await sleep(240);
const qNormal = await state();
check('再单击元素：恢复默认选中态（1 细框 + 9 手柄）',
  qNormal.selected.length === 1 && qNormal.frames === 1 && qNormal.handles === 9
  && qNormal.groupCount === 0 && qNormal.marked === 1,
  `frames=${qNormal.frames} handles=${qNormal.handles} group=${qNormal.groupCount} marked=${qNormal.marked}`);

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL ${f.name} ${f.detail}`);
  process.exit(1);
}
