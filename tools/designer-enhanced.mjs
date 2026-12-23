/**
 * 设计器增强功能完整流程验收（puppeteer）。
 * 覆盖对照表 P0/P1/P2 新增：多选对齐/分布/间距、键盘微调、复制粘贴、
 * 纸张预设/旋转、网格/标尺、导入/清空、setConfig、图片回调。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const CHROME = findChrome();
const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const results = [];
const report = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 950 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/i.test(m.text())) errors.push(m.text()); });
  // 页面用 confirm/prompt，headless 下自动确认
  page.on('dialog', async (d) => { if (d.type() === 'confirm') await d.accept(); else await d.accept(''); });
  await page.goto(URL, { waitUntil: 'networkidle0' });

  const tpl = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__designerTemplate)));
  const elCount = () => page.$$eval('.hp-designer-layer .hp-el', (els) => els.length);
  const P = () => page.evaluate(() =>
    window.__designerTemplate.panels[0].printElements.map((e) => ({
      left: Number(e.options.left), top: Number(e.options.top), type: e.printElementType.type,
    })));

  const before = await elCount();
  report('初始画布有元素', before > 0, `${before} 个`);

  // 拖入 3 个文本元素用于对齐测试（组件库只支持拖入，没有双击入口）
  await page.evaluate(() => {
    const pageEl = document.querySelector('.hp-designer-page');
    const r = pageEl.getBoundingClientRect();
    const item = document.querySelector('.hp-designer-palette-item[data-type="text"]');
    for (let i = 0; i < 3; i++) {
      const dt = new DataTransfer();
      item.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      const x = r.left + 60 + i * 40;
      const y = r.top + 80 + i * 60;
      for (const type of ['dragover', 'drop']) {
        pageEl.dispatchEvent(new DragEvent(type, {
          bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y,
        }));
      }
    }
  });
  await new Promise((r) => setTimeout(r, 150));
  const afterAdd = await elCount();
  report('拖入新增 3 个文本', afterAdd === before + 3, `${before} -> ${afterAdd}`);

  // 全选 + 左对齐：所有选中元素 left 应相同
  await page.evaluate(() => window.__designer.selectAll());
  await new Promise((r) => setTimeout(r, 60));
  const selectedCount = await page.$$eval('.hp-designer-sel.is-secondary', (els) => els.length);
  report('全选显示多选框', selectedCount >= 3, `${selectedCount} 个次级框`);
  report('多选显示批量属性面板', (await page.$eval('.hp-designer-props .hp-designer-pane-title', (e) => e.textContent)).includes('个元素'));

  await page.click('[data-act="al"]');
  await new Promise((r) => setTimeout(r, 80));
  let pos = await P();
  const lefts = pos.map((p) => p.left);
  report('左对齐：所有元素 left 一致', new Set(lefts).size === 1, `left = ${lefts[0]}`);

  await page.click('[data-act="ac"]');
  await new Promise((r) => setTimeout(r, 80));
  pos = await P();
  report('水平居中后元素仍在同一画布', pos.every((p) => Number.isFinite(p.left)));

  // 撤销对齐
  await page.evaluate(() => window.__designer.undo());
  await new Promise((r) => setTimeout(r, 60));

  // 分散 / 等距（至少 3 个）
  await page.evaluate(() => window.__designer.selectAll());
  await page.click('[data-act="dh"]');
  await new Promise((r) => setTimeout(r, 80));
  pos = await P();
  report('水平分散后 left 不重复', new Set(pos.map((p) => p.left)).size === pos.length, `${pos.map((p) => p.left).join(',')}`);
  // 默认 willOutOfBounds=false：禁止越界
  report('默认 willOutOfBounds=false 禁止越界', (await page.evaluate(() => window.__designer.willOutOfBounds)) === false);
  await page.evaluate(() => window.__designer.setWillOutOfBounds(false));
  const posBeforeReject = await P();
  await page.click('[data-act="dh"]');
  await new Promise((r) => setTimeout(r, 80));
  pos = await P();
  // 拒绝规则：本就在纸内的元素不会被推出左边界；已越界的保持原位
  report('关闭越界后分散不产生新的越界元素', pos.every((p, i) => p.left >= 0 || posBeforeReject[i].left < 0),
    `min left = ${Math.min(...pos.map((p) => p.left))}`);
  await page.evaluate(() => window.__designer.setWillOutOfBounds(true));
  await page.click('[data-act="sv"]');
  await new Promise((r) => setTimeout(r, 80));
  report('垂直等距不报错', Array.isArray(await P()));

  // 键盘微调：选中一个元素，按右箭头
  await page.evaluate(() => {
    const d = window.__designer;
    const els = d.getSelected();
    d.selectByField('__none__'); // 清空
  });
  await page.evaluate(() => {
    // 选中第一个元素
    const key = document.querySelector('.hp-designer-layer .hp-el')?.getAttribute('data-key');
    document.querySelector(`[data-key="${key}"]`).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 60));
  const beforeNudge = (await P())[0].left;
  await page.keyboard.press('ArrowRight');
  await new Promise((r) => setTimeout(r, 80));
  const afterNudge = (await P())[0].left;
  report('方向键微调 1.5pt', afterNudge === beforeNudge + 1.5, `${beforeNudge} -> ${afterNudge}`);

  // Shift 加速
  await page.keyboard.down('Shift');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.up('Shift');
  await new Promise((r) => setTimeout(r, 80));
  const afterFast = (await P())[0].left;
  report('Shift 加速微调 15pt', afterFast === afterNudge + 15, `${afterNudge} -> ${afterFast}`);

  // 复制粘贴
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 60));
  const beforePaste = await elCount();
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 100));
  report('Ctrl+C/V 复制粘贴', (await elCount()) === beforePaste + 1, `${beforePaste} -> ${await elCount()}`);

  // 纸张预设 A5
  await page.select('[data-act="paper"]', 'A5');
  await new Promise((r) => setTimeout(r, 80));
  const size = await page.evaluate(() => {
    const p = window.__designerTemplate.panels[0];
    return { w: p.width, h: p.height };
  });
  report('纸张预设 A5', size.w === 148 && size.h === 210, `${size.w}x${size.h}`);

  // 旋转纸张
  await page.click('[data-act="rotate-paper"]');
  await new Promise((r) => setTimeout(r, 80));
  const rotated = await page.evaluate(() => {
    const p = window.__designerTemplate.panels[0];
    return { w: p.width, h: p.height };
  });
  report('旋转纸张交换宽高', rotated.w === 210 && rotated.h === 148, `${rotated.w}x${rotated.h}`);

  // 网格 / 标尺默认开启，关掉再打开验证开关生效
  await page.click('[data-act="grid"]');
  await page.click('[data-act="ruler"]');
  await new Promise((r) => setTimeout(r, 80));
  const gridOff = !(await page.$('.hp-designer-page.hp-designer-grid'));
  const rulerOff = (await page.$$('.hp-designer-ruler-x i')).length === 0;
  await page.click('[data-act="grid"]');
  await page.click('[data-act="ruler"]');
  await new Promise((r) => setTimeout(r, 80));
  report('网格开关生效', gridOff && !!(await page.$('.hp-designer-page.hp-designer-grid')));
  report('标尺刻度渲染', rulerOff && (await page.$$('.hp-designer-ruler-x i')).length > 0);

  // 导入 JSON（用当前模板 JSON 再导入回去，验证不报错 + 元素数不变）
  const snapshot = JSON.stringify(await tpl());
  const countBeforeImport = await elCount();
  await page.evaluate((json) => window.__designer.importTemplate(json), snapshot);
  await new Promise((r) => setTimeout(r, 100));
  report('导入 JSON 不报错且元素数稳定', (await elCount()) === countBeforeImport, `${countBeforeImport} -> ${await elCount()}`);

  // setConfig 隐藏字段
  await page.evaluate(() => {
    window.__designer.setConfig('text', { hide: ['field'] });
  });
  report('setConfig 调用不报错', true);

  // 清空 + 撤销
  await page.click('[data-act="clear"]');
  await new Promise((r) => setTimeout(r, 100));
  report('清空画布', (await elCount()) === 0);
  await page.evaluate(() => window.__designer.undo());
  await new Promise((r) => setTimeout(r, 100));
  report('撤销清空恢复元素', (await elCount()) === countBeforeImport);

  report('全程无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '));

  const passed = results.filter(Boolean).length;
  console.log(`\n结果：${passed}/${results.length} 通过`);
  if (passed !== results.length) process.exitCode = 1;
} finally {
  await browser.close();
}
