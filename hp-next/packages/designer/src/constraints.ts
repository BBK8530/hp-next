/**
 * 拖动与越界两个开关的判定逻辑（抽成纯函数便于单测）。
 *
 * 1) element.options.draggable === false  → 元素禁止拖动（默认 true）。
 *    拖动入口与多选平移都做 `false === options.draggable` 判断。
 *
 * 2) template.willOutOfBounds（默认 true）→ 允许元素超出纸张。
 *    updateSizeAndPositionOptions 在 `!willOutOfBounds` 时检查四个边界，
 *    任一越界就 `return`，即**整次更新被拒绝**（保持原位），不是钳制到边界。
 *    判定用的是「(a) 元素左上角、(b) 纸张宽高」和元素当前 width/height。
 */
import { mmToPt } from '@hp/core';
import type { LegacyElementOptions, LegacyPanel } from '@hp/core';
import type { Rect } from './commands.js';

/** 元素是否允许拖动；undefined / true / 'true' 都视为允许（默认 true） */
export function isDraggable(options: LegacyElementOptions | Record<string, unknown>): boolean {
  const v = (options as Record<string, unknown>).draggable;
  return v !== false && v !== 'false';
}

/**
 * 纸内判定，检查四条边界：
 *   left < 0 || top < 0 || left + width > panelW || top + height > panelH
 */
export function withinPaper(rect: Rect, panel: LegacyPanel): boolean {
  const w = mmToPt(panel.width ?? 210);
  const h = mmToPt(panel.height ?? 297);
  return rect.left >= 0 && rect.top >= 0
    && rect.left + rect.width <= w
    && rect.top + rect.height <= h;
}

/**
 * 越界策略：willOutOfBounds=true 时不处理边界（允许越界），
 * =false 时越界更新被整体拒绝，返回原矩形 from。
 */
export function settleRect(
  rect: Rect,
  from: Rect,
  allowOutOfBounds: boolean,
  panel: LegacyPanel,
): Rect {
  if (allowOutOfBounds) return rect;
  return withinPaper(rect, panel) ? rect : { ...from };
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
  panel: LegacyPanel,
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
