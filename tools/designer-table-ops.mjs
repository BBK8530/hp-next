/**
 * 表格交互回归（真实鼠标事件，puppeteer）。
 *
 * 对齐参照 hitable 的四件事，逐条用真实指针验证，不靠读代码推断：
 *   1. 只有左上角拖动区能移动表格（表头/表体拖动都不许动）
 *   2. 表头单选 + 按住拖拽矩形多选
 *   3. 列宽拖拽（相邻两列一加一减、总宽不变、最小 10pt、一次撤销还原）
 *   4. 表头右键菜单（插入/删除行、列、对齐、合并、解开）的可用条件与结果
 *   5. 属性面板「列」Tab 只在选中表头单元格时出现
 *
 * 运行：node tools/designer-table-ops.mjs [--keep]
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';
const results = [];
const report = (name, ok, extra = '') => {
  results.push({ name, ok });
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950 });
const errors = [];
page.on('pageerror', (m) => errors.push(m.message));
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready===true');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const opts = () => page.evaluate(() => JSON.parse(window.__designer.toJSON()).panels[0].printElements[0].options);
const rowsOf = async () => {
  const o = await opts();
  const c = o.columns ?? [];
  return Array.isArray(c[0]) ? c : [c];
};
const nums = (row) => row.map((c) => (`${c.title ?? ''}${c.colspan > 1 ? `^${c.colspan}` : ''}${c.rowspan > 1 ? `v${c.rowspan}` : ''}`));

/**
 * 表头单元格内的安全取点（页面内执行）：在格内挑一个**真正命中该 th** 的点。
 * 左上角 21pt 拖动区会盖住第一格的左上部分，列边界上还有 10px 宽的手柄，
 * 直接用中心点会偶然撞上去（宽格中心恰好压在边界上）。
 */
const PICK_JS = `(th) => {
  const r = th.getBoundingClientRect();
  const y = Math.round(r.top + r.height / 2);
  for (const f of [0.5, 0.62, 0.72, 0.38, 0.28, 0.8, 0.2]) {
    const x = Math.round(r.left + r.width * f);
    if (x - r.left < 9 || r.right - x < 9) continue;
    const el = document.elementFromPoint(x, y);
    if (el && el.closest('th') === th) return { x, y };
  }
  return { x: Math.round(r.left + r.width / 2), y };
}`;

