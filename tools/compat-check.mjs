/**
 * 浏览器兼容性回归（最低 Chrome 97）。
 *
 * 覆盖两类风险：
 *   1. 页面入口：导航页、设计器、文档页、参照设计器加载无脚本/资源错误；
 *   2. 核心链路：设计器加载样本、组件库拖入与撤销、属性面板、预览渲染、
 *      光栅 PDF 与矢量 PDF 导出在当前浏览器下真实可用。
 *
 * 用法：
 *   npm run compat:check                      # 默认连 dev（127.0.0.1:5178）
 *   COMPAT_BASE=http://127.0.0.1:4173 npm run compat:check   # 验证生产构建
 *   CHROME_PATH=/path/to/chrome npm run compat:check         # 指定 Chrome 97 等旧版本
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = process.env.COMPAT_BASE ?? 'http://127.0.0.1:5178';
const CHROME = findChrome();
const OUT = path.join(ROOT, '.tmp/compat-downloads');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const report = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
};

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
const version = await browser.version();
console.log(`浏览器：${version}\n地址：${BASE}\n`);

const page = await browser.newPage();
await page.setViewport({ width: 1680, height: 1100 });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e.message ?? e)));
page.on('console', (m) => {
  // 纯静态环境没有 /api/status（手动测试用例页会静默退回本地模式），其 404 不算兼容错误
  if (m.type() === 'error' && !/favicon|api\/status|404 \(Not Found\)|net::ERR_ABORTED/i.test(m.text())) {
    errors.push('console: ' + m.text());
  }
});
const cdp = await page.createCDPSession();
await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: OUT });

const pages = [
  ['导航页', '/'],
  ['设计器', '/designer.html'],
  ['设计器 template7', '/designer.html?fixture=template7'],
  ['使用指南', '/docs/usage.html'],
  ['属性速查', '/docs/property-handbook.html'],
  ['开发上手', '/docs/development.html'],
  ['手动测试用例', '/docs/manual-test-cases.html'],
  ['能力清单', '/docs/replacement-checklist.html'],
  ['属性对照', '/docs/property-compare.html'],
  ['属性依赖', '/docs/property-deps.html'],
  ['参照设计器', '/compare/legacy-designer.html'],
];

for (const [name, url] of pages) {
  const before = errors.length;
  const failed = [];
  const onFailed = (r) => {
    if (!/\/api\/status/.test(r.url())) failed.push(`${r.url()} ${r.failure()?.errorText ?? ''}`);
  };
  const onResp = (r) => {
    const u = r.url();
    if (r.status() >= 400 && !/favicon|\/api\/status/.test(u)) failed.push(`${u} HTTP ${r.status()}`);
  };
  page.on('requestfailed', onFailed);
  page.on('response', onResp);
  try {
    await page.goto(BASE + url, { waitUntil: 'networkidle0', timeout: 30000 });
    await sleep(350);
    const bodyLen = await page.evaluate(() => document.body?.innerText.trim().length ?? 0);
    const errs = errors.slice(before).concat(failed);
    report(`页面 ${name}`, errs.length === 0 && bodyLen > 0, errs.length ? errs.slice(0, 3).join(' | ') : '');
  } catch (e) {
    report(`页面 ${name}`, false, String(e.message ?? e));
  } finally {
    page.off('requestfailed', onFailed);
    page.off('response', onResp);
  }
}

const fixtures = ['template1', 'template7', 'deco-demo'];
for (const fixture of fixtures) {
  await page.goto(`${BASE}/designer.html?fixture=${fixture}`, { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
  const count = () => page.$$eval('.hp-designer-layer .hp-el', (a) => a.length);
  const els = await count();
  report(`${fixture}：画布渲染元素`, els > 0, `${els} 个`);

  if (fixture === 'template1') {
    const palette = await page.$$eval('.hp-designer-palette-item', (a) => a.length);
    report('组件库列出内置元素', palette >= 12, `${palette} 项`);
    const before = await count();
    await page.evaluate(() => {
      const item = document.querySelector('.hp-designer-palette-item[data-type="text"]');
      const pageEl = document.querySelector('.hp-designer-page');
      const r = pageEl.getBoundingClientRect();
      const dt = new DataTransfer();
      item.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      for (const ev of ['dragover', 'drop']) {
        pageEl.dispatchEvent(new DragEvent(ev, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + r.width / 2, clientY: r.top + 80 }));
      }
    });
    await sleep(150);
    const added = await count();
    const panelTitle = await page.$eval('.hp-designer-props', (n) => n.innerText.slice(0, 200)).catch(() => '');
    await page.click('.hp-designer-toolbar [data-act="undo"]');
    await sleep(150);
    const undone = await count();
    report('组件拖入 + 选中 + 撤销', added === before + 1 && undone === before && /文本/.test(panelTitle), `${before} -> ${added} -> ${undone}`);
  }

  await page.click('[data-act="preview"]');
  await page.waitForFunction(() => /\d+\s*页/.test(document.querySelector('[data-p="status"]')?.textContent ?? ''), { timeout: 20000 });
  const stage = await page.evaluate(() => {
    const st = document.querySelector('[data-p="stage"]');
    return { children: st.children.length, len: st.innerHTML.length, status: document.querySelector('[data-p="status"]').textContent };
  });
  report(`${fixture}：预览渲染`, stage.children >= 2 && stage.len > 500, `${stage.status} / ${stage.len} 字节`);

  await page.click('[data-p="pdf-vector"]');
  await page.waitForFunction(() => /矢量 PDF 已生成|矢量 PDF 失败/.test(document.querySelector('[data-p="status"]')?.textContent ?? ''), { timeout: 40000 });
  const vstatus = await page.$eval('[data-p="status"]', (e) => e.textContent);
  report(`${fixture}：矢量 PDF 导出`, /矢量 PDF 已生成/.test(vstatus), vstatus);

  await page.click('[data-p="pdf"]');
  await page.waitForFunction(() => /PDF 已生成/.test(document.querySelector('[data-p="status"]')?.textContent ?? ''), { timeout: 40000 });
  const rstatus = await page.$eval('[data-p="status"]', (e) => e.textContent);
  report(`${fixture}：光栅 PDF 导出`, /PDF 已生成/.test(rstatus), rstatus);
  await sleep(300);
}

const downloads = fs.readdirSync(OUT).map((f) => ({ name: f, size: fs.statSync(path.join(OUT, f)).size }));
const pdfs = downloads.filter((d) => /\.pdf$/i.test(d.name) && d.size > 1000);
report('导出文件落盘', pdfs.length === fixtures.length * 2, pdfs.map((d) => `${d.name}:${Math.round(d.size / 1024)}KB`).join(', '));
report('全程无页面异常', errors.length === 0, errors.slice(0, 5).join(' | '));

await browser.close();
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} 通过（${version}）`);
process.exit(failed ? 1 : 0);
