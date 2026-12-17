/**
 * 表格移除旋转的验收：面板无旋转控件 + 画布不倾斜（含旧模板残留字段）。
 *
 * 运行前提：dev 在 5178。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 950 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const loadTable = async (extra) => {
  await page.evaluate((extra) => {
    window.__designer.importTemplate({ panels: [{ width: 210, height: 297, printElements: [
      { options: {
        left: 40, top: 100, width: 240, height: 60, title: '表',
        columns: [{ title: '列1', field: 'c1', width: 120 }],
        ...extra,
      }, printElementType: { type: 'table' } },
    ] }] });
  }, extra);
  await new Promise((r) => setTimeout(r, 260));
  await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-el');
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 220));
};

const rotateControls = () => page.evaluate(() => {
  const out = [];
  [...document.querySelectorAll('.hp-designer-tabs .hp-designer-tab')].forEach((tab) => {
    tab.click();
    for (const f of document.querySelectorAll('.hp-designer-props .hp-designer-field')) {
      const label = f.querySelector('label')?.textContent ?? '';
      const key = f.dataset.key ?? '';
      if (label.includes('旋转') || key === 'rotate' || key === 'transform') {
        out.push({ tab: tab.textContent.trim(), label, key });
      }
    }
  });
  return out;
});

const transformOf = () => page.evaluate(() => getComputedStyle(document.querySelector('.hp-designer-el')).transform);
const handlesOf = () => page.evaluate(() => {
  const sel = document.querySelector('.hp-designer-sel.is-primary');
  return sel ? [...sel.querySelectorAll('[data-h]')].map((h) => h.dataset.h) : [];
});

// 干净表格：面板无旋转控件
await loadTable({});
let ctrls = await rotateControls();
check('表格面板没有任何旋转控件（transform/rotate）', ctrls.length === 0, JSON.stringify(ctrls));
check('干净表格画布未旋转', (await transformOf()) === 'none', await transformOf());
const hs = await handlesOf();
check('表格选中框没有旋转手柄 r', !hs.includes('r'), JSON.stringify(hs));
check('表格选中框保留 8 向缩放手柄', ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].every((d) => hs.includes(d)), JSON.stringify(hs));

// 旧模板残留 rotate：画布仍不倾斜
await loadTable({ rotate: 30 });
check('残留 rotate=30 被忽略，画布不倾斜', (await transformOf()) === 'none', await transformOf());

// 旧模板残留 transform：画布仍不倾斜
await loadTable({ transform: 45 });
check('残留 transform=45 被忽略，画布不倾斜', (await transformOf()) === 'none', await transformOf());

await browser.close();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} 通过`);
process.exit(ok === results.length ? 0 : 1);
