/**
 * 工具栏动作按钮禁用态验收（手动用例 A-08）。
 *
 * 阈值与 canvas 守卫一致：对齐 2 个、分散 3 个、等距 2 个，且只数可拖动元素。
 * 断言禁用态 + 视觉（opacity / cursor），避免「按钮亮着但点了没反应」。
 * 多选修饰键按实现用 Ctrl / ⌘（Shift 留给拖动方向约束）。
 *
 * 运行：npm run dev 后 node tools/designer-toolbar-state.mjs
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';
const ALIGN = ['al', 'ac', 'ar', 'at', 'av', 'ab'];

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const out = [];
const check = (name, ok, extra) => out.push({ name, ok, extra });

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1400 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message)));
  await page.goto(URL, { waitUntil: 'networkidle0' });
  for (let i = 0; i < 20; i++) {
    if (await page.evaluate(() => !!window.__designer && !!window.__designerTemplate)) break;
    await new Promise((r) => setTimeout(r, 300));
  }

  const states = () => page.evaluate((align) => {
    const dis = (act) => document.querySelector(`[data-act="${act}"]`)?.disabled;
    const css = (act) => {
      const el = document.querySelector(`[data-act="${act}"]`);
      const s = el ? getComputedStyle(el) : null;
      return s ? { opacity: s.opacity, cursor: s.cursor } : null;
    };
    return {
      align: align.map((a) => dis(a)),
      dh: dis('dh'), dv: dis('dv'), sh: dis('sh'), sv: dis('sv'),
      undo: dis('undo'), redo: dis('redo'),
      alignCss: css('al'),
    };
  }, ALIGN);

  const center = (title) => page.evaluate((t) => {
    const el = [...document.querySelectorAll('.hp-designer-el')].find((n) => (n.textContent || '').includes(t));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, title);

  const click = async (title, additive = false) => {
    const c = await center(title);
    if (additive) await page.keyboard.down('Control');
    await page.mouse.click(c.x, c.y);
    if (additive) await page.keyboard.up('Control');
    await new Promise((r) => setTimeout(r, 200));
  };

  const deselect = async () => {
    const spot = await page.evaluate(() => {
      const r = document.querySelector('.hp-designer-page').getBoundingClientRect();
      return { x: r.right - 30, y: r.bottom - 30 };
    });
    await page.mouse.click(spot.x, spot.y);
    await new Promise((r) => setTimeout(r, 200));
  };

  // ---- 0. 未改动：撤销 / 重做禁用 ----
  let s = await states();
  check('初始（未改动）：撤销禁用', s.undo === true, `undo=${s.undo}`);
  check('初始（未改动）：重做禁用', s.redo === true, `redo=${s.redo}`);

  await page.evaluate(() => {
    window.__designer.importTemplate({
      panels: [{
        width: 210, height: 297,
        printElements: [
          { options: { left: 100, top: 100, width: 120, height: 30, title: 'T1' }, printElementType: { type: 'text' } },
          { options: { left: 100, top: 200, width: 120, height: 30, title: 'T2' }, printElementType: { type: 'text' } },
          { options: { left: 100, top: 300, width: 120, height: 30, title: 'T3' }, printElementType: { type: 'text' } },
          { options: { left: 100, top: 500, width: 120, height: 30, title: 'LOCK', draggable: false }, printElementType: { type: 'text' } },
        ],
      }],
    });
  });
  await new Promise((r) => setTimeout(r, 500));

  s = await states();
  check('导入模板后可撤销（导入本身进栈）', s.undo === false, `undo=${s.undo}`);

  // ---- 1. 未选中：动作组全禁用 ----
  check('未选中：对齐组 6 个禁用', s.align.every(Boolean), JSON.stringify(s.align));
  check('未选中：分散 / 等距禁用', s.dh && s.dv && s.sh && s.sv, `dh=${s.dh} dv=${s.dv} sh=${s.sh} sv=${s.sv}`);
  check('禁用态有视觉反馈（opacity < 1、cursor 非 pointer）',
    parseFloat(s.alignCss.opacity) < 1 && s.alignCss.cursor !== 'pointer', JSON.stringify(s.alignCss));

  // ---- 2. 选中 1 个：对齐仍禁用 ----
  await click('T1');
  s = await states();
  check('选中 1 个：对齐组仍禁用', s.align.every(Boolean), JSON.stringify(s.align));
  check('选中 1 个：分散 / 等距仍禁用', s.dh && s.dv && s.sh && s.sv, `dh=${s.dh} sh=${s.sh}`);

  // ---- 3. 选中 2 个：对齐 + 等距可用，分散仍禁用 ----
  await click('T2', true);
  s = await states();
  check('选中 2 个：对齐组可用', s.align.every((v) => v === false), JSON.stringify(s.align));
  check('选中 2 个：等距可用（阈值 2）', !s.sh && !s.sv, `sh=${s.sh} sv=${s.sv}`);
  check('选中 2 个：分散仍禁用（阈值 3）', s.dh && s.dv, `dh=${s.dh} dv=${s.dv}`);

  // ---- 4. 选中 3 个：分散可用 ----
  await click('T3', true);
  s = await states();
  check('选中 3 个：分散可用', !s.dh && !s.dv, `dh=${s.dh} dv=${s.dv}`);

  // ---- 5. 点空白取消选中：回到全禁用 ----
  await deselect();
  s = await states();
  check('取消选中：动作组回到全禁用', s.align.every(Boolean) && s.dh && s.sv, JSON.stringify(s.align));

  // ---- 6. 锁定的元素不计数：1 普通 + 1 锁定 = 仍禁用 ----
  await click('T1');
  await click('LOCK', true);
  s = await states();
  const selCount = await page.evaluate(() => window.__designer.getSelected().length);
  check('1 普通 + 1 锁定：对齐仍禁用（只数可拖动）', s.align.every(Boolean), `选中数=${selCount}`);

  // ---- 7. 有改动后撤销可用；撤销后重做可用；撤到底撤销又禁用 ----
  await click('T1');
  await page.keyboard.press('ArrowRight');
  await new Promise((r) => setTimeout(r, 200));
  s = await states();
  check('有改动：撤销可用、重做禁用', s.undo === false && s.redo === true, `undo=${s.undo} redo=${s.redo}`);

  await page.evaluate(() => window.__designer.undo());
  await new Promise((r) => setTimeout(r, 200));
  s = await states();
  check('撤销后：重做可用', s.redo === false, `redo=${s.redo}`);

  await page.evaluate(() => { while (window.__designer.canUndo()) window.__designer.undo(); });
  await new Promise((r) => setTimeout(r, 250));
  s = await states();
  check('撤到底：撤销回到禁用', s.undo === true, `undo=${s.undo}`);

  check('无页面异常', errs.length === 0, errs.join(' | '));
} finally {
  await browser.close();
}

for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  — ${r.extra ?? ''}`);
const bad = out.filter((r) => !r.ok).length;
console.log(`\n${out.length - bad}/${out.length} 通过`);
process.exit(bad ? 1 : 0);
