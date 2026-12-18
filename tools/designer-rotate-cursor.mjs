/**
 * 旋转后手柄 cursor 与形状匹配回归（按 45° 扇区吸附原生 resize cursor）。
 *
 * 回归的 bug：选中框/手柄跟着元素 transform:rotate 旋转，但 cursor 来自静态 CSS，
 * 旋转后 e 手柄转到下方仍显示 ew-resize（方向与元素当前朝向不匹配）。
 * 修复：按 世界方向角 = 手柄局部方向 + 旋转角 就近吸附 4 个原生 resize cursor；
 * 旋转拖动/面板输入过程中选中框与手柄 cursor 实时同步。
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
const near = (a, b, tol = 1.2) => Math.abs(a - b) <= tol;

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1400 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message ?? e)));
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const load = async (rotate) => {
  await page.evaluate((rotate) => {
    window.__designer.setWillOutOfBounds(true);
    window.__designer.importTemplate({
      panels: [{
        width: 210, height: 297, paperHeader: 0, paperFooter: 780,
        printElements: [{
          options: { left: 230, top: 260, width: 160, height: 60, rotate, title: '旋转元素' },
          printElementType: { type: 'text', title: '文本' },
        }],
      }],
    });
  }, rotate);
  await sleep(240);
  const c = await page.evaluate(() => {
    const n = document.querySelector('.hp-designer-layer .hp-designer-el');
    const r = n.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(c.x, c.y);
  await sleep(180);
};

const cursorState = () => page.evaluate(() => {
  const frame = document.querySelector('.hp-designer-sel.is-primary');
  const cursors = {};
  for (const h of frame?.querySelectorAll('[data-h]') ?? []) {
    cursors[h.dataset.h] = getComputedStyle(h).cursor;
  }
  return { transform: frame?.style.transform ?? '', cursors };
});

const BASE_CURSORS = {
  nw: 'nwse-resize', n: 'ns-resize', ne: 'nesw-resize', e: 'ew-resize',
  se: 'nwse-resize', s: 'ns-resize', sw: 'nesw-resize', w: 'ew-resize', r: 'grab',
};
const MAPS = {
  0: BASE_CURSORS,
  45: { nw: 'ns-resize', n: 'nesw-resize', ne: 'ew-resize', e: 'nwse-resize', se: 'ns-resize', s: 'nesw-resize', sw: 'ew-resize', w: 'nwse-resize', r: 'grab' },
  90: { nw: 'nesw-resize', n: 'ew-resize', ne: 'nwse-resize', e: 'ns-resize', se: 'nesw-resize', s: 'ew-resize', sw: 'nwse-resize', w: 'ns-resize', r: 'grab' },
  180: BASE_CURSORS,
  30: { nw: 'ns-resize', n: 'nesw-resize', ne: 'ew-resize', e: 'nwse-resize', se: 'ns-resize', s: 'nesw-resize', sw: 'ew-resize', w: 'nwse-resize', r: 'grab' },
  '-90': { nw: 'nesw-resize', n: 'ew-resize', ne: 'nwse-resize', e: 'ns-resize', se: 'nesw-resize', s: 'ew-resize', sw: 'nwse-resize', w: 'ns-resize', r: 'grab' },
};
const sameMap = (a, b) => Object.keys(b).every((k) => a[k] === b[k]);

for (const [key, expected] of Object.entries(MAPS)) {
  const rotate = Number(key);
  await load(rotate);
  const s = await cursorState();
  check(`旋转 ${rotate}°：9 个手柄 cursor 方向正确`, sameMap(s.cursors, expected),
    JSON.stringify(s.cursors));
  if (rotate !== 0) {
    check(`旋转 ${rotate}°：选中框 transform 同步`, s.transform.includes(`rotate(${rotate}deg)`)
      || s.transform.startsWith('rotate('), s.transform);
  }
}

// ——— 真实拖旋转手柄：拖动中选中框与 cursor 实时同步 ———
await load(0);
const geo = await page.evaluate(() => {
  const h = document.querySelector('.hp-designer-sel.is-primary [data-h="r"]').getBoundingClientRect();
  const el = document.querySelector('.hp-designer-layer .hp-designer-el').getBoundingClientRect();
  return {
    hx: h.left + h.width / 2, hy: h.top + h.height / 2,
    cx: el.left + el.width / 2, cy: el.top + el.height / 2,
  };
});
const radius = Math.hypot(geo.hx - geo.cx, geo.hy - geo.cy);
await page.mouse.move(geo.hx, geo.hy);
await page.mouse.down();
await page.mouse.move(geo.cx + radius, geo.cy, { steps: 12 });
await sleep(120);
const mid = await page.evaluate(() => {
  const frame = document.querySelector('.hp-designer-sel.is-primary');
  const node = document.querySelector('.hp-designer-layer .hp-designer-el');
  const cursors = {};
  for (const h of frame.querySelectorAll('[data-h]')) cursors[h.dataset.h] = getComputedStyle(h).cursor;
  return {
    frameTf: frame.style.transform,
    nodeTf: node.style.transform,
    modelRotate: window.__designer.template.panels[0].printElements[0].options.rotate ?? 0,
    cursors,
  };
});
const midDeg = parseFloat((mid.frameTf.match(/rotate\(([-\d.]+)deg\)/) ?? [])[1] ?? 'NaN');
check('旋转拖动中：选中框实时跟随旋转（不再等松手）',
  near(midDeg, 90) && mid.frameTf === mid.nodeTf,
  `frame=${mid.frameTf} node=${mid.nodeTf} model=${mid.modelRotate}`);
check('旋转拖动中：模型尚未写入（预览阶段不落盘）', mid.modelRotate === 0, `modelRotate=${mid.modelRotate}`);
check('旋转拖动中：e 手柄 cursor 实时切换为 ns-resize', mid.cursors.e === 'ns-resize', `e=${mid.cursors.e}`);
check('旋转拖动中：n 手柄 cursor 切换为 ew-resize', mid.cursors.n === 'ew-resize', `n=${mid.cursors.n}`);
check('旋转拖动中：旋转手柄 r 仍为 grab', mid.cursors.r === 'grab', `r=${mid.cursors.r}`);
await page.mouse.up();
await sleep(240);
const done = await page.evaluate(() => {
  const frame = document.querySelector('.hp-designer-sel.is-primary');
  const cursors = {};
  for (const h of frame.querySelectorAll('[data-h]')) cursors[h.dataset.h] = getComputedStyle(h).cursor;
  return {
    rotate: window.__designer.template.panels[0].printElements[0].options.rotate,
    transform: frame.style.transform,
    cursors,
  };
});
check('松手落盘：rotate≈90° 且选中框/手柄 cursor 保持匹配',
  near(done.rotate, 90) && done.cursors.e === 'ns-resize' && done.cursors.n === 'ew-resize'
  && done.transform.includes(`rotate(${done.rotate}deg)`),
  `rotate=${done.rotate} e=${done.cursors.e} tf=${done.transform}`);

// ——— 属性面板输入角度：输入过程实时同步选中框与 cursor，change 后落盘 ———
await load(0);
await page.evaluate(() => {
  [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')]
    .find((t) => t.textContent.trim() === '样式')?.click();
});
await sleep(160);
const livePanel = await page.evaluate(() => {
  const input = document.querySelector('.hp-designer-props [data-key="rotate"] input');
  input.value = '90';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return !!input;
});
await sleep(160);
const panelMid = await page.evaluate(() => {
  const frame = document.querySelector('.hp-designer-sel.is-primary');
  const cursors = {};
  for (const h of frame.querySelectorAll('[data-h]')) cursors[h.dataset.h] = getComputedStyle(h).cursor;
  return {
    frameTf: frame.style.transform,
    modelRotate: window.__designer.template.panels[0].printElements[0].options.rotate ?? 0,
    cursors,
  };
});
check('面板输入中：选中框实时跟随 rotate(90deg) 且未落盘',
  livePanel && panelMid.frameTf === 'rotate(90deg)' && panelMid.modelRotate === 0,
  `frame=${panelMid.frameTf} model=${panelMid.modelRotate}`);
check('面板输入中：e→ns-resize、n→ew-resize 实时切换',
  panelMid.cursors.e === 'ns-resize' && panelMid.cursors.n === 'ew-resize',
  `e=${panelMid.cursors.e} n=${panelMid.cursors.n}`);
await page.evaluate(() => {
  const input = document.querySelector('.hp-designer-props [data-key="rotate"] input');
  input.dispatchEvent(new Event('change', { bubbles: true }));
});
await sleep(220);
const panelEnd = await page.evaluate(() => {
  const frame = document.querySelector('.hp-designer-sel.is-primary');
  const cursors = {};
  for (const h of frame.querySelectorAll('[data-h]')) cursors[h.dataset.h] = getComputedStyle(h).cursor;
  return {
    rotate: window.__designer.template.panels[0].printElements[0].options.rotate,
    transform: frame.style.transform,
    cursors,
  };
});
check('面板提交：rotate=90° 落盘且手柄 cursor 保持一致',
  panelEnd.rotate === 90 && panelEnd.transform === 'rotate(90deg)'
  && panelEnd.cursors.e === 'ns-resize' && panelEnd.cursors.n === 'ew-resize',
  `rotate=${panelEnd.rotate} tf=${panelEnd.transform} e=${panelEnd.cursors.e}`);

// ——— 再转回 0°：cursor 恢复初始方向 ———
await page.evaluate(() => {
  const input = document.querySelector('.hp-designer-props [data-key="rotate"] input');
  input.value = '0';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
});
await sleep(220);
const back = await cursorState();
check('转回 0°：cursor 恢复未旋转方向', sameMap(back.cursors, BASE_CURSORS), JSON.stringify(back.cursors));

check('无页面异常', errors.length === 0, errors.slice(0, 2).join(' | '));
await browser.close();
console.log(`\n${pass}/${pass + fail} 通过`);
if (fail) process.exitCode = 1;
