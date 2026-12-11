/**
 * 页眉线 / 页脚线拖动端到端验收（对齐原始版 axis:'v' + moveUnit:'pt'）。
 */
import puppeteer from 'puppeteer-core';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL = process.env.DESIGNER_URL ?? 'http://127.0.0.1:5178/designer.html';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const results = [];
const report = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};
const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms));

const readLine = (page, cls) => page.$eval(cls, (el) => {
  const r = el.getBoundingClientRect();
  return {
    top: el.style.top, display: getComputedStyle(el).display,
    pe: getComputedStyle(el).pointerEvents,
    x: r.x + r.width / 2, y: r.y + r.height / 2,
  };
});
const panelField = (page, key) => page.evaluate((k) => window.__designerTemplate.panels[0][k], key);
const dragLine = async (page, cls, dyPx) => {
  const l = await readLine(page, cls);
  await page.mouse.move(l.x, l.y);
  await page.mouse.down();
  await page.mouse.move(l.x, l.y + dyPx, { steps: 10 });
  await page.mouse.up();
  await wait();
  return l;
};

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 950 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/i.test(m.text())) errors.push(m.text()); });
  page.on('dialog', async (d) => { await d.accept(); });
  await page.goto(URL, { waitUntil: 'networkidle0' });
  await wait();

  // 两条线可见且可交互（不再 pointer-events:none）
  const header0 = await readLine(page, '.hp-designer-headerline');
  const footer0 = await readLine(page, '.hp-designer-footerline');
  report('页眉线可见且可交互', header0.display === 'block' && header0.pe === 'auto', JSON.stringify(header0));
  report('页脚线可见且可交互', footer0.display === 'block' && footer0.pe === 'auto', JSON.stringify(footer0));

  // 记录元素坐标，拖动线不应影响元素
  const elBefore = await page.evaluate(() => window.__designerTemplate.panels[0].printElements.map((e) => [e.options.left, e.options.top]));

  // 页眉线向下拖 40px
  const headerBefore = await panelField(page, 'paperHeader');
  await dragLine(page, '.hp-designer-headerline', 40);
  const headerAfter = await panelField(page, 'paperHeader');
  const headerElTop = await page.$eval('.hp-designer-headerline', (el) => el.style.top);
  report('页眉线拖动回写 paperHeader', headerAfter > headerBefore, `${headerBefore} -> ${headerAfter}`);
  report('页眉线 DOM 位置跟随更新', headerElTop === `${headerAfter}pt`, headerElTop);

  // 撤销恢复
  await page.evaluate(() => window.__designer.undo());
  await wait();
  report('页眉线拖动可撤销', (await panelField(page, 'paperHeader')) === headerBefore);

  // 页脚线向上拖 40px（先滚动进视口）
  await page.$eval('.hp-designer-footerline', (el) => el.scrollIntoView({ block: 'center' }));
  await wait();
  const footerBefore = await panelField(page, 'paperFooter');
  await dragLine(page, '.hp-designer-footerline', -40);
  const footerAfter = await panelField(page, 'paperFooter');
  report('页脚线拖动回写 paperFooter', footerAfter < footerBefore, `${footerBefore} -> ${footerAfter}`);
  await page.evaluate(() => window.__designer.undo());
  await wait();
  report('页脚线拖动可撤销', (await panelField(page, 'paperFooter')) === footerBefore);
  // 滚回顶部，后面要用页眉线
  await page.$eval('.hp-designer-headerline', (el) => el.scrollIntoView({ block: 'center' }));
  await wait();

  // 元素坐标不受影响
  const elAfter = await page.evaluate(() => window.__designerTemplate.panels[0].printElements.map((e) => [e.options.left, e.options.top]));
  report('拖动页眉/页脚线不影响元素坐标', JSON.stringify(elBefore) === JSON.stringify(elAfter));

  // 拖动线不应改变选中元素（线不是元素，pageEl 空白框选被 stopPropagation 拦截）
  await page.evaluate(() => window.__designer.selectAll());
  await wait();
  const dragStart = await readLine(page, '.hp-designer-headerline');
  await page.mouse.move(dragStart.x, dragStart.y);
  await page.mouse.down();
  await page.mouse.move(dragStart.x, dragStart.y + 12, { steps: 4 });
  await page.mouse.up();
  await wait();
  const stillSelected = await page.$eval('.hp-designer-props .hp-designer-pane-title', (el) => el.textContent);
  report('拖线不清除元素选中（未触发空白框选）', !stillSelected.includes('页面设置'), stillSelected);
  await page.evaluate(() => window.__designer.undo());
  await wait();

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
