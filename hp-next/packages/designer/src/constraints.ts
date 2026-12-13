/**
 * 拖动与越界两个开关的判定逻辑（抽成纯函数便于单测）。
 *
 * 1) element.options.draggable === false  → 元素禁止拖动（默认 true）。
 *    拖动入口与多选平移都做 `false === options.draggable` 判断。
 *
 * 2) template.willOutOfBounds（默认 true）→ 允许元素超出纸张。
 *    =false 时由 settleRect 把落点**钳到纸边**：元素停在边界上、可沿边滑动，
 *    不再整次拒绝（旧实现越界即 return 回原位，手感是「弹回去」）。
 *    判定用的是「(a) 元素左上角、(b) 纸张宽高」和元素当前 width/height。
 */
import { mmToPt } from '@hp/core';
import type { ElementOptions, Panel } from '@hp/core';
import type { Axis } from './align.js';
import type { Rect } from './commands.js';

/** 元素是否允许拖动；undefined / true / 'true' 都视为允许（默认 true） */
export function isDraggable(options: ElementOptions | Record<string, unknown>): boolean {
  const v = (options as Record<string, unknown>).draggable;
  return v !== false && v !== 'false';
}

/** 拖动方向：'h' 仅横向、'v' 仅竖向，其余（空/未设/非法值）不限 */
export type DragAxis = Axis | undefined;

/**
 * 读取 element.options.axis。
 * 只认 'h' / 'v' 两个精确值：'H'、'horizontal'、空串都不约束，
 * 避免面板下拉外的脏数据把元素锁死。
 */
export function dragAxisOf(options: ElementOptions | Record<string, unknown>): DragAxis {
  const v = (options as Record<string, unknown>).axis;
  return v === 'h' || v === 'v' ? v : undefined;
}

/**
 * 按拖动方向抹掉不应发生的位移。
 * 'h' 只保留 dx、'v' 只保留 dy；调用方仍需把不动轴的位置还原为起点，
 * 否则吸附可能把该轴拉走。
 */
export function constrainDelta(
  axis: DragAxis,
  dx: number,
  dy: number,
): { dx: number; dy: number } {
  if (axis === 'h') return { dx, dy: 0 };
  if (axis === 'v') return { dx: 0, dy };
  return { dx, dy };
}

/**
 * 纸内判定，检查四条边界：
 *   left < 0 || top < 0 || left + width > panelW || top + height > panelH
 */
export function withinPaper(rect: Rect, panel: Panel): boolean {
  const w = mmToPt(panel.width ?? 210);
  const h = mmToPt(panel.height ?? 297);
  return rect.left >= 0 && rect.top >= 0
    && rect.left + rect.width <= w
    && rect.top + rect.height <= h;
}

/**
 * 越界策略：willOutOfBounds=true 时不处理边界（允许越界）；
 * =false 时把落点**钳到纸边**，元素停在边界上、可沿边滑动。
 *
 * - 移动 / 对齐（不传 dir）：位置夹在 [0, 纸宽 - 宽] × [0, 纸高 - 高]；
 *   元素本身比纸还大时只保证左上角不外露（left/top 取 0）。
 * - 缩放（传手把方向 dir）：只钳**被拖动的那条边**，对边固定不动 ——
 *   否则拖右下角时元素会被整体推回去，表现为「缩到边界跳一下」。
 *   宽高随被钳的边一起收，不会为负。
 *
 * 第 2 个参数 from 保留在签名里只为既有调用兼容：钳制只依赖候选矩形自身，
 * 不再需要「越界就回到原矩形」。
 */
export function settleRect(
  rect: Rect,
  _from: Rect,
  allowOutOfBounds: boolean,
  panel: Panel,
  dir?: string,
): Rect {
  if (allowOutOfBounds) return rect;
  const pw = mmToPt(panel.width ?? 210);
  const ph = mmToPt(panel.height ?? 297);

  if (!dir) {
    const maxLeft = Math.max(0, pw - rect.width);
    const maxTop = Math.max(0, ph - rect.height);
    const left = Math.min(Math.max(rect.left, 0), maxLeft);
    const top = Math.min(Math.max(rect.top, 0), maxTop);
    return left === rect.left && top === rect.top ? rect : { ...rect, left, top };
  }

  let { left, top, width, height } = rect;
  const right = left + width;
  const bottom = top + height;
  if (dir.includes('w')) {
    if (left < 0) { left = 0; width = Math.max(0, right); }
  } else if (dir.includes('e') && right > pw) {
    width = Math.max(0, pw - left);
  }
  if (dir.includes('n')) {
    if (top < 0) { top = 0; height = Math.max(0, bottom); }
  } else if (dir.includes('s') && bottom > ph) {
    height = Math.max(0, ph - top);
  }
  if (left === rect.left && top === rect.top && width === rect.width && height === rect.height) return rect;
  return { ...rect, left, top, width, height };
}

/**
 * 页眉线 / 页脚线拖动后的落点钳制：
 *   - 页眉：n >= paperFooter 时 n = paperFooter - 10；再钳到 >= 0
 *   - 页脚：n <= paperHeader 时 n = paperHeader + 10（无上限）
 * 两条线始终保留至少 10pt 的内容区间；未设置的另一条用纸张高度兜底。
 */
export function clampLineTop(
  which: 'header' | 'footer',
  value: number,
  panel: Panel,
): number {
  const pageH = mmToPt(panel.height ?? 297);
  const header = typeof panel.paperHeader === 'number' ? panel.paperHeader : 0;
  const footer = typeof panel.paperFooter === 'number' ? panel.paperFooter : pageH;
  if (which === 'header') {
    const n = value >= footer ? footer - 10 : value;
    return n >= 0 ? n : 0;
  }
  return value <= header ? header + 10 : value;
}
