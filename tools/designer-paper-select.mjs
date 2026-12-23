/**
 * 工具栏「纸张预设」下拉与模板实际尺寸的一致性验收。
 *
 * 背景：下拉只有 6 个固定预设，且此前只有「用户改 → 写文档」单向，
 * 加载设计器 / 加载模板 / 旋转 / 切页后都不回读，显示值与纸张实际不符。
 *
 * 覆盖：
 *  1. 初始加载（fixture 自带尺寸）
 *  2. 导入自定义尺寸模板
 *  3. 导入横向模板
 *  4. 旋转纸张
 *  5. 多面板切页
 *  6. 手动选预设（下拉 → 文档）
 *  7. 选中「当前尺寸」显示项不改文档
 *
 * 运行：node tools/designer-paper-select.mjs  （需先 npm run dev）
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.HP_BASE ?? 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });

const tpl = (panels) => ({ panels });

const browser = await puppeteer.launch({
  executablePath: findChrome(),
  headless: 'new',
  args: ['--no-sandbox'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 950 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message)));

  await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => !!window.__designer && !!window.__designerTemplate, { timeout: 15000 });

  /** 当前面板尺寸 + 下拉状态；panelIndex 由调用方显式给（designer 未暴露当前页） */
  const state = (panelIndex = 0) =>
    page.evaluate((i) => {
      const panel = window.__designerTemplate.panels[i];
      const sel = document.querySelector('[data-act="paper"]');
      const cur = sel?.querySelector('option[data-current]');
      return {
        panelIndex: i,
        w: panel?.width,
        h: panel?.height,
        rotate: panel?.rotate,
        value: sel?.value,
        text: sel?.selectedOptions?.[0]?.textContent ?? '',
        curHidden: cur ? cur.hidden : null,
        curText: cur?.textContent ?? '',
        options: sel ? [...sel.options].map((o) => o.value) : [],
      };
    }, panelIndex);

  const load = async (panels) => {
    await page.evaluate((t) => window.__designer.importTemplate(t), tpl(panels));
    await new Promise((r) => setTimeout(r, 150));
    return state();
  };

  // ---- 1. 初始加载：下拉必须等于 fixture 自带尺寸 ----
  const init = await state();
  const initOk = init.value !== undefined && (
    (init.value === 'A4' && Math.abs(init.w - 210) < 0.5 && Math.abs(init.h - 297) < 0.5) ||
    (init.value === '__current__' && /自定义/.test(init.curText))
  );
  check('初始加载：下拉与面板尺寸一致', initOk, `${init.w}×${init.h} -> value=${init.value} text=${init.text}`);

  // 旧实现固定选第一项 A3：fixture 不是 A3 时必须暴露出来
  check('初始加载：不再固定显示第一项 A3', !(init.value === 'A3' && Math.abs(init.h - 297) < 0.5),
    `value=${init.value} panel=${init.w}×${init.h}`);

  // ---- 2. 自定义尺寸 ----
  const custom = await load([{ width: 100, height: 150, printElements: [] }]);
  check('导入自定义 100×150：显示自定义项', custom.value === '__current__' && custom.curHidden === false
    && /100×150/.test(custom.curText), `value=${custom.value} cur=${custom.curText}`);
  check('导入自定义：不强行改成某个预设', custom.w === 100 && custom.h === 150, `${custom.w}×${custom.h}`);

  // ---- 3. 横向 ----
  const land = await load([{ width: 297, height: 210, printElements: [] }]);
  check('导入 A4 横向 297×210：显示「A4（横向）」', land.value === '__current__' && /A4（横向）/.test(land.curText),
    `value=${land.value} cur=${land.curText}`);

  // ---- 4. 正向 + 旋转 → 横向 ----
  await load([{ width: 210, height: 297, printElements: [] }]);
  const upright = await state();
  check('导入 A4 正向：选中 A4', upright.value === 'A4' && upright.curHidden === true,
    `value=${upright.value} curHidden=${upright.curHidden}`);

  await page.click('[data-act="rotate-paper"]');
  await new Promise((r) => setTimeout(r, 150));
  const rotated = await state();
  check('旋转后尺寸变 297×210', Math.abs(rotated.w - 297) < 0.5 && Math.abs(rotated.h - 210) < 0.5,
    `${rotated.w}×${rotated.h}`);
  check('旋转后下拉显示「A4（横向）」', rotated.value === '__current__' && /A4（横向）/.test(rotated.curText),
    `value=${rotated.value} cur=${rotated.curText}`);

  // 撤销旋转后应回到 A4
  await page.evaluate(() => window.__designer.undo?.());
  await new Promise((r) => setTimeout(r, 120));
  const unrot = await state();
  check('撤销旋转后回到 A4', unrot.value === 'A4', `value=${unrot.value} w=${unrot.w}`);

  // ---- 4b. 横向状态下改选预设：保留 rotate，保持横向 ----
  await load([{ width: 210, height: 297, printElements: [] }]);
  await page.click('[data-act="rotate-paper"]');
  await new Promise((r) => setTimeout(r, 150));
  const landBase = await state();
  check('旋转后 panel.rotate=true', landBase.rotate === true, `rotate=${landBase.rotate}`);

  await page.select('[data-act="paper"]', 'A5');
  await new Promise((r) => setTimeout(r, 180));
  const landA5 = await state();
  check('横向选 A5：尺寸 210×148（不是 148×210）',
    Math.abs(landA5.w - 210) < 0.5 && Math.abs(landA5.h - 148) < 0.5, `${landA5.w}×${landA5.h}`);
  check('横向选 A5：rotate 仍为 true', landA5.rotate === true, `rotate=${landA5.rotate}`);
  check('横向选 A5：下拉显示「A5（横向）」',
    landA5.value === '__current__' && /A5（横向）/.test(landA5.curText), `value=${landA5.value} cur=${landA5.curText}`);

  await page.select('[data-act="paper"]', 'A4');
  await new Promise((r) => setTimeout(r, 180));
  const landA4 = await state();
  check('横向选 A4：尺寸 297×210（仍横向）',
    Math.abs(landA4.w - 297) < 0.5 && Math.abs(landA4.h - 210) < 0.5, `${landA4.w}×${landA4.h}`);
  check('横向选 A4：下拉显示「A4（横向）」', landA4.value === '__current__' && /A4（横向）/.test(landA4.curText),
    `value=${landA4.value} cur=${landA4.curText}`);

  // 再旋转回纵向，选预设应恢复纵向
  await page.click('[data-act="rotate-paper"]');
  await new Promise((r) => setTimeout(r, 180));
  const portBack = await state();
  check('再旋转回纵向：210×297 且选中 A4',
    Math.abs(portBack.w - 210) < 0.5 && Math.abs(portBack.h - 297) < 0.5 && portBack.value === 'A4',
    `${portBack.w}×${portBack.h} value=${portBack.value} rotate=${portBack.rotate}`);

  await page.select('[data-act="paper"]', 'A5');
  await new Promise((r) => setTimeout(r, 180));
  const portA5 = await state();
  check('纵向选 A5：尺寸 148×210', Math.abs(portA5.w - 148) < 0.5 && Math.abs(portA5.h - 210) < 0.5,
    `${portA5.w}×${portA5.h} rotate=${portA5.rotate}`);

  // ---- 5. 多面板切页 ----
  const multi = await load([
    { width: 210, height: 297, printElements: [] },
    { width: 148, height: 210, printElements: [] },
  ]);
  const idx0 = multi.panelIndex;
  check('多面板第 1 页（A4）', multi.value === 'A4', `page=${idx0} value=${multi.value}`);

  await page.evaluate(() => window.__designer.setPanel(1));
  await new Promise((r) => setTimeout(r, 150));
  const p2 = await state(1);
  check('切到第 2 页（A5）', p2.value === 'A5' && Math.abs(p2.w - 148) < 0.5,
    `page=${p2.panelIndex} value=${p2.value} ${p2.w}×${p2.h}`);

  // 第 2 页改纸张：只影响当前页，不能误改第 1 页（biz-waybill 双面板场景）
  // 两页都设成非预设尺寸，误改第 1 页才能被看出来
  await load([
    { width: 100, height: 150, printElements: [] },
    { width: 100, height: 150, printElements: [] },
  ]);
  await page.evaluate(() => window.__designer.setPanel(1));
  await new Promise((r) => setTimeout(r, 150));
  await page.select('[data-act="paper"]', 'A4');
  await new Promise((r) => setTimeout(r, 180));
  const p2A4 = await state(1);
  const p1After = await state(0);
  check('第 2 页选 A4：第 2 页变 210×297', Math.abs(p2A4.w - 210) < 0.5 && Math.abs(p2A4.h - 297) < 0.5,
    `${p2A4.w}×${p2A4.h}`);
  check('第 2 页选 A4：第 1 页保持 100×150 不受影响', Math.abs(p1After.w - 100) < 0.5 && Math.abs(p1After.h - 150) < 0.5,
    `${p1After.w}×${p1After.h}`);

  await page.click('[data-act="rotate-paper"]');
  await new Promise((r) => setTimeout(r, 180));
  const p2Rot = await state(1);
  const p1Rot = await state(0);
  check('第 2 页旋转：第 2 页变 297×210', Math.abs(p2Rot.w - 297) < 0.5 && Math.abs(p2Rot.h - 210) < 0.5,
    `${p2Rot.w}×${p2Rot.h}`);
  check('第 2 页旋转：第 1 页保持 100×150 不受影响', Math.abs(p1Rot.w - 100) < 0.5 && Math.abs(p1Rot.h - 150) < 0.5,
    `${p1Rot.w}×${p1Rot.h}`);

  await page.evaluate(() => window.__designer.setPanel(0));
  await new Promise((r) => setTimeout(r, 150));
  const back = await state();
  check('切回第 1 页恢复 100×150 自定义项', back.value === '__current__' && /100×150/.test(back.curText),
    `value=${back.value} cur=${back.curText}`);

  // ---- 6. 手动选预设：下拉 → 文档 ----
  await page.select('[data-act="paper"]', 'A3');
  await new Promise((r) => setTimeout(r, 180));
  const a3 = await state();
  check('选 A3 后面板变 297×420', Math.abs(a3.w - 297) < 0.5 && Math.abs(a3.h - 420) < 0.5, `${a3.w}×${a3.h}`);
  check('选 A3 后下拉仍为 A3', a3.value === 'A3', `value=${a3.value}`);

  // ---- 7. 当前尺寸显示项不可反向改文档 ----
  await load([{ width: 100, height: 150, printElements: [] }]);
  const beforeFake = await state();
  await page.evaluate(() => {
    const sel = document.querySelector('[data-act="paper"]');
    sel.value = '__current__';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 150));
  const afterFake = await state();
  check('选中显示项不改纸张尺寸', afterFake.w === beforeFake.w && afterFake.h === beforeFake.h,
    `${beforeFake.w}×${beforeFake.h} -> ${afterFake.w}×${afterFake.h}`);
  check('选中显示项后仍显示自定义', afterFake.value === '__current__' && /自定义/.test(afterFake.curText),
    `value=${afterFake.value} cur=${afterFake.curText}`);

  check('无页面异常', errs.length === 0, errs.join(' | '));

  await page.screenshot({ path: '.tmp/paper-select.png' });
} finally {
  await browser.close();
}

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  — ${r.detail}`);
const bad = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - bad}/${results.length} 通过`);
process.exit(bad ? 1 : 0);
