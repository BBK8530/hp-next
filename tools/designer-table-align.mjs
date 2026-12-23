/**
 * 表头「对齐」子菜单回归（真实鼠标，模板 biz-delivery-note）。
 *
 * 覆盖：
 *   1. 8 个表头单元格 × 8 个对齐子项（左/左右居中/右/默认 · 上/垂直居中/下/默认）
 *      —— 每条都核对「数据字段」「DOM 计算样式」「旁格没被误伤」「一次撤销精确还原」；
 *   2. 多选两个表头再对齐：矩形内全部生效，仍是一条命令；
 *   3. 对齐之后选择集必须保留（画布高亮 + 属性面板「列」Tab 不消失）；
 *   4. 对齐与列面板的字段联动，以及参照的 halign 优先规则：
 *      `halign || align`（有 halign 时右键改 align 不动视觉、清掉 halign 后回落到 align）；
 *   5. 连做两次对齐 = 两条命令，撤销逐个退。
 *
 * 运行：node tools/designer-table-align.mjs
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
const ths = () => page.evaluate(() => {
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
  document.querySelectorAll('.hp-designer-layer table thead tr').forEach((tr, row) => {
    [...tr.children].forEach((th, i) => {
      const r = th.getBoundingClientRect();
      const cs = getComputedStyle(th);
      out.push({
        row, i, text: th.textContent.trim(),
        colspan: Number(th.getAttribute('colspan') ?? 1),
        rowspan: Number(th.getAttribute('rowspan') ?? 1),
        ...pick(th),
        align: cs.textAlign, vAlign: cs.verticalAlign,
      });
    });
  });
  return out;
});

const activeCells = () => page.$$eval('.hp-designer-layer th.is-column-active', (n) => n.map((x) => x.textContent.trim()));
const tabs = () => page.$$eval('.hp-designer-props .hp-designer-tab', (n) => n.map((x) => x.textContent.trim()));
const undo = async () => {
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyZ');
  await page.keyboard.up('Control');
  await sleep(210);
  return columns();
};

/** 右键 → hover「对齐」→ 读子项（同时验证子菜单可见） */
const openAlignSub = async (cell) => {
  await page.mouse.click(cell.x, cell.y, { button: 'right' });
  await sleep(160);
  const anchor = await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-ctxmenu .has-sub');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  if (!anchor) return null;
  await page.mouse.move(anchor.x, anchor.y, { steps: 4 });
  await sleep(260);
  return page.evaluate(() => {
    const sub = document.querySelector('.hp-designer-ctxmenu .hp-designer-ctx-sub');
    if (!sub) return null;
    const cs = getComputedStyle(sub);
    return {
      visible: cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05,
      items: [...sub.querySelectorAll('button')].map((b) => {
        const r = b.getBoundingClientRect();
        return {
          text: b.textContent.trim(), disabled: b.disabled,
          x: Math.round(r.left + (r.width > 40 ? Math.max(14, r.width * 0.3) : r.width / 2)), y: Math.round(r.top + r.height / 2),
        };
      }),
    };
  });
};

const base = await columns();
const initial = await ths();
report('模板表头结构（5 + 3 个单元格）', initial.length === 8, initial.map((t) => `r${t.row}"${t.text}"`).join(' '));

/** 子项：序号 → 期望写回的字段与 DOM 计算样式 */
const SPEC = [
  { idx: 0, label: '左', key: 'align', value: 'left', css: { align: 'left' } },
  { idx: 1, label: '左右居中', key: 'align', value: 'center', css: { align: 'center' } },
  { idx: 2, label: '右', key: 'align', value: 'right', css: { align: 'right' } },
  { idx: 3, label: '默认', key: 'align', value: '', css: { align: 'center' } },
  { idx: 4, label: '上', key: 'vAlign', value: 'top', css: { vAlign: 'top' } },
  { idx: 5, label: '垂直居中', key: 'vAlign', value: 'middle', css: { vAlign: 'middle' } },
  { idx: 6, label: '下', key: 'vAlign', value: 'bottom', css: { vAlign: 'bottom' } },
  { idx: 7, label: '默认', key: 'vAlign', value: '', css: { vAlign: 'middle' } },
];

const dataCell = (cols, title) => {
  for (const row of cols) for (const c of row) if (c.title === title) return c;
  return null;
};

