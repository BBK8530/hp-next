/**
 * 基础 Tab「列」列表显示条件回归（参照 hiprint TablePrintElement.filterOptionItems）。
 *
 * 参照条件：printElementType.editable（缺省 true）且表头单层（columns 只有一行）时才显示
 * `columns` 列列表；多层/合并表头、editable=false 都不显示（多层改由点表头在「列」Tab 编辑）。
 *
 * 运行前提：`npx vite --port 5178` 已启动。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const report = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`✗ ${name}${detail ? ' — ' + detail : ''}`); }
};

const pageOf = (els) => ({
  panels: [{
    width: 210, height: 297, paperHeader: 0, paperFooter: 840,
    printElements: els,
  }],
});
const tableEl = (columns, printElementType = {}) => ({
  options: { left: 20, top: 30, width: 180, height: 80, columns },
  printElementType: { type: 'table', title: '表格', ...printElementType },
});
const SINGLE_1D = [
  { title: '姓名', field: 'name', width: 60, checked: true },
  { title: '电话', field: 'tel', width: 60, checked: true },
  { title: '备注', field: 'memo', width: 60, checked: true },
];
const SINGLE_2D = [[
  { title: '姓名', field: 'name', width: 60, checked: true },
  { title: '电话', field: 'tel', width: 60, checked: true },
  { title: '备注', field: 'memo', width: 60, checked: true },
]];
const NESTED = [
  [
    { title: '商品信息', colspan: 2, width: 120 },
    { title: '金额', field: 'amount', width: 60, checked: true },
  ],
  [
    { title: '商品名称', field: 'name', width: 60, checked: true },
    { title: '规格型号', field: 'spec', width: 60, checked: true },
    { title: '金额', field: 'amount', width: 60, checked: true },
  ],
];

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
await page.setViewport({ width: 1600, height: 950 });
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready===true');

const load = async (tpl) => {
  await page.evaluate((t) => window.__designer.importTemplate(t), tpl);
  await sleep(320);
};
/** 真实鼠标点表格表头安全点，选中表格元素（顺带选中该表头单元格） */
const selectTable = async () => {
  const pt = await page.evaluate(() => {
    const host = document.querySelector('.hp-designer-layer .hp-el[data-key]');
    const th = host?.querySelector('thead th');
    if (!th) return null;
    const r = th.getBoundingClientRect();
    // 避开左上角 21pt 拖动区与右缘 10px 列宽手柄
    return { x: Math.round(r.left + Math.min(r.width * 0.55, 60)), y: Math.round(r.top + r.height / 2) };
  });
  if (!pt) return false;
  await page.mouse.click(pt.x, pt.y);
  await sleep(260);
  return true;
};
const panel = () => page.evaluate(() => {
  const props = document.querySelector('.hp-designer-props');
  if (!props) return null;
  const tabs = [...props.querySelectorAll('.hp-designer-tab')].map((t) => t.textContent.trim());
  const activeTab = props.querySelector('.hp-designer-tab.is-active')?.textContent?.trim() ?? '';
  return {
    tabs,
    activeTab,
    hasCols: !!props.querySelector('.hp-designer-cols'),
    items: props.querySelectorAll('.hp-designer-col-item').length,
    hasColumnsKey: !!props.querySelector('[data-key="columns"]'),
    selected: window.__designer.getSelected?.()?.length ?? -1,
  };
});
const openBaseTab = async () => {
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((t) => t.textContent.trim() === '基础');
    tab?.click();
  });
  await sleep(160);
};

// 1. 单层二维 columns + editable 缺省
await load(pageOf([tableEl(SINGLE_2D)]));
await selectTable();
await openBaseTab();
let s = await panel();
report('单层表头（二维单行，editable 缺省）：基础 Tab 显示列列表', s.hasCols && s.items === 3 && s.hasColumnsKey, JSON.stringify(s));

// 2. 单层一维 columns（新增表格的默认结构）
await load(pageOf([tableEl(SINGLE_1D)]));
await selectTable();
await openBaseTab();
s = await panel();
report('单层表头（一维 columns，编辑态新增表格写法）：基础 Tab 显示列列表', s.hasCols && s.items === 3 && s.hasColumnsKey, JSON.stringify(s));

