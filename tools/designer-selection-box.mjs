/**
 * 选中框回归：元素 DOM 因属性变更整体重建后，is-selected 类与 overlay 框必须同步。
 *
 * 回归的 bug：给文本/长文本设边框会重建元素 DOM，重建时把当时的选中态写进 class；
 * 之后取消选中 / 换选只重画 overlay、不重建 DOM，蓝框就留在旧元素上，直到拖动才消失。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 1100 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

await page.evaluate(() => {
  window.__designer.importTemplate({
    panels: [{
      width: 210, height: 297, printElements: [
        { options: { left: 60, top: 60, width: 200, height: 30, title: '文本甲', text: '文本甲' }, printElementType: { type: 'text' } },
        { options: { left: 60, top: 140, width: 240, height: 60, title: '长文本乙', text: '长文本乙', borderWidth: 0 }, printElementType: { type: 'longText' } },
        { options: { left: 60, top: 250, width: 160, height: 40, title: '丙', text: '丙' }, printElementType: { type: 'text' } },
        { options: { left: 60, top: 330, width: 160, height: 40, title: '丁', text: '丁' }, printElementType: { type: 'text' } },
      ],
    }],
  });
});
await new Promise((r) => setTimeout(r, 400));

const centerOf = (label) => page.evaluate((label) => {
  const el = [...document.querySelectorAll('.hp-designer-el')].find((n) => (n.textContent || '').trim() === label);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, label);

const clickEl = async (label) => {
  const c = await centerOf(label);
  if (!c) throw new Error(`找不到元素 ${label}`);
  await page.mouse.click(c.x, c.y);
  await new Promise((r) => setTimeout(r, 220));
};

/** 读选中态：overlay 框、带 is-selected 的键、元素描边 */
const read = () => page.evaluate(() => {
  const frames = [...document.querySelectorAll('.hp-designer-sel')].map((n) => ({
    primary: n.classList.contains('is-primary'),
    left: parseFloat(n.style.left), top: parseFloat(n.style.top),
    width: parseFloat(n.style.width), height: parseFloat(n.style.height),
  }));
  const marked = [...document.querySelectorAll('.hp-designer-el.is-selected')].map((n) => n.dataset.key);
  const outlines = [...document.querySelectorAll('.hp-designer-el')].map((n) => {
    const cs = getComputedStyle(n);
    return { key: n.dataset.key, outline: `${cs.outlineStyle}/${cs.outlineWidth}/${cs.outlineColor}` };
  });
  return {
    selected: window.__designer.getSelected().length,
    frames, marked, outlines,
    keys: [...document.querySelectorAll('.hp-designer-el')].map((n) => n.dataset.key),
    texts: [...document.querySelectorAll('.hp-designer-el')].map((n) => (n.textContent || '').trim()),
  };
});

const clickBlank = async () => {
  const pt = await page.evaluate(() => {
    const r = document.querySelector('.hp-designer-page').getBoundingClientRect();
    return { x: r.left + 14, y: r.top + 14 };
  });
  await page.mouse.click(pt.x, pt.y);
  await new Promise((r) => setTimeout(r, 220));
};

const keyOfText = async (label) => {
  const s = await read();
  const i = s.texts.indexOf(label);
  return s.keys[i];
};

// ============ 1) 文本：设边框 -> 取消选中 ============
const kA = await keyOfText('文本甲');
await clickEl('文本甲');
let s = await read();
check('选中文本：overlay 1 框 + 元素带 is-selected', s.frames.length === 1 && s.marked.includes(kA),
  `frames=${s.frames.length} marked=${s.marked.join(',')}`);
// outline 声明为 1pt：现代 Chrome 计算值取整成 1px，Chrome 97 保留 1.32812px（1pt@96dpi），
// 两种都算通过，只校验线型、蓝色与宽度在 1pt 量级。
const isBlueOutline = (outline) => {
  const [style, width, color] = String(outline || '').split('/');
  const w = parseFloat(width);
  const seg = (r, g, b) => new RegExp(`^rgba?\\(${r},\\s*${g},\\s*${b}(?:,|\\s*\\))`).test(color || '');
  return style === 'solid' && w >= 0.9 && w <= 1.4 && seg(31, 111, 235);
};
check('选中文本：元素描边为 1px 蓝线',
  isBlueOutline(s.outlines.find((o) => o.key === kA)?.outline),
  s.outlines.find((o) => o.key === kA)?.outline);

