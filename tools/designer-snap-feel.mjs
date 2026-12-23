/**
 * 吸附手感回归：
 * 1) 拖动预览浮点跟手、松手才取整到 0.5pt；吸附命中的轴保存保持参考线精确坐标
 * 2) 速度门控：快速甩动跳过吸附，慢速拖动收窄吸附窗口（2px/3px）
 * 3) 滞回：慢速吸附住后拉开到释放阈值（3px）即松开，不长时间钉在参考线上
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol = 0.08) => Math.abs(a - b) <= tol;
/** 浮点预览判定：不在 0.5pt 网格上 */
const offGrid = (v) => Math.abs(v * 2 - Math.round(v * 2)) > 0.05;
const snapHalf = (v) => Math.round(v * 2) / 2;

const browser = await puppeteer.launch({
  executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1100 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const load = async (elements) => {
  await page.evaluate((printElements) => window.__designer.importTemplate({
    panels: [{ width: 210, height: 297, printElements }],
  }), elements);
  await sleep(300);
};

/** pt 坐标 → 视口坐标 */
const ptToClient = (x, y) => page.evaluate(({ x, y }) => {
  const el = document.querySelector('.hp-designer-page');
  const r = el.getBoundingClientRect();
  const k = r.width / parseFloat(el.style.width);
  return { x: r.left + x * k, y: r.top + y * k, k };
}, { x, y });

const pageWidthPt = () => page.evaluate(() => parseFloat(document.querySelector('.hp-designer-page').style.width));

const state = () => page.evaluate(() => {
  const el = document.querySelector('.hp-designer-el');
  const model = window.__designer.template.panels[0].printElements[0];
  const cs = getComputedStyle(el);
  return {
    model: {
      left: Number(model.options.left), top: Number(model.options.top),
      width: Number(model.options.width), height: Number(model.options.height),
    },
    dom: {
      left: el.style.left ? parseFloat(el.style.left) : parseFloat(cs.left),
      top: el.style.top ? parseFloat(el.style.top) : parseFloat(cs.top),
      width: el.style.width ? parseFloat(el.style.width) : parseFloat(cs.width),
      height: el.style.height ? parseFloat(el.style.height) : parseFloat(cs.height),
    },
    guides: [...document.querySelectorAll('.hp-designer-guide')].map((n) => ({
      axis: n.classList.contains('hp-designer-guide-x') ? 'x' : 'y',
      pos: parseFloat(n.style.left || n.style.top),
    })),
  };
});

/** 慢速拖动：按 stepPt 细分，每步等待 delay，确保速度门控判定为慢速 */
const slowDrag = async (start, k, segments, onCheckpoint) => {
  const stepPt = 1;
  const delay = 35;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  let cur = 0;
  for (const seg of segments) {
    const dir = Math.sign(seg.to - cur);
    while (Math.abs(seg.to - cur) > 1e-9) {
      cur = Math.abs(seg.to - cur) <= stepPt ? seg.to : cur + dir * stepPt;
      await page.mouse.move(start.x + cur * k, start.y);
      await sleep(delay);
    }
    if (onCheckpoint) await onCheckpoint(seg, await state());
  }
};

// ============ 1) 移动预览浮点、松手 0.5pt 取整 ============
await load([
  { options: { left: 40, top: 60, width: 80, height: 20, title: 'A', text: 'A' }, printElementType: { type: 'text' } },
]);
{
  const start = await ptToClient(80, 70);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // 17 CSS px = 12.75pt，故意落在 0.5pt 网格外（52.75pt）以区分预览浮点与保存取整
  await page.mouse.move(start.x + 17, start.y);
  await sleep(60);
  const during = await state();
  check('移动预览：拖动中 DOM 为浮点坐标（不逐帧取整）',
    during.dom.left > 52 && during.dom.left < 54 && offGrid(during.dom.left), `dom.left=${during.dom.left}`);
  check('移动预览：拖动中模型尚未保存', during.model.left === 40, `model.left=${during.model.left}`);
  check('移动预览：未动轴保持原值', near(during.dom.top, 60, 0.01), `dom.top=${during.dom.top}`);
  await page.mouse.up();
  await sleep(260);
  const after = await state();
  check('移动松手：保存取整到 0.5pt',
    after.model.left === snapHalf(during.dom.left) && after.model.top === 60,
    `dom=${during.dom.left} model=(${after.model.left},${after.model.top})`);
}

// ============ 2) 速度门控：慢速吸附、快速甩动跳过吸附 ============
await load([
  { options: { left: 40, top: 60, width: 30, height: 20, title: 'A', text: 'A' }, printElementType: { type: 'text' } },
]);
{
  // 慢速（每秒约 38px）拖到原始 left≈1pt（距画布左边界 0 为 1pt≈1.33px，在慢速进入阈值 2px 内）→ 吸到 0
  const start = await ptToClient(55, 70);
  let snapDuring = null;
  await slowDrag(start, start.k, [{ to: -39 }], async (_seg, s) => { snapDuring = s; });
  check('慢速拖动：进入阈值内吸附到左边界 x=0',
    snapDuring && near(snapDuring.dom.left, 0, 0.01)
    && snapDuring.guides.some((g) => g.axis === 'x' && near(g.pos, 0, 0.01)),
    `dom.left=${snapDuring?.dom.left} guides=${JSON.stringify(snapDuring?.guides)}`);
  await page.mouse.up();
  await sleep(260);
  const afterSlow = await state();
  check('慢速松手：提交吸附后的精确坐标 0', afterSlow.model.left === 0, `model.left=${afterSlow.model.left}`);
}
await load([
  { options: { left: 40, top: 60, width: 30, height: 20, title: 'A', text: 'A' }, printElementType: { type: 'text' } },
]);
{
  // 快速甩动到同样的原始 left≈2pt：跳过吸附
  const start = await ptToClient(55, 70);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // 先移一点建立测速基准点，等待 ≥25ms 后一步甩到目标附近（远超 0.6px/ms）
  await page.mouse.move(start.x - 4 * start.k, start.y);
  await sleep(28);
  await page.mouse.move(start.x - 38 * start.k, start.y);
  const duringFast = await state();
  check('快速拖动：跳过吸附（不吸到 0、不显示参考线、跟手）',
    !near(duringFast.dom.left, 0, 0.5) && duringFast.dom.left > 1 && duringFast.dom.left < 4
    && duringFast.guides.length === 0,
    `dom.left=${duringFast.dom.left} guides=${JSON.stringify(duringFast.guides)}`);
  await page.mouse.up();
  await sleep(260);
  const afterFast = await state();
  check('快速松手：按指针位置取整到 0.5pt（不跳去吸附点）',
    afterFast.model.left === snapHalf(duringFast.dom.left) && afterFast.model.left !== 0,
    `dom=${duringFast.dom.left} model.left=${afterFast.model.left}`);
}

// ============ 3) 慢速滞回与窗口收窄：进入 2px / 释放 3px，不长时间钉死 ============
// 这一段要拖到纸左边缘之外验证释放后的位置，先允许越界
await page.evaluate(() => window.__designer.setWillOutOfBounds(true));
await load([
  { options: { left: 40, top: 60, width: 30, height: 20, title: 'A', text: 'A' }, printElementType: { type: 'text' } },
]);
{
  const start = await ptToClient(55, 70);
  // 相对起点 left=40 的位移（1pt≈1.333px）：
  // left=2（距 0 有 2.67px > 2px）→ 不吸、跟手；
  // left=1（距 0 有 1.33px ≤ 2px）→ 吸到 0；
  // left=-1（距 0 有 1.33px，在释放 3px 内）→ 仍吸住；
  // left=-3（距 0 有 4px，超过释放 3px）→ 松开跟随指针
  const checkpoints = [];
  await slowDrag(start, start.k, [
    { to: -38, label: 'left=2' },
    { to: -39, label: 'left=1' },
    { to: -41, label: 'left=-1' },
    { to: -43, label: 'left=-3' },
  ], async (seg, s) => { checkpoints.push({ label: seg.label, s }); });
  const [p0, p1, p2, p3] = checkpoints;
  check('慢速窗口收窄：距参考线约 2.7px 不吸附、严格跟手',
    p0.s.dom.left > 1.5 && p0.s.dom.left < 3 && p0.s.guides.length === 0,
    `dom.left=${p0.s.dom.left} guides=${JSON.stringify(p0.s.guides)}`);
  check('滞回：进入阈值（2px=1.5pt）内吸到 x=0 并显示参考线',
    near(p1.s.dom.left, 0, 0.01) && p1.s.guides.some((g) => g.axis === 'x' && near(g.pos, 0, 0.01)),
    `dom.left=${p1.s.dom.left} guides=${JSON.stringify(p1.s.guides)}`);
  check('滞回：超出进入阈值但在释放阈值（3px=2.25pt）内仍保持吸附',
    near(p2.s.dom.left, 0, 0.01) && p2.s.guides.some((g) => g.axis === 'x' && near(g.pos, 0, 0.01)),
    `dom.left=${p2.s.dom.left} guides=${JSON.stringify(p2.s.guides)}`);
  check('滞回：超过释放阈值（3px）后松开并跟手',
    p3.s.dom.left < -2 && p3.s.dom.left > -4 && p3.s.guides.length === 0,
    `dom.left=${p3.s.dom.left} guides=${JSON.stringify(p3.s.guides)}`);
  await page.mouse.up();
  await sleep(260);
  const after = await state();
  check('滞回：松手保存为松开后的位置（取整到 0.5pt）',
    after.model.left === snapHalf(p3.s.dom.left) && after.model.left !== 0,
    `dom=${p3.s.dom.left} model.left=${after.model.left}`);
}

// ============ 4) 缩放预览浮点 + 松手取整 + 吸附命中精确保存 ============
{
  // 4a. 无吸附目标：预览浮点、松手 0.5pt
  await load([
    { options: { left: 60, top: 60, width: 100, height: 20, title: 'A', text: 'A' }, printElementType: { type: 'text' } },
  ]);
  const c = await ptToClient(110, 70);
  await page.mouse.click(c.x, c.y);
  await sleep(220);
  const handle = await page.evaluate(() => {
    const h = document.querySelector('.hp-designer-sel.is-primary [data-h="e"]');
    const r = h.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x + 12.3 * c.k, handle.y);
  await sleep(60);
  const during = await state();
  check('缩放预览：拖动中宽度为浮点值（不逐帧取整）',
    during.dom.width > 110 && offGrid(during.dom.width), `dom.width=${during.dom.width}`);
  check('缩放预览：锚定边 left/top 不动', near(during.dom.left, 60, 0.01) && near(during.dom.top, 60, 0.01),
    `left=${during.dom.left} top=${during.dom.top}`);
  await page.mouse.up();
  await sleep(260);
  const after = await state();
  check('缩放松手：宽度取整到 0.5pt、位置不变',
    after.model.width === snapHalf(during.dom.width) && after.model.left === 60 && after.model.top === 60,
    `dom=${during.dom.width} model=${JSON.stringify(after.model)}`);

  // 4b. 吸附命中画布右边界：保存保持参考线精确坐标（不被 0.5pt 取整拉偏）
  await load([
    { options: { left: 450, top: 60, width: 100, height: 20, title: 'A', text: 'A' }, printElementType: { type: 'text' } },
  ]);
  const c2 = await ptToClient(500, 70);
  await page.mouse.click(c2.x, c2.y);
  await sleep(220);
  const h2 = await page.evaluate(() => {
    const h = document.querySelector('.hp-designer-sel.is-primary [data-h="e"]');
    const r = h.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(h2.x, h2.y);
  await page.mouse.down();
  // 慢速拖到右缘 594.5pt（距画布右边界 W≈595.28 约 0.78pt≈1.04px，在慢速进入阈值 2px 内）→ 吸附到 W
  const W = await pageWidthPt();
  for (let i = 1; i <= 18; i++) {
    await page.mouse.move(h2.x + (44.5 * i / 18) * c2.k, h2.y);
    await sleep(35);
  }
  await sleep(40);
  const duringSnap = await state();
  check('缩放吸附：右缘吸到画布右边界并显示参考线',
    near(duringSnap.dom.width, W - 450, 0.2)
    && duringSnap.guides.some((g) => g.axis === 'x' && near(g.pos, W, 0.05)),
    `dom.width=${duringSnap.dom.width} expect=${W - 450} guides=${JSON.stringify(duringSnap.guides)}`);
  await page.mouse.up();
  await sleep(260);
  const afterSnap = await state();
  check('缩放吸附保存：保持参考线精确宽度（不被取整拉偏）',
    Math.abs(afterSnap.model.width - (W - 450)) < 0.002,
    `model.width=${afterSnap.model.width} expect=${W - 450}`);
}

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
if (failed) process.exitCode = 1;