// ── 1. 每个表头单元格 × 每个对齐子项 ──────────────────────────────────
let total = 0;
let bad = 0;
for (const probe of initial) {
  for (const spec of SPEC) {
    total += 1;
    const name = `r${probe.row}"${probe.text}" · 对齐/${spec.label}#${spec.idx}`;
    const live = (await ths()).find((t) => t.row === probe.row && t.i === probe.i && t.text === probe.text);
    if (!live) { report(name, false, '找不到该单元格'); bad += 1; continue; }
    const sub = await openAlignSub(live);
    if (!sub || !sub.visible) { report(name, false, '对齐子菜单没展开'); await page.keyboard.press('Escape'); bad += 1; continue; }
    if (sub.items.length !== 8) report(`${name} · 子项个数`, false, sub.items.map((x) => x.text).join('/'));
    const item = sub.items[spec.idx];
    if (!item || item.text !== spec.label || item.disabled) {
      report(name, false, `第 ${spec.idx} 项=${item?.text}${item?.disabled ? '(灰)' : ''}`);
      bad += 1;
      await page.keyboard.press('Escape');
      await sleep(60);
      continue;
    }
    await page.mouse.click(item.x, item.y);
    await sleep(220);

    const cols = await columns();
    const cell = dataCell(cols, probe.text);
    const got = cell ? cell[spec.key] : undefined;
    const dataOk = !!cell && (spec.value === '' ? !(spec.key in cell) : String(got) === spec.value);
    const now = (await ths()).find((t) => t.row === probe.row && t.i === probe.i && t.text === probe.text);
    const cssOk = !!now && (!spec.css.align || now.align === spec.css.align) && (!spec.css.vAlign || now.vAlign === spec.css.vAlign);

    // 对齐后选择集必须还在（回归：曾经 aligns 完就清空 → 高亮与「列」Tab 双双消失）
    const hl = await activeCells();
    const keepOk = hl.includes(probe.text);
    const tb = await tabs();
    const tabOk = tb.includes('列');

    const others = (await ths()).filter((t) => !(t.row === probe.row && t.i === probe.i));
    const before = initial.filter((t) => !(t.row === probe.row && t.i === probe.i));
    const bleed = others.filter((t, k) => t.align !== before[k].align || t.vAlign !== before[k].vAlign).map((t) => `r${t.row}"${t.text}"`);

    const restored = await undo();
    const undoOk = JSON.stringify(restored) === JSON.stringify(base);
    if (!undoOk) {
      report(name, false, '撤销未还原（重置页面）');
      bad += 1;
      await page.goto(URL, { waitUntil: 'networkidle0' });
      await page.waitForFunction('window.__ready===true');
      await sleep(320);
      continue;
    }
    const ok = dataOk && cssOk && keepOk && tabOk && bleed.length === 0;
    if (!ok) bad += 1;
    report(name, ok, ok
      ? `${spec.key}=${JSON.stringify(got)} · ta=${now.align} va=${now.vAlign} · 高亮保留`
      : [
        dataOk ? '' : `数据 ${spec.key}=${JSON.stringify(got)}`,
        cssOk ? '' : `DOM ta=${now?.align} va=${now?.vAlign}`,
        keepOk ? '' : '选择集被清空',
        tabOk ? '' : `列Tab 消失（${tb.join('/')}）`,
        bleed.length ? `误伤 ${bleed.join(',')}` : '',
      ].filter(Boolean).join('；'));
    await page.keyboard.press('Escape');
    await sleep(60);
  }
}
report(`每个单元格 × 每个对齐子项（${total} 组）`, bad === 0, bad ? `${bad} 组异常` : '数据/DOM/选择集/撤销全部通过');

// ── 2. 多选两个表头再对齐：矩形内全部生效、一条命令 ──────────────────
const multi = async () => {
  const ts = await ths();
  const a = ts.find((t) => t.text === '商品名称');
  const b = ts.find((t) => t.text === '规格型号');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  await sleep(180);
  const hl = await activeCells();
  const sub = await openAlignSub((await ths()).find((t) => t.text === '规格型号'));
  const item = sub?.items[2];
  if (item) { await page.mouse.click(item.x, item.y); await sleep(230); }
  const cols = await columns();
  const got = [dataCell(cols, '商品名称')?.align, dataCell(cols, '规格型号')?.align];
  const dom = [(await ths()).find((t) => t.text === '商品名称').align, (await ths()).find((t) => t.text === '规格型号').align];
  report('多选两格 → 对齐/右：矩形内两格都改', hl.length === 2 && got[0] === 'right' && got[1] === 'right',
    `选中=${hl.join('+')} 数据=${got.join('/')} DOM=${dom.join('/')}`);
  const after = await undo();
  report('多选对齐 = 一条命令（撤销一次全还原）', JSON.stringify(after) === JSON.stringify(base));
};
await multi();

