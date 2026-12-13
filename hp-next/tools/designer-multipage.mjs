/**
 * 多页缩略条端到端验收：增页 / 切页 / 页面隔离 / 删页 / 撤销。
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
const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms));

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 950 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/i.test(m.text())) errors.push(m.text()); });
  page.on('dialog', async (d) => { await d.accept(); });
  await page.goto(URL, { waitUntil: 'networkidle0' });

  const thumbs = () => page.$$eval('.hp-designer-page-thumb', (els) => els.length);
  const active = () => page.$eval('.hp-designer-page-thumb.is-active', (el) => Number(el.dataset.panelIndex));
  const panels = () => page.evaluate(() => window.__designerTemplate.panels.map((p) => (p.printElements ?? []).length));
  const canvasEls = () => page.$$eval('.hp-designer-layer .hp-el', (els) => els.length);

  await wait();
  // 页面管理器默认收起，先展开才能点缩略图切页
  report('页面管理器默认收起', await page.$eval('.hp-designer-pages', (el) => el.classList.contains('is-collapsed')));
  await page.click('.hp-designer-pages-toggle');
  await wait();
  report('展开后只有一页缩略图', await thumbs() === 1);
  report('初始第 1 页高亮', await active() === 0);

  await page.click('.hp-designer-page-add');
  await wait();
  report('＋新增页生成 2 个缩略图', await thumbs() === 2, `panels=${(await panels()).join(',')}`);
  report('新增后自动切到第 2 页', await active() === 1);

  await page.evaluate(() => {
    // 拖入新增（组件库只支持拖入，没有双击入口）
    const item = document.querySelector('.hp-designer-palette-item[data-type="text"]');
    const pageEl = document.querySelector('.hp-designer-page');
    const r = pageEl.getBoundingClientRect();
    const dt = new DataTransfer();
    item.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    const x = r.left + 100;
    const y = r.top + 100;
    for (const type of ['dragover', 'drop']) {
      pageEl.dispatchEvent(new DragEvent(type, {
        bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y,
      }));
    }
  });
  await wait();
  const counts = await panels();
  report('第 2 页新增元素', counts[1] === 1 && counts[0] !== 1, `counts=${counts.join(',')}`);

  await page.click('.hp-designer-page-thumb[data-panel-index="0"]');
  await wait();
  report('点缩略图切回第 1 页', await active() === 0);
  report('第 1 页画布只显示自己的元素', await canvasEls() === (await panels())[0]);

  await page.click('.hp-designer-page-thumb[data-panel-index="1"]');
  await wait();
  report('切回第 2 页元素隔离', await canvasEls() === (await panels())[1]);

  await page.click('.hp-designer-page-thumb[data-panel-index="1"] .hp-designer-page-del');
  await wait();
  report('×删除第 2 页', await thumbs() === 1 && (await panels()).length === 1);

  await page.evaluate(() => window.__designer.undo());
  await wait();
  report('删页可撤销', await thumbs() === 2 && (await panels()).length === 2);

  report('无浏览器报错', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (e) {
  console.error('✗ 脚本异常:', e);
  results.push(false);
} finally {
  await browser.close();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} 通过`);
process.exit(passed === results.length ? 0 : 1);
