/**
 * 强制分页验收：前序表格声明高度远大于实际高度时，给后面的文本设 pageBreak，
 * 预览必须把该文本顶到新的一页正文顶部，而不是留在原页的负坐标上。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({
  executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1100 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

await page.evaluate(() => window.__designer.importTemplate({
  panels: [{
    width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: [
      {
        options: {
          left: 30, top: 80, width: 500, height: 700,
          columns: [[{ title: '列', field: 'v', width: 100 }]],
        },
        printElementType: { type: 'table' },
      },
      { options: { left: 30, top: 300, width: 200, height: 24, title: 'B' }, printElementType: { type: 'text' } },
    ],
  }],
}));
await new Promise((r) => setTimeout(r, 300));

const centerB = await page.evaluate(() => {
  const n = [...document.querySelectorAll('.hp-designer-el')].find((e) => e.textContent.trim() === 'B');
  const r = n.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
await page.mouse.click(centerB.x, centerB.y);
await new Promise((r) => setTimeout(r, 200));
await page.evaluate(() => {
  const tab = [...document.querySelectorAll('.hp-designer-tab')].find((n) => n.textContent.includes('高级'));
  if (tab) tab.click();
});
await new Promise((r) => setTimeout(r, 200));

const sel = '.hp-designer-props [data-key="pageBreak"] select';
check('属性面板有强制分页控件', await page.$(sel) !== null);
await page.evaluate((sel) => {
  const s = document.querySelector(sel);
  s.value = 'true';
  s.dispatchEvent(new Event('change', { bubbles: true }));
}, sel);
await new Promise((r) => setTimeout(r, 200));
const written = await page.evaluate(() => window.__designer.template.panels[0].printElements[1].options.pageBreak);
check('设为「是」写回模板', written === true, `pageBreak=${JSON.stringify(written)}`);

await page.click('[data-act="preview"]');
await new Promise((r) => setTimeout(r, 900));
const preview = await page.evaluate(() => {
  const pages = [...document.querySelectorAll('[data-p="stage"] .hp-page')];
  return {
    status: document.querySelector('[data-p="status"]')?.textContent ?? '',
    pages: pages.length,
    bOnSecond: pages[1]?.textContent?.includes('B') ?? false,
    bY: pages[1] ? [...pages[1].querySelectorAll('.hp-el')].find((n) => n.textContent.trim() === 'B')?.style.top : undefined,
  };
});
check('预览生成 2 页', preview.pages === 2 && preview.status.includes('2'), JSON.stringify(preview));
check('带强制分页的文本落在第 2 页正文顶部', preview.bOnSecond && parseFloat(preview.bY) <= 0.6,
  `bY=${preview.bY}`);

// ——— 场景二：两个跨页表格中间的文本，设强制分页必须额外产生一个空页 ———
const rows = (n) => Array.from({ length: n }, (_, i) => ({ seq: String(i + 1), name: `物料${i + 1}`, qty: String(i) }));
const dataStr = JSON.stringify({ t1: rows(40), t2: rows(10) });
const buildTpl = (pageBreak) => ({
  panels: [{
    width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: [
      { options: { left: 20, top: 24, width: 555, height: 200, field: 't1',
        columns: [[{ title: '序号', field: 'seq', width: 60 }, { title: '名称', field: 'name', width: 200 }, { title: '数量', field: 'qty', width: 80 }]] },
        printElementType: { type: 'table' } },
      { options: { left: 20, top: 300, width: 400, height: 24, title: '中间文本', ...(pageBreak ? { pageBreak: true } : {}) },
        printElementType: { type: 'text' } },
      { options: { left: 20, top: 340, width: 555, height: 200, field: 't2',
        columns: [[{ title: '序号', field: 'seq', width: 60 }, { title: '名称', field: 'name', width: 200 }, { title: '数量', field: 'qty', width: 80 }]] },
        printElementType: { type: 'table' } },
    ],
  }],
});

const dataSel = '[data-p="data"]';
const setPreview = async (tpl, data) => {
  await page.evaluate((tpl, data, dataSel) => {
    window.__designer.importTemplate(tpl);
    const el = document.querySelector(dataSel) || [...document.querySelectorAll('textarea')][0];
    if (el) { el.value = data; el.dispatchEvent(new Event('input', { bubbles: true })); }
    // 记录旧渲染内容供等待判断；预览面板是覆盖右侧的浮层，会盖住顶部「预览/打印」按钮，再次预览前先关闭它
    window.__compatPrevStageHtml = document.querySelector('[data-p="stage"]')?.innerHTML ?? '';
    document.querySelector('[data-p="close"]')?.click();
  }, tpl, data, dataSel);
  await new Promise((r) => setTimeout(r, 250));
  await page.click('[data-act="preview"]');
  await page.waitForFunction(() => {
    const stage = document.querySelector('[data-p="stage"]');
    const s = document.querySelector('[data-p="status"]')?.textContent ?? '';
    return !!stage && stage.innerHTML !== window.__compatPrevStageHtml && /\d+\s*页/.test(s);
  }, { timeout: 10000 }).catch(() => {});
  return page.evaluate(() => ({
    pages: document.querySelectorAll('[data-p="stage"] .hp-page').length,
    status: document.querySelector('[data-p="status"]')?.textContent ?? '',
  }));
};

const base = await setPreview(buildTpl(false), dataStr);
check('两表格夹文本（不设分页）基线页数', base.pages === 2, `pages=${base.pages} status=${base.status}`);
const broke = await setPreview(buildTpl(true), dataStr);
check('两表格夹文本设强制分页后页数 +1（空页叠加生效）', broke.pages === base.pages + 1,
  `base=${base.pages} broke=${broke.pages}`);

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
if (failed) process.exitCode = 1;
