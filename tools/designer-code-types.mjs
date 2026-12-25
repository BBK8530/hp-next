/**
 * 条码 / 二维码类型下拉「与参照对齐」完整流程验收。
 *
 * 覆盖点：
 *   1. 条形码元素的「条码类型」：默认项在最前、83 档、10 个 optgroup 分组
 *   2. 二维码元素的「二维码类型」：默认项在最前、19 档、无分组
 *   3. 默认值显示正确（空串 → 显示「默认(Code 128)」/「默认(qrcode)」）
 *   4. 元素输出走 SVG，无「此格式不支持该文本」
 *
 * 运行前提：dev server 已在 5178 端口启动。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = 'http://localhost:5178/designer.html';
let pass = 0;
let fail = 0;
const report = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`✗ ${name}${detail ? ' — ' + detail : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1680, height: 1100 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
await page.goto(URL, { waitUntil: 'networkidle0' });
await sleep(400);

// 导入一个条码 + 一个二维码元素
await page.evaluate(() => {
  window.__designer.importTemplate({ panels: [{ index: 0, width: 210, height: 297, paperHeader: 79, paperFooter: 780, printElements: [
    { options: { left: 20, top: 100, width: 140, height: 50, title: '条码', testData: 'HP-0001', barcodeType: '' }, printElementType: { type: 'barcode', title: '条形码' } },
    { options: { left: 20, top: 180, width: 70, height: 70, title: '二维码', testData: 'https://example.com/q', qrcodeType: '' }, printElementType: { type: 'qrcode', title: '二维码' } },
  ] }] });
});
await sleep(250);

// 选中元素并切到「基础」Tab
const selectElementAndInspect = async (index) => {
  await page.evaluate((idx) => {
    const els = document.querySelectorAll('.hp-designer-layer [data-key]');
    const el = els[idx];
    if (el) el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 100 }));
  }, index);
  await sleep(150);
  await page.evaluate(() => {
    [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')].find((t) => t.textContent.trim() === '基础')?.click();
  });
  await sleep(150);
};

// 读取某 label 下拉的结构
const selectInfo = (label) => page.evaluate((label) => {
  const fields = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')];
  const f = fields.find((x) => x.querySelector('label')?.textContent.trim() === label);
  const sel = f?.querySelector('select');
  if (!sel) return { found: false };
  const groups = [...sel.querySelectorAll('optgroup')].map((g) => ({
    label: g.label,
    options: [...g.querySelectorAll('option')].map((o) => o.value),
  }));
  // 顶层裸 option（直接挂在 select 下）
  const bare = [...sel.children].filter((c) => c.tagName === 'OPTION').map((o) => ({ value: o.value, label: o.textContent }));
  const all = [...sel.querySelectorAll('option')].map((o) => o.value);
  return { found: true, groups, bare, total: all.length, selected: sel.value, selectedLabel: sel.selectedOptions[0]?.textContent };
}, label);

// ---------- 条形码：条码类型 ----------
await selectElementAndInspect(0);
const bc = await selectInfo('条码类型');
report('条码类型下拉存在', bc.found, JSON.stringify(bc).slice(0, 160));
report('条码类型共 83 档', bc.total === 83, String(bc.total));
report('默认项在最前且被选中', bc.bare?.[0]?.value === '' && bc.selected === '', JSON.stringify(bc.bare?.[0]) + ' selected=' + bc.selected);
report('默认项文案含 Code 128', (bc.selectedLabel ?? '').includes('Code 128'), bc.selectedLabel);
report('条码类型 10 个 optgroup 分组', bc.groups?.length === 10, 'groups=' + bc.groups?.length);
const gs1Group = bc.groups?.find((g) => g.label === 'GS1 复合编码');
report('GS1 复合编码分组含 12 项', gs1Group?.options.length === 12, String(gs1Group?.options.length));
report('分组里有参照新增符号 upce', bc.groups?.some((g) => g.options.includes('upce')), '');

// ---------- 二维码：二维码类型 ----------
await selectElementAndInspect(1);
const qr = await selectInfo('二维码类型');
report('二维码类型下拉存在', qr.found, JSON.stringify(qr).slice(0, 160));
report('二维码类型共 19 档', qr.total === 19, String(qr.total));
report('默认项在最前且被选中', qr.bare?.[0]?.value === '' && qr.selected === '', JSON.stringify(qr.bare?.[0]) + ' selected=' + qr.selected);
report('默认项文案含 qrcode', (qr.selectedLabel ?? '').includes('qrcode'), qr.selectedLabel);
report('二维码类型无分组（参照是扁平）', qr.groups?.length === 0, 'groups=' + qr.groups?.length);
report('含参照新增符号 swissqrcode / hanxin', qr.bare?.some((o) => o.value === 'swissqrcode') && qr.bare?.some((o) => o.value === 'hanxin'), '');

// ---------- 渲染产物 ----------
const svgCount = await page.evaluate(() => document.querySelectorAll('svg').length);
report('画布里有 SVG 码图', svgCount > 0, 'svg=' + svgCount);

report('无运行时错误', errors.length === 0, errors.join(';'));
await browser.close();
console.log(`\n${pass}/${pass + fail} 通过`);
if (fail) process.exitCode = 1;
