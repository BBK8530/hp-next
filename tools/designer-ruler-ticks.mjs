/**
 * 标尺细分刻度验收：1mm 短线 / 5mm 中线 / 10mm 长线 + 数字。
 *
 * 断言分四类（数值断言，不靠肉眼）：
 *  1. 刻度数量与分档：每 1mm 一条，10mm 才带数字
 *  2. 刻度位置：每条线落在 mm * 2.8346pt，与页面边缘（0 / 纸宽）对齐
 *  3. 线长分档：mm1 3pt < mm5 4.5pt < mm10 7pt
 *  4. 数字不被裁、不压线：横尺在线上方、竖尺在左列、首尾数字不出边界
 *
 * 运行：node tools/designer-ruler-ticks.mjs  （需先 npm run dev，端口 5178）
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.HP_BASE ?? 'http://localhost:5178';
const PT2PX = 96 / 72; // 1pt = 1.3333 CSS px
const MM2PT = 72 / 25.4; // 2.834646
const TOL = 1.5; // pt，定位容差（含子像素取整）

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });
const near = (a, b, tol = TOL) => Math.abs(a - b) <= tol;

/** 期望值：0..size 每 1mm 一条，按档位分组 */
function expectTiers(size) {
  const out = { mm1: [], mm5: [], mm10: [] };
  for (let mm = 0; mm <= size; mm += 1) {
    out[mm % 10 === 0 ? 'mm10' : mm % 5 === 0 ? 'mm5' : 'mm1'].push(mm);
  }
  return out;
}

