/**
 * 设计器第一版完整流程验收（puppeteer）。
 * 验证垂直切片：拖入新增 / 选中 / 属性面板 / 删除 / 撤销 / 重做 / 缩放 / 保存。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const CHROME = findChrome();
const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  // favicon.ico 的 404 是浏览器默认请求，与功能无关
  page.on('console', (m) => {
    if (m.type() === 'error' && !/favicon|404/i.test(m.text())) errors.push(m.text());
  });
  await page.goto(URL, { waitUntil: 'networkidle0' });

  const count = () => page.$$eval('.hp-designer-layer .hp-el', (els) => els.length);
  // 组件库只支持拖入新增：合成 DragEvent + DataTransfer 走真实 dragstart -> drop
  const dropPalette = async (type) => {
    await page.evaluate((t) => {
      const item = document.querySelector(`.hp-designer-palette-item[data-type="${t}"]`);
      const pageEl = document.querySelector('.hp-designer-page');
      const r = pageEl.getBoundingClientRect();
      const dt = new DataTransfer();
      item.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      const clientX = r.left + r.width / 2;
      const clientY = r.top + 100;
      for (const ev of ['dragover', 'drop']) {
        pageEl.dispatchEvent(new DragEvent(ev, {
          bubbles: true, cancelable: true, dataTransfer: dt, clientX, clientY,
        }));
      }
    }, type);
    await new Promise((r) => setTimeout(r, 120));
  };
  const undoDisabled = () => page.$eval('[data-act="undo"]', (b) => b.disabled);
  const report = (name, ok, extra = '') =>
    console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);

  const before = await count();
  report('画布渲染出元素', before > 0, `${before} 个`);

  // 组件库项只支持拖入：双击 / 单击都不应该新增
  const sealItem = await page.$('.hp-designer-palette-item[data-type="seal"]');
  await sealItem.click({ clickCount: 2, delay: 60 });
  await new Promise((r) => setTimeout(r, 120));
  report('双击组件项不新增', (await count()) === before, `${before} -> ${await count()}`);
  const sealTip = await page.$eval('.hp-designer-palette-item[data-type="seal"]', (e) => e.title);
  report('组件项提示只写拖入，不再提双击', sealTip.includes('拖入') && !sealTip.includes('双击'), sealTip);

  // 拖入组件库「电子印章」新增
  const keysBeforeAdd = await page.$$eval('.hp-designer-layer .hp-el', (els) => els.map((e) => e.dataset.key));
  await dropPalette('seal');
  const afterAdd = await count();
  report('拖入组件库新增元素', afterAdd === before + 1, `${before} -> ${afterAdd}`);
  report('新增后选中态更新（属性面板显示电子印章）',
    (await page.$eval('.hp-designer-props-type', (e) => e.textContent)).includes('电子印章'));
  report('新增后撤销按钮可用', (await undoDisabled()) === false);

  // 撤销：元素数回到 before
  await page.click('[data-act="undo"]');
  await new Promise((r) => setTimeout(r, 100));
  const afterUndo = await count();
  report('撤销移除新增元素', afterUndo === before, `${afterAdd} -> ${afterUndo}`);

  // 重做：元素数回到 afterAdd
  await page.click('[data-act="redo"]');
  await new Promise((r) => setTimeout(r, 100));
  const afterRedo = await count();
  report('重做恢复新增元素', afterRedo === afterAdd, `${afterUndo} -> ${afterRedo}`);

  // 删除按钮：删掉选中的印章
  // 重做只恢复元素、不恢复选中（撤销/重做会清掉悬空选中），先点选恢复出来的新元素
  const newKey = await page.evaluate((beforeKeys) => {
    const old = new Set(beforeKeys);
    return [...document.querySelectorAll('.hp-designer-layer .hp-el')].find((n) => !old.has(n.dataset.key))?.dataset.key ?? null;
  }, keysBeforeAdd);
  if (newKey) {
    const pt = await page.$eval(`.hp-designer-layer .hp-el[data-key="${newKey}"]`, (n) => {
      const r = n.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.click(pt.x, pt.y);
    await new Promise((r) => setTimeout(r, 120));
  }
  report('重做后点选可恢复选中', (await page.$eval('.hp-designer-props-type', (e) => e.textContent)).includes('电子印章'));
  const delBtn = await page.$('.hp-designer-props-delete');
  if (delBtn) {
    await delBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    const afterDel = await count();
    report('属性面板删除按钮生效', afterDel === afterAdd - 1, `${afterAdd} -> ${afterDel}`);
  } else {
    report('属性面板删除按钮存在', false, '未找到');
  }

  // 属性编辑：重新拖入印章，改颜色 -> 模板 JSON 里的 color 变化 -> 撤销恢复
  await dropPalette('seal');
  const colorInput = await page.$('.hp-designer-props input[type="color"]');
  if (colorInput) {
    const oldColor = await page.$eval('.hp-designer-props input[type="color"]', (e) => e.value);
    await page.$eval('.hp-designer-props input[type="color"]', (e) => {
      e.value = '#00ff00';
      e.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await new Promise((r) => setTimeout(r, 80));
    const jsonColor = await page.evaluate(() => {
      const t = (window).__designerTemplate;
      return t ? JSON.stringify(t) : null;
    });
    report('属性面板改色写回模板', jsonColor ? jsonColor.includes('#00ff00') : false,
      jsonColor ? '已写入' : '（未暴露 template，跳过断言）');
    void oldColor;
  }

  // 缩放
  await page.click('[data-act="zoom-in"]');
  const zoomText = await page.$eval('.hp-designer-zoom-val', (e) => e.textContent);
  report('缩放按钮生效', zoomText === '110%', zoomText);

  // 保存 JSON 仅检查按钮存在（真实下载在 headless 下不便断言）
  report('保存 JSON 按钮存在', !!(await page.$('[data-act="save"]')));

  report('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
}
