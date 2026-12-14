/**
 * 设计器属性面板 Tab 稳定性回归（puppeteer）。
 * 覆盖 bug：修改属性 / 拖动 / resize 后属性面板被切回第 0 个 Tab。
 * 断言：同一选中集合内，任何文档变更都不应重置 Tab 与列选中；
 *       真正切换元素时，Tab 才重置到 0。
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
const activeTabIndex = () => page.evaluate(() => {
  const tabs = [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')];
  return tabs.findIndex((t) => t.classList.contains('is-active'));
});
const activeTabLabel = () => page.evaluate(() => {
  const t = document.querySelector('.hp-designer-props .hp-designer-tab.is-active');
  return t ? t.textContent : '(none)';
});

let page;
try {
  page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 950 });
  page.on('dialog', async (d) => { if (d.type() === 'confirm') await d.accept(); else await d.accept(''); });
  await page.goto(URL, { waitUntil: 'networkidle0' });

  // ---- 场景 1：文本元素（4 Tab），改属性 + 拖动 + resize 后 Tab 保持 ----
  await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-layer .hp-el');
    el?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 100));
  const tabCount = await page.$$eval('.hp-designer-props .hp-designer-tab', (t) => t.length);
  report('选中元素有多个 Tab', tabCount > 1, `labels=${await page.$$eval('.hp-designer-props .hp-designer-tab', (t) => t.map((x) => x.textContent).join(','))}`);

  // 切到第 2 个 Tab（样式）
  await page.$$eval('.hp-designer-props .hp-designer-tab', (tabs) => tabs[1]?.click());
  await new Promise((r) => setTimeout(r, 80));
  report('切换到第 2 个 Tab', (await activeTabIndex()) === 1, await activeTabLabel());

  // 改属性（触发 onChange -> show）
  await page.evaluate(() => {
    const input = document.querySelector('.hp-designer-tab-body input[type="text"], .hp-designer-tab-body input[type="number"]');
    if (input) { input.value = input.type === 'number' ? '12' : 'test'; input.dispatchEvent(new Event('change', { bubbles: true })); }
  });
  await new Promise((r) => setTimeout(r, 120));
  report('修改属性后 Tab 保持', (await activeTabIndex()) === 1, await activeTabLabel());

  // 拖动元素
  const pos = await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-layer .hp-el');
    const r = el?.getBoundingClientRect();
    return r ? { cx: r.left + r.width / 2, cy: r.top + r.height / 2 } : null;
  });
  if (pos) {
    await page.mouse.move(pos.cx, pos.cy);
    await page.mouse.down();
    await page.mouse.move(pos.cx + 30, pos.cy + 20, { steps: 5 });
    await page.mouse.up();
    await new Promise((r) => setTimeout(r, 150));
    report('拖动后 Tab 保持', (await activeTabIndex()) === 1, await activeTabLabel());
  }

  // resize（se 手柄）
  const handle = await page.$('.hp-designer-sel.is-primary .hp-designer-h[data-h="se"]');
  if (handle) {
    const box = await handle.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 40, box.y + 30, { steps: 5 });
      await page.mouse.up();
      await new Promise((r) => setTimeout(r, 150));
      report('resize 后 Tab 保持', (await activeTabIndex()) === 1, await activeTabLabel());
    }
  }

  // 切到第 3 个 Tab，真正切换元素后应重置到 0
  await page.$$eval('.hp-designer-props .hp-designer-tab', (tabs) => tabs[2]?.click());
  await new Promise((r) => setTimeout(r, 60));
  await page.evaluate(() => {
    const els = document.querySelectorAll('.hp-designer-layer .hp-el');
    const target = els[1] ?? els[0];
    target?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 100));
  report('切换元素后 Tab 重置到 0', (await activeTabIndex()) === 0, await activeTabLabel());

  // ---- 场景 2：表格列（点表头不自动切 Tab；用户自己点「列」Tab 才看列属性）----
  await page.evaluate(async () => {
    const res = await fetch('/fixtures/templates/two-tables.json');
    const f = await res.json();
    window.__designer.importTemplate(JSON.stringify(f.json));
  });
  await new Promise((r) => setTimeout(r, 200));

  const hasTable = await page.evaluate(() => {
    const tableEl = [...document.querySelectorAll('.hp-designer-layer .hp-el')].find((el) => el.querySelector('table'));
    if (tableEl) { tableEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); return true; }
    return false;
  });
  await new Promise((r) => setTimeout(r, 120));
  report('导入后选中表格元素', hasTable);

  if (hasTable) {
    // 点表头第一列 -> 只高亮列，Tab 不自动切走
    const tabBeforeColClick = await activeTabLabel();
    await page.evaluate(() => {
      const th = document.querySelector('.hp-designer-layer .hp-el th[data-col="0"]');
      if (th) { th.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); }
    });
    await new Promise((r) => setTimeout(r, 120));
    report('点表头不自动切 Tab', (await activeTabLabel()) === tabBeforeColClick, `${tabBeforeColClick} -> ${await activeTabLabel()}`);
    report('列已高亮（焦点已记录）', await page.evaluate(() => !!document.querySelector('.hp-designer-layer th[data-col="0"].is-column-active')));

    // 用户自己点「列」Tab -> 才显示列属性
    await page.evaluate(() => {
      const t = [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((x) => x.textContent.trim() === '列');
      t?.click();
    });
    await new Promise((r) => setTimeout(r, 120));
    report('用户点列 Tab 后显示列属性', (await activeTabLabel()) === '列' && !!(await page.$('.hp-designer-col-props')), await activeTabLabel());

    // 改列属性 -> 仍停留列属性
    await page.evaluate(() => {
      const input = document.querySelector('.hp-designer-col-props input[type="number"]');
      if (input) { input.value = '80'; input.dispatchEvent(new Event('change', { bubbles: true })); }
    });
    await new Promise((r) => setTimeout(r, 150));
    report('改列属性后仍停留列 Tab', (await activeTabLabel()) === '列', await activeTabLabel());
  }

  const passed = results.filter(Boolean).length;
  console.log(`\n结果：${passed}/${results.length} 通过`);
  if (passed !== results.length) process.exitCode = 1;
} finally {
  await browser.close();
}
