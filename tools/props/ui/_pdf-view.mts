/**
 * 把 PDF 页面变成和预览 HTML 同尺寸的 PNG，并生成 diff 图。
 * 供 pdf-consistency.mts 和 pdf-ui.mts 共用。
 *
 * 矢量 PDF 靠系统字体显示，pdfjs 在 Node 和浏览器里都画不对中文字，
 * 所以这里统一用 Chrome 内置 PDF 阅读器显示，再按页面边界精确裁切。
 */
import puppeteer from 'puppeteer-core';
import { createCanvas, loadImage } from '@napi-rs/canvas';

export interface Shot { png: Buffer; width: number; height: number }
export interface PageLocation { source: Buffer; x0: number; y0: number; x1: number; y1: number; width: number; height: number }
export interface Offset { dx: number; dy: number }

/** 找最长的一段 true 区间，允许中间连续 maxGap 个 false（表格横线会打断白行） */
export function longestRun(flags: boolean[], maxGap: number): [number, number] {
  let best: [number, number] = [-1, -1];
  let bestTrue = 0;
  for (let s = 0; s < flags.length; s++) {
    if (!flags[s]) continue;
    let gap = 0, lastTrue = s, count = 0;
    for (let i = s; i < flags.length; i++) {
      if (flags[i]) { gap = 0; lastTrue = i; count++; }
      else if (++gap > maxGap) break;
    }
    if (count > bestTrue) { bestTrue = count; best = [s, lastTrue]; }
  }
  return best;
}

/** 把一张图放到统一尺寸：不拉伸，从左上角取，不够的地方补白 */
export async function fitCanvas(png: Buffer, w: number, h: number, sx = 0, sy = 0, sw = w, sh = h) {
  const im = await loadImage(png);
  const c = createCanvas(w, h);
  const cx = c.getContext('2d');
  cx.fillStyle = '#fff';
  cx.fillRect(0, 0, w, h);
  cx.drawImage(im, sx, sy, sw, sh, 0, 0, sw, sh);
  return c.toBuffer('image/png');
}

/**
 * 在 PDF 阅读器截图里找页面矩形。
 * 左上角是阅读器背景色，页面（白底或深色内容）都不是这个颜色；
 * 按「不像背景色」统计行、列占比来定页面边界，深色内容不会把边界截断。
 */
export async function locateViewerPage(png: Buffer): Promise<PageLocation> {
  const img = await loadImage(png);
  const c = createCanvas(img.width, img.height);
  const cx = c.getContext('2d');
  cx.drawImage(img, 0, 0);
  const width = img.width, height = img.height;
  const { data } = cx.getImageData(0, 0, width, height);
  const bgR = data[0]!, bgG = data[1]!, bgB = data[2]!;
  const isBg = (i: number) =>
    Math.abs(data[i]! - bgR) <= 4 && Math.abs(data[i + 1]! - bgG) <= 4 && Math.abs(data[i + 2]! - bgB) <= 4;

  const bgRow = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y++) {
    let n = 0;
    for (let x = 0; x < width; x++) if (isBg((y * width + x) * 4)) n++;
    bgRow[y] = n;
  }
  const [y0, y1] = longestRun(bgRow.map((n) => n < width * 0.9), 0);
  if (y0 < 0) throw new Error('PDF 阅读器截图里没找到页面');

  const bgCol = new Array<number>(width).fill(0);
  for (let x = 0; x < width; x++) {
    let n = 0;
    for (let y = y0; y <= y1; y++) if (isBg((y * width + x) * 4)) n++;
    bgCol[x] = n;
  }
  const [rx0, rx1] = longestRun(bgCol.map((n) => n < (y1 - y0 + 1) * 0.5), 6);
  if (rx0 < 0) throw new Error('PDF 阅读器截图里没找到页面左右边界');

  // 粗框含页边阴影，从四边向内找第一列/行有白页边的，收掉阴影
  const isWhite = (i: number) => data[i]! > 245 && data[i + 1]! > 245 && data[i + 2]! > 245;
  const whiteCol = new Array<number>(width).fill(0);
  for (let x = rx0; x <= rx1; x++) {
    let n = 0;
    for (let y = y0; y <= y1; y++) if (isWhite((y * width + x) * 4)) n++;
    whiteCol[x] = n;
  }
  const whiteRow = new Array<number>(height).fill(0);
  for (let y = y0; y <= y1; y++) {
    let n = 0;
    for (let x = rx0; x <= rx1; x++) if (isWhite((y * width + x) * 4)) n++;
    whiteRow[y] = n;
  }
  const colMin = (y1 - y0 + 1) * 0.1, rowMin = (rx1 - rx0 + 1) * 0.1;
  let x0 = rx0, x1 = rx1, yy0 = y0, yy1 = y1;
  while (x0 < rx1 && whiteCol[x0]! < colMin) x0++;
  while (x1 > x0 && whiteCol[x1]! < colMin) x1--;
  while (yy0 < y1 && whiteRow[yy0]! < rowMin) yy0++;
  while (yy1 > yy0 && whiteRow[yy1]! < rowMin) yy1--;

  return { source: c.toBuffer('image/png'), x0, y0: yy0, x1, y1: yy1, width, height };
}

