/**
 * 对齐 / 分布 / 间距算法（纯函数，Node 可单测）。
 *
 * 语义对齐原始版 hiprint：
 * - 对齐以「选区包围盒」为基准（不是整张画布），这与主流设计器一致；
 * - 分布按元素中心点均分首尾之间的空间；
 * - 间距以选区最左/最上元素为锚，依次紧贴前一个 + gap。
 *
 * 所有函数都不修改入参，只返回每个元素应移动到的 { left, top }。
 */
import type { Rect } from './commands.js';

export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';
export type Axis = 'h' | 'v';

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export function boundsOf(rects: Rect[]): Bounds {
  if (rects.length === 0) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const r of rects) {
    left = Math.min(left, r.left);
    top = Math.min(top, r.top);
    right = Math.max(right, r.left + r.width);
    bottom = Math.max(bottom, r.top + r.height);
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/** 6 向对齐：返回与 rects 等长的新位置 */
export function alignRects(rects: Rect[], mode: AlignMode): Array<{ left: number; top: number }> {
  const b = boundsOf(rects);
  return rects.map((r) => {
    switch (mode) {
      case 'left': return { left: b.left, top: r.top };
      case 'hcenter': return { left: b.left + (b.width - r.width) / 2, top: r.top };
      case 'right': return { left: b.right - r.width, top: r.top };
      case 'top': return { left: r.left, top: b.top };
      case 'vcenter': return { left: r.left, top: b.top + (b.height - r.height) / 2 };
      case 'bottom': return { left: r.left, top: b.bottom - r.height };
    }
  });
}

const centerOf = (r: Rect, axis: Axis): number =>
  axis === 'h' ? r.left + r.width / 2 : r.top + r.height / 2;
const startOf = (r: Rect, axis: Axis): number => (axis === 'h' ? r.left : r.top);
const sizeOf = (r: Rect, axis: Axis): number => (axis === 'h' ? r.width : r.height);

function withStart(r: Rect, axis: Axis, start: number): { left: number; top: number } {
  return axis === 'h'
    ? { left: start, top: r.top }
    : { left: r.left, top: start };
}

/**
 * 分散对齐：按中心点排序，首尾保持原位，中间元素在首尾中心之间等距分布。
 * 少于 3 个元素时无变化（没有中间元素可分布）。
 */
export function distributeRects(rects: Rect[], axis: Axis): Array<{ left: number; top: number }> {
  if (rects.length < 3) return rects.map((r) => ({ left: r.left, top: r.top }));
  const order = rects.map((r, i) => ({ r, i })).sort((a, b) => centerOf(a.r, axis) - centerOf(b.r, axis));
  const first = order[0]!;
  const last = order[order.length - 1]!;
  const firstCenter = centerOf(first.r, axis);
  const lastCenter = centerOf(last.r, axis);
  const step = (lastCenter - firstCenter) / (order.length - 1);
  const out = rects.map((r) => ({ left: r.left, top: r.top }));
  order.forEach(({ r, i }, k) => {
    const center = firstCenter + step * k;
    out[i] = withStart(r, axis, center - sizeOf(r, axis) / 2);
  });
  return out;
}

/**
 * 等间距：按位置排序，第一个保持原位，后续元素紧贴前一个 + gap。
 * gap 为负表示重叠（原始版用 10pt，正负都允许）。
 */
export function spaceRects(rects: Rect[], axis: Axis, gap: number): Array<{ left: number; top: number }> {
  if (rects.length < 2) return rects.map((r) => ({ left: r.left, top: r.top }));
  const order = rects.map((r, i) => ({ r, i })).sort((a, b) => startOf(a.r, axis) - startOf(b.r, axis));
  const out = rects.map((r) => ({ left: r.left, top: r.top }));
  let cursor = startOf(order[0]!.r, axis) + sizeOf(order[0]!.r, axis) + gap;
  for (let k = 1; k < order.length; k++) {
    const { r, i } = order[k]!;
    out[i] = withStart(r, axis, cursor);
    cursor += sizeOf(r, axis) + gap;
  }
  return out;
}
