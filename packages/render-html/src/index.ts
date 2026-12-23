import type { LayoutPage, LayoutResult, PanelLayoutOptions } from '@hp/core';
import { elementBoxTag, layoutTemplate, stripStyleTag, type Template, type PrintData } from '@hp/core';

export const BASE_CSS = `
.hp-root { margin: 0; padding: 0; }
.hp-page {
  position: relative;
  overflow: hidden;
  background: #fff;
  box-sizing: border-box;
  margin: 0 auto 12px;
  box-shadow: 0 0 0 1px rgba(0,0,0,.08);
}
.hp-el { position: absolute; box-sizing: border-box; }
/* 表格容器字形：对标参照 print-lock.css 的 .hiprint-printElement-table（9pt / 9.75pt）。
   常规单元格由内联样式覆盖；footerFormatter 等未设字体的自定义内容靠这层继承，避免落到页面默认 16px。 */
.hp-el-table { font-size: 9pt; line-height: 9.75pt; }
/* 文本断词：对标参照 print-lock.css 的 .hiprint-printElement-text —— 按字符断行，
   长英文/数字串不会溢出容器。nowrap/clip/ellipsis 档位由下方 white-space:nowrap 覆盖。 */
.hp-text > span { display: inline-block; word-wrap: break-word; word-break: break-all; }
/* 文本换行模式：nowrap 不换行、clip 裁掉、ellipsis 加省略号 */
.hp-el[data-wrap="nowrap"] .hp-text > span { white-space: nowrap; }
.hp-el[data-wrap="clip"] .hp-text { overflow: hidden; }
.hp-el[data-wrap="clip"] .hp-text > span { white-space: nowrap; }
.hp-el[data-wrap="ellipsis"] .hp-text { overflow: hidden; }
.hp-el[data-wrap="ellipsis"] .hp-text > span { white-space: nowrap; display: block; overflow: hidden; text-overflow: ellipsis; }
/* 面板排列为横向（panelLayoutOptions.layoutType = row）时，各页/面板并排显示，间距由容器 gap 控制 */
.hp-root[data-layout-type="row"] { display: flex; flex-wrap: wrap; align-items: flex-start; }
.hp-root[data-layout-type="row"] .hp-page { margin: 0; }
@media print {
  .hp-page { box-shadow: none; break-after: page; }
  .hp-page:last-child { break-after: auto; }
}
`;

export function renderPage(page: LayoutPage): string {
  const els = page.elements
    .map((el) => {
      // 参照：长文本打印态外层不写 height，由内容自然撑开；其余元素照常写。
      const extra = {
        ...(el.idx === undefined ? {} : { attrs: ` data-hp-i="${el.idx}"` }),
        ...(el.type === 'longText' ? { noHeight: true } : {}),
      };
      return `${elementBoxTag(el, extra)}${el.html}</div>`;
    })
    .join('');
  // 水印层放在最前面，保证元素都压在它上面
  const wm = page.watermark ?? '';
  // 面板字体落在页容器上：元素没设 fontFamily 时写的是 `font-family:inherit`，
  // 面板字体设在这层容器上，元素通过 inherit 继承。
  const font = page.fontFamily ? `;font-family:${page.fontFamily}` : '';
  const orient = page.orient ? ` data-orient="${page.orient}"` : '';
  return `<div class="hp-page" data-page="${page.index}"${orient} style="width:${page.width}pt;height:${page.height}pt${font}">${wm}${els}</div>`;
}

export function renderHTML(pages: LayoutPage[], layoutOptions?: PanelLayoutOptions): string {
  const row = layoutOptions?.layoutType === 'row';
  const gapRow = Number(layoutOptions?.layoutRowGap) || 0;
  const gapCol = Number(layoutOptions?.layoutColumnGap) || 0;
  const attrs = row
    ? ` data-layout-type="row" style="row-gap:${gapRow}mm;column-gap:${gapCol}mm"`
    : '';
  return `<div class="hp-root" data-hp-pages="${pages.length}"${attrs}>${pages.map(renderPage).join('')}</div>`;
}

export interface RenderTemplateResult extends LayoutResult {
  html: string;
  /** 基础样式 + 模板自带 extendCss，可直接放进 <style> */
  css: string;
}

export type RenderTemplateOptions = Parameters<typeof layoutTemplate>[2] & {
  /**
   * 模板自带的 CSS（`extendCss` 字段，内容通常是整段 `<style>…</style>`）。
   *
   * 该 CSS 同时拼进输出、交给量测器（否则 `renderFormatter` 的高度会偏小）。
   */
  extendCss?: string;
};