/** 在 ±6px 内校准阅读器裁切起点，消掉 1px 取整误差 */
export async function findCropOffset(loc: PageLocation, htmlPng: Buffer, w: number, h: number): Promise<Offset> {
  const scale = 0.5;
  const sw = Math.round(w * scale), sh = Math.round(h * scale);
  const ref = await fitCanvas(htmlPng, sw, sh);
  const rim = await loadImage(ref);
  const rc = createCanvas(sw, sh), rx = rc.getContext('2d');
  rx.drawImage(rim, 0, 0);
  const rd = rx.getImageData(0, 0, sw, sh).data;
  let best = { dx: 0, dy: 0, score: Infinity };
  for (let dy = -6; dy <= 6; dy++) {
    for (let dx = -6; dx <= 6; dx++) {
      const sx = loc.x0 + dx, sy = loc.y0 + dy;
      const shot = await fitCanvas(loc.source, sw, sh, sx, sy, Math.min(w, loc.x1 - sx + 1), Math.min(h, loc.y1 - sy + 1));
      const im = await loadImage(shot);
      const c = createCanvas(sw, sh), x = c.getContext('2d');
      x.drawImage(im, 0, 0);
      const d = x.getImageData(0, 0, sw, sh).data;
      let score = 0;
      for (let i = 0; i < d.length; i += 4) {
        score += Math.abs(d[i] - rd[i]) + Math.abs(d[i + 1] - rd[i + 1]) + Math.abs(d[i + 2] - rd[i + 2]);
      }
      if (score < best.score) best = { dx, dy, score };
    }
  }
  return { dx: best.dx, dy: best.dy };
}

/** 生成 diff 图：相同为白，差异越大越红 */
export async function writeDiffPng(a: Buffer, b: Buffer, diffPath: string, w: number, h: number) {
  const ia = await loadImage(a), ib = await loadImage(b);
  const ca = createCanvas(w, h), cb = createCanvas(w, h);
  const xa = ca.getContext('2d'), xb = cb.getContext('2d');
  xa.drawImage(ia, 0, 0, w, h);
  xb.drawImage(ib, 0, 0, w, h);
  const da = xa.getImageData(0, 0, w, h).data;
  const db = xb.getImageData(0, 0, w, h).data;
  const cd = createCanvas(w, h), xd = cd.getContext('2d');
  const imgDiff = xd.createImageData(w, h);
  for (let i = 0; i < da.length; i += 4) {
    const m = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]));
    imgDiff.data[i] = 255;
    imgDiff.data[i + 1] = 255 - Math.min(255, m * 2);
    imgDiff.data[i + 2] = 255 - Math.min(255, m * 2);
    imgDiff.data[i + 3] = 255;
  }
  xd.putImageData(imgDiff, 0, 0);
  await fsWrite(diffPath, cd.toBuffer('image/png'));
}

import fs from 'node:fs/promises';
const fsWrite = (p: string, b: Buffer) => fs.writeFile(p, b);

