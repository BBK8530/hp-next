/**
 * 页面级装饰端到端验收：页眉/页脚线、自动页码双击、页面设置面板、水印。
 */
import puppeteer from 'puppeteer-core';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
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

  const footer = await page.$eval('.hp-designer-footerline', (el) => ({
    display: getComputedStyle(el).display, top: el.style.top,
  }));
  report('页脚线按 paperFooter 显示', footer.display === 'block' && footer.top === '780pt', JSON.stringify(footer));

  const pageNumText = await page.$eval('.hp-designer-pagenum', (el) => el.textContent);
  report('自动页码占位显示', !!pageNumText && pageNumText.includes('1'), pageNumText);

  await page.$eval('.hp-designer-pagenum', (el) => el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await wait();
  const disabled = await page.evaluate(() => window.__designerTemplate.panels[0].paperNumberDisabled);
  report('双击页码切换隐藏', disabled === true);
  report('禁用态有视觉标记', await page.$eval('.hp-designer-pagenum', (el) => el.classList.contains('is-disabled')));
  await page.evaluate(() => window.__designer.undo());
  await wait();
  report('页码切换可撤销', await page.evaluate(() => !window.__designerTemplate.panels[0].paperNumberDisabled));

  await page.evaluate(() => window.__designer.selectByField('__none__'));
  await wait();
  const title = await page.$eval('.hp-designer-props .hp-designer-pane-title', (el) => el.textContent);
  report('未选中元素时显示页面设置', title.includes('页面设置'), title);
  report('页面设置含页眉线字段', !!(await page.$('.hp-designer-props [data-panel-key="paperHeader"]')));
  report('页面设置含水印字段', !!(await page.$('.hp-designer-props [data-wm-key="content"]')));

  await page.$eval('.hp-designer-props [data-panel-key="paperHeader"]', (el) => {
    el.value = '50';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await wait();
  const header = await page.$eval('.hp-designer-headerline', (el) => ({
    display: getComputedStyle(el).display, top: el.style.top,
  }));
  report('页眉线随 paperHeader 更新', header.display === 'block' && header.top === '50pt', JSON.stringify(header));

  await page.$eval('.hp-designer-props [data-wm-key="content"]', (el) => {
    el.value = '设计器水印';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await wait();
  const wm = await page.evaluate(() => window.__designerTemplate.panels[0].watermarkOptions?.content);
  report('水印内容写回模板', wm === '设计器水印', String(wm));
  const hasWatermark = await page.$eval('.hp-designer-watermark', (el) => el.innerHTML.includes('background-image'));
  report('设计态出现水印图层', hasWatermark);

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
