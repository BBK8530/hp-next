/**
 * 「允许越界」关闭时的落点被限制在纸内的验收：限制到纸边，而不是弹回原位。
 *
 * 断言：
 *  1. 向右拖出纸：left 停在 纸宽-元素宽（旧行为是弹回起点）
 *  2. 贴边后可沿边滑动：继续右拖不再位移，上下拖 top 变、left 不变
 *  3. 上/左拖出纸：left/top 停在 0
 *  4. 右下拖出纸：贴右下角
 *  5. 缩放越界：只限制被拖的边（对边 left/top 不动），宽高收到纸边
 *  6. 勾选允许越界：同样动作可以拖到纸外
 *
 * 运行：npm run dev 后 node tools/designer-bounds-drag.mjs
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';
const MM2PT = 72 / 25.4;
const PW = 210 * MM2PT;
const PH = 297 * MM2PT;

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const out = [];
const check = (name, ok, extra) => out.push({ name, ok, extra });
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

try {
  const page = await browser.newPage();
  // 纸张整页要能落在视口内，否则拖不到纸的下边（鼠标出不了窗口）
  await page.setViewport({ width: 1600, height: 1500 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message)));
  await page.goto(URL, { waitUntil: 'networkidle0' });
  for (let i = 0; i < 20; i++) {
    if (await page.evaluate(() => !!window.__designer && !!window.__designerTemplate)) break;
    await new Promise((r) => setTimeout(r, 300));
  }

  /** 重置模板：BOUND 用于拖动，RESIZE 用于缩放；oob = 允许越界开关 */
  const reset = async (oob, boundAt = { left: 300, top: 100 }) => {
    await page.evaluate((at) => {
      window.__designer.importTemplate({
        panels: [{
          width: 210, height: 297,
          printElements: [
            { options: { left: at.left, top: at.top, width: 120, height: 30, title: 'BOUND' }, printElementType: { type: 'text' } },
            { options: { left: 100, top: 400, width: 120, height: 30, title: 'RESIZE' }, printElementType: { type: 'text' } },
          ],
        }],
      });
    }, boundAt);
    await new Promise((r) => setTimeout(r, 400));
    await page.evaluate((v) => window.__designer.setWillOutOfBounds && window.__designer.setWillOutOfBounds(v), oob);
    await new Promise((r) => setTimeout(r, 200));
  };

  const boxOf = (title) => page.evaluate((t) => {
    const el = [...document.querySelectorAll('.hp-designer-el')].find((n) => (n.textContent || '').includes(t));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, title);

  const optsOf = (title) => page.evaluate((t) => {
    const el = window.__designerTemplate.panels[0].printElements.find((e) => (e.options.title || '') === t);
    return el ? {
      left: el.options.left, top: el.options.top, width: el.options.width, height: el.options.height,
    } : null;
  }, title);

  const dragTo = async (title, dx, dy) => {
    const b = await boxOf(title);
    await page.mouse.move(b.x, b.y);
    await page.mouse.down();
    await page.mouse.move(b.x + dx, b.y + dy, { steps: 16 });
    await page.mouse.up();
    await new Promise((r) => setTimeout(r, 250));
    return optsOf(title);
  };

  // ---- 1~3. 右拖 / 沿边滑动 / 左上拖出纸 ----
  await reset(false);
  let o = await dragTo('BOUND', 500, 0);
  check('右拖出纸：left 停在 纸宽-宽', near(o.left, PW - 120), `left=${o.left?.toFixed(2)} 期望 ${(PW - 120).toFixed(2)}`);
  check('右拖出纸：没有弹回起点 300', o.left > 400, `left=${o.left?.toFixed(2)}`);
  check('右拖出纸：纵向不受影响', near(o.top, 100, 0.01), `top=${o.top}`);

  const edge = await dragTo('BOUND', 300, 0);
  check('已在纸边再右拖：位置不再变化', near(edge.left, o.left, 0.01), `${o.left?.toFixed(2)} -> ${edge.left?.toFixed(2)}`);
  const slide = await dragTo('BOUND', 0, -150);
  check('贴边可沿边滑动：top 变小', slide.top < 100 - 50, `top=${slide.top?.toFixed(2)}`);
  check('贴边可沿边滑动：left 仍贴纸边', near(slide.left, PW - 120), `left=${slide.left?.toFixed(2)}`);

  const upLeft = await dragTo('BOUND', -900, -900);
  check('左上拖出纸：left=0、top=0', near(upLeft.left, 0, 0.6) && near(upLeft.top, 0, 0.6),
    `left=${upLeft.left?.toFixed(2)} top=${upLeft.top?.toFixed(2)}`);

  // ---- 4. 右下拖出纸（元素起点贴近下半页，鼠标不出视口）----
  await reset(false, { left: 400, top: 780 });
  const dnRight = await dragTo('BOUND', 400, 400);
  check('右下拖出纸：贴右下角',
    near(dnRight.left, PW - 120) && near(dnRight.top, PH - 30),
    `left=${dnRight.left?.toFixed(2)} top=${dnRight.top?.toFixed(2)} / 期望 ${(PW - 120).toFixed(2)} ${(PH - 30).toFixed(2)}`);

  // ---- 5. 缩放越界：只限制被拖的边 ----
  await reset(false);
  const rb = await boxOf('RESIZE');
  await page.mouse.click(rb.x, rb.y);
  await new Promise((r) => setTimeout(r, 200));
  const h = await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-h[data-h="se"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  check('选中后出现右下缩放手柄', !!h, h ? '' : '未找到 [data-h="se"]');
  if (h) {
    await page.mouse.move(h.x, h.y);
    await page.mouse.down();
    await page.mouse.move(h.x + 900, h.y + 900, { steps: 20 });
    await page.mouse.up();
    await new Promise((r) => setTimeout(r, 250));
  }
  const rs = await optsOf('RESIZE');
  check('缩放越界：left/top 不动（对边固定）', near(rs.left, 100, 0.6) && near(rs.top, 400, 0.6),
    `left=${rs.left?.toFixed(2)} top=${rs.top?.toFixed(2)}`);
  check('缩放越界：右缘收到纸边', near(rs.left + rs.width, PW), `${(rs.left + rs.width)?.toFixed(2)} / ${PW.toFixed(2)}`);
  check('缩放越界：下缘收到纸边', near(rs.top + rs.height, PH), `${(rs.top + rs.height)?.toFixed(2)} / ${PH.toFixed(2)}`);

  // ---- 6. 打开允许越界后同一动作可拖出纸 ----
  await reset(true);
  const free = await dragTo('BOUND', 500, 0);
  check('允许越界：可以拖到纸外（右缘出界）', free.left + free.width > PW + 1, `右缘=${(free.left + free.width)?.toFixed(2)} / ${PW.toFixed(2)}`);

  check('无页面异常', errs.length === 0, errs.join(' | '));
} finally {
  await browser.close();
}

for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  — ${r.extra ?? ''}`);
const bad = out.filter((r) => !r.ok).length;
console.log(`\n${out.length - bad}/${out.length} 通过`);
process.exit(bad ? 1 : 0);