/** PDF 阅读器：同一个页面反复 goto 不同 PDF，避免每页新建标签页 */
export class PdfViewer {
  private vp: any = null;
  private w = 0;
  private h = 0;
  constructor(private browser: any, private waitMs = 600) {}

  async open(pdfPath: string, pageNo: number, w: number, h: number): Promise<PageLocation> {
    if (!this.vp) {
      this.vp = await this.browser.newPage();
      await this.vp.setViewport({ width: w + 160, height: h + 160, deviceScaleFactor: 1 });
      this.w = w;
      this.h = h;
    }
    // 只改 #page=N 时 Chrome 不会重新加载同一个 PDF，画面会一直停在第一页；
    // 带一个每次不同的查询参数，让标签页重新打开并跳到指定页。
    // 先回到空白页，避免新页没画出来时截到上一页的画面。
    await this.vp.goto('about:blank').catch(() => {});
    const url = `file:///${pdfPath.replace(/\\/g, '/')}?reload=${pageNo}#page=${pageNo}&zoom=100&toolbar=0&navpanes=0`;
    await this.vp.goto(url, { waitUntil: 'networkidle0' }).catch(() => {});

    // 并发多的时候阅读器可能还没画完，等到页面矩形出现且尺寸正常再继续
    const deadline = Date.now() + Math.max(this.waitMs, 8000);
    let lastErr: any = null;
    for (;;) {
      await new Promise((r) => setTimeout(r, 150));
      const png = await this.vp.screenshot({ type: 'png' });
      try {
        const loc = await locateViewerPage(png);
        const rw = loc.x1 - loc.x0 + 1, rh = loc.y1 - loc.y0 + 1;
        if (Math.abs(rw - this.w) <= 6 && Math.abs(rh - this.h) <= 6) return loc;
        lastErr = new Error(`阅读器页面尺寸异常：${rw}×${rh}，目标 ${this.w}×${this.h}`);
      } catch (e) { lastErr = e; }
      if (Date.now() >= deadline) throw lastErr;
    }
  }

  async capture(loc: PageLocation, offset: Offset, w: number, h: number): Promise<Shot> {
    const sx = loc.x0 + offset.dx, sy = loc.y0 + offset.dy;
    const full = this.vp ? await this.vp.screenshot({ type: 'png' }) : loc.source;
    return {
      png: await fitCanvas(full, w, h, sx, sy, Math.min(w, loc.x1 - sx + 1), Math.min(h, loc.y1 - sy + 1)),
      width: w, height: h,
    };
  }

  async close() {
    if (this.vp) { await this.vp.close(); this.vp = null; }
  }
}

/** 逐页取 PDF 画面，返回统一尺寸 PNG、校准出来的裁切偏移和实际页面矩形 */
export async function shootPdfPages(
  browser: any,
  pdfPath: string,
  count: number,
  widthPt: number,
  heightPt: number,
  w: number,
  h: number,
  options?: { fixedOffset?: Offset; htmlFirst?: Buffer; waitMs?: number },
) {
  const viewer = new PdfViewer(browser, options?.waitMs ?? 900);
  const shots: Shot[] = [];
  let offset: Offset = options?.fixedOffset ?? { dx: 0, dy: 0 };
  let rect = '';
  try {
    for (let i = 1; i <= count; i++) {
      const loc = await viewer.open(pdfPath, i, w, h);
      if (i === 1) {
        const rw = loc.x1 - loc.x0 + 1, rh = loc.y1 - loc.y0 + 1;
        rect = `${rw}×${rh}`;
        if (Math.abs(rw - w) > 6 || Math.abs(rh - h) > 6) {
          throw new Error(`阅读器页面尺寸异常：${rw}×${rh}，目标 ${w}×${h}`);
        }
        if (!options?.fixedOffset && options?.htmlFirst) {
          offset = await findCropOffset(loc, options.htmlFirst, w, h);
        }
      }
      shots.push(await viewer.capture(loc, offset, w, h));
    }
  } finally {
    await viewer.close();
  }
  return { shots, offset, rect };
}

export type { puppeteer };