/** 表头叶子行每个 th 的安全取点 */
const thPts = () => page.evaluate(`(() => {
  const pick = ${PICK_JS};
  return [...document.querySelectorAll('.hp-designer-layer thead tr:last-child th')].map((t) => {
    const r = t.getBoundingClientRect();
    return { ...pick(t), text: t.textContent.trim(), w: Math.round(r.width) };
  });
})()`);
/** 表体区域：表格下沿往里一点（设计器不渲染数据行，用表头下方的空白表体区域代表"表格非表头处"） */
const bodyPt = () => page.evaluate(() => {
  const host = document.querySelector('.hp-designer-layer .hp-el[data-key]');
  const td = host?.querySelector('tbody td');
  const target = td ?? host?.querySelector('table');
  if (!host || !target) return null;
  const hb = host.getBoundingClientRect();
  const tb = target.getBoundingClientRect();
  const y = td ? tb.top + tb.height / 2 : Math.min(hb.bottom - 6, tb.bottom + 8);
  return { x: Math.round(tb.left + tb.width / 2), y: Math.round(y) };
});
/** 拖动区（红块）中心点 */
const handlePt = () => page.evaluate(() => {
  const h = document.querySelector('.hp-designer-layer [data-table-handle]');
  if (!h) return null;
  const r = h.getBoundingClientRect();
  return { x: Math.round(r.left + (r.width > 40 ? Math.max(14, r.width * 0.3) : r.width / 2)), y: Math.round(r.top + r.height / 2), w: Math.round(r.width) };
});
/** 指定槽位右边界上的列宽手柄中心 */
const gripPt = (slot) => page.evaluate((s) => {
  const g = document.querySelector(`.hp-designer-layer [data-col-grip="${s}"]`);
  if (!g) return null;
  const r = g.getBoundingClientRect();
  return { x: Math.round(r.left + (r.width > 40 ? Math.max(14, r.width * 0.3) : r.width / 2)), y: Math.round(r.top + r.height / 2) };
}, slot);
const activeCells = () => page.evaluate(() => [...document.querySelectorAll('.hp-designer-layer th.is-column-active')].map((t) => t.textContent.trim()));
const tabLabels = () => page.$$eval('.hp-designer-props .hp-designer-tab', (t) => t.map((x) => x.textContent.trim()));
const openColumnTab = async () => {
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((t) => t.textContent.trim() === '列');
    tab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(160);
};
const geometry = () => page.evaluate(() => {
  const el = document.querySelector('.hp-designer-layer .hp-el');
  const r = JSON.parse(document.querySelector('.hp-designer')?.dataset.geometry ?? 'null');
  return r ?? { left: el.style.left, top: el.style.top, w: el.style.width, h: el.style.height };
});
const drag = async (from, dx, dy, steps = 6) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps });
  await page.mouse.up();
  await sleep(220);
};
const undo = async () => {
  await page.keyboard.down('Control');
  await page.keyboard.press('z');
  await page.keyboard.up('Control');
  await sleep(240);
};
const openMenu = async (pt) => {
  await page.mouse.click(pt.x, pt.y, { button: 'right' });
  await sleep(320);
};
const menuItems = () => page.evaluate(() => {
  const m = document.querySelector('.hp-designer-ctxmenu');
  if (!m || getComputedStyle(m).display === 'none') return [];
  return [...m.children]
    .filter((n) => n.className.includes('hp-designer-ctx-item'))
    .map((n) => {
      // .has-sub 的 textContent 会把子菜单文字一起拼进来，只取自身标签
      const own = n.classList.contains('has-sub')
        ? [...n.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('').trim()
        : n.textContent.trim();
      return `${own}${n.disabled || n.className.includes('is-disabled') ? '(disabled)' : ''}`;
    });
});
const clickMenu = async (label) => {
  await page.evaluate((l) => {
    const m = document.querySelector('.hp-designer-ctxmenu');
    const n = [...m.querySelectorAll('button, .has-sub')].find((b) => b.textContent.trim() === l);
    n?.click();
  }, label);
  await sleep(320);
};
const closeMenu = async () => {
  await page.evaluate(() => { const m = document.querySelector('.hp-designer-ctxmenu'); if (m) m.style.display = 'none'; });
};

const TPL = (columns) => ({
  panels: [{
    index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 840,
    printElements: [{
      options: {
        left: 20, top: 30, width: 180, height: 80,
        testData: JSON.stringify([{ name: '张三', tel: '123', memo: 'a' }, { name: '李四', tel: '456', memo: 'b' }]),
        columns,
      },
      printElementType: { type: 'table', title: '表格' },
    }],
  }],
});
const FLAT = [[
  { title: '姓名', field: 'name', width: 60, checked: true },
  { title: '电话', field: 'tel', width: 60, checked: true },
  { title: '备注', field: 'memo', width: 60, checked: true },
]];
const NESTED = [
  [{ title: '基本信息', colspan: 2, width: 120, checked: true }, { title: '金额', field: 'memo', width: 60, rowspan: 2, checked: true }],
  [{ title: '姓名', field: 'name', width: 60, checked: true }, { title: '电话', field: 'tel', width: 60, checked: true }],
];
const load = async (columns) => {
  await page.evaluate((t) => window.__designer.importTemplate(t), TPL(columns));
  await sleep(320);
};

// ───────────────────────── 1. 拖动区 ─────────────────────────
await load(FLAT);
{
  const h = await handlePt();
  report('表格有独立拖动区（21pt 红色方块）', !!h && h.w >= 26 && h.w <= 30, `宽 ${h?.w}px（21pt≈28px）`);
  const g0 = await page.evaluate(() => { const o = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0].options; return [o.left, o.top]; });
  const th = (await thPts())[0];
  await drag(th, 40, 25);
  const g1 = await page.evaluate(() => { const o = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0].options; return [o.left, o.top]; });
  report('拖动表头不动表格', g1[0] === g0[0] && g1[1] === g0[1], `${g0} → ${g1}`);

  const td = await bodyPt();
  await drag(td, 40, 25);
  const g2 = await page.evaluate(() => { const o = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0].options; return [o.left, o.top]; });
  report('拖动表体不动表格', g2[0] === g0[0] && g2[1] === g0[1], `${g0} → ${g2}`);

  await drag(h, 30, 20);
  const g3 = await page.evaluate(() => { const o = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0].options; return [o.left, o.top]; });
  report('拖动拖动区能移动表格', g3[0] > g0[0] + 5 && g3[1] > g0[1] + 5, `${g0} → ${g3}`);
  await undo();
  const g4 = await page.evaluate(() => { const o = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0].options; return [o.left, o.top]; });
  report('拖动后一次撤销回到原位', g4[0] === g0[0] && g4[1] === g0[1], `${g4}`);
}

