/**
 * 布局完整流程验收：多页缩略条可收起/展开、工具栏窄屏换行不压缩按钮。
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
  await wait();

  // --- 属性面板/右侧栏宽度：宽屏 320px，窄屏 260px ---
  const rightW = () => page.$eval('.hp-designer-right', (el) => Math.round(el.getBoundingClientRect().width));
  report('宽屏属性面板 320px', (await rightW()) === 320, `${await rightW()}px`);

  const canvasPad = () => page.$eval('.hp-designer-canvas-scroll', (el) => {
    const cs = getComputedStyle(el);
    return `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`;
  });
  report('画布滚动区 padding 0 0 16px 0', (await canvasPad()) === '0px 0px 16px 0px', await canvasPad());

  const pagesState = () => page.evaluate(() => {
    const box = document.querySelector('.hp-designer-pages');
    return {
      collapsed: box.classList.contains('is-collapsed'),
      h: Math.round(box.getBoundingClientRect().height),
      thumbs: box.querySelectorAll('.hp-designer-page-thumb').length,
      caret: box.querySelector('.hp-designer-pages-toggle')?.textContent.trim(),
      summary: box.querySelector('.hp-designer-pages-summary')?.textContent.trim() || null,
    };
  });

  // --- 缩略条收起/展开（默认收起）---
  let s = await pagesState();
  report('默认收起，缩略图隐藏', s.collapsed && s.thumbs === 0 && s.caret.includes('▸'), JSON.stringify(s));
  const collapsedH = s.h;
  report('收起态显示页码摘要', !!s.summary && s.summary.includes('1 / 1'), s.summary);

  // 收起态仍可新增页（按钮保留）
  await page.click('.hp-designer-pages .hp-designer-page-add');
  await wait();
  const panelCount = await page.evaluate(() => window.__designerTemplate.panels.length);
  report('收起态仍可＋新增页', panelCount === 2 && (await pagesState()).summary.includes('2 / 2'));

  await page.click('.hp-designer-pages-toggle');
  await wait();
  s = await pagesState();
  report('点「▸ 页面」展开，缩略图恢复', !s.collapsed && s.thumbs === 2 && s.caret.includes('▾'), JSON.stringify(s));
  report('展开后高度显著增大', s.h > collapsedH * 2, `${collapsedH}px -> ${s.h}px`);

  await page.click('.hp-designer-pages-toggle');
  await wait();
  s = await pagesState();
  report('再点「▾ 页面」收起，缩略图隐藏', s.collapsed && s.thumbs === 0 && s.caret.includes('▸'), JSON.stringify(s));

  // --- 工具栏窄屏换行不压缩 ---
  await page.setViewport({ width: 1100, height: 900 });
  await wait();
  const tb = await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-toolbar');
    const undo = el.querySelector('[data-act="undo"]');
    const cs = getComputedStyle(el);
    const r = undo.getBoundingClientRect();
    return {
      wrap: cs.flexWrap, h: Math.round(el.getBoundingClientRect().height),
      undoW: Math.round(r.width), undoH: Math.round(r.height),
      ws: getComputedStyle(undo).whiteSpace,
      overflowX: el.scrollWidth > el.clientWidth,
    };
  });
  report('窄屏属性面板 260px', (await rightW()) === 260, `${await rightW()}px`);
  report('工具栏启用 flex-wrap', tb.wrap === 'wrap', tb.wrap);
  report('窄屏换行成两行（高度增加）', tb.h > 60, `${tb.h}px`);
  report('按钮不被压缩（撤销宽高正常、nowrap）', tb.undoW >= 40 && tb.undoH <= 34 && tb.ws === 'nowrap', JSON.stringify(tb));
  report('工具栏无横向溢出', !tb.overflowX);

  // 按钮文字恢复正常横向：撤销按钮文字宽度不应等于单字宽
  const undoTextW = await page.$eval('[data-act="undo"]', (el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return Math.round(range.getBoundingClientRect().width);
  });
  report('按钮文字横向显示（非竖排单字）', undoTextW >= 24, `文字宽 ${undoTextW}px`);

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
