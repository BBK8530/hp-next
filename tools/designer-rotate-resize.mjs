/**
 * 旋转元素缩放回归（真实鼠标拖手柄）。
 *
 * 回归的 bug：
 *   1) 元素旋转后拖单边手柄，宽高会被世界坐标 dx/dy 误算（或对边漂移）；
 *      应按元素局部轴投影，只改一个局部尺寸，并保持对边/对角在世界坐标不动。
 *   2) 关闭「允许越界」后，拖旋转元素的手柄仍会让旋转后的角伸出纸张；
 *      越界约束要按旋转后的外接矩形判定（移动同样要受约束）。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rad = (d) => (d * Math.PI) / 180;
const worldVec = (lx, ly, deg) => ({
  x: lx * Math.cos(rad(deg)) - ly * Math.sin(rad(deg)),
  y: lx * Math.sin(rad(deg)) + ly * Math.cos(rad(deg)),
});
const worldPoint = (r, lx, ly, deg) => {
  const v = worldVec(lx, ly, deg);
  return { x: r.left + r.width / 2 + v.x, y: r.top + r.height / 2 + v.y };
};
const near = (a, b, tol = 0.8) => Math.abs(a - b) <= tol;

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1400 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message ?? e)));
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const load = async (options, willOutOfBounds = true) => {
  await page.evaluate((options, wb) => {
    window.__designer.setWillOutOfBounds(wb);
    window.__designer.importTemplate({
      panels: [{
        width: 210, height: 297, paperHeader: 0, paperFooter: 780,
        printElements: [{ options, printElementType: { type: 'text', title: '文本' } }],
      }],
    });
  }, options, willOutOfBounds);
  await sleep(260);
  const c = await page.evaluate(() => {
    const n = document.querySelector('.hp-designer-layer .hp-designer-el');
    const r = n.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(c.x, c.y);
  await sleep(150);
};

const model = () => page.evaluate(() => {
  const o = window.__designer.template.panels[0].printElements[0].options;
  return { left: o.left, top: o.top, width: o.width, height: o.height, rotate: o.rotate };
});

const metrics = () => page.evaluate(() => {
  const pageEl = document.querySelector('.hp-designer-page');
  const pr = pageEl.getBoundingClientRect();
  const k = pr.width / parseFloat(pageEl.style.width);
  return {
    k,
    cx: pr.left, cy: pr.top,
    pageW: parseFloat(pageEl.style.width), pageH: parseFloat(pageEl.style.height),
  };
});

const handleCenter = (dir) => page.evaluate((dir) => {
  const h = document.querySelector(`.hp-designer-sel.is-primary [data-h="${dir}"]`);
  const r = h.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}, dir);

/** 按元素局部方向拖手柄：localDx/localDy 是元素局部坐标系里的 pt 位移 */
const dragHandle = async (dir, localDx, localDy, rotation) => {
  const m = await metrics();
  const p = await handleCenter(dir);
  const v = worldVec(localDx, localDy, rotation);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + v.x * m.k, p.y + v.y * m.k, { steps: 8 });
  await page.mouse.up();
  await sleep(180);
};

const aabb = () => page.evaluate(() => {
  const pageEl = document.querySelector('.hp-designer-page');
  const el = document.querySelector('.hp-designer-layer .hp-designer-el');
  const pr = pageEl.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const k = pr.width / parseFloat(pageEl.style.width);
  return {
    left: (r.left - pr.left) / k, top: (r.top - pr.top) / k,
    right: (r.right - pr.left) / k, bottom: (r.bottom - pr.top) / k,
    pageW: parseFloat(pageEl.style.width), pageH: parseFloat(pageEl.style.height),
  };
});

// ——— 1. 单边 e：只改局部宽度，对边锚定 ———
const base = { left: 120, top: 120, width: 160, height: 60, rotate: 30, title: '旋转元素' };
await load(base);
check('前置：选中旋转 30° 元素', (await model()).rotate === 30 && !!(await page.$('.hp-designer-sel.is-primary [data-h="e"]')));
await dragHandle('e', 30, 0, 30);
let m = await model();
const anchor0 = worldPoint(base, -base.width / 2, 0, 30);
const anchor1 = worldPoint(m, -m.width / 2, 0, 30);
check('拖 e 沿局部 +x 30pt：宽度 +30、高度不变', near(m.width, 190, 0.6) && m.height === 60,
  `w=${m.width} h=${m.height}`);
check('拖 e：对边（西侧中点）世界坐标不动', near(anchor0.x, anchor1.x, 0.6) && near(anchor0.y, anchor1.y, 0.6),
  `(${anchor0.x.toFixed(2)},${anchor0.y.toFixed(2)}) -> (${anchor1.x.toFixed(2)},${anchor1.y.toFixed(2)})`);

// ——— 2. 单边 e 沿局部垂直方向拖：不应把垂直位移算成宽度变化 ———
await load(base);
await dragHandle('e', 0, 25, 30);
m = await model();
// 鼠标像素取整会带来亚像素抖动，保存按 0.5pt 取整；旧实现会按世界 dx 直接偏 -12.5pt
const driftOk = Math.abs(m.width - base.width) <= 0.75 && Math.abs(m.height - base.height) <= 0.01
  && Math.abs(m.left - base.left) <= 0.75 && Math.abs(m.top - base.top) <= 0.75;
