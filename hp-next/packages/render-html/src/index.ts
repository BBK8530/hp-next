import type { LayoutPage, LayoutResult } from '@hp/core';
import { layoutTemplate, type LegacyTemplate, type PrintData } from '@hp/core';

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
/* 文本换行模式（旧引擎 textContentWrap）：nowrap 不换行、clip 裁掉、ellipsis 加省略号 */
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
    .map((el) => {
      // 旋转是 CSS transform（旧引擎同样如此）：只影响绘制，不影响布局盒与分页
      const rotate = el.rotate ? `;transform:rotate(${el.rotate}deg)` : '';
      // 通用盒样式（背景 / 边框 / 内边距 / z-index / 文本修饰），由 core 算好
      const box = el.boxStyle ? `;${el.boxStyle}` : '';
      const wrap = el.wrap ? ` data-wrap="${el.wrap}"` : '';
      return `<div class="hp-el hp-el-${el.type}"${wrap} style="left:${el.x}pt;top:${el.y}pt;width:${el.w}pt;height:${el.h}pt${box}${rotate}">${el.html}</div>`;
    })
    .join('');
  // 水印层放在最前面，保证元素都压在它上面
  const wm = page.watermark ?? '';
  return `<div class="hp-page" data-page="${page.index}" style="width:${page.width}pt;height:${page.height}pt">${wm}${els}</div>`;
}

export function renderHTML(pages: LayoutPage[]): string {
  return `<div class="hp-root" data-hp-pages="${pages.length}">${pages.map(renderPage).join('')}</div>`;
}

export interface RenderTemplateResult extends LayoutResult {
  html: string;
  css: string;
}

/** 一步到位：模板 + 数据 -> 可打印 HTML（M0 不含分页） */
export async function renderTemplate(
  template: LegacyTemplate,
  data: PrintData = {},
  opts: Parameters<typeof layoutTemplate>[2] = {},
): Promise<RenderTemplateResult> {
  const res = await layoutTemplate(template, data, opts);
  return { ...res, html: renderHTML(res.pages), css: BASE_CSS };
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
 * 不污染宿主页面样式，也不用像旧引擎那样依赖 link[media=print][href*=print-lock]。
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
