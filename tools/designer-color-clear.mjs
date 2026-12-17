/**
 * 颜色控件清空验收：
 *   1) 每个 color 控件旁有「清空」入口，原生拾色器保留；
 *   2) 点清空后模型颜色为 undefined，画布回落到默认色而非透明；
 *   3) 撤销可恢复原色、重做可再清空；
 *   4) 清空后原生拾色器仍可重新选色；
 *   5) 保存的 JSON 不含被清空的颜色键（JSON.stringify 丢掉 undefined）。
 *
 * 运行前提：dev 已在 5178。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1000 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const opts = { left: 60, top: 100, width: 300, height: 60, title: '颜色测试', color: '#e5484d' };
await page.evaluate((o) => {
  window.__designer.importTemplate({ panels: [{ width: 210, height: 297, printElements: [
    { options: { ...o }, printElementType: { type: 'text' } },
  ] }] });
}, opts);
await new Promise((r) => setTimeout(r, 300));
await page.evaluate(() => {
  const el = document.querySelector('.hp-designer-el');
  const r = el.getBoundingClientRect();
  el.dispatchEvent(new MouseEvent('mousedown', {
    bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2,
  }));
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
});
await new Promise((r) => setTimeout(r, 240));

// 颜色控件在「样式」Tab：切过去再读 DOM
await page.evaluate(() => {
  const styleTab = [...document.querySelectorAll('.hp-designer-tab')].find((b) => b.textContent.includes('样式'));
  styleTab?.click();
});
await new Promise((r) => setTimeout(r, 120));

const readField = () => page.evaluate(() => {
  const wrap = document.querySelector('.hp-designer-color');
  const picker = wrap?.querySelector('input[type="color"]');
  const clear = wrap?.querySelector('.hp-designer-color-clear');
  const model = window.__designer.template.panels[0].printElements[0].options;
  return {
    hasWrap: !!wrap,
    hasPicker: !!picker,
    pickerValue: picker?.value ?? null,
    clearLabel: clear?.textContent?.trim() ?? null,
    clearDisabled: clear?.disabled ?? null,
    color: model.color,
  };
});

// 1) 清空入口存在
let state = await readField();
check('color 控件有包裹容器', state.hasWrap, JSON.stringify(state));
check('color 控件保留原生拾色器', state.hasPicker, JSON.stringify(state));
check('color 控件有清空入口', state.clearLabel === '清空', JSON.stringify(state));
check('初始色已写入模型', state.color === '#e5484d', `color=${state.color}`);
check('已设色时清空按钮可用', state.clearDisabled === false, `disabled=${state.clearDisabled}`);

// 2) 点清空 -> 值 undefined、回落默认色
await page.evaluate(() => document.querySelector('.hp-designer-color-clear')?.click());
await new Promise((r) => setTimeout(r, 200));
state = await readField();
check('清空后模型颜色为 undefined', state.color === undefined, `color=${state.color}`);
check('清空后按钮置灰', state.clearDisabled === true, `disabled=${state.clearDisabled}`);
const renderedColor = await page.evaluate(() => {
  const target = document.querySelector('.hp-designer-el [style*="color"]') || document.querySelector('.hp-designer-el');
  return { targetColor: getComputedStyle(target).color, inline: target.getAttribute('style') || '' };
});
check('清空后画布文字回落到默认色（非透明）',
  renderedColor.targetColor !== 'rgba(0, 0, 0, 0)' && renderedColor.targetColor !== 'transparent',
  JSON.stringify(renderedColor));

// 3) 撤销 / 重做
await page.evaluate(() => window.__designer.undo());
await new Promise((r) => setTimeout(r, 180));
state = await readField();
check('撤销恢复原色', state.color === '#e5484d', `color=${state.color}`);
await page.evaluate(() => window.__designer.redo());
await new Promise((r) => setTimeout(r, 180));
state = await readField();
check('重做再次清空', state.color === undefined, `color=${state.color}`);

// 4) 清空后重新拾色
await page.evaluate(() => {
  const picker = document.querySelector('.hp-designer-color input[type="color"]');
  picker.value = '#1f6feb';
  picker.dispatchEvent(new Event('change', { bubbles: true }));
});
await new Promise((r) => setTimeout(r, 180));
state = await readField();
check('清空后可重新拾色', state.color === '#1f6feb', `color=${state.color}`);

// 5) 保存 JSON 不含已清空的颜色键：再清空一次后检查
await page.evaluate(() => document.querySelector('.hp-designer-color-clear')?.click());
await new Promise((r) => setTimeout(r, 180));
const saved = await page.evaluate(() => window.__designer.toJSON());
check('保存 JSON 不含被清空的 color 键', !/"color"\s*:\s*"#1f6feb"/.test(saved), saved.slice(0, 200));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
