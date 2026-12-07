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
  pt,
  type ElementDefinition,
  type ElementRegistry,
  type LegacyPrintElement,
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

/**
 * 渲染单个元素的设计态内部 HTML。
 * formatter/styler 用 compileSync 同步求值（设计态改动频繁，性能足够）。
 */
export function renderDesignElement(
  el: LegacyPrintElement,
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

  const raw = getField(opts.data, el.options.field as string | undefined);
  const formatted = evalCode(el.options.formatter, [raw, el.options, opts.data]);
  const value = formatted === undefined ? raw : formatted;
  const styleObj = evalCode(el.options.styler, [raw, el.options, undefined, opts.data]);
  const style = styleObj ? cssToInline(styleObj) : '';

  const ownFont = typeof el.options.fontFamily === 'string' ? el.options.fontFamily.trim() : '';
  const ctx: RenderContext = {
    value,
    data: opts.data,
    options,
    width: pt(num(el.options.width, 100)),
    height: pt(num(el.options.height, 20)),
    style,
    fontFamily: ownFont || opts.panelFontFamily || undefined,
    measurer,
    compile: (src: string) => compileSync(src).fn,
    typeOptions: el.printElementType,
    measureHtml: opts.measureHtml,
  };

  let html: string;
  try {
    const result = def.render(ctx);
    // 元素契约允许 Promise，但所有内置元素都是同步的；设计态只接同步结果
    html = result && typeof (result as { then?: unknown }).then === 'function'
      ? `<div style="font-size:9pt;color:#b7791f">（异步元素，设计态不预览）</div>`
      : (result as { html: string }).html;
  } catch (e) {
    html = `<div style="font-size:9pt;color:#c0392b;padding:4pt">渲染失败：${escapeText((e as Error).message)}</div>`;
  }

  const box = elementBoxStyleOf(el.options, type);
  return { html, type, ...box };
}

function num(v: unknown, fallback: number): number {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : fallback;
}

function escapeText(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