// ───────────────────────── 2. 表头选择 + 列 Tab ─────────────────────────
await load(FLAT);
{
  await closeMenu();
  const pts = await thPts();
  await page.mouse.click(pts[0].x, pts[0].y);
  await sleep(200);
  report('单击表头选中 1 格', (await activeCells()).length === 1, JSON.stringify(await activeCells()));

  const tabs = await tabLabels();
  report('选中表头单元格后出现「列」Tab', tabs.includes('列'), tabs.join('/'));
  // 参照不会因为选了单元格就自动跳 Tab（它按 last-index 记忆上次页签），这里同样手动点
  await openColumnTab();
  const head = await page.evaluate(() => document.querySelector('.hp-designer-col-props-head')?.textContent ?? '');
  report('列 Tab 显示「列名 - 列属性」', /列属性$/.test(head), head);

  await page.mouse.move(pts[0].x, pts[0].y);
  await page.mouse.down();
  await page.mouse.move(pts[1].x, pts[1].y, { steps: 6 });
  await page.mouse.up();
  await sleep(220);
  report('表头拖拽矩形多选', (await activeCells()).length === 2, JSON.stringify(await activeCells()));
  const g = await page.evaluate(() => { const o = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0].options; return [o.left, o.top]; });
  report('多选表头不动表格', g[0] === 20 && g[1] === 30, JSON.stringify(g));

  const td = await bodyPt();
  await page.mouse.click(td.x, td.y);
  await sleep(220);
  report('点表体清空表头选择', (await activeCells()).length === 0);
  const tabs2 = await tabLabels();
  report('取消表头选择后「列」Tab 消失', !tabs2.includes('列'), tabs2.join('/'));
}

// ───────────────────────── 3. 列宽拖拽 ─────────────────────────
await load(FLAT);
{
  const before = (await opts()).columns[0].map((c) => c.width);
  const grip = await gripPt(0);
  report('存在列宽手柄', !!grip, JSON.stringify(grip));
  await drag(grip, 30, 0, 8);
  const after = (await opts()).columns[0].map((c) => c.width);
  report('拖列边界：左列变宽、右列变窄', after[0] > before[0] && after[1] < before[1], `${before} → ${after}`);
  report('拖列边界：两列总宽不变', Math.abs((after[0] + after[1]) - (before[0] + before[1])) < 0.51, `sum ${before[0] + before[1]} → ${after[0] + after[1]}`);
  const g = await page.evaluate(() => { const o = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0].options; return [o.left, o.top]; });
  report('拖列宽不动表格位置', g[0] === 20 && g[1] === 30, JSON.stringify(g));
  await undo();
  const undone = (await opts()).columns[0].map((c) => c.width);
  report('列宽一次撤销还原', JSON.stringify(undone) === JSON.stringify(before), `${after} → ${undone}`);

  const grip2 = await gripPt(0);
  await drag(grip2, -400, 0, 10);
  const narrow = (await opts()).columns[0].map((c) => c.width);
  report('列宽下限 10pt', narrow[0] >= 10 && narrow[0] <= 20, JSON.stringify(narrow));
  await undo();
}