/** 一步到位：模板 + 数据 -> 可打印 HTML */
export async function renderTemplate(
  template: Template,
  data: PrintData = {},
  opts: RenderTemplateOptions = {},
): Promise<RenderTemplateResult> {
  const { extendCss, ...layoutOpts } = opts;
  const res = await layoutTemplate(template, data, layoutOpts);
  // 告警只留在返回值与控制台，不画进页面：调用方（预览/打印/PDF）可直接在控制台看到
  if (res.warnings.length) {
    console.warn(`[hp] 渲染告警（${res.warnings.length} 条）：\n${res.warnings.map((w) => `- ${w}`).join('\n')}`);
  }
  // extendCss 整段是 `<style>…</style>`，剥掉外层标签才能拼进 <style>
  const extra = extendCss ? stripStyleTag(extendCss) : '';
  return { ...res, html: renderHTML(res.pages, res.layoutOptions), css: extra ? `${BASE_CSS}\n${extra}` : BASE_CSS };
}

export interface PrintOptions {
  html: string;
  css?: string;
  widthPt: number;
  heightPt: number;
  title?: string;
  /** 纸张预设名（如 A4）：等价参照 paperType，有值即预设纸型，方向只认宽高，忽略 orient */
  paperType?: string;
  /** 纸张实际宽高（mm）；自定义纸质按此输出 @page 尺寸，未传回退 widthPt/heightPt */
  widthMm?: number;
  heightMm?: number;
  /** 纸张方向（来自面板 orient，仅自定义纸质有效）：纵向/横向与给定宽高不一致时交换 @page 尺寸 */
  orient?: 'portrait' | 'landscape';
}

export interface PrintPageSizeInput {
  widthPt: number;
  heightPt: number;
  paperType?: string;
  widthMm?: number;
  heightMm?: number;
  orient?: 'portrait' | 'landscape';
}

/**
 * 打印 @page 尺寸，对齐参照 `getPrintSizeStyle()`：
 *   - 预设纸型（paperType 有值）：方向由 width/height 自身决定，orient 不参与
 *     （参照输出 `size: A4 portrait|landscape`，按高宽比取方向）；
 *   - 自定义纸质（无 paperType）：orient 生效——'portrait' 强制窄×高、
 *     'landscape' 强制宽×窄，未设按原宽高。参照在自定义分支把方向关键字写在
 *     `size: Wmm Hmm landscape` 里，长度与关键字混用在 CSS 中无效，这里等价地
 *     交换宽高输出合法的长度声明。
 * 未传 mm 宽高时回退用 pt（同样只在自定义时按 orient 交换）。
 */
export function printPageSizeCss(opts: PrintPageSizeInput): string {
  const hasMm = Number.isFinite(opts.widthMm) && Number.isFinite(opts.heightMm);
  const w = hasMm ? opts.widthMm! : opts.widthPt;
  const h = hasMm ? opts.heightMm! : opts.heightPt;
  const unit = hasMm ? 'mm' : 'pt';
  if (opts.paperType) return `${w}${unit} ${h}${unit}`;
  if (opts.orient === 'portrait') return `${Math.min(w, h)}${unit} ${Math.max(w, h)}${unit}`;
  if (opts.orient === 'landscape') return `${Math.max(w, h)}${unit} ${Math.min(w, h)}${unit}`;
  return `${w}${unit} ${h}${unit}`;
}

/**
 * 浏览器打印：用隐藏 iframe 写一份独立文档再调 print()。
 * 不污染宿主页面样式，不依赖外部 link[media=print]。
 */
export async function printViaBrowser(opts: PrintOptions): Promise<void> {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  if (!win) throw new Error('printViaBrowser: 无法创建 iframe');
  const doc = win.document;

  // 打印纸张尺寸对齐参照：预设纸型忽略 orient，仅自定义纸质按 orient 定向
  const pageSize = printPageSizeCss(opts);

  doc.open();
  doc.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>${opts.title ?? 'print'}</title>
<style>
@page { size: ${pageSize}; margin: 0; }
html, body { margin: 0; padding: 0; }
${BASE_CSS}
${opts.css ?? ''}
</style></head><body>${opts.html}</body></html>`);
  doc.close();

  // 等字体与图片就绪，否则首屏可能打空白
  await new Promise((r) => setTimeout(r, 200));
  await Promise.all(
    Array.from(doc.images).map((img) => (img.complete ? Promise.resolve() : new Promise((r) => { img.onload = img.onerror = r; }))),
  );

  win.focus();
  win.print();
  setTimeout(() => iframe.remove(), 1500);
}

export { renderPdf, downloadPdf } from './pdf.js';
export type { PdfOptions, PdfPageSize, PdfResult } from './pdf.js';
export { renderVectorPdf, downloadVectorPdf, toPdfBaseFont, allocateCids, clipHorizontalLines, svgFillRuleToPdfOp, imageDrawRect, objectPositionOf } from './pdf-vector.js';
export type { VectorPdfOptions, ClipLine, ClipRect, ImageBox, ImageDrawRect } from './pdf-vector.js';
export { fitImageIntoBox } from './image-fit.js';
export type { FitImageRect } from './image-fit.js';
export {
  pdfRotateMatrix, pdfMatrixCm, rotateInScreen, unrotateAround,
  parseWatermarkSvg, blendFillOnWhite, estimateTextWidth,
} from './decor-pdf.js';
export type { PdfRotate, PdfMatrix, WatermarkSvgSpec, WmTextSpec } from './decor-pdf.js';