// 3. 多层表头：不显示列列表
await load(pageOf([tableEl(NESTED)]));
await selectTable();
await openBaseTab();
s = await panel();
report('多层/合并表头：基础 Tab 不显示列列表', !s.hasCols && !s.hasColumnsKey, JSON.stringify(s));

// 4. 多层表头仍可点表头进「列」Tab 编辑列属性
const colTab = await page.evaluate(() => {
  const tab = [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((t) => t.textContent.trim() === '列');
  tab?.click();
  return !!tab;
});
await sleep(200);
s = await panel();
const colProps = await page.evaluate(() => document.querySelector('.hp-designer-col-props-head')?.textContent?.trim() ?? '');
report('多层表头：仍有「列」Tab 且能编辑列属性', colTab && s.activeTab === '列' && colProps.includes('列属性'), `${colProps}`);

// 5. editable=false：单层也不显示
await load(pageOf([tableEl(SINGLE_2D, { editable: false })]));
await selectTable();
await openBaseTab();
s = await panel();
report('printElementType.editable=false：基础 Tab 不显示列列表', !s.hasCols && !s.hasColumnsKey, JSON.stringify(s));

// 6. editable=true 显式：显示
await load(pageOf([tableEl(SINGLE_2D, { editable: true })]));
await selectTable();
await openBaseTab();
s = await panel();
report('printElementType.editable=true：基础 Tab 显示列列表', s.hasCols && s.items === 3, JSON.stringify(s));

// 7. 非表格元素不受影响
await load(pageOf([{
  options: { left: 20, top: 30, width: 80, height: 20, title: '文本' },
  printElementType: { type: 'text', title: '文本' },
}]));
await selectTable().catch(() => {});
// 文本没有 thead，改用元素中心点选
{
  const pt = await page.evaluate(() => {
    const host = document.querySelector('.hp-designer-layer .hp-el[data-key]');
    const r = host?.getBoundingClientRect();
    return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
  });
  if (pt) { await page.mouse.click(pt.x, pt.y); await sleep(220); }
}
await openBaseTab();
s = await panel();
report('文本元素：基础 Tab 无列列表字段', !!s && s.selected >= 1 && !s.hasCols && !s.hasColumnsKey, JSON.stringify(s));

// 8. 动态：单层表头插入一行（变多层）→ 列列表实时隐藏；删除行回单层 → 重新出现
await load(pageOf([tableEl(SINGLE_2D)]));
await selectTable();
await openBaseTab();
s = await panel();
report('动态：初始单层显示列列表', s.hasCols && s.items === 3, JSON.stringify(s));
const thPt = () => page.evaluate(() => {
  const th = document.querySelector('.hp-designer-layer .hp-el[data-key] thead th');
  if (!th) return null;
  const r = th.getBoundingClientRect();
  return { x: Math.round(r.left + Math.min(r.width * 0.55, 60)), y: Math.round(r.top + r.height / 2) };
});
const rightClickThThen = async (label) => {
  const pt = await thPt();
  if (!pt) return;
  await page.mouse.click(pt.x, pt.y, { button: 'right' });
  await sleep(200);
  await page.evaluate((l) => {
    const m = document.querySelector('.hp-designer-ctxmenu');
    const n = [...m.querySelectorAll('button, .has-sub')].find((b) => b.textContent.trim() === l);
    n?.click();
  }, label);
  await sleep(340);
};
await rightClickThThen('在上方插入行');
await selectTable();
await openBaseTab();
s = await panel();
report('动态：插入表头行变多层后，列列表实时隐藏', !s.hasCols && !s.hasColumnsKey, JSON.stringify(s));
await rightClickThThen('删除行');
await selectTable();
await openBaseTab();
s = await panel();
report('动态：删回单层后，列列表重新出现', s.hasCols && s.hasColumnsKey && s.items === 3, JSON.stringify(s));

report('无页面异常', errors.length === 0, errors.slice(0, 2).join('；'));

console.log(`\n${pass}/${pass + fail} 通过`);
await browser.close();
process.exit(fail ? 1 : 0);
