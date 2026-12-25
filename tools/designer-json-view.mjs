/**
 * 「查看 JSON」弹窗验收。
 *
 * 覆盖：
 *   1) 工具栏按钮存在，初始弹窗隐藏；
 *   2) 点击打开，内容与 window.__designer.toJSON() 的文本完全一致（去掉高亮标签后）；
 *   3) 五类高亮 span 齐备，键冒号不在 span 内；
 *   4) 用户数据含 <img onerror> 时被转义，不产生可注入标签；
 *   5) 元信息显示页数/元素数/字符数；
 *   6) 关闭按钮、点遮罩、Esc 三种方式都能关；
 *   7) 弹窗打开时设计器快捷键被拦截（Ctrl+Z 不撤销、Delete 不删元素）；
 *   8) 再次打开反映最新编辑（快照实时）。
 *
 * 运行前提：dev 已在 5178。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 950 });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const sel = {
  btn: '[data-act="view-json"]',
  mask: '[data-act="json-mask"]',
  code: '[data-act="json-code"]',
  copy: '[data-act="json-copy"]',
  close: '[data-act="json-close"]',
  meta: '.hp-json-view-meta',
};

// 装一份含特殊字符的两页模板，便于验证转义与页数/元素统计
await page.evaluate(() => {
  window.__designer.importTemplate({ panels: [
    { width: 210, height: 297, printElements: [
      { options: { left: 40, top: 60, width: 200, height: 40, title: '<img src=x onerror=alert(1)>&"引号"',
        testBool: true, testNull: null }, printElementType: { type: 'text' } },
    ] },
    { width: 210, height: 297, printElements: [
      { options: { left: 40, top: 60, width: 100, height: 30 }, printElementType: { type: 'rect' } },
      { options: { left: 40, top: 120, width: 100, height: 30 }, printElementType: { type: 'rect' } },
    ] },
  ] });
});
await new Promise((r) => setTimeout(r, 200));

// ——— 1) 初始态与按钮 ———
const initial = await page.evaluate((s) => {
  const btn = document.querySelector(s.btn);
  const mask = document.querySelector(s.mask);
  return { hasBtn: !!btn, label: btn?.textContent?.trim(), hidden: mask?.hidden, role: document.querySelector('.hp-json-view')?.getAttribute('role') };
}, sel);
check('工具栏有「查看 JSON」按钮', initial.hasBtn && initial.label === '查看 JSON', JSON.stringify(initial));
check('弹窗初始隐藏', initial.hidden === true, String(initial.hidden));
check('弹窗用 dialog 角色', initial.role === 'dialog', String(initial.role));

// ——— 2) 打开与内容一致 ———
await page.click(sel.btn);
await new Promise((r) => setTimeout(r, 150));
const opened = await page.evaluate((s) => {
  const mask = document.querySelector(s.mask);
  const code = document.querySelector(s.code);
  // 取 innerText 等价于去标签后的纯文本（pre/code 保留缩进换行）
  return {
    hidden: mask.hidden,
    text: code.innerText,
    json: window.__designer.toJSON(),
    meta: document.querySelector(s.meta).textContent,
  };
}, sel);
check('点击后弹窗打开', opened.hidden === false);
check('显示内容与设计器 toJSON 完全一致', opened.text.trim() === opened.json.trim(),
  `len=${opened.text.length} vs ${opened.json.length}`);
check('元信息含页数/元素数/字符数', /2 页 · 3 元素 · \d+ 字符/.test(opened.meta), opened.meta);

// ——— 3) 高亮 token ———
const hl = await page.evaluate((s) => {
  const code = document.querySelector(s.code);
  const cls = (c) => code.querySelectorAll(`.${c}`).length;
  return {
    key: cls('hp-json-key'), str: cls('hp-json-str'), num: cls('hp-json-num'),
    bool: cls('hp-json-bool'), null: cls('hp-json-null'),
    // 键 span 的文本不应含冒号
    keyHasColon: [...code.querySelectorAll('.hp-json-key')].some((n) => n.textContent.includes(':')),
  };
}, sel);
check('五类高亮 span 齐备', hl.key > 0 && hl.str > 0 && hl.num > 0 && hl.bool > 0 && hl.null > 0, JSON.stringify(hl));
check('键 span 不含冒号', hl.keyHasColon === false);

// ——— 4) 注入内容转义 ———
const inject = await page.evaluate((s) => {
  const code = document.querySelector(s.code);
  return {
    imgTags: code.querySelectorAll('img').length,
    hasRaw: code.innerHTML.includes('<img src=x'),
    hasEscaped: code.innerHTML.includes('&lt;img src=x'),
  };
}, sel);
check('用户数据不生成真实 img 标签', inject.imgTags === 0 && inject.hasRaw === false, JSON.stringify(inject));
check('用户数据以转义文本显示', inject.hasEscaped === true);

// ——— 5) 快捷键被拦截 ———
const before = await page.evaluate(() => JSON.stringify(window.__designer.template));
await page.keyboard.down('Control');
await page.keyboard.press('KeyZ');
await page.keyboard.up('Control');
await page.keyboard.press('Delete');
await new Promise((r) => setTimeout(r, 150));
const guarded = await page.evaluate(() => ({
  same: JSON.stringify(window.__designer.template),
  open: document.querySelector('[data-act="json-mask"]').hidden === false,
}));
check('弹窗打开时 Ctrl+Z / Delete 不改变模板', guarded.same === before);
check('快捷键后弹窗仍打开', guarded.open === true);

// ——— 6) 三种关闭方式 ———
await page.click(sel.close);
await new Promise((r) => setTimeout(r, 80));
check('关闭按钮可关闭', await page.evaluate((s) => document.querySelector(s.mask).hidden, sel));

await page.click(sel.btn);
await new Promise((r) => setTimeout(r, 80));
// 点遮罩的空白处（弹窗外部）
const maskBox = await page.$eval(sel.mask, (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
});
await page.mouse.click(maskBox.x + 6, maskBox.y + 6);
await new Promise((r) => setTimeout(r, 80));
check('点遮罩可关闭', await page.evaluate((s) => document.querySelector(s.mask).hidden, sel));

await page.click(sel.btn);
await new Promise((r) => setTimeout(r, 80));
await page.keyboard.press('Escape');
await new Promise((r) => setTimeout(r, 80));
check('Esc 可关闭', await page.evaluate((s) => document.querySelector(s.mask).hidden, sel));

// ——— 7) 再次打开反映最新编辑 ———
await page.evaluate(() => {
  window.__designer.importTemplate({ panels: [{ width: 210, height: 297, printElements: [
    { options: { left: 10, top: 10, width: 50, height: 20, title: '改过了' }, printElementType: { type: 'text' } },
  ] }] });
});
await page.click(sel.btn);
await new Promise((r) => setTimeout(r, 120));
const refreshed = await page.evaluate((s) => ({
  text: document.querySelector(s.code).innerText,
  has: window.__designer.toJSON().includes('改过了'),
}), sel);
check('再次打开反映最新编辑', refreshed.text.includes('改过了') && refreshed.has);

// ——— 8) 长 JSON 可滚动（回归：滚动容器必须是 pre，不能是 code）———
await page.keyboard.press('Escape');
await page.evaluate(() => {
  const els = Array.from({ length: 40 }, (_, i) => ({
    options: { left: 10, top: i * 6, width: 100, height: 20, title: `元素${i}`, field: `f_${i}` },
    printElementType: { type: 'text' },
  }));
  window.__designer.importTemplate({ panels: [{ width: 210, height: 297, printElements: els }] });
});
await new Promise((r) => setTimeout(r, 150));
await page.click(sel.btn);
await new Promise((r) => setTimeout(r, 120));
const scroll = await page.evaluate(() => {
  const view = document.querySelector('.hp-json-view');
  const pre = view.querySelector('pre');
  const before = pre.scrollTop;
  pre.scrollTop = 200;
  return {
    overflowY: getComputedStyle(pre).overflowY,
    scrollH: pre.scrollHeight, clientH: pre.clientHeight,
    moved: pre.scrollTop !== before && pre.scrollTop > 0,
    viewH: view.getBoundingClientRect().height,
  };
});
check('长 JSON 时 pre 可滚动且弹窗高度受限',
  scroll.overflowY === 'auto' && scroll.scrollH > scroll.clientH && scroll.moved && scroll.viewH < scroll.scrollH,
  JSON.stringify(scroll));

// ——— 9) 折叠对象 / 数组 ———
await page.keyboard.press('Escape');
await page.evaluate(() => {
  window.__designer.importTemplate({ panels: [{ width: 210, height: 297, printElements: [
    { options: { left: 10, top: 10, width: 100, height: 20, field: 'f_a', text: 'A' }, printElementType: { type: 'text' } },
  ] }] });
});
await new Promise((r) => setTimeout(r, 150));
await page.click(sel.btn);
await new Promise((r) => setTimeout(r, 150));

const foldInit = await page.evaluate((s) => {
  const code = document.querySelector(s.code);
  return {
    blocks: code.querySelectorAll('.hp-json-block').length,
    folds: code.querySelectorAll('.hp-json-fold').length,
    folded: code.querySelectorAll('.hp-json-block.is-folded').length,
    text: code.innerText,
    json: window.__designer.toJSON(),
    lines: code.querySelectorAll('.hp-json-line').length,
  };
}, sel);
check('弹窗里有可折叠块（对象/数组各一个按钮）', foldInit.blocks > 0 && foldInit.folds === foldInit.blocks,
  `blocks=${foldInit.blocks} folds=${foldInit.folds}`);
check('默认全部展开，显示内容仍与 toJSON 一致',
  foldInit.folded === 0 && foldInit.text.trim() === foldInit.json.trim(), `folded=${foldInit.folded}`);

// 点顶层折叠按钮（真实鼠标）
const topFold = await page.$(`${sel.code} > .hp-json-tree > .hp-json-block > .hp-json-open > .hp-json-fold`);
await topFold.click();
await new Promise((r) => setTimeout(r, 120));
const foldedTop = await page.evaluate((s) => {
  const code = document.querySelector(s.code);
  const block = code.querySelector(':scope > .hp-json-tree > .hp-json-block');
  const body = block.querySelector(':scope > .hp-json-body');
  const open = block.querySelector(':scope > .hp-json-open');
  const btn = open.querySelector('.hp-json-fold');
  return {
    folded: block.classList.contains('is-folded'),
    bodyDisplay: getComputedStyle(body).display,
    aria: btn.getAttribute('aria-expanded'),
    title: btn.title,
    after: getComputedStyle(open, '::after').content,
    text: code.innerText,
    lines: code.querySelectorAll('.hp-json-line').length,
  };
}, sel);
check('点顶层按钮后整块折叠（body display:none）', foldedTop.folded === true && foldedTop.bodyDisplay === 'none', JSON.stringify(foldedTop).slice(0, 160));
check('折叠后按钮变成「展开」（aria-expanded=false / title）', foldedTop.aria === 'false' && foldedTop.title === '展开');
check('折叠行尾由 CSS 补出「… }」', foldedTop.after.includes('…') && foldedTop.after.includes('}'), foldedTop.after);
check('折叠后只剩开行文本，子内容全部隐藏', foldedTop.text.trim() === '{', JSON.stringify(foldedTop.text));
check('折叠只隐藏不删 DOM（行数不变，可再展开）', foldedTop.lines === foldInit.lines, `${foldedTop.lines}/${foldInit.lines}`);

// 展开恢复
await topFold.click();
await new Promise((r) => setTimeout(r, 120));
const restored = await page.evaluate((s) => ({
  folded: document.querySelectorAll(`${s.code} .hp-json-block.is-folded`).length,
  text: document.querySelector(s.code).innerText,
  json: window.__designer.toJSON(),
  aria: document.querySelector(`${s.code} .hp-json-fold`)?.getAttribute('aria-expanded'),
}), sel);
check('再点一次展开，内容恢复且与 toJSON 一致',
  restored.folded === 0 && restored.text.trim() === restored.json.trim() && restored.aria === 'true');

// 折叠内层 panels 数组：外层不受影响，正文里的元素字段随之隐藏
const arrFold = await page.$(`${sel.code} .hp-json-open[data-close="]"] > .hp-json-fold`);
await arrFold.click();
await new Promise((r) => setTimeout(r, 120));
const foldedArr = await page.evaluate((s) => {
  const code = document.querySelector(s.code);
  const top = code.querySelector(':scope > .hp-json-tree > .hp-json-block');
  const arr = [...code.querySelectorAll('.hp-json-block')].find((b) => b.querySelector(':scope > .hp-json-open[data-close="]"]'));
  return {
    topFolded: top.classList.contains('is-folded'),
    arrFolded: arr?.classList.contains('is-folded'),
    hasField: code.innerText.includes('f_a'),
    hasPanelsKey: code.innerText.includes('"panels"'),
  };
}, sel);
check('内层数组折叠不影响外层对象', foldedArr.topFolded === false && foldedArr.arrFolded === true);
check('折叠数组后元素内容隐藏，“panels” 开行仍在',
  foldedArr.hasField === false && foldedArr.hasPanelsKey === true, JSON.stringify(foldedArr));

// 折叠状态不写进数据：复制/保存/重开仍是完整 JSON
const intact = await page.evaluate(() => ({
  json: window.__designer.toJSON(),
  hasField: window.__designer.toJSON().includes('f_a'),
}));
check('折叠不影响导出的完整 JSON', intact.hasField === true);
await page.keyboard.press('Escape');
await new Promise((r) => setTimeout(r, 80));
await page.click(sel.btn);
await new Promise((r) => setTimeout(r, 120));
const reopened = await page.evaluate((s) => ({
  folded: document.querySelectorAll(`${s.code} .hp-json-block.is-folded`).length,
  text: document.querySelector(s.code).innerText,
  json: window.__designer.toJSON(),
}), sel);
check('重新打开后回到全展开（折叠是一次性视图状态）',
  reopened.folded === 0 && reopened.text.trim() === reopened.json.trim());

check('无页面 JS 错误', pageErrors.length === 0, pageErrors.join(' | '));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exitCode = 1;