// 标一个探针属性：DOM 被重建后探针会丢，用来证明「设边框确实重建了元素节点」
await page.evaluate((k) => {
  document.querySelector(`.hp-designer-el[data-key="${k}"]`)?.setAttribute('data-probe', '1');
}, kA);
await page.evaluate(() => window.__designer.updateOption('borderLeft', 'solid'));
await page.evaluate(() => window.__designer.updateOption('borderWidth', 1));
await new Promise((r) => setTimeout(r, 300));
const rebuilt = await page.evaluate((k) =>
  !document.querySelector(`.hp-designer-el[data-key="${k}"]`)?.hasAttribute('data-probe'), kA);
check('设边框确实重建了元素 DOM（探针丢失）', rebuilt === true, `rebuilt=${rebuilt}`);
s = await read();
check('设边框后仍选中：overlay 1 框且 class 未被清',
  s.frames.length === 1 && s.marked.includes(kA), `frames=${s.frames.length} marked=${s.marked.join(',')}`);
const borderLeft = await page.evaluate((k) => {
  // 边框写在外壳元素上（core 的 boxStyleOf 拼进 .hp-designer-el 的 inline style）
  const el = document.querySelector(`.hp-designer-el[data-key="${k}"]`);
  const cs = getComputedStyle(el);
  return { w: parseFloat(cs.borderLeftWidth), style: cs.borderLeftStyle };
}, kA);
// 1pt 计算值 1.33px，但 Chrome 对 border 宽度按像素取整，通常是 1px；只要求非 0
check('边框真的画出来了（左边框 solid 且宽度非 0）',
  borderLeft.style === 'solid' && borderLeft.w > 0.9 && borderLeft.w < 1.6,
  `${borderLeft.w}px ${borderLeft.style}`);

await clickBlank();
s = await read();
check('设边框后取消选中：overlay 框清空', s.frames.length === 0, `frames=${s.frames.length}`);
check('设边框后取消选中：is-selected 全部移除', s.marked.length === 0, `marked=${s.marked.join(',') || '(空)'}`);
check('设边框后取消选中：元素描边回到设计态虚线轮廓',
  s.outlines.find((o) => o.key === kA).outline === 'dashed/1px/rgb(206, 188, 188)',
  s.outlines.find((o) => o.key === kA).outline);

// ============ 2) 长文本：同样路径 ============
const kB = await keyOfText('长文本乙');
await clickEl('长文本乙');
await page.evaluate(() => window.__designer.updateOption('borderWidth', 1));
await new Promise((r) => setTimeout(r, 300));
await clickBlank();
s = await read();
check('长文本设边框后取消选中：无残留描边', s.marked.length === 0 && s.frames.length === 0,
  `marked=${s.marked.join(',') || '(空)'} frames=${s.frames.length}`);

// ============ 3) 设边框后改选别的元素：框要跟着换 ============
const kC = await keyOfText('丙');
await clickEl('文本甲');
await page.evaluate(() => window.__designer.updateOption('borderColor', '#ff0000'));
await new Promise((r) => setTimeout(r, 300));
await clickEl('丙');
s = await read();
const frameC = s.frames[0];
check('设边框后换选：只剩新元素的 is-selected', s.marked.length === 1 && s.marked[0] === kC,
  `marked=${s.marked.join(',')}`);
check('设边框后换选：overlay 框落在新元素上（left 60 / top 250）',
  !!frameC && Math.abs(frameC.left - 60) < 0.6 && Math.abs(frameC.top - 250) < 0.6,
  frameC ? `left=${frameC.left} top=${frameC.top}` : 'no frame');

// ============ 4) 拖动别的元素：旧元素描边不应复活 ============
const dCenter = await centerOf('丁');
await page.mouse.move(dCenter.x, dCenter.y);
await page.mouse.down();
await page.mouse.move(dCenter.x + 40, dCenter.y + 30, { steps: 10 });
await page.mouse.up();
await new Promise((r) => setTimeout(r, 250));
s = await read();
check('拖动后：只有被拖元素带 is-selected', s.marked.length === 1 && s.marked[0] === (await keyOfText('丁')),
  `marked=${s.marked.join(',')}`);

// ============ 5) 多选与 Ctrl 取消 ============
await clickEl('文本甲');
const pC = await centerOf('丙');
await page.keyboard.down('Control');
await page.mouse.click(pC.x, pC.y);
await page.keyboard.up('Control');
await new Promise((r) => setTimeout(r, 250));
s = await read();
check('多选 2 个：2 个框（1 主 + 1 副）且两元素都带 class',
  s.frames.length === 2 && s.frames.filter((f) => f.primary).length === 1 && s.marked.length === 2,
  `frames=${s.frames.length} marked=${s.marked.length}`);

