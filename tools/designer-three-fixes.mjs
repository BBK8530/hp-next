/**
 * 三项属性面板修复验收：
 *   1) 长文本「测试数据」独占整行；
 *   2) 宽/高不接受负值（限制到 0）；位置坐标仍可为负；
 *   3) 每个元素面板只有一个旋转入口，落在「样式」Tab、绑 rotate；
 *      程序化写入 transform 不再改变画布角度（旧模板残留不造假象）。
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

const OPTS = {
  text: { left: 60, top: 100, width: 300, height: 40, title: '文本' },
  longText: { left: 60, top: 100, width: 300, height: 80, title: '长文本' },
  seal: { left: 60, top: 100, width: 100, height: 100, text: '测试印章' },
  barcode: { left: 60, top: 100, width: 200, height: 60 },
  qrcode: { left: 60, top: 100, width: 100, height: 100 },
  image: { left: 60, top: 100, width: 200, height: 120 },
  rect: { left: 60, top: 100, width: 200, height: 100 },
  oval: { left: 60, top: 100, width: 200, height: 100 },
  html: { left: 60, top: 100, width: 200, height: 100 },
};
const load = async (type) => {
  await page.evaluate((type, opts) => {
    window.__designer.importTemplate({ panels: [{ width: 210, height: 297, printElements: [
      { options: { ...opts }, printElementType: { type } },
    ] }] });
  }, type, OPTS[type]);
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
};

// ——— 1) 长文本测试数据整行 ———
await load('longText');
const tdRow = await page.evaluate(() => {
  const f = document.querySelector('.hp-designer-props .hp-designer-field[data-key="testData"]');
  return { has: !!f, isRow: f?.classList.contains('is-row') ?? false, label: f?.querySelector('label')?.textContent ?? '' };
});
check('长文本：测试数据字段存在', tdRow.has, JSON.stringify(tdRow));
check('长文本：测试数据独占整行（is-row）', tdRow.isRow, JSON.stringify(tdRow));

// ——— 2) 宽高非负、坐标可为负 ———
await load('rect');
const setNum = async (key, val) => {
  await page.evaluate((key, val) => {
    const input = document.querySelector(`.hp-designer-props input[data-prop-key="${key}"]`);
    input.value = String(val);
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, key, val);
  await new Promise((r) => setTimeout(r, 200));
  return page.evaluate((key) => window.__designer.template.panels[0].printElements[0].options[key], key);
};
const wNeg = await setNum('width', -1.5);
const hNeg = await setNum('height', -2);
check('宽：输入 -1.5 后模型非负', typeof wNeg === 'number' && wNeg >= 0, `width=${wNeg}`);
check('高：输入 -2 后模型非负', typeof hNeg === 'number' && hNeg >= 0, `height=${hNeg}`);
const lNeg = await setNum('left', -30);
check('X位置：仍允许负值（不受宽高限制影响）', Number(lNeg) === -30, `left=${lNeg}`);

// ——— 3) 每个元素只有一个旋转入口，且在样式 Tab ———
const rotateControls = () => page.evaluate(() => {
  const out = [];
  [...document.querySelectorAll('.hp-designer-tab')].forEach((tab) => {
    tab.click();
    for (const f of document.querySelectorAll('.hp-designer-props .hp-designer-field')) {
      const label = f.querySelector('label')?.textContent ?? '';
      const key = f.dataset.key ?? '';
      if (label.includes('旋转') || key === 'rotate' || key === 'transform' || key === 'rotation') {
        out.push({ tab: tab.textContent.trim(), label, key });
      }
    }
  });
  return out;
});
const matrixAngle = (m) => {
  const hit = /matrix\(([^)]+)\)/.exec(m || '');
  if (!hit) return 0;
  const [a, b] = hit[1].split(',').map(Number);
  return Math.round((Math.atan2(b, a) * 180) / Math.PI * 100) / 100;
};
for (const type of Object.keys(OPTS)) {
  await load(type);
  const ctrls = await rotateControls();
  check(`${type}：面板只有一个旋转控件`, ctrls.length === 1, JSON.stringify(ctrls));
  check(`${type}：旋转控件在样式 Tab、绑 rotate`,
    ctrls.length === 1 && ctrls[0].tab.includes('样式') && ctrls[0].key === 'rotate',
    JSON.stringify(ctrls[0] ?? null));
  // 程序化写 transform，画布角度不应变化
  await page.evaluate(() => window.__designer.updateOption('rotate', 30));
  await new Promise((r) => setTimeout(r, 200));
  const before = await page.evaluate(() => getComputedStyle(document.querySelector('.hp-designer-el')).transform);
  await page.evaluate(() => window.__designer.updateOption('transform', 45));
  await new Promise((r) => setTimeout(r, 200));
  const after = await page.evaluate(() => getComputedStyle(document.querySelector('.hp-designer-el')).transform);
  check(`${type}：写 transform 不改变画布角度`, matrixAngle(before) === matrixAngle(after),
    `${matrixAngle(before)}° → ${matrixAngle(after)}°`);
}

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
if (failed) process.exitCode = 1;
