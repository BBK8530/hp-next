/**
 * 模板数据模型。
 *
 * 模板 JSON 的形状直接作为输入模型，不额外发明模型再写转换层——
 * 这样 8 个官方 fixture 可以一个字不改地喂进来，兼容性风险立即归零。
 * 新模型（TemplateModel）随 M1/M4 逐步收敛，转换只需要改这一个文件。
 */
import type { WatermarkOptions } from './decorations.js';

export type ElementType = string;

export interface LegacyElementOptions {
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  title?: string;
  field?: string;
  /**
   * element.options.draggable：false 时禁止拖动该元素（默认 true）。
   * 写在 options 上；resize 手柄不受影响（hireizeable 仅用
   * draggable 隐藏删除按钮）。
   */
  draggable?: boolean;
  [key: string]: unknown;
}

export interface LegacyPrintElement {
  options: LegacyElementOptions;
  printElementType: { type: ElementType; title?: string; [key: string]: unknown };
}

export interface LegacyPanel {
  index?: number;
  /** mm */
  width: number;
  /** mm */
  height: number;
  /**
   * panel.rotate 标志：rotatePaper() 交换宽高后记录该字段。
   * 打印/PDF 不消费它，元素坐标保持原样，按原样透传。
   */
  rotate?: boolean;
  /** pt，纸张上边距（可打印区域起点） */
  paperHeader?: number;
  /** pt，纸张下边距（可打印区域终点） */
  paperFooter?: number;
  paperNumberLeft?: number;
  paperNumberTop?: number;
  paperNumberDisabled?: boolean;
  paperNumberContinue?: boolean;
  paperNumberFormat?: string;
  watermarkOptions?: WatermarkOptions;
  printElements?: LegacyPrintElement[];
}

export interface LegacyTemplate {
  panels: LegacyPanel[];
}

export type PrintData = Record<string, unknown>;

/** 按 'a.b.c' 逐级取值 */
export function getField(data: PrintData | undefined, field?: string): unknown {
  if (!data || !field) return undefined;
  if (field.indexOf('.') === -1) return data[field];
  return field.split('.').reduce<any>((acc, key) => (acc == null ? undefined : acc[key]), data);
}
