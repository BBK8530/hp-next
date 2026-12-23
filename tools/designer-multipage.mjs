/**
 * 多页缩略条完整流程验收：增页 / 切页 / 页面隔离 / 删页 / 撤销。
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

  // ── 新增页的默认配置：整页沿用当前页，只有元素清空 ──
  // 拿一份「每个页面级字段都不是默认值」的模板，逐字段比对，避免只比宽高就算过。
  const RICH = {
    panels: [{
      index: 0, width: 297, height: 210, rotate: true,
      paperHeader: 30, paperFooter: 190,
      paperNumberLeft: 100, paperNumberTop: 180, paperNumberDisabled: false,
      paperNumberContinue: false, paperNumberFormat: '第${paperNo}页/共${paperCount}页',
      watermarkOptions: { content: '内部资料', rotate: 30, width: 220, height: 180, fillStyle: 'rgba(255,0,0,0.2)' },
      printElements: [{ options: { left: 20, top: 40, width: 80, height: 20, text: '第一页', fontSize: 10 }, printElementType: { type: 'text', title: '文本' } }],
    }],
  };
  await page.evaluate((t) => window.__designer.importTemplate(t), RICH);
  await wait();
  await page.click('.hp-designer-page-add');
  await wait();
  const rich = await page.evaluate(() => {
    const ps = window.__designerTemplate.panels;
    return {
      p1: { ...ps[0], printElements: ps[0].printElements.length },
      p2: { ...ps[1], printElements: ps[1].printElements.length },
      sameWm: ps[0].watermarkOptions === ps[1].watermarkOptions,
    };
  });
  const CFG = ['width', 'height', 'rotate', 'paperHeader', 'paperFooter', 'paperNumberLeft', 'paperNumberTop',
    'paperNumberDisabled', 'paperNumberContinue', 'paperNumberFormat', 'watermarkOptions'];
  const diff = CFG.filter((k) => JSON.stringify(rich.p1[k]) !== JSON.stringify(rich.p2[k]));
  report('新增页复制当前页的整页配置', diff.length === 0, diff.length ? `差异：${diff.join(',')}` : CFG.join('/'));
  report('新增页只清空元素', rich.p2.printElements === 0 && rich.p1.printElements === 1, `元素 ${rich.p1.printElements} → ${rich.p2.printElements}`);
  report('新增页不带 index（由数组位置决定）', rich.p2.index === undefined, `index=${rich.p2.index}`);
  report('水印是深拷贝（两页不共享对象）', rich.sameWm === false);
  const decor = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    return {
      header: q('.hp-designer-headerline')?.style.top,
      footer: q('.hp-designer-footerline')?.style.top,
      num: q('.hp-designer-pagenum')?.textContent?.trim(),
      numPos: `${q('.hp-designer-pagenum')?.style.left},${q('.hp-designer-pagenum')?.style.top}`,
      wm: !!q('.hp-designer-watermark')?.querySelector('.hp-watermark'),
    };
  });
  report('新页画布装饰跟着复制（页眉/页脚线、页码、水印）',
    decor.header === '30pt' && decor.footer === '190pt' && decor.num === '第1页/共1页'
    && decor.numPos === '100pt,180pt' && decor.wm,
    `${decor.header} / ${decor.footer} / ${decor.num}@${decor.numPos} / 水印=${decor.wm}`);

  // ── 收起态翻页：‹ / › 也能切页，首末页各自禁用 ──
  const THREE = {
    panels: [0, 1, 2].map((i) => ({
      width: 210, height: 297, paperHeader: 20 + i,
      printElements: Array.from({ length: i + 1 }, (_, k) => ({
        options: { left: 20, top: 20 + k * 30, width: 100, height: 20, field: `f${i}${k}` },
        printElementType: { type: 'text' },
      })),
    })),
  };
  await page.evaluate((t) => window.__designer.importTemplate(t), THREE);
  await wait();
  if (!(await page.$eval('.hp-designer-pages', (el) => el.classList.contains('is-collapsed')))) {
    await page.click('.hp-designer-pages-toggle');
    await wait();
  }
  const nav = () => page.evaluate(() => ({
    summary: document.querySelector('.hp-designer-pages-summary')?.textContent?.trim(),
    hasPrev: !!document.querySelector('[data-page-action="prev"]'),
    hasNext: !!document.querySelector('[data-page-action="next"]'),
    prevDisabled: document.querySelector('[data-page-action="prev"]')?.disabled,
    nextDisabled: document.querySelector('[data-page-action="next"]')?.disabled,
    thumbs: document.querySelectorAll('.hp-designer-page-thumb').length,
    domEls: document.querySelectorAll('.hp-designer-layer .hp-el').length,
    header: document.querySelector('.hp-designer-headerline')?.style.top,
  }));
  let n = await nav();
  report('收起态有 ‹ / › 翻页按钮', n.hasPrev && n.hasNext, JSON.stringify(n));
  report('收起态不渲染缩略图（确认真的是收起态）', n.thumbs === 0);
  report('收起态第 1 页：‹ 禁用、› 可用', n.prevDisabled === true && n.nextDisabled === false, `${n.prevDisabled}/${n.nextDisabled}`);
  await page.click('[data-page-action="next"]');
  await wait(200);
  n = await nav();
  report('收起态点 › 切到第 2 页', n.summary === '第 2 / 3 页' && n.domEls === 2, `${n.summary} domEls=${n.domEls}`);
  report('收起态切页后页眉线跟随该页配置', n.header === '21pt', n.header);
  await page.click('[data-page-action="next"]');
  await wait(200);
  n = await nav();
  report('末页时 › 禁用', n.summary === '第 3 / 3 页' && n.nextDisabled === true, `${n.summary} nextDisabled=${n.nextDisabled}`);
  await page.click('[data-page-action="prev"]');
  await wait(200);
  n = await nav();
  report('收起态点 ‹ 回到第 2 页', n.summary === '第 2 / 3 页' && n.domEls === 2, `${n.summary} domEls=${n.domEls}`);
  report('翻页不改页数与各页元素', (await panels()).length === 3 && (await panels()).join(',') === '1,2,3', JSON.stringify(await panels()));
  const navAfter = await nav();
  report('收起态仍保留「＋ 新增页」', !!(await page.$('.hp-designer-pages.is-collapsed [data-page-action="add"]')), `summary=${navAfter.summary}`);
  await page.evaluate((t) => window.__designer.importTemplate(t), { panels: [{ width: 210, height: 297, printElements: [] }] });
  await wait();
  n = await nav();
  report('单页模板：两个翻页按钮都禁用', n.prevDisabled === true && n.nextDisabled === true && n.summary === '第 1 / 1 页', `${n.summary} ${n.prevDisabled}/${n.nextDisabled}`);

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
