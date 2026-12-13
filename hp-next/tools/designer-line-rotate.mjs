/**
 * 横线/竖线的旋转入口验收。
 *
 * 背景：这对元素的「样式」Tab 曾同时有「旋转角度」(transform) 与「高级」Tab 的
 * 「旋转」(rotate)。画布外壳只读 rotate，transform 改了画布没反应，两处入口打架。
 * 现在只留样式 Tab 的 rotate，本脚本守三件事：
 *   1) 面板里只剩一个旋转控件，且落在样式 Tab、绑 rotate；
 *   2) 改它（面板输入 / API）画布真的转；
 *   3) 程序化写入 transform 也不会让画布转（旧模板残留不制造假象）。
 *
 * 运行前提：dev 已在 5178。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1000 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const load = async (type) => {
  await page.evaluate((type) => {
    window.__designer.importTemplate({ panels: [{ width: 210, height: 297, printElements: [
      { options: { left: 60, top: 120, width: 300, height: 4, title: '线', borderStyle: 'solid', borderWidth: 1.5 }, printElementType: { type } },
    ] }] });
  }, type);
  await new Promise((r) => setTimeout(r, 320));
  // 点选该元素（线很细，直接派发 mousedown 到元素上）
  await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-el');
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2,
    }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 260));
};

/** 按 Tab 汇总所有「带旋转含义」的控件 */
const rotateControls = () => page.evaluate(() => {
  const out = [];
  [...document.querySelectorAll('.hp-designer-tab')].forEach((tab) => {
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

const canvasTransform = () => page.evaluate(() => getComputedStyle(document.querySelector('.hp-designer-el')).transform);

/** 从 matrix(a,b,c,d,e,f) 反解角度 */
const matrixAngle = (m) => {
  const hit = /matrix\(([^)]+)\)/.exec(m);
  if (!hit) return null;
  const [a, b] = hit[1].split(',').map(Number);
  return Math.round((Math.atan2(b, a) * 180) / Math.PI * 100) / 100;
};

for (const type of ['hline', 'vline']) {
  await load(type);
  const ctrls = await rotateControls();
  check(`${type}：面板只剩一个旋转控件`,
    ctrls.length === 1, JSON.stringify(ctrls));
  check(`${type}：这个控件在样式 Tab、绑 rotate`,
    ctrls.length === 1 && ctrls[0].tab === '样式' && ctrls[0].key === 'rotate',
    JSON.stringify(ctrls[0] ?? null));
  check(`${type}：样式 Tab 不再有「旋转角度」(transform)`,
    !ctrls.some((c) => c.key === 'transform' || c.label.includes('旋转角度')),
    JSON.stringify(ctrls.map((c) => c.label)));

  // rotateControls() 会依次点完所有 Tab，最后停在「高级」；先切回「样式」再输入
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.hp-designer-tab')].find((n) => n.textContent.trim() === '样式');
    tab?.click();
  });
  await new Promise((r) => setTimeout(r, 120));

  // 面板里输入 30 度
  await page.evaluate(() => {
    const input = document.querySelector('.hp-designer-props [data-key="rotate"] input');
    if (!input) return;
    input.value = '30';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 320));
  const m30 = await canvasTransform();
  check(`${type}：面板输入 rotate=30 后画布真的转 30°`,
    matrixAngle(m30) === 30, `${m30} → ${matrixAngle(m30)}°`);
  const stored = await page.evaluate(() => window.__designerTemplate.panels[0].printElements[0].options.rotate);
  check(`${type}：rotate 写回模板 JSON`, Number(stored) === 30, `rotate=${stored}`);

  // 程序化写入 transform（模拟旧模板残留）：画布不应跟着变
  await page.evaluate(() => window.__designer.updateOption('transform', 45));
  await new Promise((r) => setTimeout(r, 320));
  const mAfterT = await canvasTransform();
  check(`${type}：写入 transform=45 后画布角度不变（仍 30°）`,
    matrixAngle(mAfterT) === 30, `${mAfterT} → ${matrixAngle(mAfterT)}°`);
}

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL ${f.name} ${f.detail}`);
  process.exit(1);
}
