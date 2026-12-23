/**
 * 强制分页验收（用户实模板）：入库/出库两表 + 中间"文本"元素设 pageBreak。
 * 覆盖：排版层、设计器预览层、在 UI 上改属性。任一路径不产生新页即失败。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const colText = (title, field, width, extra = {}) => ({ title, field, width, checked: true, ...extra });
const T = (n) => Array.from({ length: n }, (_, i) => ({
  seq: String(i + 1), code: `C${i}`, name: `物料${i}`, spec: `S${i}`, qty: String(i), unit: '个',
  orderNo: `O${i}`, handler: `张${i}`, note: `N${i}`,
}));
const buildTpl = (pageBreak) => ({
  panels: [{
    index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 780,
    printElements: [
      { options: { left: 20, top: 24, width: 555, height: 24, title: '入库明细', fontSize: 12, fontWeight: '700', textAlign: 'center' }, printElementType: { type: 'text', title: '标题' } },
      { options: { left: 20, top: 56, width: 555, height: 97, field: 'inbound', fontSize: 9, cellPadding: 1.5, tableHeaderRepeat: 'true',
        columns: [[colText('序号', 'seq', 45, { align: 'center', tableTextType: 'sequence' }), colText('物料编码', 'code', 110, { align: 'center' }), colText('物料名称', 'name', 160), colText('规格', 'spec', 100), colText('数量', 'qty', 70, { align: 'right', tableSummary: 'sum' }), colText('单位', 'unit', 70, { align: 'center' })]] }, printElementType: { type: 'table', title: '入库明细表' } },
      { options: { left: 20, top: 300, width: 555, height: 24, title: '出库明细', fontSize: 12, fontWeight: '700', textAlign: 'center' }, printElementType: { type: 'text', title: '标题' } },
      { options: { left: 20, top: 332, width: 555, height: 93, field: 'outbound', fontSize: 9, cellPadding: 1.5, tableHeaderRepeat: 'true', tableHeaderBackground: '#e8eef7',
        columns: [[colText('序号', 'seq', 45, { align: 'center', tableTextType: 'sequence' }), colText('出库单号', 'orderNo', 130, { align: 'center' }), colText('物料名称', 'name', 160), colText('数量', 'qty', 70, { align: 'right', tableSummary: 'sum' }), colText('经手人', 'handler', 80, { align: 'center' }), colText('备注', 'note', 70, { align: 'center' })]] }, printElementType: { type: 'table', title: '出库明细表' } },
      { options: { fontSize: 9, fontWeight: '400', textAlign: 'left', color: '#000000', textContentVerticalAlign: 'middle', left: 183.5, top: 197, width: 160, height: 20, title: '文本', ...(pageBreak ? { pageBreak: true } : {}) }, printElementType: { type: 'text', title: '文本' } },
    ],
  }],
});

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1100 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });
await page.click('[data-act="preview"]');
await new Promise((r) => setTimeout(r, 250));

const render = async (tpl, n) => {
  const data = JSON.stringify({ inbound: T(n), outbound: T(n) });
  await page.evaluate((tpl, data) => {
    window.__designer.importTemplate(JSON.parse(JSON.stringify(tpl)));
    const el = document.querySelector('[data-p="data"]');
    if (el) { el.value = data; el.dispatchEvent(new Event('input', { bubbles: true })); }
  }, tpl, data);
  await new Promise((r) => setTimeout(r, 250));
  await page.click('[data-p="apply"]');
  await new Promise((r) => setTimeout(r, 700));
  return page.evaluate(() => {
    const pages = [...document.querySelectorAll('[data-p="stage"] .hp-page')];
    return {
      pages: pages.length,
      layout: pages.map((pg) => [...pg.querySelectorAll('.hp-el')]
        .map((e) => ({ t: e.textContent.trim(), y: parseFloat(e.style.top) || 0 }))
        .filter((x) => ['入库明细', '出库明细', '文本'].includes(x.t))),
    };
  });
};
const pageOf = (layout, title) => layout.findIndex((els) => els.some((e) => e.t === title));
const yOf = (layout, p, title) => layout[p]?.find((e) => e.t === title)?.y;

for (const [label, n] of [['空数据', 0], ['20 行', 20]]) {
  const on = await render(buildTpl(true), n);
  const pIn = pageOf(on.layout, '入库明细');
  const pMid = pageOf(on.layout, '文本');
  const pOut = pageOf(on.layout, '出库明细');
  check(`${label}：文本与入库表不同页（分页在入库表之后触发）`, pMid > pIn,
    `入库p${pIn} 文本p${pMid}`);
  check(`${label}：文本与出库内容同页（视觉 top=197 排在出库 top=300 前）`, pMid === pOut,
    `文本p${pMid} 出库p${pOut}`);
  check(`${label}：文本落在正文顶部 y≈0`, Math.abs(yOf(on.layout, pMid, '文本')) <= 0.6,
    `y=${yOf(on.layout, pMid, '文本')}`);
  // 同页内按视觉顺序：文本(top197) 应排在出库标题(top300) 之前
  const midY = yOf(on.layout, pMid, '文本'), outY = yOf(on.layout, pMid, '出库明细');
  check(`${label}：同页内文本排在出库标题之上`, midY < outY, `文本y=${midY} 出库y=${outY}`);
}

// 在 UI 上验证：关掉 pageBreak 导入（空数据，全在一页）→ 属性面板设「是」→ 文本被推到新的一页
const uiBefore = await render(buildTpl(false), 0);
check('UI 前：空数据不设分页文本与入库同页', pageOf(uiBefore.layout, '文本') === pageOf(uiBefore.layout, '入库明细'),
  `文本p${pageOf(uiBefore.layout, '文本')} 入库p${pageOf(uiBefore.layout, '入库明细')}`);
const pos = await page.evaluate(() => {
  const el = [...document.querySelectorAll('.hp-designer-el')].find((e) => e.getAttribute('data-key') === 'e18')
    || [...document.querySelectorAll('.hp-designer-el')].find((e) => e.textContent.trim() === '文本');
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
await page.mouse.click(pos.x, pos.y);
await new Promise((r) => setTimeout(r, 200));
await page.evaluate(() => {
  const t = [...document.querySelectorAll('.hp-designer-tab')].find((n) => n.textContent.includes('高级'));
  if (t) t.click();
});
await new Promise((r) => setTimeout(r, 200));
await page.evaluate(() => {
  const s = document.querySelector('.hp-designer-props [data-key="pageBreak"] select');
  s.value = 'true'; s.dispatchEvent(new Event('change', { bubbles: true }));
});
await new Promise((r) => setTimeout(r, 200));
const written = await page.evaluate(() => window.__designer.template.panels[0].printElements[4].options.pageBreak);
check('UI 设「是」写回模板', written === true, `pageBreak=${JSON.stringify(written)}`);
await page.click('[data-p="apply"]');
await new Promise((r) => setTimeout(r, 700));
const afterUi = await page.evaluate(() => {
  const pages = [...document.querySelectorAll('[data-p="stage"] .hp-page')];
  return {
    pages: pages.length,
    layout: pages.map((pg) => [...pg.querySelectorAll('.hp-el')].map((e) => e.textContent.trim())),
  };
});
const uiIn = afterUi.layout.findIndex((els) => els.includes('入库明细'));
const uiMid = afterUi.layout.findIndex((els) => els.includes('文本'));
check('UI 改属性后：文本被推到入库表之后的新页', uiMid > uiIn,
  `入库p${uiIn} 文本p${uiMid} pages=${afterUi.pages}`);

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
if (failed) process.exitCode = 1;
