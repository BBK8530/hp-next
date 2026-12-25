/**
 * 对齐 / 分散 / 等距 + 关闭「允许越界」的越界约束回归。
 *
 * 回归的 bug：元素先被放到纸外（允许越界开启），关闭「允许越界」后再执行对齐/分散/等距，
 * 旋转元素仍会有一部分露在纸外——settlePoints 之前统一用 settleRect（只看未旋转矩形），
 * 没有按旋转后外接矩形约束。现在与拖动/微调同一规则走 settleRotatedMove。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  ok ? pass++ : fail++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1400 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message ?? e)));
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const mk = (x, y, w = 100, h = 40, rotate = 0, extra = {}) => ({
  options: {
    left: x, top: y, width: w, height: h, title: `${x},${y}`,
    ...(rotate ? { rotate } : {}), ...extra,
  },
  printElementType: { type: 'text', title: '文本' },
});

const OPS = [
  ['al', '左对齐'], ['ac', '水平居中'], ['ar', '右对齐'],
  ['at', '顶对齐'], ['av', '垂直居中'], ['ab', '底对齐'],
  ['dh', '水平分散'], ['dv', '垂直分散'], ['sh', '水平等距'], ['sv', '垂直等距'],
];
const runOp = (act) => page.evaluate((act) => {
  const d = window.__designer;
  const map = { al: ['align', 'left'], ac: ['align', 'hcenter'], ar: ['align', 'right'], at: ['align', 'top'], av: ['align', 'vcenter'], ab: ['align', 'bottom'], dh: ['distribute', 'h'], dv: ['distribute', 'v'], sh: ['space', 'h'], sv: ['space', 'v'] };
  const [fn, arg] = map[act];
  d[fn](arg);
}, act);

const load = async (elements, { allow = true, select = true, toggleOff = true } = {}) => {
  await page.evaluate((elements, allow) => {
    window.__designer.setWillOutOfBounds(allow);
    window.__designer.importTemplate({
      panels: [{ width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: elements }],
    });
  }, elements, allow);
  await sleep(160);
  if (select) {
    await page.evaluate(() => window.__designer.selectAll());
    await sleep(50);
  }
  if (allow && toggleOff) {
    await page.evaluate(() => window.__designer.setWillOutOfBounds(false));
    await sleep(50);
  }
};

const boxes = () => page.evaluate(() => {
  const pageEl = document.querySelector('.hp-designer-page');
  const pr = pageEl.getBoundingClientRect();
  const scale = pr.width / parseFloat(pageEl.style.width);
  const els = [...document.querySelectorAll('.hp-designer-layer .hp-designer-el')];
  return {
    pageW: parseFloat(pageEl.style.width), pageH: parseFloat(pageEl.style.height),
    items: els.map((n) => {
      const r = n.getBoundingClientRect();
      return {
        left: (r.left - pr.left) / scale,
        top: (r.top - pr.top) / scale,
        right: (r.right - pr.left) / scale,
        bottom: (r.bottom - pr.top) / scale,
        transform: n.style.transform,
      };
    }),
    options: window.__designer.template.panels[0].printElements.map((e) => ({
      left: e.options.left, top: e.options.top, width: e.options.width, height: e.options.height, rotate: e.options.rotate ?? 0,
    })),
  };
});
const allInside = (b, tol = 0.6) => b.items.every((it) =>
  it.left >= -tol && it.top >= -tol && it.right <= b.pageW + tol && it.bottom <= b.pageH + tol);
const worstOverflow = (b) => Math.max(...b.items.map((it) => Math.max(-it.left, -it.top, it.right - b.pageW, it.bottom - b.pageH)));
const fmt = (b) => `溢出=${worstOverflow(b).toFixed(2)}pt`;

// ——— 1. 旋转元素在纸外 → 关闭允许越界 → 10 种操作全部拉回纸内 ———
const OUTSIDE = [mk(-120, -80, 100, 40, 30), mk(700, 900, 100, 40, 30), mk(-30, 300, 100, 40, 30)];
for (const [act, label] of OPS) {
  await load(OUTSIDE);
  const before = await boxes();
  await runOp(act);
  const after = await boxes();
  check(`旋转30°·纸外起手·${label}：所有元素外接框在纸内`, allInside(after), fmt(after));
  check(`旋转30°·纸外起手·${label}：旋转角保持 30°`, after.options.every((o) => o.rotate === 30),
    JSON.stringify(after.options.map((o) => o.rotate)));
  if (act === 'al') {
    // 确实发生了移动（不是整体原地没动）
    const moved = after.options.some((o, i) => Math.abs(o.left - before.options[i].left) > 1 || Math.abs(o.top - before.options[i].top) > 1);
    check('旋转30°·纸外起手·左对齐：元素确实被移动', moved, JSON.stringify(after.options));
  }
}

// ——— 2. 多种旋转角（45/90/135/-45）：对齐/分散/等距都不越界 ———
for (const angle of [45, 90, 135, -45]) {
  let bad = '';
  for (const [act, label] of OPS) {
    const els = [mk(-120, -80, 100, 40, angle), mk(700, 900, 100, 40, angle), mk(-30, 300, 100, 40, angle)];
    await load(els);
    await runOp(act);
    const after = await boxes();
    if (!allInside(after)) bad += `${label}(${fmt(after)}) `;
  }
  check(`旋转 ${angle}° × 10 种操作：所有元素外接框在纸内`, bad === '', bad);
}

// ——— 3. 元素原本在纸内但旋转后贴边 → 对齐后仍按外接框留在纸内 ———
for (const [act, label] of [['al', '左对齐'], ['at', '顶对齐'], ['ar', '右对齐'], ['ab', '底对齐'], ['dh', '水平分散'], ['sv', '垂直等距']]) {
  const els = [mk(-4, 164, 160, 60, 30), mk(295, 464, 160, 60, 30), mk(431, 664, 160, 60, 30)];
  await load(els);
  await runOp(act);
  const after = await boxes();
  check(`旋转30°·贴边起手·${label}：外接框不越界`, allInside(after), fmt(after));
}

// ——— 4. 未旋转回归：纸外元素对齐/分散/等距仍被退回纸内，右对齐行为保持 ———
for (const [act, label] of OPS) {
  const els = [mk(-120, -80), mk(700, 900), mk(-30, 300)];
  await load(els);
  await runOp(act);
  const after = await boxes();
  check(`未旋转·纸外起手·${label}：所有元素在纸内`, allInside(after), fmt(after));
  if (act === 'ar') {
    const rightOk = after.items.every((it) => Math.abs(it.right - after.pageW) <= 0.6);
    const lefts = after.items.map((it) => Math.round(it.left * 10) / 10);
    check('未旋转·纸外起手·右对齐：右边缘对齐纸张右边', rightOk && new Set(lefts).size === 1,
      `right=${after.items.map((it) => it.right.toFixed(2)).join(',')} left=${lefts.join(',')}`);
  }
}

// ——— 5. 未旋转·纸内水平等距：基准格与 10pt 间距不变（现有行为不变） ———
await load([mk(50, 100, 60, 30), mk(200, 160, 60, 30), mk(400, 220, 60, 30)]);
await runOp('sh');
{
  const after = await boxes();
  const xs = after.options.map((o) => o.left);
  check('未旋转·纸内·水平等距：首元素不动、后续紧贴 +10pt', JSON.stringify(xs) === JSON.stringify([50, 120, 190]),
    JSON.stringify(xs));
}

// ——— 6. 允许越界=true：操作结果不被强行退回（默认行为不变） ———
await load([mk(-120, 100, 100, 40, 30), mk(-40, 100, 100, 40, 30)], { toggleOff: false });
await runOp('al');
{
  const after = await boxes();
  check('允许越界=true·旋转30°·左对齐：保持越界结果（不做限制）',
    after.options.every((o) => Math.abs(o.left - (-120)) < 1) && after.items.some((it) => it.left < -5),
    JSON.stringify(after.options.map((o) => o.left)));
}

// ——— 7. 锁定元素（允许拖动=否）不被对齐移动 ———
await load([
  mk(-120, 300, 100, 40, 30),
  mk(300, 300, 100, 40, 30, { draggable: false }),
  mk(420, 300, 100, 40, 30),
]);
await runOp('al');
{
  const after = await boxes();
  check('旋转30°·锁定元素：对齐后位置保持不变',
    Math.abs(after.options[1].left - 300) < 1 && Math.abs(after.options[1].top - 300) < 1,
    JSON.stringify(after.options[1]));
  check('旋转30°·锁定元素：其余可移动元素仍在纸内',
    after.items[0].left >= -0.6 && after.items[2].left >= -0.6 && allInside({ ...after, items: [after.items[0], after.items[2]] }),
    fmt(after));
}

// ——— 8. 真实 UI 路径：勾掉「允许越界」+ 点工具栏按钮 ———
await load(OUTSIDE, { select: false, toggleOff: false });
await page.evaluate(() => window.__designer.selectAll());
await sleep(60);
await page.click('[data-act="will-out-of-bounds"]'); // 取消勾选：关闭允许越界
await sleep(80);
const checkbox = await page.$eval('[data-act="will-out-of-bounds"]', (n) => n.checked);
await page.click('[data-act="ar"]'); // 右对齐
await sleep(200);
{
  const after = await boxes();
  check('真实 UI：取消允许越界后点击「右对齐」按钮，旋转元素全部在纸内',
    checkbox === false && allInside(after), `checked=${checkbox} ${fmt(after)}`);
  const rightOk = after.items.every((it) => Math.abs(it.right - after.pageW) <= 1);
  check('真实 UI：右对齐后外接框右边缘贴齐纸右边', rightOk,
    after.items.map((it) => it.right.toFixed(2)).join(','));
}

check('无页面异常', errors.length === 0, errors.slice(0, 2).join(' | '));
await browser.close();
console.log(`\n${pass}/${pass + fail} 通过`);
if (fail) process.exitCode = 1;