// ───────────────────────── 4. 右键菜单 ─────────────────────────
await load(FLAT);
{
  await closeMenu();
  const pts = await thPts();
  await openMenu(pts[1]);
  const items = await menuItems();
  report('表头右键出菜单', items.length > 0, JSON.stringify(items));
  const expect = ['在上方插入行', '在下方插入行', '向左方插入列', '向右方插入列', '删除行', '删除列', '对齐', '合并单元格', '解开单元格'];
  report('菜单项与参照一致', expect.every((e) => items.some((i) => i === e || i === `${e}(disabled)`)), items.map((i) => i.replace('(disabled)', '✗')).join(' | '));
  const sub = await page.evaluate(() => [...document.querySelectorAll('.hp-designer-ctx-sub .hp-designer-ctx-item')].map((n) => n.textContent.trim()));
  report('对齐子菜单 8 项', sub.length === 8, sub.join('/'));

  // 向左插入列（右键的是「电话」，新列应插在它左边、即下标 1）
  await clickMenu('向左方插入列');
  let rows = await rowsOf();
  report('向左插入列：4 列且新列落在左侧、标题为空', rows[0].length === 4 && (rows[0][1].title ?? '') === '' && rows[0][0].title === '姓名' && rows[0][2].title === '电话', JSON.stringify(nums(rows[0])));
  await undo();
  rows = await rowsOf();
  report('插入列一次撤销还原', JSON.stringify(nums(rows[0])) === JSON.stringify(['姓名', '电话', '备注']), JSON.stringify(nums(rows[0])));

  // 上方插入行
  await openMenu(pts[1]);
  await clickMenu('在上方插入行');
  rows = await rowsOf();
  report('上方插入行：表头变 2 行', rows.length === 2, JSON.stringify(rows.map(nums)));
  await undo();
  rows = await rowsOf();
  report('插入行一次撤销还原', rows.length === 1, JSON.stringify(rows.map(nums)));

  // 删除列
  await openMenu(pts[1]);
  await clickMenu('删除列');
  rows = await rowsOf();
  report('删除列：3 → 2 列', rows[0].length === 2, JSON.stringify(nums(rows[0])));
  await undo();
  rows = await rowsOf();
  report('删除列一次撤销还原', rows[0].length === 3, JSON.stringify(nums(rows[0])));

  // 对齐
  const p0 = (await thPts())[0];
  await openMenu(p0);
  await page.evaluate(() => {
    const item = [...document.querySelectorAll('.hp-designer-ctx-sub .hp-designer-ctx-item')].find((n) => n.textContent.trim() === '左');
    item?.click();
  });
  await sleep(320);
  rows = await rowsOf();
  report('对齐左：单元格 align=left', rows[0][0].align === 'left', JSON.stringify(rows[0].map((c) => c.align ?? '-')));
  await undo();
  rows = await rowsOf();
  report('对齐一次撤销还原', rows[0][0].align === undefined, JSON.stringify(rows[0].map((c) => c.align ?? '-')));

  // 单格时合并不可用、解开不可用
  const p1 = (await thPts())[2];
  await openMenu(p1);
  const singleMenu = await menuItems();
  report('单格时「合并单元格」禁用', singleMenu.includes('合并单元格(disabled)'), singleMenu.join(' | '));
  report('单格时「解开单元格」禁用（无跨度）', singleMenu.includes('解开单元格(disabled)'));

  // 多选 → 合并
  const ps = await thPts();
  await page.mouse.move(ps[0].x, ps[0].y);
  await page.mouse.down();
  await page.mouse.move(ps[1].x, ps[1].y, { steps: 6 });
  await page.mouse.up();
  await sleep(240);
  await openMenu(ps[1]);
  const multiMenu = await menuItems();
  report('多选时「合并单元格」可用', multiMenu.includes('合并单元格'), multiMenu.join(' | '));
  report('多选时插入/删除行禁用（参照条件）', multiMenu.filter((i) => /插入行|删除行|插入列|删除列/.test(i)).every((i) => i.includes('(disabled)')));
  await clickMenu('合并单元格');
  rows = await rowsOf();
  report('合并两格：colspan=2 且宽度求和', rows[0][0].colspan === 2 && rows[0][0].width === 120, JSON.stringify(rows[0].map((c) => ({ t: c.title, cs: c.colspan, w: c.width }))));

  // 合并后单格选中 → 解开
  const p2 = (await thPts())[0];
  await page.mouse.click(p2.x, p2.y);
  await sleep(200);
  await openMenu(p2);
  const mergedMenu = await menuItems();
  report('合并后单格「解开单元格」可用', mergedMenu.includes('解开单元格'), mergedMenu.join(' | '));
  await clickMenu('解开单元格');
  rows = await rowsOf();
  report('解开单元格：colspan 回到 1、补回 3 列', rows[0].length === 3 && (rows[0][0].colspan ?? 1) === 1, JSON.stringify(rows[0].map((c) => ({ t: c.title, cs: c.colspan }))));
  await undo();
  await undo();
  rows = await rowsOf();
  report('合并/解开可连续撤销回原状', JSON.stringify(nums(rows[0])) === JSON.stringify(['姓名', '电话', '备注']), JSON.stringify(nums(rows[0])));
}

