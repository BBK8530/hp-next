/**
 * 印章文字与圆环重叠的数值验收（像素级）。
 *
 * 判据（SVG viewBox 100x100，中心 50,50）：
 *   - 圆环实占半径由 SVG 的 r / stroke-width 现算，不写死：
 *     外圈 [r-sw/2, r+sw/2]，内圈同理
 *   - 弧文字的着墨像素半径必须落在内外圈之间，且与两条环带各留安全间距
 *   - 文字总长 <= 弧长，长名称不能溢出弧线端点
 *   - 底部文字与五角星的着墨像素包围盒不相交
 *
 * 运行前提：dev 服务器在 5178。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const BASE = process.env.BASE || 'http://localhost:5178';
const MARGIN = 0.8;
const texts = ['示例科技有限公司', '苏州科技有限公司', '甲乙丙丁戊己庚辛壬癸子', 'A', 'XXXXXXXXXXXXXXXXXXXXXXXX'];

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 950 });
await page.goto(`${BASE}/designer.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__designer, { timeout: 15000 });

const rows = [];
for (const text of texts) {
  await page.evaluate((text) => {
    window.__designer.importTemplate({ panels: [{ width: 60, height: 60, printElements: [
      { options: { left: 20, top: 20, width: 140, height: 140, text, bottomText: '合同专用章', star: true },
        printElementType: { type: 'seal' } },
    ] }] });
  }, text);
  await new Promise((r) => setTimeout(r, 220));
  const row = await page.evaluate(async () => {
    const svg = document.querySelector('.hp-designer-el svg');
    const arc = [...svg.querySelectorAll('text')].find((t) => t.querySelector('textPath'));
    const path = svg.querySelector('defs path');
    const n = arc.getNumberOfChars();

    /** 把指定节点单独渲染到画布，返回着墨像素相对 viewBox 中心的半径范围与包围盒 */
    const ink = async (keep) => {
      const clone = svg.cloneNode(true);
      clone.setAttribute('width', '400');
      clone.setAttribute('height', '400');
      for (const node of [...clone.querySelectorAll('text, path, circle')]) {
        if (node.closest('defs') || keep(node, clone)) continue;
        node.remove();
      }
      const xml = new XMLSerializer().serializeToString(clone);
      const img = new Image();
      const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      const cv = document.createElement('canvas');
      cv.width = cv.height = 400;
      const cx = cv.getContext('2d');
      cx.drawImage(img, 0, 0, 400, 400);
      const data = cx.getImageData(0, 0, 400, 400).data;
      let minR = Infinity, maxR = 0, minX = 400, maxX = 0, minY = 400, maxY = 0;
      for (let y = 0; y < 400; y++) {
        for (let x = 0; x < 400; x++) {
          if (data[(y * 400 + x) * 4 + 3] < 16) continue;
          const r = Math.hypot(x / 4 - 50, y / 4 - 50);
          minR = Math.min(minR, r); maxR = Math.max(maxR, r);
          minX = Math.min(minX, x / 4); maxX = Math.max(maxX, x / 4);
          minY = Math.min(minY, y / 4); maxY = Math.max(maxY, y / 4);
        }
      }
      return { minR: +minR.toFixed(2), maxR: +maxR.toFixed(2), box: [minX, minY, maxX, maxY].map((v) => +v.toFixed(2)) };
    };

    const arcInk = await ink((node) => node.tagName.toLowerCase() === 'text' && !!node.querySelector('textPath'));
    const starInk = await ink((node) => node.tagName.toLowerCase() === 'path' && !!node.getAttribute('fill'));
    const bottomInk = await ink((node) => node.tagName.toLowerCase() === 'text' && !node.querySelector('textPath'));
    const rings = [...svg.querySelectorAll('circle')].map((c) => {
      const r = +c.getAttribute('r');
      const sw = +(c.getAttribute('stroke-width') || 1);
      return { r, inner: +(r - sw / 2).toFixed(2), outer: +(r + sw / 2).toFixed(2) };
    }).sort((a, b) => a.r - b.r);

    return {
      chars: n,
      fontSize: getComputedStyle(arc).fontSize,
      pathLen: +path.getTotalLength().toFixed(2),
      textLen: +arc.getComputedTextLength().toFixed(2),
      arcInk, starInk, bottomInk, rings,
    };
  });
  rows.push({ text, ...row });
  console.log(`「${text}」 font=${row.fontSize} textLen=${row.textLen}/${row.pathLen} 弧文字半径=[${row.arcInk.minR},${row.arcInk.maxR}] 圈=[${row.rings.map((r) => `${r.inner}~${r.outer}`).join(' | ')}]`);
}

await browser.close();

let failed = 0;
for (const row of rows) {
  const [inner, outer] = row.rings;
  const innerHit = row.arcInk.minR <= inner.outer + MARGIN;
  const outerHit = row.arcInk.maxR >= outer.inner - MARGIN;
  const overflow = row.textLen > row.pathLen - 1;
  const [bx0, by0, bx1, by1] = row.bottomInk.box;
  const [sx0, sy0, sx1, sy1] = row.starInk.box;
  const bottomHit = bx0 < sx1 && bx1 > sx0 && by0 < sy1 && by1 > sy0;
  const ok = !outerHit && !innerHit && !overflow && !bottomHit;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${row.text}  压内圈=${innerHit} 压外圈=${outerHit} 溢出=${overflow} 底字星相交=${bottomHit}`);
}
console.log(`${rows.length - failed}/${rows.length} 通过`);
process.exit(failed ? 1 : 0);
