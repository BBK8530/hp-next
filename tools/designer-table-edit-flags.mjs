/**
 * 表格 printElementType 上 13 个编辑开关的浏览器验收。
 *
 * 全部开关不写时行为与原来一致；单独写成 false 时，对应操作要被关掉。
 * 运行前提：dev 服务在 5178 端口。
 * 运行：node tools/designer-table-edit-flags.mjs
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

const COLS = [
  { title: '姓名', field: 'name', width: 60, checked: true },
  { title: '电话', field: 'tel', width: 60, checked: true },
  { title: '备注', field: 'memo', width: 60, checked: false },
];
const templateOf = (flags = {}) => ({
  panels: [{
    width: 210, height: 297, paperHeader: 0, paperFooter: 840,
    printElements: [{
      options: { left: 20, top: 30, width: 180, height: 80, columns: COLS },
      printElementType: { type: 'table', title: '表格', ...flags },
    }],
  }],
});

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready===true');

const load = async (flags) => {
  await page.evaluate((t) => window.__designer.importTemplate(t), templateOf(flags));
  await sleep(260);
};
const firstTh = () => page.evaluate(() => {
  const th = document.querySelector('.hp-designer-layer .hp-el[data-key] thead th');
  if (!th) return null;
  const r = th.getBoundingClientRect();
  return { x: Math.round(r.left + Math.min(r.width * 0.55, 60)), y: Math.round(r.top + r.height / 2) };
});
const selectCell = async () => {
  const pt = await firstTh();
  if (!pt) return false;
  await page.mouse.click(pt.x, pt.y);
  await sleep(180);
  return true;
};
const openMenu = async () => {
  await page.keyboard.press('Escape');
  await sleep(80);
  const pt = await firstTh();
  await page.mouse.click(pt.x, pt.y, { button: 'right' });
  await sleep(220);
  return page.evaluate(() => {
    const m = document.querySelector('.hp-designer-ctxmenu');
    if (!m || getComputedStyle(m).display === 'none') return [];
    return [...m.children]
      .filter((n) => n.className.includes('hp-designer-ctx-item'))
      .map((n) => n.classList.contains('has-sub')
        ? [...n.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('').trim()
        : n.textContent.trim());
  });
};
const grips = () => page.$$eval('.hp-designer-layer [data-col-grip]', (ns) => ns.length);
const colListInfo = () => page.evaluate(() => {
  const props = document.querySelector('.hp-designer-props');
  const tab = [...(props?.querySelectorAll('.hp-designer-tab') ?? [])].find((t) => t.textContent.trim() === '基础');
  tab?.click();
  const wrap = props?.querySelector('.hp-designer-cols');
  if (!wrap) return { hasWrap: false };
  return {
    hasWrap: true,
    cbs: [...wrap.querySelectorAll('.hp-designer-col-item input[type="checkbox"]')].map((c) => c.disabled),
    draggable: [...wrap.querySelectorAll('.hp-designer-col-item')].map((li) => li.draggable),
    dels: wrap.querySelectorAll('.hp-designer-col-del').length,
    add: !!wrap.querySelector('.hp-designer-col-add'),
  };
});
const firstCol = () => page.evaluate(() => {
  const o = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0].options;
  const c = o.columns;
  const row = Array.isArray(c[0]) ? c[0] : c;
  return row[0];
});
const editHeader = async (text) => {
  const pt = await firstTh();
  await page.mouse.click(pt.x, pt.y, { button: 'left' });
  await sleep(120);
  await page.mouse.click(pt.x, pt.y, { clickCount: 2 });
  await sleep(160);
  const hasEditor = await page.evaluate(() => !!document.querySelector('.hp-designer-header-editor'));
  if (!hasEditor) return { hasEditor: false, col: await firstCol() };
  await page.evaluate((v) => {
    const ed = document.querySelector('.hp-designer-header-editor');
    ed.value = v;
    ed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }, text);
  await sleep(240);
  return { hasEditor: true, col: await firstCol() };
};

// 默认全开：确认菜单、手柄、列列表都在
await load({});
await selectCell();
const baseMenu = await openMenu();
const baseFlags = ['在上方插入行', '在下方插入行', '向左方插入列', '向右方插入列', '删除行', '删除列', '对齐', '合并单元格', '解开单元格'];
report('默认全开：表头右键菜单 9 项齐全', baseFlags.every((x) => baseMenu.includes(x)), baseMenu.join('|'));
report('默认全开：列宽手柄存在', (await grips()) > 0);
const baseList = await colListInfo();
report('默认全开：列列表可勾选、可排序、可增删', baseList.hasWrap && baseList.cbs.every((x) => !x) && baseList.draggable.every((x) => x) && baseList.dels === 3 && baseList.add);
const baseEdit = await editHeader('姓名#new_field');
report('默认全开：双击表头可用 标题#字段 同时改绑定字段', baseEdit.hasEditor && baseEdit.col.title === '姓名' && baseEdit.col.field === 'new_field', JSON.stringify(baseEdit.col));

// 1. editable=false：整表编辑全关
await load({ editable: false });
await selectCell();
report('editable=false：不生成列宽手柄', (await grips()) === 0);
report('editable=false：表头右键不弹菜单', (await openMenu()).length === 0);
report('editable=false：双击表头不进编辑', !(await editHeader('改名')).hasEditor);
report('editable=false：基础 Tab 不显示列列表', !(await colListInfo()).hasWrap);

// 2. columnResizable=false：只剩列宽手柄没了，菜单仍在
await load({ columnResizable: false });
await selectCell();
report('columnResizable=false：不生成列宽手柄', (await grips()) === 0);
report('columnResizable=false：表头菜单仍可用', (await openMenu()).length === baseFlags.length);

// 3. columnTitleEditable=false
await load({ columnTitleEditable: false });
await selectCell();
report('columnTitleEditable=false：双击表头不进编辑', !(await editHeader('改名')).hasEditor);

// 4. isEnableContextMenu=false
await load({ isEnableContextMenu: false });
await selectCell();
report('isEnableContextMenu=false：右键表头不弹菜单', (await openMenu()).length === 0);

// 5~10. 菜单逐项开关
for (const [flag, hidden] of [
  ['isEnableInsertRow', ['在上方插入行', '在下方插入行']],
  ['isEnableInsertColumn', ['向左方插入列', '向右方插入列']],
  ['isEnableDeleteRow', ['删除行']],
  ['isEnableDeleteColumn', ['删除列']],
  ['columnAlignEditable', ['对齐']],
  ['isEnableMergeCell', ['合并单元格', '解开单元格']],
]) {
  await load({ [flag]: false });
  await selectCell();
  const items = await openMenu();
  report(`${flag}=false：菜单不含 ${hidden.join('、')}`, hidden.every((x) => !items.includes(x)) && items.length === baseFlags.length - hidden.length, items.join('|'));
}

// 11~12. 属性面板列列表开关
await load({ columnDisplayEditable: false });
await selectCell();
let list = await colListInfo();
report('columnDisplayEditable=false：列显隐勾选禁用', list.hasWrap && list.cbs.every((x) => x), JSON.stringify(list.cbs));
await load({ columnDisplayIndexEditable: false });
await selectCell();
list = await colListInfo();
report('columnDisplayIndexEditable=false：列不可拖拽排序', list.hasWrap && list.draggable.every((x) => !x), JSON.stringify(list.draggable));

// 属性面板里的插入/删除列按钮也受菜单开关控制
await load({ isEnableInsertColumn: false, isEnableDeleteColumn: false });
await selectCell();
list = await colListInfo();
report('isEnableInsertColumn/isEnableDeleteColumn=false：列列表无添加/删除按钮', list.hasWrap && !list.add && list.dels === 0);

// 13. isEnableEditField=false：标题里写 # 只改标题，不动绑定字段
await load({ isEnableEditField: false });
await selectCell();
const noField = await editHeader('姓名#new_field');
report('isEnableEditField=false：表头 标题#字段 只改标题', noField.hasEditor && noField.col.title === '姓名#new_field' && noField.col.field === 'name', JSON.stringify(noField.col));

report('无页面异常', errors.length === 0, errors.slice(0, 2).join('；'));
console.log(`\n${pass}/${pass + fail} 通过`);
await browser.close();
process.exit(fail ? 1 : 0);
