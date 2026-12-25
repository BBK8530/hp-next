/**
 * 撤销/重做快捷键等价性验收：Ctrl+Shift+Z 与 Ctrl+Y 必须在所有场景都触发重做。
 *
 * 场景：
 *  1. 常规真实按键：Ctrl+Y / Ctrl+Shift+Z（e.key 为 y / Z）
 *  2. 输入法激活：e.key 被改写成 'Process'，但 e.code 仍是 KeyY/KeyZ —— 两键都必须重做
 *
 * 根因：旧实现只用 e.key.toLowerCase() 判断，Shift+字母在输入法下 key 不再是 'z'，
 *       Ctrl+Shift+Z 因此失效而 Ctrl+Y 仍工作 —— 两键不等价。
 * 修法：改用 e.code（物理键位 KeyZ/KeyY）判断，e.key 只给老旧环境用。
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

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const setup = async () => {
  await page.evaluate(() => {
    window.__designer.importTemplate({ panels: [{ width: 210, height: 297, printElements: [
      { options: { left: 40, top: 100, width: 100, height: 40, text: '测试文本' }, printElementType: { type: 'text' } },
    ] }] });
  });
  await wait(180);
  // 选中元素后删除，制造一条可重做的撤销
  await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-el');
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await wait(150);
  await page.keyboard.press('Delete');
  await wait(200);
  await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control');
  await wait(200);
};

const state = async () => page.evaluate(() => ({
  els: document.querySelectorAll('.hp-designer-layer .hp-designer-el').length,
  redoDisabled: document.querySelector('[data-act="redo"]')?.disabled,
}));

// 真实按键重做
const realRedo = async (combo) => {
  const parts = combo.split('+');
  for (const p of parts.slice(0, -1)) await page.keyboard.down(p);
  await page.keyboard.press(parts[parts.length - 1]);
  for (const p of parts.slice(0, -1).reverse()) await page.keyboard.up(p);
  await wait(220);
};

// 合成按键：模拟输入法把 e.key 改写成 Process，e.code 仍保留物理键位
const imeRedo = async (code, shift) => {
  await page.evaluate(({ code, shift }) => {
    window.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Process', code, ctrlKey: true, shiftKey: shift, bubbles: true, cancelable: true,
    }));
  }, { code, shift });
  await wait(220);
};

const expectRedo = async (name, fire) => {
  await setup();
  const before = await state();
  await fire();
  const after = await state();
  check(name, before.redoDisabled === false && after.redoDisabled === true && after.els === 0,
    `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
};

// 常规真实按键
await expectRedo('常规 Ctrl+Y 重做', () => realRedo('Control+KeyY'));
await expectRedo('常规 Ctrl+Shift+Z 重做', () => realRedo('Control+Shift+KeyZ'));

// 输入法激活（key=Process）
await expectRedo('输入法激活 Ctrl+Y 仍重做', () => imeRedo('KeyY', false));
await expectRedo('输入法激活 Ctrl+Shift+Z 仍重做', () => imeRedo('KeyZ', true));

await browser.close();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} 通过`);
process.exit(ok === results.length ? 0 : 1);