const browser = await puppeteer.launch({
  executablePath: findChrome(),
  headless: 'new',
  args: ['--no-sandbox'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1680, height: 1000 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message)));

  await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });
  // 工具栏「标尺」默认未勾选，先打开再量
  await page.evaluate(() => window.__designer.setGuides({ ruler: true }));
  await new Promise((r) => setTimeout(r, 150));

  const load = async (w, h) => {
    await page.evaluate((w, h) => window.__designer.importTemplate({ panels: [{ width: w, height: h, printElements: [] }] }), w, h);
    await page.evaluate(() => window.__designer.setZoom(1));
    await new Promise((r) => setTimeout(r, 220));
  };

  /** 把标尺内所有刻度线 / 数字换算成 pt，坐标相对标尺左上角 */
  const read = () =>
    page.evaluate((PT2PX) => {
      const box = document.querySelector('.hp-designer-ruler-box');
      const pageEl = document.querySelector('.hp-designer-page');
      if (!box || !pageEl) return null;
      const wrap = box.closest('.hp-designer-canvas-scale');
      const m = new DOMMatrix(getComputedStyle(wrap).transform);
      const s = m.a || 1;
      const toPt = (screenPx) => screenPx / s / PT2PX;
      const rect = (el) => {
        const b = el.getBoundingClientRect();
        return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, w: b.width, h: b.height };
      };
      const dump = (sel) => {
        const r = document.querySelector(sel);
        if (!r) return null;
        const rr = rect(r);
        const ticks = (cls) => [...r.children]
          .filter((e) => e.tagName === 'I' && e.classList.contains(cls))
          .map((e) => {
            const b = rect(e);
            return {
              offset: toPt(sel.endsWith('-x') ? b.left - rr.left : b.top - rr.top),
              len: toPt(sel.endsWith('-x') ? b.h : b.w),
            };
          });
        const labels = [...r.children]
          .filter((e) => e.tagName === 'SPAN')
          .map((e) => {
            const b = rect(e);
            return {
              text: e.textContent,
              left: toPt(b.left - rr.left),
              top: toPt(b.top - rr.top),
              right: toPt(b.right - rr.left),
              bottom: toPt(b.bottom - rr.top),
              w: toPt(b.w),
              h: toPt(b.h),
            };
          });
        return {
          count: document.querySelectorAll(sel).length,
          wPt: toPt(rr.w),
          hPt: toPt(rr.h),
          mm1: ticks('mm1'),
          mm5: ticks('mm5'),
          mm10: ticks('mm10'),
          labels,
        };
      };
      return {
        scale: s,
        x: dump('.hp-designer-ruler-x'),
        y: dump('.hp-designer-ruler-y'),
        boxW: toPt(rect(box).w),
        pageW: toPt(rect(pageEl).w),
        pageH: toPt(rect(pageEl).h),
      };
    }, PT2PX);

  // ================= A4 纵向 210×297 =================
  await load(210, 297);
  let st = await read();
  check('A4 纵向：横尺存在且宽度等于纸宽', !!st?.x && near(st.x.wPt, st.pageW), `ruler=${st?.x?.wPt} page=${st?.pageW}`);

  const ex = expectTiers(210);
  const ey = expectTiers(297);
  const countsOk = (ruler, exp) =>
    ruler.mm1.length === exp.mm1.length && ruler.mm5.length === exp.mm5.length && ruler.mm10.length === exp.mm10.length;
  check('横尺 1mm/5mm/10mm 刻度数量 168/21/22',
    countsOk(st.x, ex), `实际 ${st.x.mm1.length}/${st.x.mm5.length}/${st.x.mm10.length}`);
  check('竖尺 1mm/5mm/10mm 刻度数量 238/30/30',
    countsOk(st.y, ey), `实际 ${st.y.mm1.length}/${st.y.mm5.length}/${st.y.mm10.length}`);

  // 位置：每条线都落在 mm*2.8346pt（逐条比，不只抽查）
  const posBad = [];
  for (const tier of ['mm1', 'mm5', 'mm10']) {
    ex[tier].forEach((mm, i) => {
      const got = st.x[tier][i]?.offset;
      if (got === undefined || !near(got, mm * MM2PT, 1)) posBad.push(`x ${mm}mm 期望 ${(mm * MM2PT).toFixed(2)} 实际 ${got?.toFixed(2)}`);
      const gotY = st.y[tier][i]?.offset;
      if (gotY === undefined || !near(gotY, mm * MM2PT, 1)) posBad.push(`y ${mm}mm 期望 ${(mm * MM2PT).toFixed(2)} 实际 ${gotY?.toFixed(2)}`);
    });
  }
  check('所有刻度线落在 mm→pt 精确坐标（横竖两尺）', posBad.length === 0, posBad.slice(0, 4).join(' | '));

  check('刻度线贴页面边缘：0mm 在原点、210mm 在纸右缘',
    near(st.x.mm10[0].offset, 0) && near(st.x.mm10.at(-1).offset, st.pageW),
    `0 -> ${st.x.mm10[0].offset.toFixed(2)}pt, 210 -> ${st.x.mm10.at(-1).offset.toFixed(2)}pt / 纸宽 ${st.pageW.toFixed(2)}pt`);
  check('竖尺末刻度 290mm 落在纸内、不越界',
    near(st.y.mm10.at(-1).offset, 290 * MM2PT) && st.y.mm10.at(-1).offset < st.pageH,
    `${st.y.mm10.at(-1).offset.toFixed(2)} / 纸高 ${st.pageH.toFixed(2)}`);

  // 线长分档
  const len = (ruler, tier) => ruler[tier][0].len;
  const xLen = [len(st.x, 'mm1'), len(st.x, 'mm5'), len(st.x, 'mm10')];
  const yLen = [len(st.y, 'mm1'), len(st.y, 'mm5'), len(st.y, 'mm10')];
  check('横尺线长三档 3 / 4.5 / 7pt', near(xLen[0], 3) && near(xLen[1], 4.5) && near(xLen[2], 7), xLen.map((v) => v.toFixed(2)).join(' / '));
  check('竖尺线长三档 3 / 4.5 / 7pt', near(yLen[0], 3) && near(yLen[1], 4.5) && near(yLen[2], 7), yLen.map((v) => v.toFixed(2)).join(' / '));

  // 数字：只有 10mm 才带数字
  const xText = st.x.labels.map((l) => l.text).join(',');
  const yText = st.y.labels.map((l) => l.text).join(',');
  check('横尺数字 0,10,…,210', xText === ex.mm10.join(','), xText.split(',').slice(0, 6).join(',') + '…');
  check('竖尺数字 0,10,…,290', yText === ey.mm10.join(','), yText.split(',').slice(0, 6).join(',') + '…');

  // 横尺数字：在刻度线上方 8pt、不越界
  const xOutside = st.x.labels.filter((l) => l.right > st.x.wPt + 0.5 || l.left < -0.5);
  check('横尺数字不出左右边界', xOutside.length === 0, xOutside.map((l) => l.text).join(','));
  const xGapBad = st.x.labels.filter((l) => !near(st.x.hPt - l.bottom, 8, 1.2));
  check('横尺数字底边距尺底 8pt（在线之上，不压线）', xGapBad.length === 0,
    xGapBad.slice(0, 3).map((l) => `${l.text}:${(st.x.hPt - l.bottom).toFixed(2)}`).join(' | '));

  // 竖尺数字：不压刻度线（刻度线占右侧 7pt）
  const yOverlap = st.y.labels.filter((l) => l.right > st.y.wPt - 7 + 0.5);
  check('竖尺数字不与刻度线重叠', yOverlap.length === 0,
    yOverlap.slice(0, 3).map((l) => `${l.text}:${l.right.toFixed(1)}>${(st.y.wPt - 7).toFixed(1)}`).join(' | '));
  check('竖尺首位数字 0 不被上边缘裁掉', st.y.labels[0].top >= -0.5, `${st.y.labels[0].top.toFixed(2)}pt`);

  // ================= A4 横向 297×210：末尾数字贴底 =================
  await load(297, 210);
  st = await read();
  const lastY = st.y.labels.at(-1);
  check('横向纸：竖尺末位数字 210 贴底且不越界',
    lastY.text === '210' && lastY.bottom <= st.y.hPt + 0.5 && lastY.bottom > st.y.hPt - 8,
    `count=${st.y.count} text=${lastY.text} bottom=${lastY.bottom.toFixed(2)} 尺高=${st.y.hPt.toFixed(2)} 纸高=${st.pageH.toFixed(2)}`);
  check('横向纸：横尺末位数字 290 右对齐不越界',
    st.x.labels.at(-1).right <= st.x.wPt + 0.5 && st.x.labels.at(-1).right > st.x.wPt - 12,
    `right=${st.x.labels.at(-1).right.toFixed(2)} 尺宽=${st.x.wPt.toFixed(2)}`);

  // ================= 开关标尺 =================
  await page.evaluate(() => window.__designer.setGuides({ ruler: false }));
  await new Promise((r) => setTimeout(r, 120));
  const off = await page.evaluate(() => document.querySelectorAll('.hp-designer-ruler-x,.hp-designer-ruler-y').length);
  await page.evaluate(() => window.__designer.setGuides({ ruler: true }));
  await new Promise((r) => setTimeout(r, 120));
  const on = await page.evaluate(() => document.querySelectorAll('.hp-designer-ruler-x, .hp-designer-ruler-y i').length);
  check('关标尺清空节点 / 开标尺重建', off === 0 && on > 200, `off=${off} on=${on}`);

  check('无页面异常', errs.length === 0, errs.join(' | '));

  // 截图：标尺区域放大保存，便于人眼复核
  await load(210, 297);
  const clip = await page.evaluate(() => {
    const b = document.querySelector('.hp-designer-ruler-box').getBoundingClientRect();
    return { x: Math.max(0, b.left - 4), y: Math.max(0, b.top - 4), width: Math.min(320, b.width + 8), height: Math.min(300, b.height + 8) };
  });
  await page.screenshot({ path: '.tmp/ruler-ticks.png', clip });
} finally {
  await browser.close();
}

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  — ${r.detail}`);
const bad = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - bad}/${results.length} 通过`);
process.exit(bad ? 1 : 0);
