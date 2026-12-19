/**
 * 设计态单元素渲染。
 *
 * 画布不调用 layoutTemplate —— 它会按页脚重排和分页，设计态要的是
 * 「按 left/top/width/height 原样摆」。所以直接调 def.render(ctx)，
 * 复用与打印完全相同的元素实现，得到所见即所得的元素内部 HTML。
 *
 * 外框样式（背景/边框/字体/换行）由 core 的 elementBoxStyleOf 提供，
 * 交给 canvas 用 elementBoxTag 拼装 —— 与打印共用同一条路径。
 */
import {
  ApproxMeasurer,
  compileSync,
  cssToInline,
  elementBoxStyleOf,
  getField,
  normalizeCodeValue,
  pt,
  type ElementDefinition,
  type ElementRegistry,
  type PrintElement,
  type PrintData,
  type RenderContext,
  type TextMeasurer,
} from '@hp/core';

export interface DesignRenderOptions {
  registry: ElementRegistry;
  data: PrintData;
  measurer?: TextMeasurer;
  panelFontFamily?: string;
  measureHtml?: (html: string, width: number, fontSize?: number) => number | undefined;
}

export interface DesignRenderResult {
  html: string;
  boxStyle?: string;
  wrap?: string;
  type: string;
  /** 元素报告的撑开宽度（pt），仅当大于声明宽度时有值。由 canvas 写回模板（对齐参照实现） */
  width?: number;
}

/** 同步求值一个代码型属性；设计态即时渲染，不做批量预编译 */
function evalCode(
  src: unknown,
  args: unknown[],
): unknown {
  if (typeof src !== 'string' || !src.trim()) return undefined;
  const res = compileSync(src);
  if (!res.fn) return undefined;
  try {
    return res.fn(...args);
  } catch {
    return undefined;
  }
}

/** 按 'a.b.c' 写值，与 getField 的点路径读取对称（field 允许嵌套路径）。 */
function setField(data: PrintData, field: string, value: unknown): void {
  const keys = field.split('.');
  let cur: Record<string, unknown> = data;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i]!;
    if (cur[k] === null || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]!] = value;
}

/**
 * 设计态数据：画布渲染只取 testData，不读 printData。
 *
 * 每个元素走无参分支 `options.testData || printElementType.getData() || ''`；
 * 表格单独走 `TablePrintElement.getData()`，把 `options.testData`（JSON 字符串）
 * 解析成行数组，缺省 `[{}]`。
 *
 * 这里只覆盖当前元素绑定的 field：有 testData 用 testData，没有就写空串；
 * 其余顶层字段保留，供 formatter/styler 里引用别的字段时使用。
 */
function designDataOf(
  el: PrintElement,
  type: string,
  external: PrintData | undefined,
): { data: PrintData; field: string | undefined } {
  const data: PrintData = { ...(external ?? {}) };
  const rawField = el.options.field;
  const field = typeof rawField === 'string' && rawField.trim() !== '' ? rawField.trim() : undefined;
  if (!field) return { data, field };

  const typeData = (el.printElementType as { data?: unknown } | undefined)?.data;
  let value: unknown;
  if (type === 'table') {
    const td = el.options.testData ?? typeData ?? '[{}]';
    try {
      value = JSON.parse(typeof td === 'string' ? td : String(td));
    } catch {
      value = [{}];
    }
    if (!Array.isArray(value)) value = [{}];
  } else {
    value = el.options.testData ?? typeData ?? '';
  }
  setField(data, field, value);
  return { data, field };
}

/**
 * 渲染单个元素的设计态内部 HTML。
 * formatter/styler 用 compileSync 同步求值（设计态改动频繁，性能足够）。
 */
export function renderDesignElement(
  el: PrintElement,
  opts: DesignRenderOptions,
): DesignRenderResult {
  const type = String(el.printElementType?.type ?? 'unknown');
  const def: ElementDefinition | undefined = opts.registry.get(type);
  const options = { ...(def?.defaultOptions ?? {}), ...el.options };
  const measurer = opts.measurer ?? new ApproxMeasurer();

  if (!def) {
    return {
      type,
      html: `<div style="width:100%;height:100%;border:1px dashed #d04b4b;color:#d04b4b;font-size:9pt;display:flex;align-items:center;justify-content:center;box-sizing:border-box">未支持：${type}</div>`,
    };
  }

  const { data: designData, field } = designDataOf(el, type, opts.data);
  const raw = getField(designData, field);
  const formatted = evalCode(el.options.formatter, [raw, el.options, designData]);
  // 与打印态共用归一化：formatter 返回 DOM 节点时取 outerHTML，避免画布显示 [object HTMLSpanElement]
  const value = formatted === undefined ? raw : normalizeCodeValue(formatted);
  const styleObj = evalCode(el.options.styler, [raw, el.options, undefined, designData]);
  const style = styleObj ? cssToInline(styleObj) : '';

  const ownFont = typeof el.options.fontFamily === 'string' ? el.options.fontFamily.trim() : '';
  const ctx: RenderContext = {
    value,
    data: designData,
    options,
    width: pt(num(el.options.width, 100)),
    height: pt(num(el.options.height, 20)),
    style,
    fontFamily: ownFont || opts.panelFontFamily || undefined,
    measurer,
    compile: (src: string) => compileSync(src).fn,
    typeOptions: el.printElementType,
    measureHtml: opts.measureHtml,
    design: true,
  };

  let html: string;
  /** 元素自报的宽度：与打印链路 widthOf 同口径，只放大不缩小 */
  let reportedWidth: number | undefined;
  try {
    const result = def.render(ctx);
    // 元素契约允许 Promise，但所有内置元素都是同步的；设计态只接同步结果
    html = result && typeof (result as { then?: unknown }).then === 'function'
      ? `<div style="font-size:9pt;color:#b7791f">（异步元素，设计态不预览）</div>`
      : (result as { html: string }).html;
    if (result && !(result as { then?: unknown }).then) {
      const rw = (result as { width?: number }).width;
      if (typeof rw === 'number' && Number.isFinite(rw) && rw > ctx.width + 0.01) reportedWidth = rw;
    }
  } catch (e) {
    html = `<div style="font-size:9pt;color:#c0392b;padding:4pt">渲染失败：${escapeText((e as Error).message)}</div>`;
  }

  const box = elementBoxStyleOf(el.options, type);
  return { html, type, ...box, ...(reportedWidth !== undefined ? { width: reportedWidth } : {}) };
}

/**
 * 把元素报告的撑开宽度写回模板（对齐参照实现：options.width = 自然宽度）。
 *
 * 只在 barAutoWidth 报告了更宽的值时写；写回后下次渲染自然宽度不再大于
 * 声明宽度，因此不会重复 emit / 重绘。调用方负责 emit 通知面板与 JSON 同步。
 * 返回 true 表示本次真的改了文档。
 */
export function writeBackAutoWidth(el: PrintElement, reportedWidth: number | undefined): boolean {
  if (reportedWidth === undefined || !Number.isFinite(reportedWidth)) return false;
  const declared = num(el.options.width, 100);
  if (reportedWidth <= declared + 0.01) return false;
  el.options.width = Math.ceil(reportedWidth);
  return true;
}

function num(v: unknown, fallback: number): number {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : fallback;
}

function escapeText(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
