/**
 * 嵌套表头右键菜单回归（真实鼠标，模板 biz-delivery-note）。
 *
 * 这个模板是最难的一组：`商品信息` colspan=3，`数量/单价/金额/备注` rowspan=2，
 * 上层跨列、下层叶子列并存。曾经踩过的坑都在这一组里：
 *   1. 插入列只在上层行补格 → 上下两行列数不同 → 渲染时末列被挤成 0 宽（点不到）
 *   2. 插入行的单元格宽度取「上层跨列单元格的 width / colspan」（240/3=80），
 *      跟真实列宽（277.5/161.875/115.625）对不上
 *   3. 删列把某行表头删空后留下空 <tr>
 *   4. 合并/解开之后选择集矩形不重算 → 下一次右键被当成多选，插入/删除全灰
 *
 * 断言方式：每个表头单元格 × 除「对齐」外的每个菜单项，都用真实鼠标右键执行一遍，
 * 检查「表头仍然对齐」——每个单元格都要有可见宽度、都在表格范围内、表格总宽不变——
 * 并检查一次撤销能否精确还原。
 *
 * 运行：node tools/designer-table-nested.mjs
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL_FIXTURE
  ?? 'http://localhost:5178/designer.html?fixture=biz-delivery-note';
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
await sleep(350);

const columns = () => page.evaluate(() => {
  const els = JSON.parse(window.__designer.toJSON()).panels[0].printElements;
  return els.find((e) => e.printElementType?.type === 'table')?.options?.columns ?? null;
});
const baseline = await columns();
const baseW = await page.evaluate(() => Math.round(document.querySelector('.hp-designer-layer table').getBoundingClientRect().width));

/** 表头几何：每行每个 th 的 [left,right] 与宽度（相对表格） */
const geom = () => page.evaluate(() => {
  const table = document.querySelector('.hp-designer-layer table');
  const tb = table.getBoundingClientRect();
  return {
    w: Math.round(tb.width),
    rows: [...table.querySelectorAll('thead tr')].map((tr) => [...tr.children].map((td) => {
      const r = td.getBoundingClientRect();
      return {
        text: td.textContent.trim(),
        left: Math.round(r.left - tb.left),
        right: Math.round(r.left - tb.left + r.width),
        width: Math.round(r.width),
      };
    })),
  };
});

/** 当前 DOM 里每个表头单元格的落点（每次操作后都重新量） */
const cells = () => page.evaluate(() => {
  // 格内安全取点：避开左上角拖动区与列边界上的 10px 手柄
  const pick = (th) => {
    const r = th.getBoundingClientRect();
    const y = Math.round(r.top + r.height / 2);
    for (const f of [0.5, 0.62, 0.72, 0.38, 0.28, 0.8, 0.2]) {
      const x = Math.round(r.left + r.width * f);
      if (x - r.left < 9 || r.right - x < 9) continue;
      const el = document.elementFromPoint(x, y);
      if (el && el.closest('th') === th) return { x, y };
    }
    return { x: Math.round(r.left + r.width / 2), y };
  };
  const out = [];
  [...document.querySelectorAll('.hp-designer-layer table thead tr')].forEach((tr, row) => {
    [...tr.children].forEach((th, i) => {
      const r = th.getBoundingClientRect();
      out.push({
        row,
        i,
        text: th.textContent.trim(),
        colspan: Number(th.getAttribute('colspan') ?? 1),
        rowspan: Number(th.getAttribute('rowspan') ?? 1),
        ...pick(th),
      });
    });
  });
  return out;
});