const anchorP = worldPoint(m, -m.width / 2, 0, 30);
const anchorP0 = worldPoint(base, -base.width / 2, 0, 30);
check('拖 e 沿局部垂直方向：宽高不随垂直位移变化（误差≤0.5pt 取整）',
  driftOk && near(anchorP.x, anchorP0.x, 0.8) && near(anchorP.y, anchorP0.y, 0.8), JSON.stringify(m));

// ——— 3. 单边 s：只改局部高度，锚定北侧 ———
await load(base);
await dragHandle('s', 0, 25, 30);
m = await model();
const n0 = worldPoint(base, 0, -base.height / 2, 30);
const n1 = worldPoint(m, 0, -m.height / 2, 30);
check('拖 s 沿局部 +y 25pt：高度 +25、宽度不变', near(m.height, 85, 0.6) && m.width === 160,
  `w=${m.width} h=${m.height}`);
check('拖 s：对边（北侧中点）世界坐标不动', near(n0.x, n1.x, 0.6) && near(n0.y, n1.y, 0.6),
  `(${n0.x.toFixed(2)},${n0.y.toFixed(2)}) -> (${n1.x.toFixed(2)},${n1.y.toFixed(2)})`);

// ——— 4. 角 se：按局部位移改宽高，锚定对角 ———
await load(base);
await dragHandle('se', 20, 10, 30);
m = await model();
const c0 = worldPoint(base, -base.width / 2, -base.height / 2, 30);
const c1 = worldPoint(m, -m.width / 2, -m.height / 2, 30);
check('拖 se 局部位移 (20,10)：宽 +20、高 +10', near(m.width, 180, 0.6) && near(m.height, 70, 0.6),
  `w=${m.width} h=${m.height}`);
check('拖 se：对角（西北角）世界坐标不动', near(c0.x, c1.x, 0.6) && near(c0.y, c1.y, 0.6),
  `(${c0.x.toFixed(2)},${c0.y.toFixed(2)}) -> (${c1.x.toFixed(2)},${c1.y.toFixed(2)})`);

// ——— 5. 禁止越界：旋转元素向右拖 e 不伸出右边 ———
await load({ left: 430, top: 300, width: 120, height: 60, rotate: 30, title: '旋转元素' }, false);
await dragHandle('e', 220, 0, 30);
m = await model();
let box = await aabb();
check('禁止越界·右边：旋转后外接框右边不超出纸张', box.right <= box.pageW + 0.8 && box.left >= -0.8,
  `AABB right=${box.right.toFixed(2)} / pageW=${box.pageW.toFixed(2)}`);
check('禁止越界·右边：宽度被限制（小于外拖目标 340pt）', m.width > 120 && m.width < 340, `w=${m.width}`);
check('禁止越界·右边：高度与旋转角不变', m.height === 60 && m.rotate === 30, `h=${m.height} rotate=${m.rotate}`);

// ——— 6. 禁止越界：旋转元素向右下拖 se 不伸出右边 / 下边 ———
await load({ left: 430, top: 600, width: 120, height: 60, rotate: 30, title: '旋转元素' }, false);
await dragHandle('se', 240, 240, 30);
m = await model();
box = await aabb();
check('禁止越界·右下：旋转后外接框四边都在纸内',
  box.right <= box.pageW + 0.8 && box.bottom <= box.pageH + 0.8 && box.left >= -0.8 && box.top >= -0.8,
  `AABB=(${box.left.toFixed(1)},${box.top.toFixed(1)})-(${box.right.toFixed(1)},${box.bottom.toFixed(1)}) 纸=${box.pageW.toFixed(1)}×${box.pageH.toFixed(1)}`);