// ───────────────────────── 4b. 右键只在表头区域 ─────────────────────────
// 参照把菜单绑在 `thead` 上（HiTale 的 handle = tableTarget thead），表体右键没有菜单。
await load(FLAT);
{
  await closeMenu();
  const pts = await thPts();
  await page.mouse.click(pts[1].x, pts[1].y);
  await sleep(200);
  const before = await activeCells();

  const td = await bodyPt();
  await openMenu(td);
  const onBody = await menuItems();
  report('表体右键：不弹表格菜单', onBody.length === 0, onBody.join(' | ') || '(无菜单)');
  report('表体右键：不动已选表头单元格', JSON.stringify(await activeCells()) === JSON.stringify(before), `${JSON.stringify(before)} → ${JSON.stringify(await activeCells())}`);
  const rowsAfterBody = await rowsOf();
  report('表体右键：列结构没被改', rowsAfterBody[0].length === 3, JSON.stringify(nums(rowsAfterBody[0])));
  await closeMenu();

  // 元素框内、表头下方的空白（设计态表体不渲染数据行，表格只有 25px 高的表头，
  // 元素框 80pt 有一大截空着）。这里 target 就是这个表格元素自己，不是 th——
  // 旧实现照样会弹菜单，新实现按几何判定必须不弹。
  const outside = await page.evaluate(() => {
    const host = document.querySelector('.hp-designer-layer .hp-el[data-key]');
    const thead = host?.querySelector('thead');
    if (!host || !thead) return null;
    const hb = host.getBoundingClientRect();
    const tb = thead.getBoundingClientRect();
    const y = Math.round(tb.bottom + Math.max(6, (hb.bottom - tb.bottom) / 2));
    const el = document.elementFromPoint(Math.round(tb.left + tb.width / 2), y);
    return {
      x: Math.round(tb.left + tb.width / 2),
      y,
      tag: el?.tagName ?? '',
      onHostOnly: !!el?.closest('[data-key]') && !el.closest('table'),
    };
  });
  await openMenu(outside);
  const onOutside = await menuItems();
  report('表头下方空白右键：不弹表格菜单', onOutside.length === 0 && !!outside?.onHostOnly, `${outside?.tag} inTable=false ${onOutside.join(' | ') || '(无菜单)'}`);
  await closeMenu();

  const h = await handlePt();
  await openMenu(h);
  const onHandle = await menuItems();
  report('拖动区右键（盖在表头上）：仍出菜单且保留已选表头', onHandle.length > 0 && JSON.stringify(await activeCells()) === JSON.stringify(before), `${JSON.stringify(await activeCells())} ${onHandle.join(' | ')}`);
  await closeMenu();
}

// ───────────────────────── 5. 嵌套表头 ─────────────────────────
await load(NESTED);
{
  const pts = await thPts();
  report('嵌套表头叶子行 2 格', pts.length === 2, JSON.stringify(pts.map((p) => p.text)));
  // 点「基本信息」（跨 2 列的上层单元格）
  const upper = await page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer thead tr th');
    const r = th.getBoundingClientRect();
    return { x: Math.round(r.left + (r.width > 40 ? Math.max(14, r.width * 0.3) : r.width / 2)), y: Math.round(r.top + r.height / 2), text: th.textContent.trim() };
  });
  await page.mouse.click(upper.x, upper.y);
  await sleep(220);
  report('点合并表头单元格只选中它自己', (await activeCells()).length === 1, JSON.stringify(await activeCells()));
  await openColumnTab();
  const head = await page.evaluate(() => document.querySelector('.hp-designer-col-props-head')?.textContent ?? '');
  report('合并表头在列面板标注（合并表头）', /（合并表头）/.test(head), head);

  await openMenu(upper);
  const items = await menuItems();
  report('合并表头右键：删除行可用（2 行）', items.includes('删除行'), items.join(' | '));
  await clickMenu('删除行');
  const rows = await rowsOf();
  report('删除表头行：剩 1 行', rows.length === 1, JSON.stringify(rows.map(nums)));
  await undo();
  const back = await rowsOf();
  report('删除表头行一次撤销还原', back.length === 2, JSON.stringify(back.map(nums)));
}

// ───────────────────────── 6. 点击不漂移（表格） ─────────────────────────
await load(FLAT);
{
  const before = await page.evaluate(() => { const o = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0].options; return [o.left, o.top, o.width, o.height]; });
  const td = await bodyPt();
  await page.mouse.click(td.x, td.y);
  await sleep(150);
  await page.mouse.click(td.x, td.y);
  await sleep(150);
  const after = await page.evaluate(() => { const o = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0].options; return [o.left, o.top, o.width, o.height]; });
  report('反复点表格不产生位移', JSON.stringify(before) === JSON.stringify(after), `${before} → ${after}`);
}

report('无页面异常', errors.length === 0, errors.join(' | '));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) {
  console.log('失败项：\n' + failed.map((f) => `  ✗ ${f.name}`).join('\n'));
}
await browser.close();
process.exit(failed.length ? 1 : 0);
