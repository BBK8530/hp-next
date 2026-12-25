/**
 * 把多页 PNG 纵向拼成一张长图，并在页与页之间插入醒目的分页分界带。
 *
 * 用途：UI 视觉测试报告中，多页场景（如 rowOverflow=auto）需要一眼看到全部页，
 * 且必须能看清页的分界，否则相邻页的内容会连成一片、无法判断差异落在第几页。
 *
 * 单页直接原样返回，不改变既有单页场景的字节与展示。
 */
import { createCanvas, loadImage } from '@napi-rs/canvas';

/** 分页分界带高度（px） */
const GAP = 22;
/** 分界带底色与上下描边（深色底 + 亮黄边，缩略图缩小后依然可见） */
const BAND_BG = '#2f3e46';
const BAND_LINE = '#f6c445';

export async function stitchPages(pngs) {
  const list = (pngs ?? []).filter(Boolean).map((p) => Buffer.from(p));
  if (!list.length) return null;
  if (list.length === 1) return list[0];

  const imgs = await Promise.all(list.map((b) => loadImage(b)));
  const width = Math.max(...imgs.map((i) => i.width));
  const height = imgs.reduce((s, i) => s + i.height, 0) + GAP * (imgs.length - 1);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  let y = 0;
  for (let i = 0; i < imgs.length; i++) {
    const img = imgs[i];
    ctx.drawImage(img, Math.round((width - img.width) / 2), y);
    y += img.height;
    if (i < imgs.length - 1) {
      // 页分界带：上下亮黄线 + 深色底 + 居中页码提示
      ctx.fillStyle = BAND_BG;
      ctx.fillRect(0, y, width, GAP);
      ctx.fillStyle = BAND_LINE;
      ctx.fillRect(0, y, width, 2);
      ctx.fillRect(0, y + GAP - 2, width, 2);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 11px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`── 第 ${i + 1} 页 / 第 ${i + 2} 页 分界（P${i + 1} | P${i + 2}）──`, width / 2, y + GAP / 2 + 0.5);
      y += GAP;
    }
  }
  return canvas.toBuffer('image/png');
}
