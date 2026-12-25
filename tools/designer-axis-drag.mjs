/**
 * 拖动方向（element.options.axis）完整流程验收。
 *
 * axis 只作用于设计器拖动，不进渲染，面板矩阵判定不了，只能真实拖一次：
 *   'h' → top 严格不变、left 跟随
 *   'v' → left 严格不变、top 跟随
 *   未设 → 两轴都跟随，且 Shift 临时横向、Shift+Alt 临时竖向
 *
 * 用法：npm run dev 后 node tools/designer-axis-drag.mjs
 *      DESIGNER_URL=http://localhost:5178/designer.html 可覆盖地址。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const out = [];
const check = (name, ok, extra) => { out.push({ name, ok, extra }); };

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 950 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message)));
  await page.goto(URL, { waitUntil: 'networkidle0' });

  for (let i = 0; i < 20; i++) {
    if (await page.evaluate(() => !!window.__designer && !!window.__designerTemplate)) break;
    await new Promise((r) => setTimeout(r, 300));
  }

  await page.evaluate(() => {
    window.__designer.importTemplate({
      panels: [{
        width: 210, height: 297, paperHeader: 40, paperFooter: 780,
        printElements: [
          { options: { left: 100, top: 100, width: 120, height: 30, axis: 'h', title: 'AXIS-H' }, printElementType: { type: 'text' } },
          { options: { left: 300, top: 100, width: 120, height: 30, axis: 'v', title: 'AXIS-V' }, printElementType: { type: 'text' } },
          { options: { left: 420, top: 320, width: 120, height: 30, title: 'AXIS-NONE' }, printElementType: { type: 'text' } },
          { options: { left: 100, top: 520, width: 120, height: 30, title: 'MOD-SHIFT' }, printElementType: { type: 'text' } },
          { options: { left: 320, top: 520, width: 120, height: 30, title: 'MOD-SHIFTALT' }, printElementType: { type: 'text' } },
        ],
      }],
    });
  });
  await new Promise((r) => setTimeout(r, 600));

  const boxOf = (title) => page.evaluate((t) => {
    const el = [...document.querySelectorAll('.hp-el, [data-key]')].find((n) => (n.textContent || '').includes(t));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, title);

  const optsOf = (title) => page.evaluate((t) => {
    const el = window.__designerTemplate.panels[0].printElements.find((e) => (e.options.title || '') === t);
    return el ? { left: el.options.left, top: el.options.top } : null;
  }, title);

  const titles = ['AXIS-H', 'AXIS-V', 'AXIS-NONE', 'MOD-SHIFT', 'MOD-SHIFTALT'];
  const before = {};
  for (const t of titles) before[t] = await optsOf(t);

  const drag = async (title, dx, dy, mods = []) => {
    const b = await boxOf(title);
    if (!b) throw new Error('找不到元素 ' + title);
    for (const m of mods) await page.keyboard.down(m);
    await page.mouse.move(b.x, b.y);
    await page.mouse.down();
    await page.mouse.move(b.x + dx, b.y + dy, { steps: 12 });
    await page.mouse.up();
    for (const m of mods) await page.keyboard.up(m);
    await new Promise((r) => setTimeout(r, 250));
    return optsOf(title);
  };

  const h = await drag('AXIS-H', 60, 60);
  check('axis=h 纵向锁定', h.top === before['AXIS-H'].top, `top ${before['AXIS-H'].top} -> ${h.top}`);
  check('axis=h 横向可动', h.left > before['AXIS-H'].left + 20, `left ${before['AXIS-H'].left} -> ${h.left}`);

  const v = await drag('AXIS-V', 60, 60);
  check('axis=v 横向锁定', v.left === before['AXIS-V'].left, `left ${before['AXIS-V'].left} -> ${v.left}`);
  check('axis=v 纵向可动', v.top > before['AXIS-V'].top + 20, `top ${before['AXIS-V'].top} -> ${v.top}`);

  const n = await drag('AXIS-NONE', 60, 60);
  check('未设 axis 两轴都动',
    n.left > before['AXIS-NONE'].left + 20 && n.top > before['AXIS-NONE'].top + 20,
    `${JSON.stringify(before['AXIS-NONE'])} -> ${JSON.stringify(n)}`);

  const sh = await drag('MOD-SHIFT', 60, 60, ['Shift']);
  check('Shift 临时横拖：纵向不动', sh.top === before['MOD-SHIFT'].top, `top ${before['MOD-SHIFT'].top} -> ${sh.top}`);
  check('Shift 临时横拖：横向可动', sh.left > before['MOD-SHIFT'].left + 20, `left ${before['MOD-SHIFT'].left} -> ${sh.left}`);

  const sa = await drag('MOD-SHIFTALT', 60, 60, ['Shift', 'Alt']);
  check('Shift+Alt 临时竖拖：横向不动', sa.left === before['MOD-SHIFTALT'].left, `left ${before['MOD-SHIFTALT'].left} -> ${sa.left}`);
  check('Shift+Alt 临时竖拖：纵向可动', sa.top > before['MOD-SHIFTALT'].top + 20, `top ${before['MOD-SHIFTALT'].top} -> ${sa.top}`);

  check('无页面异常', errs.length === 0, errs.join(' | '));
} finally {
  await browser.close();
}

for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  — ${r.extra ?? ''}`);
const bad = out.filter((r) => !r.ok).length;
console.log(`\n${out.length - bad}/${out.length} 通过`);
process.exit(bad ? 1 : 0);
