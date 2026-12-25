/**
 * 多选整组拖动的边界一致性回归（willOutOfBounds=false）。
 *
 * 回归的 bug：多选移动时只对基准格做 settleRect，其余元素按基准格位移平移后又各自
 * settleRect。基准格不在移动方向最外侧时（例如基准格是右下角元素却向左/上拖），
 * 基准格先被限制到 0，其余元素再被各自限制到 0，整组被压扁重叠；向右/下拖却正常。
 *
 * 期望：无论基准格是谁、向哪个方向拖，整组都保持刚体位移；
 * 任一元素碰边即整组停下，四边行为一致，且拖动过程中实时预览就满足约束。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const MM2PT = 72 / 25.4;
const PW = 210 * MM2PT;
const PH = 297 * MM2PT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol = 0.6) => Math.abs(a - b) <= tol;

const browser = await puppeteer.launch({
  executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1500 });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e.message)));
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const TEMPLATE = (order = 'normal') => {
  const A = { options: { left: 40, top: 60, width: 120, height: 40, title: '甲' }, printElementType: { type: 'text' } };
  const B = { options: { left: 200, top: 120, width: 80, height: 25, title: '乙' }, printElementType: { type: 'text' } };
  return order === 'normal' ? [A, B] : [B, A];
};
const load = async (order = 'normal') => {
  await page.evaluate((printElements) => {
    window.__designer.importTemplate({ panels: [{ width: 210, height: 297, printElements }] });
  }, TEMPLATE(order));
  await sleep(320);
  await page.evaluate(() => window.__designer.setWillOutOfBounds(false));
  await sleep(160);
};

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
  const dom = Object.fromEntries([...document.querySelectorAll('.hp-designer-el')].map((n) => {
    const t = n.textContent.trim();
    const m = model.find((e) => t.includes(e.title));
    return [m ? m.title : t, { left: parseFloat(n.style.left), top: parseFloat(n.style.top) }];
  }));
  const g = document.querySelector('.hp-designer-group');
  return {
    model, dom,
    selected: window.__designer.getSelected().map((e) => e.options.title),
    group: g ? { left: parseFloat(g.style.left), top: parseFloat(g.style.top) } : null,
  };
});
const by = (arr, title) => arr.find((e) => (e.title || e) === title);

/** 框选甲、乙（选中顺序与模板数组顺序一致，基准格=最后一个） */
const marqueeSelect = async () => {
  const p0 = await ptToClient(20, 30);
  const p1 = await ptToClient(330, 175);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  await page.mouse.move(p1.x, p1.y, { steps: 12 });
  await page.mouse.up();
  await sleep(240);
};

/** 从选框空隙（180,95）按下拖到 dx/dy（pt），松手前先抓取实时预览 */
const dragGroup = async (dxPt, dyPt) => {
  const start = await ptToClient(175, 100);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dxPt * start.k, start.y + dyPt * start.k, { steps: 18 });
  await sleep(80);
  const during = await state();
  await page.mouse.up();
  await sleep(260);
  const after = await state();
  return { during, after };
};

const offsetPreserved = (s, dx, dy) => {
  const a = by(s.model, '甲');
  const b = by(s.model, '乙');
  return near(b.left - a.left, 160) && near(b.top - a.top, 60)
    && near(a.left, 40 + dx) && near(a.top, 60 + dy)
    && near(b.left, 200 + dx) && near(b.top, 120 + dy);
};
const domOffsetPreserved = (s, dx, dy) => {
  const a = s.dom['甲'];
  const b = s.dom['乙'];
  return !!a && !!b && near(b.left - a.left, 160) && near(b.top - a.top, 60)
    && near(a.left, 40 + dx) && near(a.top, 60 + dy)
    && near(b.left, 200 + dx) && near(b.top, 120 + dy);
};

// ---- 基准格在右下（乙最后选中）：左 / 上 / 右 / 下四边 ----
await load('normal');
await marqueeSelect();
let s = await state();
check('前置：框选甲、乙且基准格为乙', s.selected.length === 2
  && s.selected[s.selected.length - 1] === '乙', `selected=${s.selected.join(',')}`);

// 左边界：整组 dx=-40（甲左缘贴 0），乙应停在 160 而不是被压到 0
{
  const { during, after } = await dragGroup(-160, 0);
  check('向左拖到底：拖动中整组保持刚体并停在左边界',
    domOffsetPreserved(during, -40, 0), `dom=${JSON.stringify(during.dom)}`);
  check('向左拖到底：松手后甲=0、乙=160，相对偏移不变',
    offsetPreserved(after, -40, 0), `model=${JSON.stringify(after.model)}`);
  check('向左拖到底：选框仍覆盖全组（left=0 / top=60）',
    !!after.group && near(after.group.left, 0) && near(after.group.top, 60),
    JSON.stringify(after.group));
}

await load('normal');
await marqueeSelect();
// 上边界：整组 dy=-60（甲上缘贴 0），乙应停在 60
{
  const { during, after } = await dragGroup(0, -85);
  check('向上拖到底：拖动中整组保持刚体并停在上边界',
    domOffsetPreserved(during, 0, -60), `dom=${JSON.stringify(during.dom)}`);
  check('向上拖到底：松手后甲.top=0、乙.top=60，相对偏移不变',
    offsetPreserved(after, 0, -60), `model=${JSON.stringify(after.model)}`);
}

await load('normal');
await marqueeSelect();
// 右边界：整组 dx = PW - 280（乙右缘贴纸宽），甲应在 355.28
{
  const wantDx = PW - 280;
  const { during, after } = await dragGroup(320, 0);
  check('向右拖到底：拖动中整组停在右边界且偏移不变',
    domOffsetPreserved(during, wantDx, 0), `wantDx=${wantDx.toFixed(2)} dom=${JSON.stringify(during.dom)}`);
  check('向右拖到底：松手后乙右缘贴纸宽、相对偏移不变',
    offsetPreserved(after, wantDx, 0), `model=${JSON.stringify(after.model)}`);
}

await load('normal');
await marqueeSelect();
// 下边界：整组 dy = PH - 145（乙下缘贴纸高）
{
  const wantDy = PH - 145;
  const { during, after } = await dragGroup(0, 720);
  check('向下拖到底：拖动中整组停在底边界且偏移不变',
    domOffsetPreserved(during, 0, wantDy), `wantDy=${wantDy.toFixed(2)} dom=${JSON.stringify(during.dom)}`);
  check('向下拖到底：松手后乙下缘贴纸高、相对偏移不变',
    offsetPreserved(after, 0, wantDy), `model=${JSON.stringify(after.model)}`);
}

// ---- 反过来把乙放前面（基准格变成左上元素）：左/上边界结果必须一致 ----
await load('reverse');
await marqueeSelect();
s = await state();
check('前置：反向模板框选顺序，基准格为甲', s.selected.length === 2
  && s.selected[s.selected.length - 1] === '甲', `selected=${s.selected.join(',')}`);
{
  const { after } = await dragGroup(-160, 0);
  check('基准格在左上时向左拖到底：甲=0、乙=160（与基准格在右下时一致）',
    offsetPreserved(after, -40, 0), `model=${JSON.stringify(after.model)}`);
}
await load('reverse');
await marqueeSelect();
{
  const { after } = await dragGroup(0, -85);
  check('基准格在左上时向上拖到底：甲.top=0、乙.top=60（与基准格在右下时一致）',
    offsetPreserved(after, 0, -60), `model=${JSON.stringify(after.model)}`);
}

check('无页面异常', pageErrors.length === 0, pageErrors.join(' | '));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) process.exit(1);
