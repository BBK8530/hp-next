/**
 * 「点一下元素，位置自己变一点」回归（puppeteer）。
 * 背景：mousedown 即进入拖动，mousemove 把 1~2px 抖动带进几何并做 0.5pt 取整，
 * 于是 left=10.25 点一下就成了 10.5/11；双击连点两下更明显。
 * 断言：
 *   1) 带 1px 抖动的单击不产生位移、不进撤销栈；
 *   2) 双击不产生位移；
 *   3) 小于阈值的 2px 拖拽仍视为点击；
 *   4) 超过阈值的真实拖动正常移动，且一次撤销可还原；
 *   5) 缩放手柄仍可调整尺寸（阈值不影响缩放）。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';
const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });
const results = [];
const report = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let page;
try {
  page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 950 });
  await page.goto(URL, { waitUntil: 'networkidle0' });
  await page.waitForFunction('window.__ready === true', { timeout: 30000 });

  // 故意用非 0.5 倍数的坐标，任何取整漂移都会暴露
  const tpl = {
    panels: [{
      index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 840,
      printElements: [{
        options: { left: 10.25, top: 10.25, width: 80, height: 30, text: '点我' },
        printElementType: { type: 'text', title: '文本' },
      }],
    }],
  };
  await page.evaluate((t) => window.__designer.importTemplate(t), tpl);
  await sleep(200);

  const geom = () => page.evaluate(() => {
    const o = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0].options;
    return { left: o.left, top: o.top, width: o.width, height: o.height };
  });
  const center = () => page.evaluate(() => {
    const r = document.querySelector('.hp-designer-layer [data-key]').getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  const same = (a, b) => a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;

  const base = await geom();
  report('初始坐标保留小数（10.25）', base.left === 10.25 && base.top === 10.25, JSON.stringify(base));

  // ---- 场景 1：单击时 1px 抖动 ----
  const c1 = await center();
  await page.mouse.move(c1.x, c1.y);
  await page.mouse.down();
  await page.mouse.move(c1.x + 1, c1.y + 1);
  await page.mouse.up();
  await sleep(150);
  const afterClick = await geom();
  report('单击带 1px 抖动不移动', same(afterClick, base), JSON.stringify(afterClick));
  report('单击未被选中？(应已选中)', await page.evaluate(() => !!document.querySelector('.hp-designer-layer .is-selected')));

  // ---- 场景 2：双击不移动 ----
  await page.mouse.click(c1.x, c1.y, { clickCount: 2 });
  await sleep(200);
  const afterDbl = await geom();
  report('双击不移动', same(afterDbl, base), JSON.stringify(afterDbl));

  // ---- 场景 3：2px 拖拽视为点击 ----
  const c2 = await center();
  await page.mouse.move(c2.x, c2.y);
  await page.mouse.down();
  await page.mouse.move(c2.x + 2, c2.y + 2);
  await page.mouse.up();
  await sleep(150);
  const afterTiny = await geom();
  report('2px 拖拽不移动', same(afterTiny, base), JSON.stringify(afterTiny));

  // ---- 场景 4：真实拖动生效，且一次撤销还原 ----
  const c3 = await center();
  await page.mouse.move(c3.x, c3.y);
  await page.mouse.down();
  await page.mouse.move(c3.x + 20, c3.y + 20);
  await page.mouse.move(c3.x + 40, c3.y + 30);
  await page.mouse.up();
  await sleep(180);
  const afterDrag = await geom();
  report('拖动 40/30px 生效', afterDrag.left > base.left + 20 && afterDrag.top > base.top + 10, JSON.stringify(afterDrag));
  await page.keyboard.down('Control');
  await page.keyboard.press('z');
  await page.keyboard.up('Control');
  await sleep(180);
  const afterUndo = await geom();
  report('一次撤销还原到初始坐标', same(afterUndo, base), JSON.stringify(afterUndo));

  // ---- 场景 4b：横拖（dy=0）纵向坐标保持不变，不被取整推走 ----
  const c4 = await center();
  await page.mouse.move(c4.x, c4.y);
  await page.mouse.down();
  await page.mouse.move(c4.x + 15, c4.y);
  await page.mouse.move(c4.x + 30, c4.y);
  await page.mouse.up();
  await sleep(180);
  const afterHDrag = await geom();
  report('横拖不改纵向坐标', afterHDrag.top === base.top && afterHDrag.left > base.left, JSON.stringify(afterHDrag));
  await page.keyboard.down('Control');
  await page.keyboard.press('z');
  await page.keyboard.up('Control');
  await sleep(180);

  // ---- 场景 5：缩放手柄仍可用 ----
  const se = await page.evaluate(() => {
    const n = document.querySelector('.hp-designer-overlay [data-h="se"], .hp-designer-layer [data-h="se"]');
    if (!n) return null;
    const r = n.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  report('找到右下缩放手柄', !!se);
  if (se) {
    await page.mouse.move(se.x, se.y);
    await page.mouse.down();
    await page.mouse.move(se.x + 20, se.y + 20);
    await page.mouse.up();
    await sleep(180);
    const afterResize = await geom();
    report('缩放仍生效且左上角不动',
      afterResize.width > base.width && afterResize.height > base.height
      && afterResize.left === base.left && afterResize.top === base.top,
      JSON.stringify(afterResize));
  }

  const passed = results.filter(Boolean).length;
  console.log(`\n结果：${passed}/${results.length} 通过`);
  process.exitCode = passed === results.length ? 0 : 1;
} finally {
  await browser.close();
}
