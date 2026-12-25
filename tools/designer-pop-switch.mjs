/**
 * 回归：属性面板浮层单例切换——单选/多选下拉之间必须「一次点击」直接切换，
 * 不能出现「第一次点被残留的 multiPop 吃掉、要点两次」的问题。
 * 用真实鼠标事件（mousedown→mouseup→click）复现，不靠自证。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const b = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1680, height: 1100 });
await p.goto('http://localhost:5178/designer.html?fixture=group-multi-field', { waitUntil: 'networkidle0' });
await p.waitForFunction('window.__ready===true', { timeout: 15000 }).catch(() => {});
await new Promise(r => setTimeout(r, 400));

await p.evaluate(() => {
  const el = document.querySelector('.hp-designer-layer .hp-el[data-key] table')
    ?? document.querySelector('.hp-designer-layer .hp-el[data-key]');
  if (el) el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 100 }));
});
await new Promise(r => setTimeout(r, 220));
await p.evaluate(() => [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')]
  .find(t => t.textContent.trim() === '高级')?.click());
await new Promise(r => setTimeout(r, 260));

let pass = 0, fail = 0;
const report = (name, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  ok ? pass++ : fail++;
};

const clickField = async (label) => {
  const h = await p.evaluateHandle((label) => {
    const f = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')]
      .find(f => f.querySelector('label')?.textContent.trim().startsWith(label));
    return f?.querySelector('.hp-designer-select-trigger, .hp-designer-multi-trigger');
  }, label);
  const el = h.asElement();
  if (!el) throw new Error(`未找到触发器: ${label}`);
  await el.click(); // 真实鼠标：mousedown → mouseup → click
  await new Promise(r => setTimeout(r, 150));
};
const state = () => p.evaluate(() => ({
  popCount: document.querySelectorAll('.hp-designer-multi-pop').length,
  isSelectPop: !!document.querySelector('.hp-designer-select-pop'),
  openLabels: [...document.querySelectorAll('.hp-designer-props .hp-designer-field')]
    .filter(f => f.querySelector('.hp-designer-select-trigger.is-open, .hp-designer-multi-trigger.is-open'))
    .map(f => f.querySelector('label')?.textContent.trim()),
}));
const check = async (name, label, kind) => {
  const s = await state();
  const openOK = s.popCount === 1 && s.openLabels.length === 1
    && s.openLabels[0].startsWith(label);
  const kindOK = kind === 'select' ? s.isSelectPop : !s.isSelectPop;
  report(name, openOK && kindOK, JSON.stringify(s));
};

const M = '分组字段（多选）';
const S1 = '跨页合并是否清除';
const S2 = '分组序号续编';
const S3 = '拖动方向';

await clickField(S1);
await check(`${S1} 打开`, S1, 'select');

await clickField(M);
await check(`${S1} → 多选：一次点击直接切换`, M, 'multi');

await clickField(S2);
await check(`多选 → ${S2}：一次点击直接切换`, S2, 'select');

await clickField(S3);
await check(`${S2} → ${S3}：一次点击直接切换`, S3, 'select');

await clickField(M);
await check(`${S3} → 多选：一次点击直接切换`, M, 'multi');

// Esc 关闭，确认没有残留单例影响下次打开
await p.keyboard.press('Escape');
await new Promise(r => setTimeout(r, 150));
const afterOutside = await state();
report('Esc 关闭浮层', afterOutside.popCount === 0 && afterOutside.openLabels.length === 0,
  JSON.stringify(afterOutside));
await clickField(M);
await check('关闭后再次打开多选正常', M, 'multi');

await b.close();
console.log(`\n通过 ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
