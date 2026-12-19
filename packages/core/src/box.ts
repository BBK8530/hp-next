/**
 * 元素外框 HTML 的公共生成逻辑 —— 打印渲染与设计器画布共用同一套坐标样式，
 * 避免两边各写一份后逐渐漂移（所见即所得的前提就是外框完全一致）。
 *
 * 只生成开标签，元素内部 HTML 由调用方拼接后再补 `</div>`，这样设计器可以往
 * 外框上加选中态 class / data-key / 光标样式，而不影响打印输出。
 */
import type { PlacedElement } from './layout.js';

export interface ElementBoxGeometry {
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotate?: number;
  boxStyle?: string;
  wrap?: string;
}

export interface ElementBoxExtra {
  /** 追加到 class（如设计器选中态） */
  cls?: string;
  /** 追加原始属性串（如 data-key="0:1"） */
  attrs?: string;
  /** 追加内联样式（分号前不要带前导 ;） */
  style?: string;
  /**
   * 不写 height：参照里长文本打印态外层不写 height，由内容自然撑开。
   * 仅打印态启用；设计器画布保持写 height（拖动把手要改它）。
   */
  noHeight?: boolean;
}

export function elementBoxTag(
  box: ElementBoxGeometry | PlacedElement,
  extra?: ElementBoxExtra,
): string {
  // 旋转是 CSS transform：只影响绘制，不改变布局盒
  const rotate = box.rotate ? `;transform:rotate(${box.rotate}deg)` : '';
  const bs = box.boxStyle ? `;${box.boxStyle}` : '';
  const wrap = box.wrap ? ` data-wrap="${box.wrap}"` : '';
  const cls = `hp-el hp-el-${box.type}${extra?.cls ? ` ${extra.cls}` : ''}`;
  const height = extra?.noHeight ? '' : `;height:${box.h}pt`;
  const st = `left:${box.x}pt;top:${box.y}pt;width:${box.w}pt${height}${bs}${rotate}${extra?.style ? `;${extra.style}` : ''}`;
  return `<div class="${cls}"${wrap}${extra?.attrs ?? ''} style="${st}">`;
}
