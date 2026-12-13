/**
 * 旋转态控制手柄验收。
 *
 * 规则：选中框与 8+1 手柄必须跟随元素旋转 —— 框带 rotate(Ndeg)、transform-origin:center，
 * 手柄（框的子节点）落到元素旋转后的真实边角上；旋转角为 0 时不写 transform；
 * 表格不旋转；拖动旋转手柄时框跟随预览。
 *
 * 运行前提：dev 在 5178。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 950 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const select = async (type, extra = {}) => {
  await page.evaluate(({ type, extra }) => {
    window.__designer.importTemplate({ panels: [{ width: 210, height: 297, printElements: [
      { options: { left: 60, top: 120, width: 160, height: 100, title: 'T', ...extra }, printElementType: { type } },
    ] }] });
  }, { type, extra });
  await new Promise((r) => setTimeout(r, 240));
  await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-el');
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 200));
};

const frameInfo = () => page.evaluate(() => {
  const sel = document.querySelector('.hp-designer-sel.is-primary');
  const el = document.querySelector('.hp-designer-el');
  const cs = sel ? getComputedStyle(sel) : null;
  const corner = sel?.querySelector('[data-h="se"]');
  return {
    selTransform: cs?.transform ?? null,
    selOrigin: cs?.transformOrigin ?? null,
    // offsetWidth/Height 是元素自身 box（未含旋转），transform-origin:center 应等于其一半
    selOffset: sel ? { w: sel.offsetWidth, h: sel.offsetHeight } : null,
    elTransform: el ? getComputedStyle(el).transform : null,
    selRect: sel ? (({ x, y, width, height }) => ({ x, y, width, height }))(sel.getBoundingClientRect()) : null,
    cornerRect: corner ? (({ x, y }) => ({ x, y }))(corner.getBoundingClientRect()) : null,
  };
});

const angleOf = (m) => {
  if (!m || m === 'none') return 0;
  const hit = /matrix\(([^)]+)\)/.exec(m);
  if (!hit) return NaN;
  const [a, b] = hit[1].split(',').map(Number);
  return Math.round((Math.atan2(b, a) * 180) / Math.PI);
};

// 未旋转：框不写 transform
await select('rect');
let s = await frameInfo();
check('未旋转元素：选中框无 rotate transform', angleOf(s.selTransform) === 0, `sel=${s.selTransform}`);

// 旋转 30：框跟元素同角度，transform-origin 居中
await select('rect', { rotate: 30 });
s = await frameInfo();
check('旋转 30°：选中框 transform=rotate(30deg)', angleOf(s.selTransform) === 30, `sel=${s.selTransform}`);
check('旋转 30°：元素本身也旋转 30°', angleOf(s.elTransform) === 30, `el=${s.elTransform}`);
check('旋转 30°：选中框与元素角度一致', angleOf(s.selTransform) === angleOf(s.elTransform),
  `sel=${angleOf(s.selTransform)} el=${angleOf(s.elTransform)}`);
const originOk = (() => {
  if (!s.selOrigin || !s.selOffset) return false;
  const [ox, oy] = s.selOrigin.split(' ').map(parseFloat);
  return Math.abs(ox - s.selOffset.w / 2) < 1 && Math.abs(oy - s.selOffset.h / 2) < 1;
})();
check('旋转 30°：transform-origin 为框中心', originOk, `origin=${s.selOrigin} box=${JSON.stringify(s.selOffset)}`);

// se 手柄应落在旋转后的框右下角：用框中心 + 旋转后的半对角向量算期望位置
const rotatedCorner = await page.evaluate(() => {
  const sel = document.querySelector('.hp-designer-sel.is-primary');
  const corner = sel.querySelector('[data-h="se"]');
  const r = sel.getBoundingClientRect();
  const cr = corner.getBoundingClientRect();
  // 未旋转时 se 手柄中心在框右下角；旋转后仍应是框几何右下角（因为整个框一起转）
  // 这里直接验证手柄中心到框四角的距离，最近的应是右下角
  const ccx = cr.x + cr.width / 2;
  const ccy = cr.y + cr.height / 2;
  const corners = {
    tl: [r.x, r.y], tr: [r.right, r.y], br: [r.right, r.bottom], bl: [r.x, r.bottom],
  };
  let best = null;
  for (const [k, [x, y]] of Object.entries(corners)) {
    const d = Math.hypot(ccx - x, ccy - y);
    if (best === null || d < best.d) best = { k, d };
  }
  return best;
});
check('旋转 30°：se 手柄仍在选中框右下角', rotatedCorner?.k === 'br', JSON.stringify(rotatedCorner));

// 表格不旋转：即使带 rotate 残留，框也无 transform、且没有旋转手柄
await select('table', { rotate: 30, columns: [{ title: '列1', field: 'c1', width: 120 }] });
s = await frameInfo();
check('表格残留 rotate：选中框无 rotate transform', angleOf(s.selTransform) === 0, `sel=${s.selTransform}`);
const tableHandles = await page.evaluate(() =>
  [...document.querySelectorAll('.hp-designer-sel.is-primary [data-h]')].map((h) => h.dataset.h));
check('表格选中框没有旋转手柄 r', !tableHandles.includes('r'), JSON.stringify(tableHandles));

// 拖动旋转手柄：框跟随旋转角变化
await select('rect', { rotate: 0 });
const box = await page.evaluate(() => {
  const h = document.querySelector('.hp-designer-sel.is-primary [data-h="r"]').getBoundingClientRect();
  const page = document.querySelector('.hp-designer-page').getBoundingClientRect();
  return { hx: h.x + h.width / 2, hy: h.y + h.height / 2, px: page.x, py: page.y };
});
await page.mouse.move(box.hx, box.hy);
await page.mouse.down();
await page.mouse.move(box.px + 260, box.py + 200, { steps: 10 });
await page.mouse.up();
await new Promise((r) => setTimeout(r, 200));
s = await frameInfo();
check('拖动旋转手柄后：选中框跟随新角度', angleOf(s.selTransform) !== 0, `sel=${s.selTransform}`);
check('拖动旋转手柄后：框与元素角度仍一致', angleOf(s.selTransform) === angleOf(s.elTransform),
  `sel=${angleOf(s.selTransform)} el=${angleOf(s.elTransform)}`);

await browser.close();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} 通过`);
process.exit(ok === results.length ? 0 : 1);