const menu = () => page.evaluate(() => {
  const m = document.querySelector('.hp-designer-ctxmenu');
  if (!m) return null;
  return [...m.children].map((n) => {
    if (n.classList.contains('hp-designer-ctx-sep')) return { sep: true };
    const label = n.classList.contains('has-sub')
      ? [...n.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('').trim()
      : n.textContent.trim();
    return { label, disabled: n.disabled === true || n.className.includes('is-disabled') };
  }).filter((x) => !x.sep);
});

const openMenu = async (cell) => {
  await page.mouse.click(cell.x, cell.y, { button: 'right' });
  await sleep(150);
  return menu();
};
const clickItem = async (label) => {
  const ok = await page.evaluate((lb) => {
    const m = document.querySelector('.hp-designer-ctxmenu');
    const hit = [...m.querySelectorAll('button')].find((b) => b.textContent.trim() === lb);
    if (!hit || hit.disabled) return false;
    hit.click();
    return true;
  }, label);
  await sleep(180);
  return ok;
};
const undo = async () => {
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyZ');
  await page.keyboard.up('Control');
  await sleep(200);
  return (await columns()) ?? null;
};

/** 表头是否仍然自洽：每个 th 有可见宽度、不越界、表格总宽不变、行内左边界严格递增 */
const geomOk = async () => {
  const g = await geom();
  const problems = [];
  if (g.w !== baseW) problems.push(`表格宽度 ${baseW}→${g.w}`);
  g.rows.forEach((row, ri) => {
    row.forEach((cell, ci) => {
      if (cell.width < 4) problems.push(`r${ri}c${ci}"${cell.text}"宽=${cell.width}`);
      if (cell.left < -1 || cell.right > g.w + 1) problems.push(`r${ri}c${ci}"${cell.text}"越界 ${cell.left}..${cell.right}`);
      if (ci > 0 && cell.left <= row[ci - 1].left) problems.push(`r${ri}c${ci} 左边界不递增`);
    });
  });
  return problems;
};

const expecting = (m, label) => m.find((x) => x.label === label);

// ── 1. 菜单结构（每个单元格都要一样：9 项 + 对齐）────────────────────────
const MENU = ['在上方插入行', '在下方插入行', '向左方插入列', '向右方插入列', '删除行', '删除列', '对齐', '合并单元格', '解开单元格'];
const initial = await cells();
let menuShapesOk = true;
for (const cell of initial) {
  const m = await openMenu(cell);
  const labels = m ? m.map((x) => x.label) : [];
  if (JSON.stringify(labels) !== JSON.stringify(MENU)) {
    menuShapesOk = false;
    report(`菜单结构 r${cell.row}"${cell.text}"`, false, labels.join('|'));
  }
  await page.keyboard.press('Escape');
  await sleep(80);
}
report('每个表头单元格都能弹出同一套菜单（9 项）', menuShapesOk, `${initial.length} 个单元格`);

// ── 2. 每个单元格 × 每个菜单项（除对齐）────────────────────────────────
const OPS = ['在上方插入行', '在下方插入行', '向左方插入列', '向右方插入列', '删除行', '删除列', '合并单元格', '解开单元格'];
let total = 0;
let bad = 0;
for (const probe of initial) {
  for (const op of OPS) {
    total += 1;
    const live = (await cells()).find((c) => c.row === probe.row && c.text === probe.text)
      ?? (await cells())[0];
    const m = await openMenu(live);
    const item = m && expecting(m, op);
    const name = `r${probe.row}"${probe.text}" · ${op}`;
    if (!item) { report(name, false, '菜单里没有该项'); await page.keyboard.press('Escape'); bad += 1; continue; }

    // 单格右键：插入/删除行、列可用；合并（需要多格）禁用；解开只在有合并跨度时可用
    const span = live.colspan > 1 || live.rowspan > 1;
    const shouldDisable = op === '合并单元格' || (op === '解开单元格' && !span) || (op === '删除行' && (await geom()).rows.length <= 1);
    if (item.disabled !== shouldDisable) {
      report(`${name} · 可用条件`, false, `disabled=${item.disabled} 期望 ${shouldDisable}`);
      bad += 1;
      await page.keyboard.press('Escape');
      continue;
    }
    if (item.disabled) { await page.keyboard.press('Escape'); await sleep(60); continue; }

    const clicked = await clickItem(op);
    if (!clicked) { report(name, false, '点了没反应'); bad += 1; continue; }
    const problems = await geomOk();
    if (problems.length) { report(name, false, problems.slice(0, 3).join('；')); bad += 1; }
    const restored = await undo();
    if (JSON.stringify(restored) !== JSON.stringify(baseline)) {
      report(`${name} · 撤销还原`, false, '撤销后 columns 与原始不一致');
      bad += 1;
      // 撤销失败会污染后续用例，直接刷新恢复
      await page.goto(URL, { waitUntil: 'networkidle0' });
      await page.waitForFunction('window.__ready===true');
      await sleep(300);
    }
    await page.keyboard.press('Escape');
    await sleep(50);
  }
}
report(`每个单元格 × 每个菜单项（${total} 组）表头保持对齐且可撤销`, bad === 0, bad ? `${bad} 组异常` : '全部通过');

// ── 3. 合并 / 解开之后再右键：选择集必须重算（不能把旧矩形当多选）──────────
const mergeTwo = async () => {
  const cs = await cells();
  const a = cs.find((c) => c.text === '商品名称');
  const b = cs.find((c) => c.text === '规格型号');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  await sleep(150);
  await page.mouse.click(b.x, b.y, { button: 'right' });
  await sleep(150);
  return clickItem('合并单元格');
};
await mergeTwo();
const afterMerge = await openMenu((await cells()).find((c) => c.text === '商品名称'));
report('合并后立刻右键：插入/删除可用（选择集已收敛到合并后的格子）',
  !!afterMerge && afterMerge.filter((x) => ['在上方插入行', '在下方插入行', '向左方插入列', '向右方插入列', '删除列'].includes(x.label)).every((x) => !x.disabled),
  afterMerge ? afterMerge.map((x) => `${x.label}${x.disabled ? '(灰)' : ''}`).join('|') : '无菜单');
await page.keyboard.press('Escape');
await sleep(80);

const splitNow = async () => {
  const m = await openMenu((await cells()).find((c) => c.text === '商品名称'));
  if (!m) return false;
  return clickItem('解开单元格');
};
await splitNow();
const afterSplit = await openMenu((await cells()).find((c) => c.text === '商品名称'));
report('解开后立刻右键：插入/删除可用（矩形已缩小）',
  !!afterSplit && afterSplit.filter((x) => ['在上方插入行', '向左方插入列', '删除列'].includes(x.label)).every((x) => !x.disabled),
  afterSplit ? afterSplit.map((x) => `${x.label}${x.disabled ? '(灰)' : ''}`).join('|') : '无菜单');
await page.keyboard.press('Escape');

report('无页面异常', errors.length === 0, errors.slice(0, 3).join('；'));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
await browser.close();
process.exit(failed.length ? 1 : 0);
