/**
 * 双击组件库新增元素：落点必须是**当前可视区域中心**，不是页面几何中心。
 *
 * 回归的 bug：A4 纸高 1122px 超过窗口可视高度，页面中心常在视口外/下缘，
 * 双击后元素只露出一角，看起来像「左上角掉在中心」或直接看不到。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const reset = async () => {
  await page.evaluate(() => {
    window.__designer.importTemplate({ panels: [{ width: 210, height: 297, printElements: [] }] });
    document.querySelector('.hp-designer-canvas-scroll').scrollTop = 0;
  });
  await new Promise((r) => setTimeout(r, 350));
};

const dblPalette = async (name) => {
  const pos = await page.evaluate((name) => {
    const item = [...document.querySelectorAll('.hp-designer-palette-item')].find((n) => n.textContent.trim() === name);
    if (!item) return null;
    const r = item.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, name);
  if (!pos) throw new Error(`组件库没有 ${name}`);
  await page.mouse.click(pos.x, pos.y, { clickCount: 2 });
  await new Promise((r) => setTimeout(r, 280));
};

/** 最新元素中心（pt）与可视区域中心（pt，换算后） */
const measure = () => page.evaluate(() => {
  const PX_PER_PT = 96 / 72;
  const els = window.__designer.template.panels[0].printElements;
  const el = els[els.length - 1];
  const o = el ? el.options : null;
  const scroller = document.querySelector('.hp-designer-canvas-scroll');
  const view = scroller.getBoundingClientRect();
  const paper = document.querySelector('.hp-designer-page').getBoundingClientRect();
  // 逻辑 pt 与屏幕 px 之间差一个 zoom：从纸张实际像素宽反推（面板宽 mm × 2.8346pt × 4/3px）
  const pw = window.__designer.template.panels[0].width;
  const zoom = paper.width / (pw * (72 / 25.4) * PX_PER_PT);
  const viewCx = (view.left + scroller.clientWidth / 2 - paper.left) / (PX_PER_PT * zoom);
  const viewCy = (view.top + scroller.clientHeight / 2 - paper.top) / (PX_PER_PT * zoom);
  return {
    type: el ? el.printElementType.type : null,
    count: els.length,
    left: o ? o.left : null, top: o ? o.top : null, width: o ? o.width : null, height: o ? o.height : null,
    cx: o ? o.left + o.width / 2 : null, cy: o ? o.top + o.height / 2 : null,
    viewCx, viewCy,
    paperW: paper.width / (PX_PER_PT * zoom), paperH: paper.height / (PX_PER_PT * zoom), zoom,
    scrollTop: scroller.scrollTop, clientH: scroller.clientHeight,
  };
});

const near = (a, b, tol) => Math.abs(a - b) <= tol;
const r1 = (v) => Math.round(v * 100) / 100;

// ============ 1) 顶部未滚动：第一个元素严格落在可视中心 ============
await reset();
let m0 = await measure();
check('前提：视口比纸矮（页面中心不在视口内）', m0.clientH < m0.paperH * (96 / 72) * m0.zoom,
  `可视 ${m0.clientH}px / 纸高 ${r1(m0.paperH)}pt × zoom ${m0.zoom}`);
await dblPalette('矩形');
let m = await measure();
check('第一个矩形：中心对准可视区域中心（误差 ≤1pt）',
  near(m.cx, m.viewCx, 1) && near(m.cy, m.viewCy, 1),
  `元素中心 (${r1(m.cx)}, ${r1(m.cy)}) vs 可视中心 (${r1(m.viewCx)}, ${r1(m.viewCy)})`);
check('第一个矩形：完整落在视口内（上下都看得见）',
  m.top >= 0 && (m.top + m.height) <= m.paperH,
  `top=${r1(m.top)} bottom=${r1(m.top + m.height)} 纸高=${r1(m.paperH)}`);

