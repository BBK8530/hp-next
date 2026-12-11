/**
 * 模板数据模型。
 *
 * M0 阶段直接沿用旧模板 JSON 的形状作为「输入」，而不是先发明一套新模型再写转换层——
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
   * 原始版 element.options.draggable：false 时禁止拖动该元素（默认 true）。
   * 与原始版 JSON 一致写在 options 上；resize 手柄不受影响（原始版 hireizeable 仅用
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
   * 原始版 panel.rotate 标志：rotatePaper() 交换宽高后记录该字段。
   * 原始版打印/PDF 并不消费它，元素坐标保持原样；我们按同样语义透传。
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

/** 按 'a.b.c' 取值，与参照实现 `field.split('.').reduce(...)` 的行为保持一致 */
export function getField(data: PrintData | undefined, field?: string): unknown {
  if (!data || !field) return undefined;
  if (field.indexOf('.') === -1) return data[field];
  return field.split('.').reduce<any>((acc, key) => (acc == null ? undefined : acc[key]), data);
}
