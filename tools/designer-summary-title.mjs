/**
 * 列 tableSummaryTitle 三态 select 对齐参照。
 *
 * 参照 bundle L4674-4679：select 三档（默认/显示/隐藏），getValue 返回
 * boolean：`!("false" == val)` → 默认/显示=true、隐藏=false；setValue 用
 * `null==t?"":t.toString()` → true→"true"、false→"false"、undefined→""。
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

const tpl = (title) => ({
  panels: [{
    width: 210, height: 297, paperHeader: 0, paperFooter: 840,
    printElements: [{
      options: {
        left: 20, top: 30, width: 180, height: 80, field: 'rows', fontSize: 8,
        columns: [[{
          title: '值', field: 'num', width: 180, checked: true, tableSummary: 'sum',
          ...(title === undefined ? {} : { tableSummaryTitle: title }),
        }]],
      },
      printElementType: { type: 'table', title: '表格' },
    }],
  }],
});

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
await page.setViewport({ width: 1600, height: 950 });
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready===true');

const load = async (t) => { await page.evaluate((x) => window.__designer.importTemplate(x), t); await sleep(360); };
const selectAndColTab = async () => {
  const pt = await page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer .hp-el[data-key] thead th');
    if (!th) return null;
    const r = th.getBoundingClientRect();
    return { x: Math.round(r.left + Math.min(r.width * 0.55, 60)), y: Math.round(r.top + r.height / 2) };
  });
  if (!pt) return false;
  await page.mouse.click(pt.x, pt.y);
  await sleep(260);
  await page.evaluate(() => {
    [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((t) => t.textContent.trim() === '列')?.click();
  });
  await sleep(220);
  return true;
};
const titleSel = () => page.evaluate(() => {
  const sel = [...document.querySelectorAll('.hp-designer-props select')]
    .find((s) => { const f = s.closest('.hp-designer-field'); return f?.dataset.key === 'tableSummaryTitle' || f?.querySelector('label')?.textContent.trim().replace(/\?$/, '') === '底部聚合标题'; });
  return sel ? { value: sel.value, opts: [...sel.options].map((o) => ({ l: o.textContent.trim(), v: o.value })) } : null;
});
const footText = () => page.evaluate(() => {
  const t = document.querySelector('.hp-designer-layer .hp-el[data-key] tfoot');
  return t ? t.innerText.trim() : '';
});
const writtenTitle = () => page.evaluate(() => {
  const d = JSON.parse(window.__designer.toJSON());
  const cols = d.panels?.[0]?.printElements?.[0]?.options?.columns;
  return Array.isArray(cols) ? (cols.flat().find((c) => c && 'tableSummaryTitle' in c)?.tableSummaryTitle ?? '<absent>') : '<none>';
});

// 1. 控件是三态 select（默认/显示/隐藏）
await load(tpl(true));
await selectAndColTab();
let s = await titleSel();
report('底部聚合标题为三态 select', !!s && s.opts.length === 3 && s.opts.map((o) => o.v).join(',') === ',true,false',
  s ? `opts=${s.opts.map((o) => o.v).join(',')}` : 'none');

// 2. 显示：模板 true → 面板显示「显示」档
report('模板 tableSummaryTitle=true 显示到「显示」', s?.value === 'true', `sel=${s?.value}`);

// 3. 模板 false → 显示「隐藏」，且表尾无标题
await load(tpl(false));
await selectAndColTab();
s = await titleSel();
const footFalse = await footText();
report('模板 false 显示「隐藏」且表尾无「合计」', s?.value === 'false' && !footFalse.includes('合计'), `sel=${s?.value} foot=${footFalse.slice(0, 30)}`);

// 4. 模板缺省 → 显示「默认」
await load(tpl(undefined));
await selectAndColTab();
s = await titleSel();
report('模板缺省显示「默认」', s?.value === '', `sel=${s?.value}`);

// 5. 写回：面板从「默认」改「隐藏」→ 写 boolean false，表尾无标题
await page.evaluate(() => {
  const sel = [...document.querySelectorAll('.hp-designer-props select')]
    .find((s) => { const f = s.closest('.hp-designer-field'); return f?.dataset.key === 'tableSummaryTitle' || f?.querySelector('label')?.textContent.trim().replace(/\?$/, '') === '底部聚合标题'; });
  if (sel) { sel.value = 'false'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
});
await sleep(300);
const w = await writtenTitle();
const footAfter = await footText();
report('面板改「隐藏」写回 boolean false', w === false, `title=${JSON.stringify(w)}`);
report('写回 false 后表尾无标题', !footAfter.includes('合计'), `foot=${footAfter.slice(0, 30)}`);

// 6. 撤销恢复缺省
await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control');
await sleep(280);
const u = await writtenTitle();
report('撤销恢复缺省（字段消失）', u === '<absent>', `title=${JSON.stringify(u)}`);

report('无页面异常', errors.length === 0, errors.slice(0, 2).join('；'));

console.log(`\n${pass}/${pass + fail} 通过`);
await browser.close();
process.exit(fail ? 1 : 0);
