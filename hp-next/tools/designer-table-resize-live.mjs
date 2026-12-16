/**
 * 表格缩放手柄实时预览回归。
 *
 * 设计态表格 table-layout:fixed + colgroup 写死列宽，<table width:100%> 不会窄于列宽之和。
 * 拖手柄缩小时外层盒子/选中框变窄，但内部表格被旧列宽撑住不跟手，松手重渲染才变化。
 * 修复：拖动缩放时按 目标宽度/起始宽度 等比缩放 col 宽度，实时跟随。
 *
 * 运行：npm run dev 后 node tools/designer-table-resize-live.mjs
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html?fixture=biz-delivery-note';
const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const out = [];
const check = (name, ok, extra) => out.push({ name, ok, extra });
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1200 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message)));
  await page.goto(URL, { waitUntil: 'networkidle0' });
  for (let i = 0; i < 20; i++) {
    if (await page.evaluate(() => !!window.__designer && !!window.__designerTemplate)) break;
    await wait(300);
  }

  const hostRect = () => page.evaluate(() => {
    const h = document.querySelector('.hp-designer-layer .hp-el-table');
    const r = h.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const metrics = () => page.evaluate(() => {
    const host = document.querySelector('.hp-designer-layer .hp-el-table');
    const table = host.querySelector('table');
    const ths = [...host.querySelectorAll('thead tr:last-child th')];
    return {
      hostW: host.getBoundingClientRect().width,
      tableW: table?.getBoundingClientRect().width ?? 0,
      thW: ths.map((th) => th.getBoundingClientRect().width),
      selected: window.__designer.getSelected().length,
    };
  });

  let h0 = await hostRect();
  await page.mouse.click(h0.x + 8, h0.y + 8);
  await wait(250);
  check('表格已选中', (await metrics()).selected === 1);

  const handleCenter = (dir) => page.evaluate((d) => {
    const h = [...document.querySelectorAll('[data-h]')].find((x) => x.dataset.h === d);
    if (!h) return null;
    const r = h.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, dir);

  const caseName = (label) => label;
  const drag = async (dir, dx, label) => {
    const before = await metrics();
    const p = await handleCenter(dir);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + dx, p.y, { steps: 8 });
    await wait(120);
    const during = await metrics();
    check(caseName(`${label}：拖动中表格宽度跟随外层`),
      Math.abs(during.tableW - during.hostW) < 1.5,
      `host=${during.hostW.toFixed(1)} table=${during.tableW.toFixed(1)}`);
    check(caseName(`${label}：拖动中列宽同步变化`),
      during.thW.some((w, i) => Math.abs(w - before.thW[i]) > 2),
      `before=${JSON.stringify(before.thW.map((n) => Math.round(n)))} during=${JSON.stringify(during.thW.map((n) => Math.round(n)))}`);
    await page.mouse.up();
    await wait(200);
    const after = await metrics();
    check(caseName(`${label}：松手后与拖动中一致`),
      Math.abs(after.tableW - during.tableW) < 2 && Math.abs(after.hostW - during.hostW) < 2,
      `during=${during.tableW.toFixed(1)} after=${after.tableW.toFixed(1)}`);
    return { before, during, after };
  };

  // 1) 右边手柄缩小（此前必现：表格被旧列宽撑住）
  const r1 = await drag('e', -70, '右把手缩小');
  check('右把手缩小：拖动中宽度确实小于起始值',
    r1.during.tableW < r1.before.tableW - 20,
    `before=${r1.before.tableW.toFixed(1)} during=${r1.during.tableW.toFixed(1)}`);

  // 2) 右边手柄放大
  const r2 = await drag('e', 90, '右把手放大');
  check('右把手放大：拖动中宽度确实大于起始值',
    r2.during.tableW > r2.before.tableW + 20,
    `before=${r2.before.tableW.toFixed(1)} during=${r2.during.tableW.toFixed(1)}`);

  // 3) 左边手柄向右缩窄（同时 left 变化，宽度应变小且表格框跟随）
  const r3 = await drag('w', 60, '左把手缩小');
  check('左把手缩小：拖动中宽度确实小于起始值',
    r3.during.tableW < r3.before.tableW - 20,
    `before=${r3.before.tableW.toFixed(1)} during=${r3.during.tableW.toFixed(1)}`);

  // 4) 右下角手柄缩放
  const p = await handleCenter('se');
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x - 50, p.y + 20, { steps: 8 });
  await wait(120);
  const corner = await metrics();
  check('右下角手柄缩小：拖动中表格宽度跟随外层',
    Math.abs(corner.tableW - corner.hostW) < 1.5,
    `host=${corner.hostW.toFixed(1)} table=${corner.tableW.toFixed(1)}`);
  await page.mouse.up();

  // 5) 移动表格不应改动列宽
  await wait(200);
  const beforeMove = await metrics();
  h0 = await hostRect();
  await page.mouse.move(h0.x + 8, h0.y + 8);
  await page.mouse.down();
  await page.mouse.move(h0.x + 48, h0.y + 28, { steps: 6 });
  await wait(100);
  const moving = await metrics();
  check('移动表格时列宽不漂移',
    moving.thW.every((w, i) => Math.abs(w - beforeMove.thW[i]) < 0.5),
    `before=${JSON.stringify(beforeMove.thW.map((n) => Math.round(n)))} moving=${JSON.stringify(moving.thW.map((n) => Math.round(n)))}`);
  await page.mouse.up();

  check('无页面异常', errs.length === 0, errs.join(' | '));
} finally {
  await browser.close();
}

for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  — ${r.extra ?? ''}`);
const bad = out.filter((r) => !r.ok).length;
console.log(`\n${out.length - bad}/${out.length} 通过`);
process.exit(bad ? 1 : 0);
