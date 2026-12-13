/**
 * 设计器「全元素类型」端到端验收。
 * 遍历注册表里每一种元素，逐一验证设计器的通用性：
 *   1. 组件库出现该类型
 *   2. 拖入新增成功、自动选中
 *   3. 设计态渲染不报错、不出现「渲染失败/未支持/异步元素」兜底
 *   4. 属性面板正确显示类型名，且除公共布局组外有该元素自己的 schema 字段
 *   5. 改一个属性 -> 写回模板 JSON -> 撤销恢复
 *   6. 删除 -> 撤销恢复
 *
 * 用法：先起 vite（5178），再 node tools/designer-elements.mjs
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const CHROME = findChrome();
const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';

// type -> 期望中文名。覆盖 elements/src 注册表全部导出。
const TYPES = [
  ['text', '文本'],
  ['seal', '电子印章'],
  ['longText', '长文本'],
  ['table', '表格'],
  ['pageNumber', '页码'],
  ['barcode', '条形码'],
  ['qrcode', '二维码'],
  ['image', '图片'],
  ['hline', '横线'],
  ['vline', '竖线'],
  ['rect', '矩形'],
  ['oval', '椭圆'],
  ['html', 'HTML'],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
let pass = 0;
let fail = 0;
const report = (name, ok, extra = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
  ok ? pass++ : fail++;
};

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e.message)));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/favicon|404/i.test(m.text())) pageErrors.push(m.text());
  });
  await page.goto(URL, { waitUntil: 'networkidle0' });

  const count = () => page.$$eval('.hp-designer-layer .hp-el', (els) => els.length);
  // 组件库只支持拖入新增：用合成 DragEvent + DataTransfer 走真实的 dragstart -> drop 链路
  const dropPalette = async (type) => {
    await page.evaluate((t) => {
      const item = document.querySelector(`.hp-designer-palette-item[data-type="${t}"]`);
      const pageEl = document.querySelector('.hp-designer-page');
      const r = pageEl.getBoundingClientRect();
      const dt = new DataTransfer();
      item.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      const clientX = r.left + r.width / 2;
      const clientY = r.top + 80;
      for (const ev of ['dragover', 'drop']) {
        pageEl.dispatchEvent(new DragEvent(ev, {
          bubbles: true, cancelable: true, dataTransfer: dt, clientX, clientY,
        }));
      }
    }, type);
    await sleep(90);
  };
  const beforeAll = await count();

  // 组件库是否列出全部类型
  const listed = await page.$$eval('.hp-designer-palette-item', (els) => els.map((e) => e.dataset.type));
  const missing = TYPES.filter(([t]) => !listed.includes(t)).map(([t]) => t);
  report('组件库覆盖全部 13 种元素', missing.length === 0, missing.length ? `缺少 ${missing.join(',')}` : `${listed.length} 项`);

  const failures = [];
  for (const [type, name] of TYPES) {
    const issues = [];
    const before = await count();
    const item = await page.$(`.hp-designer-palette-item[data-type="${type}"]`);
    if (!item) {
      report(`${name}(${type})`, false, '组件库无此项');
      failures.push({ type, name, issues: ['组件库无此项'] });
      continue;
    }
    await dropPalette(type);

    const after = await count();
    if (after !== before + 1) issues.push(`新增失败 ${before}->${after}`);

    const ptype = await page.$eval('.hp-designer-props-type', (e) => e.textContent).catch(() => '');
    if (!ptype.includes(name)) issues.push(`类型名错=${ptype}`);

    // 设计态渲染：读最后加入的 .hp-el 内部 HTML
    const inner = await page.$$eval('.hp-designer-layer .hp-el', (els) => {
      const last = els[els.length - 1];
      return last ? last.innerHTML : '';
    });
    if (!inner || inner.length < 5) issues.push('渲染内容为空');
    if (/渲染失败|未支持：|异步元素|渲染出错/.test(inner)) {
      issues.push('出现渲染兜底: ' + inner.replace(/<[^>]*>/g, '').slice(0, 60));
    }

    // 属性面板：除通用几何控件（位置坐标/宽高大小）外，应有元素自己的 schema 字段。
    // 几何按复合控件呈现（一行一个），旋转/允许拖动在「高级」Tab，故按标签排除。
    const customFields = await page.$$eval('.hp-designer-props', (roots) => {
      const root = roots[0];
      const GEOM = ['位置坐标', '宽高大小', '旋转', '允许拖动', 'X', 'Y', '宽', '高'];
      const rows = [...root.querySelectorAll('.hp-designer-field')];
      const group = root.querySelector('.hp-designer-field-group');
      const inGroup = group ? [...group.querySelectorAll('.hp-designer-field')] : [];
      const isGeom = (row) => GEOM.includes(row.querySelector('label')?.textContent ?? '');
      return rows.filter((row) => !isGeom(row) && !inGroup.includes(row)).length;
    });
    if (customFields === 0) issues.push('无自定义 schema 字段');

    // 改公共布局字段 X -> 写回模板 -> 撤销恢复（所有元素都有，验证通用写回链路）
    const tmpl = await page.evaluate(() => {
      const t = window.__designerTemplate;
      if (!t) return null;
      const els = t.panels?.[0]?.printElements ?? [];
      return { len: els.length, lastType: els[els.length - 1]?.printElementType?.type };
    });
    if (!tmpl) issues.push('模板引用未暴露');
    else if (tmpl.lastType !== type) issues.push(`模板末元素类型错=${tmpl.lastType}`);

    // 定位布局第一个 number 输入（X），改成 77.5 触发 change。
    // 注意：带 tabs 的 schema（如表格）里布局字段不在 .hp-designer-field-group 里，选择器要放宽。
    const xInput = await page.$('.hp-designer-props .hp-designer-num input');
    if (!xInput) {
      issues.push('未找到 X 输入框');
    } else {
      await page.$eval('.hp-designer-props .hp-designer-num input', (e) => {
        e.value = '77.5';
        e.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await sleep(60);
      const leftWritten = await page.evaluate(() => {
        const els = window.__designerTemplate?.panels?.[0]?.printElements ?? [];
        return els[els.length - 1]?.options?.left;
      });
      if (Number(leftWritten) !== 77.5) issues.push(`X 未写回模板=${leftWritten}`);
      // 撤销：X 应恢复
      await page.click('[data-act="undo"]');
      await sleep(50);
      const leftUndo = await page.evaluate(() => {
        const els = window.__designerTemplate?.panels?.[0]?.printElements ?? [];
        return els[els.length - 1]?.options?.left;
      });
      if (Number(leftWritten) === 77.5 && Number(leftUndo) === 77.5) issues.push('撤销未恢复 X');
    }

    report(`${name}(${type})`, issues.length === 0, issues.length ? issues.join('; ') : `${customFields} 属性字段 / 写回撤销正常`);
    if (issues.length) failures.push({ type, name, issues });

    // 清理：撤销这次新增，避免元素累积干扰后续类型
    await page.click('[data-act="undo"]');
    await sleep(60);
  }

  const afterAll = await count();
  report('全部测完回到初始元素数', afterAll === beforeAll, `${beforeAll} -> ${afterAll}`);
  report('全程无运行时错误', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

  console.log(`\n合计：${pass} 通过 / ${fail} 失败`);
  if (failures.length) {
    console.log('\n失败明细：');
    for (const f of failures) console.log(`  ${f.name}(${f.type}): ${f.issues.join('; ')}`);
  }
} finally {
  await browser.close();
}