// ——— 7. 禁止越界：旋转元素移动到左上角也按外接框限制在纸内 ———
await load({ left: 120, top: 120, width: 160, height: 60, rotate: 30, title: '旋转元素' }, false);
const startCenter = await page.evaluate(() => {
  const n = document.querySelector('.hp-designer-layer .hp-designer-el');
  const r = n.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
await page.mouse.move(startCenter.x, startCenter.y);
await page.mouse.down();
await page.mouse.move(startCenter.x - 400, startCenter.y - 400, { steps: 8 });
await page.mouse.up();
await sleep(180);
box = await aabb();
check('禁止越界·移动：旋转元素外接框左上不越界', box.left >= -0.8 && box.top >= -0.8,
  `AABB left=${box.left.toFixed(2)} top=${box.top.toFixed(2)}`);

// ——— 8. 禁止越界：拖旋转手柄按旋转后外接框限角 ———
const dragRotate = async (deltaDeg, steps = 10) => {
  const p = await page.evaluate(() => {
    const h = document.querySelector('.hp-designer-sel.is-primary [data-h="r"]').getBoundingClientRect();
    const el = document.querySelector('.hp-designer-layer .hp-designer-el').getBoundingClientRect();
    return {
      hx: h.left + h.width / 2, hy: h.top + h.height / 2,
      cx: el.left + el.width / 2, cy: el.top + el.height / 2,
    };
  });
  const radius = Math.hypot(p.hx - p.cx, p.hy - p.cy);
  const a0 = Math.atan2(p.hy - p.cy, p.hx - p.cx);
  const a1 = a0 + rad(deltaDeg);
  const tx = p.cx + radius * Math.cos(a1);
  const ty = p.cy + radius * Math.sin(a1);
  await page.mouse.move(p.hx, p.hy);
  await page.mouse.down();
  await page.mouse.move(tx, ty, { steps });
  await page.mouse.up();
  await sleep(220);
};

// 元素贴近左边：0° 在纸内，顺时针转 25° 时外接框最宽，左侧两个角会越出纸外
// （放左边而不是上边：旋转手柄在元素上方 -22px，贴顶时会被页面 overflow 裁掉点不到）
await load({ left: 2, top: 200, width: 160, height: 60, title: '旋转元素' }, false);
await dragRotate(25);
m = await model();
box = await aabb();
check('禁止越界·旋转手柄：角度被限在贴边范围内（0 < 角度 < 25）',
  m.rotate > 0.4 && m.rotate < 25, `rotate=${m.rotate}`);
check('禁止越界·旋转手柄：旋转后外接框仍在纸内', box.top >= -0.8 && box.left >= -0.8
  && box.right <= box.pageW + 0.8 && box.bottom <= box.pageH + 0.8,
  `AABB left=${box.left.toFixed(2)} top=${box.top.toFixed(2)} right=${box.right.toFixed(2)}`);

// 允许越界时同样的拖动应正常转到约 25°（默认行为不变）
await load({ left: 2, top: 200, width: 160, height: 60, title: '旋转元素' }, true);
await dragRotate(25);
m = await model();
box = await aabb();
check('允许越界·旋转手柄：可正常转到 25° 附近', near(m.rotate, 25, 1.5) && box.left < -1,
  `rotate=${m.rotate} AABB left=${box.left.toFixed(2)}`);

// ——— 9. 属性面板输入旋转角度同样受越界约束（含输入过程实时预览） ———
const setPanelRotate = async (value) => {
  await page.evaluate(() => {
    [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')]
      .find((t) => t.textContent.trim() === '样式')?.click();
  });
  await sleep(160);
  const preview = await page.evaluate((value) => {
    const input = document.querySelector('.hp-designer-props [data-key="rotate"] input');
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }, value);
  await sleep(130);
  const live = await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-layer .hp-designer-el');
    const tf = getComputedStyle(el).transform;
    const hit = /matrix\(([^)]+)\)/.exec(tf);
    const a = hit ? Math.round((Math.atan2(Number(hit[1].split(',')[1]), Number(hit[1].split(',')[0])) * 180) / Math.PI * 100) / 100 : 0;
    return { angle: a, inputValue: document.querySelector('.hp-designer-props [data-key="rotate"] input').value };
  });
  const boxLive = await aabb();
  await page.evaluate(() => {
    document.querySelector('.hp-designer-props [data-key="rotate"] input')
      ?.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(220);
  const after = await model();
  const inputValue = await page.$eval('.hp-designer-props [data-key="rotate"] input', (n) => n.value);
  const boxFinal = await aabb();
  return { preview, live, boxLive, after, inputValue, boxFinal };
};

await load({ left: 2, top: 200, width: 160, height: 60, title: '旋转元素' }, false);
const pr = await setPanelRotate(25);
check('禁止越界·面板输入：实时预览即被夹住（0 < 角度 < 25）', pr.live.angle > 0.4 && pr.live.angle < 25,
  `previewAngle=${pr.live.angle}`);
check('禁止越界·面板输入：预览中外接框仍在纸内', pr.boxLive.left >= -0.8 && pr.boxLive.top >= -0.8,
  `AABB left=${pr.boxLive.left.toFixed(2)}`);
check('禁止越界·面板输入：写回角度为夹后的值且输入框显示', pr.after.rotate > 0.4 && pr.after.rotate < 25
  && pr.inputValue === String(pr.after.rotate), `rotate=${pr.after.rotate} input=${pr.inputValue}`);
check('禁止越界·面板输入：保存后外接框仍在纸内', pr.boxFinal.left >= -0.8 && pr.boxFinal.top >= -0.8
  && pr.boxFinal.right <= pr.boxFinal.pageW + 0.8, `AABB left=${pr.boxFinal.left.toFixed(2)}`);

await load({ left: 2, top: 200, width: 160, height: 60, title: '旋转元素' }, true);
const pa = await setPanelRotate(25);
check('允许越界·面板输入：直接写回 25° 且允许出界', pa.after.rotate === 25 && pa.inputValue === '25' && pa.boxFinal.left < -1,
  `rotate=${pa.after.rotate} input=${pa.inputValue} AABB left=${pa.boxFinal.left.toFixed(2)}`);

check('无页面异常', errors.length === 0, errors.slice(0, 2).join(' | '));

await browser.close();
const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} 通过`);
if (pass !== results.length) process.exitCode = 1;
