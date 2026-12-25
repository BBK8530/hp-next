/**
 * 旋转旧模板兼容验收：画布、选中框、属性面板与打印/PDF 共用同一规则（core 的 elementRotateOf）。
 *
 * 规则：
 *   - 普通元素 rotate 有效时优先（显式 0 也能覆盖旧 transform）；只有 rotate 缺失/无效时用旧 transform 补上；
 *   - 横线/竖线只认 rotate，旧 transform 不参与；
 *   - 表格两边都不认；
 *   - 印章只认 rotate，旧 rotation 不参与；
 *   - 面板「样式 → 旋转」显示算出来的角度，编辑后写回 rotate，之后以 rotate 为准。
 *
 * 运行前提：dev 已在 5178。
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

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 950 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const angleOf = (m) => {
  if (!m || m === 'none') return 0;
  const hit = /matrix\(([^)]+)\)/.exec(m);
  if (!hit) return NaN;
  const [a, b] = hit[1].split(',').map(Number);
  return Math.round((Math.atan2(b, a) * 180) / Math.PI * 10) / 10;
};

const load = async (type, options) => {
  await page.evaluate(({ type, options }) => window.__designer.importTemplate({
    panels: [{ width: 210, height: 297, printElements: [{ printElementType: { type }, options }] }],
  }), { type, options });
  await sleep(300);
  await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-el');
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2,
    }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await sleep(240);
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((n) => n.textContent.trim() === '样式');
    tab?.click();
  });
  await sleep(140);
};

const state = () => page.evaluate(() => {
  const el = document.querySelector('.hp-designer-el');
  const sel = document.querySelector('.hp-designer-sel.is-primary');
  const inner = el?.querySelector('div');
  const inp = document.querySelector('.hp-designer-props [data-key="rotate"] input');
  return {
    elTransform: el ? getComputedStyle(el).transform : null,
    selTransform: sel ? getComputedStyle(sel).transform : null,
    innerTransform: inner ? getComputedStyle(inner).transform : null,
    panelValue: inp ? inp.value : null,
    options: { ...window.__designerTemplate.panels[0].printElements[0].options },
  };
});

const base = { left: 60, top: 80, width: 160, height: 100, title: 'T' };

// 1) 普通元素旧模板：只有 transform=25
await load('rect', { ...base, transform: 25 });
{
  const s = await state();
  check('旧模板 rect transform=25：画布倾斜 25°', angleOf(s.elTransform) === 25, `el=${s.elTransform}`);
  check('旧模板 rect transform=25：选中框同角度 25°', angleOf(s.selTransform) === 25, `sel=${s.selTransform}`);
  check('旧模板 rect transform=25：面板旋转显示 25', s.panelValue === '25', `panel=${s.panelValue}`);

  // 面板把旋转改为 0：写 rotate=0，覆盖旧 transform，画布立即回正
  await page.evaluate(() => {
    const input = document.querySelector('.hp-designer-props [data-key="rotate"] input');
    input.value = '0';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(280);
  const after = await state();
  check('面板改旋转为 0：写回 rotate=0 并回正', after.options.rotate === 0 && angleOf(after.elTransform) === 0,
    `rotate=${after.options.rotate} el=${after.elTransform}`);
  check('面板改旋转为 0：选中框同步回正', angleOf(after.selTransform) === 0, `sel=${after.selTransform}`);
}

// 2) 普通元素 rotate 优先于旧 transform
await load('rect', { ...base, rotate: 30, transform: 15 });
{
  const s = await state();
  check('rect rotate=30 + transform=15：以 rotate 为准', angleOf(s.elTransform) === 30 && s.panelValue === '30',
    `el=${s.elTransform} panel=${s.panelValue}`);
}

// 3) 横线/竖线只认 rotate，旧 transform 不参与
await load('hline', { left: 60, top: 80, width: 160, height: 4, title: '线', transform: 45 });
{
  const s = await state();
  check('hline transform=45：画布不转（只认 rotate）', angleOf(s.elTransform) === 0, `el=${s.elTransform}`);
  check('hline transform=45：面板旋转显示 0', s.panelValue === '0', `panel=${s.panelValue}`);
}

// 4) 表格两边都不认（且无旋转控件）
await load('table', {
  left: 40, top: 80, width: 240, height: 80,
  columns: [{ title: '列1', field: 'c1', width: 120 }],
  transform: 30, rotate: 15,
});
{
  const s = await state();
  check('table 残留 rotate/transform：画布不转', angleOf(s.elTransform) === 0, `el=${s.elTransform}`);
  check('table 无样式旋转控件', s.panelValue === null, `panel=${s.panelValue}`);
}

// 5) 印章只认 rotate，旧 rotation 不参与
await load('seal', { ...base, width: 100, height: 100, text: '章', rotation: 25 });
{
  const s = await state();
  check('seal rotation=25：画布不转（只认 rotate）', angleOf(s.elTransform) === 0 && angleOf(s.innerTransform) === 0,
    `el=${s.elTransform} inner=${s.innerTransform}`);
  check('seal rotation=25：面板旋转显示 0', s.panelValue === '0', `panel=${s.panelValue}`);
}
await load('seal', { ...base, width: 100, height: 100, text: '章', rotate: 30 });
{
  const s = await state();
  check('seal rotate=30：外壳倾斜 30°、章面内层不叠加', angleOf(s.elTransform) === 30 && angleOf(s.innerTransform) === 0,
    `el=${s.elTransform} inner=${s.innerTransform}`);
}

// 6) 旋转手柄起点按算出来的角度算：旧模板 rect transform=25 拖动旋转手柄，从 25° 起算而不是从 0°
await load('rect', { ...base, transform: 25 });
{
  const handle = await page.evaluate(() => {
    const h = document.querySelector('.hp-designer-sel.is-primary [data-h="nw"], .hp-designer-sel.is-primary [data-h="ne"], .hp-designer-sel.is-primary [data-h="n"]')
      || document.querySelector('.hp-designer-sel.is-primary [data-h="r"]');
    const r = h.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  // 向下轻拖一小段，角度变化应为相对 25° 的小幅增量，而非从 0 跳到 90 左右
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x + 12, handle.y, { steps: 4 });
  await sleep(60);
  const live = await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-el');
    const r = /matrix\(([^)]+)\)/.exec(getComputedStyle(el).transform);
    if (!r) return 0;
    const [a, b] = r[1].split(',').map(Number);
    return Math.round(Math.atan2(b, a) * 180 / Math.PI);
  });
  await page.mouse.up();
  await sleep(120);
  check('旧模板 rect transform=25：拖旋转手柄从 25° 起算（不跳回 0°）',
    Math.abs(live - 25) <= 15, `live=${live}°`);
}

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
if (failed) process.exitCode = 1;
