/**
 * 模板数据模型。
 *
 * 模板 JSON 的形状直接作为输入模型，不额外发明模型再写转换层——
 * 这样 8 个官方 fixture 可以一个字不改地喂进来，兼容性风险立即归零。
 * 新模型（TemplateModel）随 M1/M4 逐步收敛，转换只需要改这一个文件。
 */
import type { WatermarkOptions } from './decorations.js';

export type ElementType = string;

export interface ElementOptions {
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

export interface PrintElement {
  options: ElementOptions;
  printElementType: { type: ElementType; title?: string; [key: string]: unknown };
}

export interface Panel {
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
  /** 偶数页页码切换：开启后偶数页页码从右侧镜像定位（对应参照打印参数 paperNumberToggleInEven） */
  paperNumberToggleInEven?: boolean;
  /** 打印规则：'' 默认 / 'odd' 保持奇数页 / 'even' 保持偶数页（参照 panelPaperRule） */
  panelPaperRule?: '' | 'odd' | 'even';
  /** 分页规则：'' 默认分页 / 'none' 不分页（连续纸，面板高度随内容增长；参照 panelPageRule） */
  panelPageRule?: '' | 'none';
  /** pt，首页 / 偶数页 / 奇数页 / 尾页的内容区下边界（页尾线） */
  firstPaperFooter?: number;
  evenPaperFooter?: number;
  oddPaperFooter?: number;
  /** 尾页页尾阈值：末页内容底边超过该值则再加一页 */
  lastPaperFooter?: number;
  /** pt，页面内容整体偏移 */
  leftOffset?: number;
  topOffset?: number;
  /** 面板级默认字体（元素未设置 fontFamily 时继承） */
  fontFamily?: string;
  /** 纸张方向：'' 默认 / '1' 纵向 / '2' 横向（仅自定义纸质有效，参照 orient） */
  orient?: '' | '1' | '2';
  /** 多面板排列（参照 panelLayoutOptions） */
  panelLayoutOptions?: PanelLayoutOptions;
  watermarkOptions?: WatermarkOptions;
  printElements?: PrintElement[];
}

export interface PanelLayoutOptions {
  /** 'column' 纵向（默认）/ 'row' 横向并排 */
  layoutType?: 'column' | 'row';
  /** mm，垂直间距 */
  layoutRowGap?: number;
  /** mm，水平间距 */
  layoutColumnGap?: number;
}

export interface Template {
  panels: Panel[];
}

export type PrintData = Record<string, unknown>;

/** 按 'a.b.c' 逐级取值 */
export function getField(data: PrintData | undefined, field?: string): unknown {
  if (!data || !field) return undefined;
  if (field.indexOf('.') === -1) return data[field];
  return field.split('.').reduce<any>((acc, key) => (acc == null ? undefined : acc[key]), data);
}
