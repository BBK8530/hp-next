/**
 * 跨页撤销/重做自动切页回归。
 *
 * 历史仍是全局单栈；撤销/重做后画布自动切到命令实际作用的页面（方案 B）：
 *  - 在页1操作 → 切到页2 → 撤销：自动回到页1并还原；
 *  - 当前页本身在受影响范围内（如清空全部）不切页；
 *  - 撤销新增页 / 重做删除页：目标页已不存在不跳，由 render 纠正到有效页；
 *  - 模板级开关不切页；整份替换落回第一页。
 *
 * 运行：npm run dev 后 node tools/designer-undo-page.mjs
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';
const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const out = [];
const check = (name, ok, extra) => out.push({ name, ok, extra });
const wait = (ms = 180) => new Promise((r) => setTimeout(r, ms));

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1200 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message)));
  await page.goto(URL, { waitUntil: 'networkidle0' });
  for (let i = 0; i < 20; i++) {
    if (await page.evaluate(() => !!window.__designer && !!window.__designerTemplate)) break;
    await wait(300);
  }

  await page.evaluate(() => {
    window.__designer.importTemplate({
      panels: [
        {
          width: 210, height: 297,
          printElements: [
            { options: { left: 100, top: 100, width: 120, height: 30, title: 'A' }, printElementType: { type: 'text' } },
          ],
        },
        {
          width: 210, height: 297,
          printElements: [
            { options: { left: 200, top: 200, width: 120, height: 30, title: 'B' }, printElementType: { type: 'text' } },
          ],
        },
      ],
    });
  });
  await wait(500);

  // 页面状态：当前页（0 基）、总页数、当前页元素几何
  const state = () => page.evaluate(() => {
    const summary = document.querySelector('.hp-designer-pages-summary')?.textContent ?? '';
    const m = summary.match(/第\s*(\d+)\s*\/\s*(\d+)\s*页/);
    const cur = m ? Number(m[1]) - 1 : -1;
    const total = m ? Number(m[2]) : -1;
    const els = window.__designer.template.panels.map((p) =>
      (p.printElements ?? []).map((e) => ({
        title: e.options.title,
        left: Number(e.options.left),
        top: Number(e.options.top),
      })));
    const domCount = document.querySelectorAll('.hp-designer-layer .hp-el').length;
    return { cur, total, els, domCount };
  });
  const clickEl = async (title) => {
    const c = await page.evaluate((t) => {
      const el = [...document.querySelectorAll('.hp-designer-layer .hp-el')]
        .find((n) => (n.textContent || '').includes(t));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, title);
    if (!c) throw new Error('找不到元素 ' + title);
    await page.mouse.click(c.x, c.y);
    await wait();
  };
  const undo = () => page.evaluate(() => window.__designer.undo());
  const redo = () => page.evaluate(() => window.__designer.redo());

  // ---- 1. 页1改元素 → 切页2 → 撤销/重做自动回页1 ----
  await clickEl('A');
  await page.keyboard.press('ArrowRight');
  await wait();
  let s = await state();
  check('页1元素已移动', s.cur === 0 && s.els[0][0].left === 101.5, JSON.stringify(s.els[0][0]));

  await page.evaluate(() => window.__designer.setPanel(1));
  await wait();
  check('已切到页2', (await state()).cur === 1);

  await undo();
  await wait();
  s = await state();
  check('在页2撤销页1的操作：自动切回页1', s.cur === 0, `cur=${s.cur}`);
  check('撤销后页1元素位置还原', s.els[0][0].left === 100, JSON.stringify(s.els[0][0]));

  await page.evaluate(() => window.__designer.setPanel(1));
  await wait();
  await redo();
  await wait();
  s = await state();
  check('在页2重做页1的操作：自动切回页1', s.cur === 0, `cur=${s.cur}`);
  check('重做后页1元素位置恢复', s.els[0][0].left === 101.5, JSON.stringify(s.els[0][0]));

  // ---- 2. 页2改元素 → 切页1 → 撤销自动回页2 ----
  await page.evaluate(() => window.__designer.setPanel(1));
  await wait();
  await clickEl('B');
  await page.keyboard.press('ArrowDown');
  await wait();
  s = await state();
  check('页2元素已移动', s.cur === 1 && s.els[1][0].top === 201.5, JSON.stringify(s.els[1][0]));
  await page.evaluate(() => window.__designer.setPanel(0));
  await wait();
  await undo();
  await wait();
  s = await state();
  check('在页1撤销页2的操作：自动切到页2', s.cur === 1, `cur=${s.cur}`);
  check('撤销后页2元素位置还原', s.els[1][0].top === 200, JSON.stringify(s.els[1][0]));

  // ---- 3. 清空全部：多页命令，当前页在范围内 → 不切页 ----
  await page.evaluate(() => window.__designer.clear());
  await wait();
  s = await state();
  check('清空全部：当前页元素为空', s.domCount === 0 && s.els[0].length === 0 && s.els[1].length === 0);
  await undo();
  await wait();
  s = await state();
  check('撤销清空全部：留在当前页（页2）', s.cur === 1, `cur=${s.cur}`);
  check('撤销清空全部：两页元素都恢复', s.els[0].length === 1 && s.els[1].length === 1,
    `p0=${s.els[0].length} p1=${s.els[1].length}`);
  check('当前页 DOM 同步恢复', s.domCount === 1, `dom=${s.domCount}`);

  // ---- 4. 清空指定页（非当前页）→ 撤销跳到被清空页 ----
  await page.evaluate(() => { window.__designer.setPanel(0); window.__designer.clearPanel(1); });
  await wait();
  await undo();
  await wait();
  s = await state();
  check('撤销清空页2：自动跳到页2', s.cur === 1, `cur=${s.cur}`);
  check('页2元素已恢复', s.els[1].length === 1);

  // ---- 5. 新增页撤销/重做 ----
  await page.evaluate(() => window.__designer.setPanel(0));
  await wait();
  await page.evaluate(() => window.__designer.addPanel());
  await wait();
  s = await state();
  check('新增页后当前为第2页（共3页）', s.cur === 1 && s.total === 3, `cur=${s.cur} total=${s.total}`);
  await undo();
  await wait();
  s = await state();
  check('撤销新增页：页数回 2、索引纠正到有效页', s.total === 2 && s.cur === 0, `cur=${s.cur} total=${s.total}`);
  await redo();
  await wait();
  s = await state();
  check('重做新增页：自动跳到被加回的页', s.cur === 1 && s.total === 3, `cur=${s.cur} total=${s.total}`);

  // ---- 6. 删除页撤销/重做 ----
  await page.evaluate(() => window.__designer.setPanel(0));
  await page.evaluate(() => window.__designer.removePanel(2));
  await wait();
  await undo();
  await wait();
  s = await state();
  check('撤销删除页：自动跳到恢复的页', s.cur === 2 && s.total === 3, `cur=${s.cur} total=${s.total}`);
  await redo();
  await wait();
  s = await state();
  check('重做删除页：目标页已不存在，落入有效页', s.cur >= 0 && s.cur < s.total && s.total === 2,
    `cur=${s.cur} total=${s.total}`);

  // ---- 7. 模板级开关不切页 ----
  await page.evaluate(() => window.__designer.setPanel(0));
  await wait();
  await page.evaluate(() => window.__designer.setWillOutOfBounds(true));
  await page.evaluate(() => window.__designer.setPanel(1));
  await wait();
  await undo();
  await wait();
  s = await state();
  check('撤销模板级开关不切页', s.cur === 1, `cur=${s.cur}`);
  check('越界开关已还原', (await page.evaluate(() => window.__designer.willOutOfBounds)) === false);

  // ---- 8. 导入模板撤销：整份替换后落回旧模板第一页 ----
  await page.evaluate(() => {
    window.__designer.importTemplate({
      panels: [
        { width: 210, height: 297, printElements: [] },
        { width: 210, height: 297, printElements: [] },
        { width: 210, height: 297, printElements: [] },
      ],
    });
  });
  await wait(400);
  await page.evaluate(() => window.__designer.setPanel(2));
  await wait();
  await undo();
  await wait();
  s = await state();
  check('撤销导入模板：落回旧模板第一页', s.cur === 0 && s.total === 2 && s.els[0].length === 1,
    `cur=${s.cur} total=${s.total} p0=${s.els[0].length}`);

  check('无页面异常', errs.length === 0, errs.join(' | '));
} finally {
  await browser.close();
}

for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  — ${r.extra ?? ''}`);
const bad = out.filter((r) => !r.ok).length;
console.log(`\n${out.length - bad}/${out.length} 通过`);
process.exit(bad ? 1 : 0);
