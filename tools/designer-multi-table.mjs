/**
 * 多表格完整流程验收：两张表并存时列选中/属性/删除互不串台。
 *
 * 运行前提：`npx vite --port 5178` 已启动。
 * 覆盖点（都是多表格场景下容易出的 bug）：
 *   1. 清空画布后新增两张表，改列名后画布表头各自渲染
 *   2. 点 A 表表头 → 列属性显示 A 的列，不串到 B
 *   3. 点 B 表表头 → 列属性切到 B 的列
 *   4. 改 B 的列属性 → A 的同位置列不受影响
 *   5. 选中 A 表删一列 → B 表列数不变，撤销恢复
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = 'http://localhost:5178/designer.html';
const CHROME = findChrome();

let pass = 0;
let fail = 0;
const report = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`✗ ${name}${detail ? ' — ' + detail : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox'],
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
// 页面用 confirm/prompt（如清空画布），headless 下自动确认
page.on('dialog', async (d) => {
  if (d.type() === 'confirm') await d.accept();
  else await d.accept('');
});

await page.setViewport({ width: 1680, height: 1100 });
await page.goto(URL, { waitUntil: 'networkidle0' });
await sleep(200);

// 先清空画布（fixture 里可能自带表格，避免干扰）
await page.click('[data-act="clear"]');
await sleep(100);
const cleared = await page.evaluate(() => window.__designerTemplate.panels[0].printElements.length);
report('清空画布', cleared === 0, `剩 ${cleared} 个`);

// 拖入新增两张表格（组件库只支持拖入，没有双击入口）
const addTable = async (x, y) => {
  await page.evaluate((x, y) => {
    const item = document.querySelector('.hp-designer-palette-item[data-type="table"]');
    const dt = new DataTransfer();
    item.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    const pageEl = document.querySelector('.hp-designer-page');
    for (const type of ['dragover', 'drop']) {
      pageEl.dispatchEvent(new DragEvent(type, {
        bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y,
      }));
    }
  }, x, y);
  await sleep(120);
};
const box = await page.$eval('.hp-designer-page', (el) => el.getBoundingClientRect().toJSON());
await addTable(box.x + 120, box.y + 160);
await addTable(box.x + 120, box.y + 460);

// 改两张表的列名/绑定字段，并**用 importTemplate 强制重绘**
// （直接改 __designerTemplate 只是改 JSON 引用，画布不会重绘）
await page.evaluate(() => {
  const t = window.__designerTemplate;
  const els = t.panels[0].printElements.filter((e) => e.printElementType.type === 'table');
  els.forEach((el, i) => {
    el.options.left = 20 + i * 300;
    el.options.top = 40;
    el.options.title = i === 0 ? '表A' : '表B';
    (el.options.columns || []).forEach((c, j) => {
      c.title = `${i === 0 ? 'A' : 'B'}列${j + 1}`;
      c.field = `${i === 0 ? 'a' : 'b'}${j + 1}`;
    });
  });
  window.__designer.importTemplate(JSON.stringify(t));
});
await sleep(150);

const tablesInfo = await page.evaluate(() =>
  window.__designerTemplate.panels[0].printElements
    .filter((e) => e.printElementType.type === 'table')
    .map((e) => ({ title: e.options.title, cols: (e.options.columns || []).map((c) => c.title) })),
);
report('画布上有两张表', tablesInfo.length === 2,
  JSON.stringify(tablesInfo.map((t) => `${t.title}:${t.cols.join('/')}`)));

const thInfo = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll('.hp-designer-layer th[data-col]').forEach((th) => {
    const host = th.closest('[data-key]');
    out.push({ key: host?.dataset.key, col: th.dataset.col, title: th.textContent.trim() });
  });
  return out;
});
const aTh = thInfo.filter((t) => t.title.startsWith('A'));
const bTh = thInfo.filter((t) => t.title.startsWith('B'));
report('两张表的表头各自渲染', aTh.length >= 2 && bTh.length >= 2,
  `A=${aTh.map((t) => t.title).join(',')} B=${bTh.map((t) => t.title).join(',')}`);

// 点「列」Tab：点表头只记录列焦点、不抢 Tab（Tab 由用户自己点）
const openColumnTab = async () => {
  await page.evaluate(() => {
    [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')]
      .find((n) => n.textContent.trim() === '列')?.click();
  });
  await sleep(120);
};

// 点指定列名的表头
const clickTh = async (titlePrefix, colIndex) => {
  await page.evaluate((prefix, idx) => {
    const th = [...document.querySelectorAll('.hp-designer-layer th[data-col]')]
      .find((t) => t.textContent.trim().startsWith(prefix) && t.dataset.col === String(idx));
    th?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
  }, titlePrefix, colIndex);
  await sleep(150);
};
const colHead = () =>
  page.$eval('.hp-designer-col-props-head', (e) => e.textContent).catch(() => '(none)');

await clickTh('A', 0);
await openColumnTab();
let head = await colHead();
report('点 A 表头显示 A 的列属性', head.includes('A列1'), `head=${head}`);

await clickTh('B', 1);
await openColumnTab();
head = await colHead();
report('点 B 表头切到 B 的列属性', head.includes('B列2'), `head=${head}`);

// 在 B 的列属性里改列名 → A 的同位置列必须不变
// 列名控件是 textarea（字段 data-key="title"），不是 input
await page.evaluate(() => {
  const ta = document.querySelector('.hp-designer-col-props [data-key="title"] textarea');
  if (ta) {
    ta.value = 'B列2改';
    ta.dispatchEvent(new Event('change', { bubbles: true }));
  }
});
await sleep(150);
const titles = await page.evaluate(() => {
  const els = window.__designerTemplate.panels[0].printElements.filter(
    (e) => e.printElementType.type === 'table',
  );
  return {
    a: (els[0]?.options.columns || []).map((c) => c.title),
    b: (els[1]?.options.columns || []).map((c) => c.title),
  };
});
report('改 B 列名不影响 A 的列',
  titles.a.join() === 'A列1,A列2,A列3' && titles.b.includes('B列2改'),
  `A=${JSON.stringify(titles.a)} B=${JSON.stringify(titles.b)}`);

// 选中 A 表（点 A 的表头），再切到「基础」Tab 用列列表删一列
await clickTh('A', 0);
await page.evaluate(() => {
  document.querySelectorAll('.hp-designer-tab')[0]?.click(); // 基础 Tab
});
await sleep(120);
const before = await page.evaluate(() => {
  const els = window.__designerTemplate.panels[0].printElements.filter(
    (e) => e.printElementType.type === 'table',
  );
  return {
    a: (els[0]?.options.columns || []).length,
    b: (els[1]?.options.columns || []).length,
  };
});
// 列列表的第 2 个删除按钮（属于当前选中的 A 表）
await page.evaluate(() => {
  const dels = document.querySelectorAll('.hp-designer-col-del');
  dels[1]?.click();
});
await sleep(150);
const after = await page.evaluate(() => {
  const els = window.__designerTemplate.panels[0].printElements.filter(
    (e) => e.printElementType.type === 'table',
  );
  return {
    a: (els[0]?.options.columns || []).length,
    b: (els[1]?.options.columns || []).length,
  };
});
report('删 A 表一列后 B 表列数不变',
  after.a === before.a - 1 && after.b === before.b,
  `A ${before.a}->${after.a}, B ${before.b}->${after.b}`);

// 撤销恢复
await page.evaluate(() => window.__designer.undo());
await sleep(120);
const undone = await page.evaluate(() => {
  const els = window.__designerTemplate.panels[0].printElements.filter(
    (e) => e.printElementType.type === 'table',
  );
  return {
    a: (els[0]?.options.columns || []).length,
    b: (els[1]?.options.columns || []).length,
  };
});
report('撤销后 A 表列恢复且 B 不受影响',
  undone.a === before.a && undone.b === before.b,
  `A=${undone.a}, B=${undone.b}`);

// ---------------------------------------------------------------------------
// 表头列选中高亮：点与属性面板编辑目标必须一致，多表格不串台，取消选中清除
// ---------------------------------------------------------------------------
const activeCols = () => page.evaluate(() =>
  [...document.querySelectorAll('.hp-designer-layer th[data-col].is-column-active')].map((th) => ({
    key: th.closest('[data-key]')?.dataset.key,
    col: th.dataset.col,
    title: th.textContent.trim(),
  })));

await clickTh('A', 2);
let act = await activeCols();
report('点 A 表头高亮 A 对应列',
  act.length === 1 && act[0].title.startsWith('A列3'),
  JSON.stringify(act));

await clickTh('B', 0);
act = await activeCols();
report('点 B 表头高亮切到 B、A 不高亮（不串台）',
  act.length === 1 && act[0].title.startsWith('B列1'),
  JSON.stringify(act));

// 从属性面板列列表点选 A 列1 → 画布高亮同步到 A 表
await clickTh('A', 0);
await page.evaluate(() => document.querySelectorAll('.hp-designer-tab')[0]?.click());
await sleep(120);
await page.evaluate(() => {
  const title = [...document.querySelectorAll('.hp-designer-col-title')]
    .find((n) => n.textContent.trim().startsWith('A列1'));
  title?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});
await sleep(120);
act = await activeCols();
report('点属性面板列列表 → 画布高亮同步',
  act.length === 1 && act[0].title.startsWith('A列1'),
  JSON.stringify(act));

// 点页面空白取消选中 → 列高亮清除
await page.evaluate(() => {
  const pg = document.querySelector('.hp-designer-page');
  const r = pg.getBoundingClientRect();
  pg.dispatchEvent(new MouseEvent('mousedown', {
    bubbles: true, cancelable: true, button: 0, clientX: r.x + 2, clientY: r.y + 2,
  }));
});
await sleep(120);
act = await activeCols();
report('取消选中 → 列高亮清除', act.length === 0, JSON.stringify(act));

report('全程无运行时错误', errors.length === 0, errors.slice(0, 2).join('; ') || '无');

console.log(`\n结果：${pass}/${pass + fail} 通过`);
await browser.close();
process.exit(fail ? 1 : 0);
