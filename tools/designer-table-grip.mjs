/**
 * 列宽拖拽回归（真实鼠标，模板 biz-delivery-note）。
 *
 * 这个模板能一次性覆盖三种边界：
 *   - 叶子行内部边界（商品名称|规格型号、规格型号|单位）；
 *   - 左右都在上层行的边界（数量|单价、单价|金额、金额|备注，都是 rowspan=2）；
 *   - 一侧在叶子行、一侧在上层行的边界（单位|数量）。
 * 表尾（备注右边缘）不该有手柄。
 *
 * 曾经的 bug：手柄只从**叶子行**的 th 生成，而 rowspan=2 的四列在叶子行没有自己的格，
 * 于是第 4~7 列的所有边界都没有手柄 → 「合并行的表头无法拖动调整列宽」。
 *
 * 断言：
 *   1. 手柄数量与位置：每条列边界一个，贴在 th 右边缘，贯穿整个表头高度；
 *   2. 拖 20px：边界视觉移动 20px（跟手）、左右两列数据一加一减且**和严格不变**；
 *   3. 一次撤销精确还原；
 *   4. 拖到极限时右列不窄于 10pt。
 *
 * 运行：node tools/designer-table-grip.mjs
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL_FIXTURE
  ?? 'http://localhost:5178/designer.html?fixture=biz-delivery-note';
const results = [];
const report = (name, ok, extra = '') => {
  results.push({ name, ok });
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950 });
const errors = [];
page.on('pageerror', (m) => errors.push(m.message));
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready===true');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(400);

const columns = () => page.evaluate(() => {
  const els = JSON.parse(window.__designer.toJSON()).panels[0].printElements;
  return els.find((e) => e.printElementType?.type === 'table')?.options?.columns ?? null;
});
const base = await columns();
const find = (cols, title) => {
  for (const row of cols) {
    const hit = row.find((c) => c.title === title);
    if (hit) return hit;
  }
  return null;
};
const grips = () => page.evaluate(() => [...document.querySelectorAll('.hp-designer-col-grip')].map((g) => {
  const r = g.getBoundingClientRect();
  return {
    slot: Number(g.dataset.colGrip),
    left: Math.round(r.left), cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2),
    top: Math.round(r.top), height: Math.round(r.height),
  };
}));
const tableW = () => page.evaluate(() => Math.round(document.querySelector('.hp-designer-layer table').getBoundingClientRect().width));
const edgeOf = (title) => page.evaluate((t) => {
  const th = [...document.querySelectorAll('.hp-designer-layer thead th')].find((x) => x.textContent.trim() === t);
  return th ? Math.round(th.getBoundingClientRect().right) : null;
}, title);
const undo = async () => {
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyZ');
  await page.keyboard.up('Control');
  await sleep(240);
};
const drag = async (grip, dx) => {
  await page.mouse.move(grip.cx, grip.cy);
  await page.mouse.down();
  await page.mouse.move(grip.cx + dx, grip.cy, { steps: 8 });
  await page.mouse.up();
  await sleep(320);
};

// ── 1. 手柄数量与位置 ────────────────────────────────────────────────
const list = await grips();
const layout = await page.evaluate(() => {
  const table = document.querySelector('.hp-designer-layer table');
  const thead = table.querySelector('thead').getBoundingClientRect();
  const ths = [...table.querySelectorAll('thead th')].map((th) => {
    const r = th.getBoundingClientRect();
    return { right: Math.round(r.right), top: Math.round(r.top), h: Math.round(r.height) };
  });
  return { theadTop: Math.round(thead.top), theadH: Math.round(thead.height), ths };
});
report('每条列边界一个手柄（7 列 → 6 个，表尾不给）',
  list.length === 6 && JSON.stringify(list.map((g) => g.slot).sort((a, b) => a - b)) === JSON.stringify([0, 1, 2, 3, 4, 5]),
  list.map((g) => `slot${g.slot}`).join(' '));

const nearEdge = list.every((g) => layout.ths.some((th) => Math.abs(th.right - (g.left + 5)) <= 1));
report('手柄贴在 th 右边缘（left = 边界 - 5px）', nearEdge,
  list.map((g) => `${g.slot}:${g.left + 5}`).join(' '));

report('手柄贯穿整个表头高度（含 rowspan 那一行）',
  list.every((g) => Math.abs(g.top - layout.theadTop) <= 1 && Math.abs(g.height - layout.theadH) <= 1),
  `top=${list[0]?.top} height=${list[0]?.height} / thead ${layout.theadTop}+${layout.theadH}`);

// ── 2. 逐条拖 20px：跟手、和守恒、总宽不变、撤销还原 ────────────────
const PAIR = { 0: ['商品名称', '规格型号'], 1: ['规格型号', '单位'], 2: ['单位', '数量'], 3: ['数量', '单价'], 4: ['单价', '金额'], 5: ['金额', '备注'] };
const baseW = await tableW();
let bad = 0;
for (const g of list.slice().sort((a, b) => a.slot - b.slot)) {
  const [lt, rt] = PAIR[g.slot];
  const before = await columns();
  const l0 = find(before, lt);
  const r0 = find(before, rt);
  const e0 = await edgeOf(lt);
  await drag(g, 20);
  const after = await columns();
  const l1 = find(after, lt);
  const r1 = find(after, rt);
  const e1 = await edgeOf(lt);
  const dL = l1.width - l0.width;
  const dR = r1.width - r0.width;
  const moved = e1 - e0;
  const w = await tableW();
  const ok = Math.abs(moved - 20) <= 1            // 视觉跟手
    && Math.abs(dL + dR) < 0.001                   // 两列之和严格不变
    && dL > 10                                     // 左列确实加宽
    && w === baseW;                                // 表格总宽不变
  if (!ok) bad += 1;
  report(`slot${g.slot} ${lt}|${rt} 拖 20px`, ok,
    ok ? `边界 +${moved}px，Δ宽 ${dL}/${dR}，总宽 ${w}`
      : `边界 +${moved}px，Δ宽 ${dL}/${dR}（和 ${(dL + dR).toFixed(3)}），总宽 ${w}/${baseW}`);
  await undo();
  if (JSON.stringify(await columns()) !== JSON.stringify(base)) {
    bad += 1;
    report(`slot${g.slot} 撤销还原`, false, 'columns 与原始不一致');
  }
}
report('6 条边界都能拖（含 rowspan 覆盖的 3 条）', bad === 0, bad ? `${bad} 处异常` : '全部通过');

// ── 3. 两列 10pt 下限（往右拖 = 左列变宽、右列变窄）────────────────────
const wide = (await grips()).find((g) => g.slot === 3); // 数量|单价
await drag(wide, 400);
const squeezed = await columns();
const qty = find(squeezed, '数量');
const price = find(squeezed, '单价');
report('往右拖到底：右列（单价）限制在 10pt', price?.width === 10, `数量=${qty?.width} 单价=${price?.width}`);
await undo();
report('极限拖后撤销还原', JSON.stringify(await columns()) === JSON.stringify(base));

const narrow = (await grips()).find((g) => g.slot === 3);
await drag(narrow, -400);
const squeezed2 = await columns();
report('往左拖到底：左列（数量）限制在 10pt', find(squeezed2, '数量')?.width === 10,
  `数量=${find(squeezed2, '数量')?.width} 单价=${find(squeezed2, '单价')?.width}`);
await undo();
report('反向极限拖后撤销还原', JSON.stringify(await columns()) === JSON.stringify(base));

// ── 4. 单层表头不受影响（同一套逻辑，手柄照常）──────────────────────
await page.goto('http://localhost:5178/designer.html', { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready===true');
await sleep(350);
const flat = { panels: [{ index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 840, printElements: [
  { options: { left: 20, top: 30, width: 180, height: 60, testData: '[]', columns: [[
    { title: '姓名', field: 'name', width: 60, checked: true },
    { title: '电话', field: 'tel', width: 60, checked: true },
    { title: '备注', field: 'memo', width: 60, checked: true },
  ]] }, printElementType: { type: 'table', title: '表格' } },
] }] };
await page.evaluate((t) => window.__designer.importTemplate(t), flat);
await sleep(450);
const flatGrips = await grips();
const flatW = await tableW();
report('单层 3 列表头：2 个手柄、位置正确', flatGrips.length === 2, flatGrips.map((g) => `slot${g.slot}`).join(' '));
await drag(flatGrips.find((g) => g.slot === 0), 30);
const flatCols = await columns();
const flatDelta = flatCols[0][0].width - 60;
report('单层拖动 30px：左列加、右列减、总宽不变',
  Math.abs(flatCols[0][0].width + flatCols[0][1].width - 120) < 0.001 && flatDelta > 10 && (await tableW()) === flatW,
  `${flatCols[0][0].width}/${flatCols[0][1].width}，总宽 ${await tableW()}`);

report('无页面异常', errors.length === 0, errors.slice(0, 3).join('；'));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
await browser.close();
process.exit(failed.length ? 1 : 0);