// ── 3. 对齐与列面板联动 + halign 优先级（参照 `halign || align`）───────
const panelSelect = (label) => page.evaluate((lb) => {
  for (const row of document.querySelectorAll('.hp-designer-props *')) {
    if (row.children.length === 2 && row.textContent.trim().startsWith(lb)) {
      const sel = row.querySelector('select');
      if (sel) return { value: sel.value, text: sel.options[sel.selectedIndex]?.textContent?.trim() };
    }
  }
  return null;
}, label);
const setPanelSelect = (label, value) => page.evaluate((lb, v) => {
  for (const row of document.querySelectorAll('.hp-designer-props *')) {
    if (row.children.length === 2 && row.textContent.trim().startsWith(lb)) {
      const sel = row.querySelector('select');
      if (sel) { sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })); return true; }
    }
  }
  return false;
}, label, value);
const clickHeaderTab = async (text) => {
  const t = (await ths()).find((x) => x.text === text);
  await page.mouse.click(t.x, t.y);
  await sleep(200);
  await page.evaluate(() => {
    [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((x) => x.textContent.trim() === '列')?.click();
  });
  await sleep(220);
};
const alignOn = async (text, idx) => {
  const sub = await openAlignSub((await ths()).find((x) => x.text === text));
  const item = sub?.items[idx];
  if (!item) return false;
  await page.mouse.click(item.x, item.y);
  await sleep(240);
  return true;
};

await clickHeaderTab('单价');
const selBefore = await panelSelect('单元格左右对齐');
report('列面板读到模板里的「单元格左右对齐」= 居中', selBefore?.value === 'center', JSON.stringify(selBefore));
await alignOn('单价', 2);
report('菜单设「右」→ 列面板 select 同步为居右', (await panelSelect('单元格左右对齐'))?.value === 'right');
await setPanelSelect('表格头单元格左右对齐', 'left');
await sleep(240);
const c2 = dataCell(await columns(), '单价');
report('列面板设表头对齐=left → 写 halign，align 不动', c2?.halign === 'left' && c2?.align === 'right',
  `halign=${JSON.stringify(c2?.halign)} align=${JSON.stringify(c2?.align)}`);
report('表头实际 text-align=left（参照：halign 优先于 align）', (await ths()).find((t) => t.text === '单价').align === 'left');
await alignOn('单价', 2);
const c3 = dataCell(await columns(), '单价');
report('halign=left 时菜单再设「右」：数据 align=right、表头视觉仍 left（与参照一致）',
  c3?.align === 'right' && (await ths()).find((t) => t.text === '单价').align === 'left',
  `align=${JSON.stringify(c3?.align)}`)
await clickHeaderTab('单价');
await setPanelSelect('表格头单元格左右对齐', '');
await sleep(240);
report('halign 清空后表头回落到 align=right', (await ths()).find((t) => t.text === '单价').align === 'right');
await page.keyboard.down('Control');
for (let i = 0; i < 2; i += 1) await page.keyboard.press('KeyZ');
await page.keyboard.up('Control');
await sleep(260);

// ── 4. 连做两次对齐（水平 + 垂直）= 两条命令 ─────────────────────────
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready===true');
await sleep(320);
await alignOn('单位', 0);
const afterH = await columns();
await alignOn('单位', 6);
const afterV = await columns();
const u1 = await undo();
const u2 = await undo();
report('连续两次对齐 = 两条命令（撤销一次只退垂直、再一次退水平）',
  JSON.stringify(u1) === JSON.stringify(afterH) && JSON.stringify(u2) === JSON.stringify(base),
  `u1 单位 align=${JSON.stringify(dataCell(u1, '单位')?.align)} vAlign=${JSON.stringify(dataCell(u1, '单位')?.vAlign)}`);

report('无页面异常', errors.length === 0, errors.slice(0, 3).join('；'));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
await browser.close();
process.exit(failed.length ? 1 : 0);
