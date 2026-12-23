/**
 * 逐元素 draggable + 模板级 willOutOfBounds 完整流程验收（puppeteer）。
 *
 * 按原始版 bundle 规则：
 *  - element.options.draggable === false → 元素禁止拖动（仍可选中/改属性）
 *  - template.willOutOfBounds 默认 true → 允许越界；false → 拖动结果限制到纸边
 *
 * 用 rect 验证：它的「高级」Tab 带「允许拖动」开关，能覆盖开关写回路径。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const CHROME = findChrome();
const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const results = [];
const report = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};
const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms));

/**
 * 「允许拖动」在多数元素上位于「基础」Tab，文本元素把它放在「高级」Tab。
 * 这里逐个 Tab 查找，找到即返回该 Tab 内的字段行。
 */
const findFieldRow = async (page, label) => {
  const tabCount = await page.$$eval('.hp-designer-tabs .hp-designer-tab', (els) => els.length);
  for (let i = 0; i < Math.max(tabCount, 1); i++) {
    if (tabCount > 1) {
      await page.evaluate((idx) => document.querySelectorAll('.hp-designer-tabs .hp-designer-tab')[idx]?.click(), i);
      await wait(80);
    }
    const hit = await page.$$eval(
      '.hp-designer-props .hp-designer-field',
      (rows, want) => rows.some((row) => row.querySelector('label')?.textContent === want),
      label,
    );
    if (hit) return true;
  }
  return false;
};

const clickFieldSwitch = async (page, label) => {
  const tabCount = await page.$$eval('.hp-designer-tabs .hp-designer-tab', (els) => els.length);
  for (let i = 0; i < Math.max(tabCount, 1); i++) {
    if (tabCount > 1) {
      await page.evaluate((idx) => document.querySelectorAll('.hp-designer-tabs .hp-designer-tab')[idx]?.click(), i);
      await wait(80);
    }
    const done = await page.$$eval(
      '.hp-designer-props .hp-designer-field',
      (rows, want) => {
        const row = rows.find((r) => r.querySelector('label')?.textContent === want);
        if (!row) return false;
        row.querySelector('input[type=checkbox]')?.click();
        return true;
      },
      label,
    );
    if (done) return true;
  }
  return false;
};

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 950 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/i.test(m.text())) errors.push(m.text()); });
  await page.goto(URL, { waitUntil: 'networkidle0' });

  const pos = (i = 0) => page.evaluate((idx) => {
    const e = window.__designerTemplate.panels[0].printElements[idx];
    return { left: Number(e.options.left), top: Number(e.options.top) };
  }, i);

  // 用直接设置 options + 触发画布重绘的方式准备一个锁定元素（等价于 UI 勾选「允许拖动=否」）
  await page.evaluate(() => {
    const tpl = window.__designerTemplate;
    const el = tpl.panels[0].printElements[0];
    el.options.left = 100;
    el.options.top = 100;
    el.options.draggable = false;
    el.printElementType.type = 'rect';
    window.__designer.importTemplate(JSON.parse(JSON.stringify(tpl)));
  });
  await wait();
  const locked = await pos(0);
  report('锁定元素初始坐标正确', locked.left === 100 && locked.top === 100, JSON.stringify(locked));

  // 属性面板出现「允许拖动」开关且默认反映为未勾选
  const elKey = await page.$eval('.hp-designer-layer .hp-el', (n) => n.getAttribute('data-key'));
  await page.mouse.click(...await page.$eval(`.hp-designer-layer [data-key="${elKey}"]`, (n) => {
    const r = n.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }));
  await wait();
  const switchRow = await findFieldRow(page, '允许拖动');
  report('属性面板有「允许拖动」开关', switchRow);
  const switchChecked = await page.$$eval('.hp-designer-props .hp-designer-field', (rows) => {
    const row = rows.find((r) => r.querySelector('label')?.textContent === '允许拖动');
    return row?.querySelector('input[type=checkbox]')?.checked;
  });
  report('draggable=false 时开关未勾选', switchChecked === false, String(switchChecked));

  // 真实鼠标拖拽：锁定元素按下后不应产生 drag，坐标不变
  let box = await page.$eval(`.hp-designer-layer [data-key="${elKey}"]`, (n) => {
    const r = n.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 40, { steps: 6 });
  await page.mouse.up();
  await wait();
  const afterLockedDrag = await pos(0);
  report('draggable=false 拖动不移动元素',
    afterLockedDrag.left === locked.left && afterLockedDrag.top === locked.top,
    JSON.stringify(afterLockedDrag));

  // 键盘微调也应跳过锁定元素
  await page.keyboard.press('ArrowRight');
  await wait();
  const afterLockedNudge = await pos(0);
  report('draggable=false 方向键微调不移动', afterLockedNudge.left === locked.left, JSON.stringify(afterLockedNudge));

  // 解锁：切换属性面板开关为 true
  await clickFieldSwitch(page, '允许拖动');
  await wait();
  const unlocked = await page.evaluate(() => window.__designerTemplate.panels[0].printElements[0].options.draggable);
  report('开关写回 options.draggable=true', unlocked === true, String(unlocked));

  // 默认 willOutOfBounds=true：拖到纸张外应成功（left 变负）
  const pageRect = await page.$eval('.hp-designer-page', (n) => {
    const r = n.getBoundingClientRect();
    return { left: r.left, top: r.top };
  });
  box = await page.$eval(`.hp-designer-layer [data-key="${elKey}"]`, (n) => {
    const r = n.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  // 拖到页面左上角之外（缩放 1 时 pt 与 px 比例固定，足够越过边界）
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.mouse.move(pageRect.left - 30, pageRect.top - 30, { steps: 8 });
  await page.mouse.up();
  await wait();
  const outside = await pos(0);
  report('默认允许越界：拖出纸张后 left/top 为负',
    outside.left < 0 || outside.top < 0, JSON.stringify(outside));

  // 关闭 willOutOfBounds：再尝试越界拖动应限制到纸边（当前已越界，保持原位）
  await page.evaluate(() => window.__designer.setWillOutOfBounds(false));
  await wait();
  const beforeReject = await pos(0);
  report('工具栏/API 关闭越界开关', (await page.evaluate(() => window.__designer.willOutOfBounds)) === false);
  const oobCheckbox = await page.$eval('[data-act="will-out-of-bounds"]', (n) => n.checked);
  report('工具栏复选框同步为未勾选', oobCheckbox === false, String(oobCheckbox));

  box = await page.$eval(`.hp-designer-layer [data-key="${elKey}"]`, (n) => {
    const r = n.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.mouse.move(pageRect.left - 80, pageRect.top - 80, { steps: 8 });
  await page.mouse.up();
  await wait();
  const afterReject = await pos(0);
  report('禁止越界：越界拖动停在纸边不越界',
    afterReject.left === beforeReject.left && afterReject.top === beforeReject.top,
    `${JSON.stringify(beforeReject)} -> ${JSON.stringify(afterReject)}`);

  // 撤销开关切换应恢复 true，复选框同步
  await page.evaluate(() => window.__designer.undo());
  await wait();
  report('撤销恢复 willOutOfBounds=true',
    (await page.evaluate(() => window.__designer.willOutOfBounds)) === true
    && (await page.$eval('[data-act="will-out-of-bounds"]', (n) => n.checked)) === true);

  report('全程无运行时错误', errors.length === 0, errors.join(' | '));
} catch (e) {
  console.error(e);
  results.push(false);
} finally {
  await browser.close();
}

const ok = results.filter(Boolean).length;
console.log(`\n结果：${ok}/${results.length} 通过`);
process.exit(ok === results.length ? 0 : 1);
