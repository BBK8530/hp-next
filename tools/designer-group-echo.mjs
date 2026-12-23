/**
 * 分组函数显示验收（group-demo：groupFields 在 printElementType，
 * groupFormatter/groupFooterFormatter 在 options —— 混合存放）。
 *
 * 参照实现读 `options[name] || printElementType[name]`，设计器必须两处都认，
 * 否则官方模板自带的分组函数显示为空、编辑后也写错地方。
 *
 * 运行前提：dev server 已在 5178 端口启动。
 *   node tools/designer-group-echo.mjs
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL_FIXTURE
  ?? 'http://localhost:5178/designer.html?fixture=group-demo';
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
await page.waitForFunction('window.__ready === true', { timeout: 15000 }).catch(() => {});
await sleep(400);

await page.evaluate(() => {
  const el = document.querySelector('.hp-designer-layer .hp-el[data-key] table')
    ?? document.querySelector('.hp-designer-layer .hp-el[data-key]');
  if (el) el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 100 }));
});
await sleep(220);
await page.evaluate(() => {
  [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')]
    .find((t) => t.textContent.trim() === '高级')?.click();
});
await sleep(220);

const readFields = () => page.evaluate(() => {
  const fields = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')];
  const val = (label) => {
    const f = fields.find((x) => x.querySelector('label')?.textContent.trim() === label);
    return f?.querySelector('textarea,input,select')?.value ?? null;
  };
  return {
    labels: fields.map((x) => x.querySelector('label')?.textContent.trim()),
    groupFormatter: val('分组头格式化函数'),
    groupFooter: val('分组脚格式化函数'),
  };
});

// 先看模板里函数分别存在哪
const src = await page.evaluate(() => {
  const j = window.__designer.toJSON ? JSON.parse(window.__designer.toJSON()) : window.__designerTemplate;
  for (const p of j.panels) for (const e of p.printElements ?? []) {
    if (e.options?.groupFormatter || e.printElementType?.groupFields) {
      return {
        optGF: (e.options?.groupFormatter ?? '').length,
        typeFields: e.printElementType?.groupFields ?? null,
      };
    }
  }
  return null;
});
report('group-demo 分组函数混合存放', !!src && src.optGF > 0 && !!src.typeFields, JSON.stringify(src));

const f = await readFields();
report('options 上的分组头格式化函数显示', (f.groupFormatter ?? '').length > 0,
  `len=${(f.groupFormatter ?? '').length} labels=${f.labels.join('|')}`);
report('options 上的分组脚格式化函数显示', (f.groupFooter ?? '').length > 0, `len=${(f.groupFooter ?? '').length}`);

// 编辑后写回 options（值原本就在 options），不能搬到 printElementType
await page.evaluate(() => {
  const fields = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')];
  const ta = fields.find((x) => x.querySelector('label')?.textContent.trim() === '分组头格式化函数')?.querySelector('textarea.hp-designer-code');
  if (ta) { ta.value = 'function(){ return "G-EDIT" }'; ta.dispatchEvent(new Event('change', { bubbles: true })); }
});
await sleep(220);
const written = await page.evaluate(() => {
  const j = window.__designer.toJSON ? JSON.parse(window.__designer.toJSON()) : window.__designerTemplate;
  for (const p of j.panels) for (const e of p.printElements ?? []) {
    if (e.options?.groupFormatter === 'function(){ return "G-EDIT" }') return 'options';
    if (e.printElementType?.groupFormatter === 'function(){ return "G-EDIT" }') return 'printElementType';
  }
  return 'none';
});
report('编辑分组函数写回原位置 options', written === 'options', `in=${written}`);

report('无页面异常', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(`\n${pass}/${pass + fail} 通过`);
if (fail) process.exitCode = 1;
