/**
 * 键盘焦点回归：选中元素 → 点工具栏 checkbox → 点画布 → 方向键微调应仍生效。
 *
 * 根因：工具栏 checkbox 点击后焦点留在 input 上，画布 mousedown 的 preventDefault
 * 阻止了失焦；window keydown 又把所有 INPUT 当成「正在输入」跳过方向键微调。
 * 修复：非文字输入控件不再算 typing，且画布按下时主动释放外部控件焦点。
 *
 * 运行：npm run dev 后 node tools/designer-keyboard-focus.mjs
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
      panels: [{
        width: 210, height: 297,
        printElements: [
          { options: { left: 100, top: 100, width: 120, height: 30, title: 'MOVE' }, printElementType: { type: 'text' } },
        ],
      }],
    });
  });
  await wait(400);

  const pos = () => page.evaluate(() => {
    const o = window.__designerTemplate.panels[0].printElements[0].options;
    return { left: Number(o.left), top: Number(o.top) };
  });
  const elCenter = () => page.evaluate(() => {
    const r = document.querySelector('.hp-designer-layer .hp-el').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });

  // 1. 选中元素
  let c = await elCenter();
  await page.mouse.click(c.x, c.y);
  await wait();
  check('元素已选中', (await page.evaluate(() => window.__designer.getSelected().length)) === 1);

  // 2. 点工具栏 checkbox（焦点会落到 input 上）
  const cb = await page.$eval('[data-act="grid"]', (n) => {
    const r = n.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(cb.x, cb.y);
  await wait();
  const focusedTag = await page.evaluate(() => document.activeElement?.tagName + ':' + document.activeElement?.getAttribute('type'));
  check('点击 checkbox 后焦点在 checkbox 上（复现前置条件）', focusedTag === 'INPUT:checkbox', focusedTag);

  // 3. 点画布中的元素（不取消选中，且画布 mousedown 会 preventDefault）
  c = await elCenter();
  await page.mouse.click(c.x, c.y);
  await wait();
  const afterClick = await page.evaluate(() => document.activeElement?.tagName);
  check('点击画布后焦点已从 checkbox 释放', afterClick !== 'INPUT', String(afterClick));

  // 4. 方向键微调：应移动选中元素
  const before = await pos();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await wait();
  const after = await pos();
  check('方向键右/下移动选中元素',
    after.left > before.left && after.top > before.top,
    `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);

  // 5. 不点画布、焦点仍在 checkbox 上时方向键也能微调
  await page.mouse.click(cb.x, cb.y);
  await wait();
  const before2 = await pos();
  await page.keyboard.press('ArrowLeft');
  await wait();
  const after2 = await pos();
  check('焦点停在 checkbox 上时方向键也能移动',
    after2.left < before2.left,
    `before=${JSON.stringify(before2)} after=${JSON.stringify(after2)}`);

  // 6. 失去焦点到 checkbox 后，Shift+方向键快捷键也正常（10 倍步长）
  const before3 = await pos();
  await page.keyboard.down('Shift');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.up('Shift');
  await wait();
  const after3 = await pos();
  check('Shift+方向键大步长微调生效', after3.left - before3.left > 5,
    `delta=${(after3.left - before3.left).toFixed(2)}`);

  check('无页面异常', errs.length === 0, errs.join(' | '));
} finally {
  await browser.close();
}

for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  — ${r.extra ?? ''}`);
const bad = out.filter((r) => !r.ok).length;
console.log(`\n${out.length - bad}/${out.length} 通过`);
process.exit(bad ? 1 : 0);
