import type { LayoutPage, LayoutResult } from '@hp/core';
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
.hp-text > span { display: inline-block; }
/* 文本换行模式：nowrap 不换行、clip 裁掉、ellipsis 加省略号 */
.hp-el[data-wrap="nowrap"] .hp-text > span { white-space: nowrap; }
.hp-el[data-wrap="clip"] .hp-text { overflow: hidden; }
.hp-el[data-wrap="clip"] .hp-text > span { white-space: nowrap; }
.hp-el[data-wrap="ellipsis"] .hp-text { overflow: hidden; }
.hp-el[data-wrap="ellipsis"] .hp-text > span { white-space: nowrap; display: block; overflow: hidden; text-overflow: ellipsis; }
@media print {
  .hp-page { box-shadow: none; break-after: page; }
  .hp-page:last-child { break-after: auto; }
}
`;

export function renderPage(page: LayoutPage): string {
  const els = page.elements
    .map((el) => `${elementBoxTag(el, el.idx === undefined ? undefined : { attrs: ` data-hp-i="${el.idx}"` })}${el.html}</div>`)
    .join('');
  // 水印层放在最前面，保证元素都压在它上面
  const wm = page.watermark ?? '';
  // 面板字体落在页容器上：元素没设 fontFamily 时写的是 `font-family:inherit`，
  // 面板字体设在这层容器上，元素通过 inherit 继承。
  const font = page.fontFamily ? `;font-family:${page.fontFamily}` : '';
  return `<div class="hp-page" data-page="${page.index}" style="width:${page.width}pt;height:${page.height}pt${font}">${wm}${els}</div>`;
}

export function renderHTML(pages: LayoutPage[]): string {
  return `<div class="hp-root" data-hp-pages="${pages.length}">${pages.map(renderPage).join('')}</div>`;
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
  // extendCss 整段是 `<style>…</style>`，剥掉外层标签才能拼进 <style>
  const extra = extendCss ? stripStyleTag(extendCss) : '';
  return { ...res, html: renderHTML(res.pages), css: extra ? `${BASE_CSS}\n${extra}` : BASE_CSS };
}

export interface PrintOptions {
  html: string;
  css?: string;
  widthPt: number;
  heightPt: number;
  title?: string;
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

  doc.open();
  doc.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>${opts.title ?? 'print'}</title>
<style>
@page { size: ${opts.widthPt}pt ${opts.heightPt}pt; margin: 0; }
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