await page.keyboard.down('Control');
await page.mouse.click(pC.x, pC.y);
await page.keyboard.up('Control');
await new Promise((r) => setTimeout(r, 250));
s = await read();
check('Ctrl 点掉一个：剩 1 框 1 个 class', s.frames.length === 1 && s.marked.length === 1,
  `frames=${s.frames.length} marked=${s.marked.length}`);

await clickBlank();
s = await read();
check('多选后点空白：全部清空', s.frames.length === 0 && s.marked.length === 0,
  `frames=${s.frames.length} marked=${s.marked.length}`);

// ============ 6) 拖入新增 -> 撤销：悬空 handle 不能留框 ============
const dropPalette = async (type) => {
  await page.evaluate((t) => {
    const item = document.querySelector(`.hp-designer-palette-item[data-type="${t}"]`);
    const pageEl = document.querySelector('.hp-designer-page');
    const r = pageEl.getBoundingClientRect();
    const dt = new DataTransfer();
    item.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    for (const ev of ['dragover', 'drop']) {
      pageEl.dispatchEvent(new DragEvent(ev, {
        bubbles: true, cancelable: true, dataTransfer: dt,
        clientX: r.left + 120, clientY: r.top + 500,
      }));
    }
  }, type);
  await new Promise((r) => setTimeout(r, 300));
};
const elCount = () => page.evaluate(() => document.querySelectorAll('.hp-designer-el').length);

await clickBlank();
const nBeforeAdd = await elCount();
await dropPalette('seal');
s = await read();
check('拖入新增后：新元素被选中（1 框 1 class）', s.frames.length === 1 && s.marked.length === 1,
  `frames=${s.frames.length} marked=${s.marked.length} count=${await elCount()}`);

await page.click('[data-act="undo"]');
await new Promise((r) => setTimeout(r, 300));
s = await read();
check('撤销新增后：元素回到原数量', (await elCount()) === nBeforeAdd, `${nBeforeAdd} -> ${await elCount()}`);
check('撤销新增后：overlay 框清空（不留在空白处）', s.frames.length === 0, `frames=${s.frames.length}`);
check('撤销新增后：getSelected() 为空', s.selected === 0, `selected=${s.selected}`);
check('撤销新增后：属性面板回到页面级，不再显示被删元素的类型',
  await page.evaluate(() => !document.querySelector('.hp-designer-props-type')), '');

await page.click('[data-act="redo"]');
await new Promise((r) => setTimeout(r, 300));
s = await read();
check('重做后：元素回来但不再自动选中（0 框 0 class）',
  (await elCount()) === nBeforeAdd + 1 && s.frames.length === 0 && s.marked.length === 0,
  `count=${await elCount()} frames=${s.frames.length} marked=${s.marked.length}`);

// 选中刚重做出来的元素，用属性面板的删除按钮删掉 -> 撤销恢复
// 印章本身没有文字，按拖入点坐标点选（元素左上角在松手点减去半宽高，点落点附近即命中）
const dropPoint = await page.evaluate(() => {
  const r = document.querySelector('.hp-designer-page').getBoundingClientRect();
  return { x: r.left + 120, y: r.top + 500 };
});
await page.mouse.click(dropPoint.x - 20, dropPoint.y - 10);
await new Promise((r) => setTimeout(r, 250));
s = await read();
check('点选重做出来的印章：1 框', s.frames.length === 1, `frames=${s.frames.length}`);
await page.evaluate(() => document.querySelector('.hp-designer-props-delete')?.click());
await new Promise((r) => setTimeout(r, 300));
s = await read();
check('删除选中元素后：框与 class 一起消失', s.frames.length === 0 && s.marked.length === 0,
  `frames=${s.frames.length} marked=${s.marked.length}`);
await page.click('[data-act="undo"]');
await new Promise((r) => setTimeout(r, 300));
s = await read();
check('撤销删除后：元素恢复且没有残留框', (await elCount()) === nBeforeAdd + 1 && s.frames.length === 0,
  `count=${await elCount()} frames=${s.frames.length}`);

// ============ 7) 换页 / 重绘后不残留 ============
await clickEl('丙');
await page.evaluate(() => window.__designer.addPanel());
await new Promise((r) => setTimeout(r, 400));
s = await read();
check('新增页切走后：旧页元素类随 selection 清空', s.marked.length === 0 && s.frames.length === 0,
  `marked=${s.marked.join(',') || '(空)'} frames=${s.frames.length}`);

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL ${f.name} ${f.detail}`);
  process.exit(1);
}
