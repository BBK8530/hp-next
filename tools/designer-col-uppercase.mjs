/**
 * 列 upperCase 对齐参照：档位 0-7 + 表尾聚合生效 + 面板写回 + 撤销。
 *
 * 参照 bundle L1815-1855：count/sum/avg/min/max 在 numFormat 之后对数值调
 * hinnn.toUpperCase(column.upperCase, value)，标题不加转换。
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
  panels: [{ width: 210, height: 297, paperHeader: 0, paperFooter: 840, printElements: els }],
});
const tpl = (upperCase) => pageOf([{
  options: {
    left: 20, top: 30, width: 180, height: 80, field: 'rows', fontSize: 8,
    columns: [[
      { title: '值', field: 'num', width: 180, checked: true, tableSummary: 'sum',
        ...(upperCase === undefined ? {} : { upperCase }) },
    ]],
  },
  printElementType: { type: 'table', title: '表格' },
}]);

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
await page.setViewport({ width: 1600, height: 950 });
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready===true');

const load = async (t) => { await page.evaluate((x) => window.__designer.importTemplate(x), t); await sleep(320); };
const selectTable = async () => {
  const pt = await page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer .hp-el[data-key] thead th');
    if (!th) return null;
    const r = th.getBoundingClientRect();
    return { x: Math.round(r.left + Math.min(r.width * 0.55, 60)), y: Math.round(r.top + r.height / 2) };
  });
  if (!pt) return false;
  await page.mouse.click(pt.x, pt.y);
  await sleep(260);
  return true;
};
const openColTab = async () => {
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((t) => t.textContent.trim() === '列');
    tab?.click();
  });
  await sleep(200);
};

// 1. 表尾渲染：upperCase='5' 时聚合值转人民币大写，标题保留「合计:」
await load(tpl('5'));
const footText = await page.evaluate(() => {
  const t = document.querySelector('.hp-designer-layer .hp-el[data-key] tfoot');
  return t ? t.innerText.trim() : '';
});
report('表尾 upperCase=5 显示人民币大写且保留标题', footText.includes('合计:') && footText.includes('人民币'), footText.slice(0, 60));

// 2. 面板「列」Tab 档位为参照 0-7（9 个 option，含默认空值）
await selectTable();
await openColTab();
const opts = await page.evaluate(() => {
  const sel = [...document.querySelectorAll('.hp-designer-props select')]
    .find((s) => { const f = s.closest('.hp-designer-field'); return f?.dataset.key === 'upperCase' || f?.querySelector('label')?.textContent.trim().replace(/\?$/, '') === '转大小写'; });
  return sel ? [...sel.options].map((o) => ({ label: o.textContent.trim(), value: o.value })) : null;
});
report('列 upperCase 面板为参照 9 档（默认+0-7）', !!opts && opts.length === 9 && opts[8]?.value === '7' && opts.some((o) => o.label.includes('壹拾元捌角零分')),
  opts ? `n=${opts.length} values=${opts.map((o) => o.value).join(',')}` : 'no select');

// 3. 显示：模板写 '5' → 面板选中 '5'
const selVal = await page.evaluate(() => {
  const sel = [...document.querySelectorAll('.hp-designer-props select')]
    .find((s) => { const f = s.closest('.hp-designer-field'); return f?.dataset.key === 'upperCase' || f?.querySelector('label')?.textContent.trim().replace(/\?$/, '') === '转大小写'; });
  return sel?.value ?? null;
});
report('模板 upperCase=5 显示到面板', selVal === '5', `sel=${selVal}`);

// 4. 写回：面板从 '5' 改 '3'，options.columns[0][0].upperCase 变 '3'
await page.evaluate(() => {
  const sel = [...document.querySelectorAll('.hp-designer-props select')]
    .find((s) => { const f = s.closest('.hp-designer-field'); return f?.dataset.key === 'upperCase' || f?.querySelector('label')?.textContent.trim().replace(/\?$/, '') === '转大小写'; });
  if (sel) { sel.value = '3'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
});
await sleep(260);
const written = await page.evaluate(() => {
  const d = JSON.parse(window.__designer.toJSON());
  const cols = d.panels?.[0]?.printElements?.[0]?.options?.columns;
  return Array.isArray(cols) ? (cols.flat().find((c) => c && c.upperCase !== undefined)?.upperCase) : undefined;
});
report('面板改档写回 options.columns', written === '3', `upperCase=${written}`);

// 5. 表尾随写回即时刷新为「大写」档（3 → 壹拾点捌，无人民币）
const footAfter = await page.evaluate(() => {
  const t = document.querySelector('.hp-designer-layer .hp-el[data-key] tfoot');
  return t ? t.innerText.trim() : '';
});
// 设计态无测试数据 → sum=0 → 档3 输出「零」；关键是档5（金额）变档3（大写数字）后不再含「人民币」
report('写回后表尾即时刷新（档5金额→档3大写）', footAfter.includes('合计:') && footAfter.includes('零') && !footAfter.includes('人民币'), footAfter.slice(0, 60));

// 6. 撤销恢复 '5'
await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control');
await sleep(260);
const undone = await page.evaluate(() => {
  const d = JSON.parse(window.__designer.toJSON());
  const cols = d.panels?.[0]?.printElements?.[0]?.options?.columns;
  return Array.isArray(cols) ? (cols.flat().find((c) => c && c.upperCase !== undefined)?.upperCase) : undefined;
});
report('撤销恢复 upperCase=5', undone === '5', `upperCase=${undone}`);

report('无页面异常', errors.length === 0, errors.slice(0, 2).join('；'));

console.log(`\n${pass}/${pass + fail} 通过`);
await browser.close();
process.exit(fail ? 1 : 0);