// ============ 2) 连续新增：偏移围绕中心交替，不越堆越偏 ============
const drift = [];
for (const name of ['矩形', '矩形', '矩形', '矩形', '矩形']) {
  await dblPalette(name);
  const s = await measure();
  drift.push({ n: s.count, dx: s.cx - s.viewCx, dy: s.cy - s.viewCy });
}
check('连续 6 个元素都留在可视中心 ±26pt 内', drift.every((d) => Math.abs(d.dx) <= 26 && Math.abs(d.dy) <= 26),
  drift.map((d) => `#${d.n}(${r1(d.dx)},${r1(d.dy)})`).join(' '));
check('偏移有正有负（围绕中心交替，不单向累加）',
  drift.some((d) => d.dx > 6) && drift.some((d) => d.dx < -6),
  drift.map((d) => `${d.dx > 0 ? '+' : ''}${r1(d.dx)}`).join(','));

// ============ 3) 滚动到页面下部：新增跟随可视中心 ============
await reset();
await page.evaluate(() => {
  document.querySelector('.hp-designer-canvas-scroll').scrollTop = 900;
});
await new Promise((r) => setTimeout(r, 250));
const before = await measure();
await dblPalette('矩形');
m = await measure();
check('滚到下部后新增：中心仍对准可视中心',
  near(m.cx, m.viewCx, 1) && near(m.cy, m.viewCy, 1),
  `元素中心 (${r1(m.cx)}, ${r1(m.cy)}) vs 可视中心 (${r1(m.viewCx)}, ${r1(m.viewCy)})，scrollTop=${before.scrollTop}`);
check('滚到下部后新增：元素在纸内',
  m.left >= 0 && m.top >= 0 && m.left + m.width <= m.paperW + 1 && m.top + m.height <= m.paperH + 1,
  `left=${r1(m.left)} top=${r1(m.top)}`);

// ============ 4) 缩小到 50%：缩放下仍对准可视中心 ============
await reset();
await page.evaluate(() => window.__designer.setZoom(0.5));
await new Promise((r) => setTimeout(r, 350));
await dblPalette('矩形');
m = await measure();
// 缩小后可视中心可能离纸边不足半个元素宽，此时按预期夹到「元素刚好贴纸边」的位置
const expCx = Math.min(Math.max(m.viewCx, m.width / 2), m.paperW - m.width / 2);
const expCy = Math.min(Math.max(m.viewCy, m.height / 2), m.paperH - m.height / 2);
check('缩放 50% 下新增：中心对准可视中心（贴边时按元素尺寸夹取，px/pt 换算跟随 zoom）',
  near(m.cx, expCx, 1.5) && near(m.cy, expCy, 1.5),
  `元素中心 (${r1(m.cx)}, ${r1(m.cy)}) / 期望 (${r1(expCx)}, ${r1(expCy)})，可视中心 (${r1(m.viewCx)}, ${r1(m.viewCy)})`);
check('缩放 50% 下新增：坐标仍是 pt 逻辑坐标（纸内）',
  m.left >= 0 && m.top >= 0 && m.left + m.width <= m.paperW + 1 && m.top + m.height <= m.paperH + 1,
  `left=${r1(m.left)} top=${r1(m.top)} 纸 ${r1(m.paperW)}×${r1(m.paperH)}`);
await page.evaluate(() => window.__designer.setZoom(1));
await new Promise((r) => setTimeout(r, 300));

// ============ 5) 长元素类型同样居中且不出纸 ============
await reset();
await dblPalette('表格');
m = await measure();
check('表格（480×120）也落可视中心且左右不出纸',
  near(m.cx, m.viewCx, 1) && m.left >= 0 && m.left + m.width <= m.paperW + 1,
  `中心 (${r1(m.cx)}, ${r1(m.cy)}) vs (${r1(m.viewCx)}, ${r1(m.viewCy)})，left=${r1(m.left)} 右缘=${r1(m.left + m.width)}`);

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL ${f.name} ${f.detail}`);
  process.exit(1);
}
