/**
 * PDF 输出（默认实现：光栅）。
 *
 * 与旧引擎 `toPdf()` 的做法一致：把每页 HTML 光栅化成图，再塞进 PDF。
 * 优点是实现简单、渲染与屏幕完全一致；代价是 **PDF 里的文字不可选中/不可搜索**，
 * 放大后会发虚（本质是图片）。矢量 PDF 作为增强方案另行实现，届时
 * 元素契约需要新增 `drawToPdf` 能力。
 */
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { BASE_CSS } from './index.js';

export interface PdfPageSize {
  /** 页宽，pt */
  widthPt: number;
  /** 页高，pt */
  heightPt: number;
}

export interface PdfOptions {
  /** 光栅倍率：2 ≈ 192dpi，3 ≈ 288dpi（默认 2） */
  scale?: number;
  /** JPEG 质量 0–1，默认 0.92 */
  quality?: number;
  /** 输出文件名（downloadPdf 用） */
  filename?: string;
  /** 每页留白，pt */
  margin?: number;
}

/** 离屏容器 id，避免与宿主样式互相污染 */
const HOST_ID = '__hp_pdf_host__';

function ensureHost(): HTMLElement {
  const existing = document.getElementById(HOST_ID);
  if (existing) return existing;
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.setAttribute('aria-hidden', 'true');
  // 必须在文档流里 html2canvas 才能量到尺寸，所以用「移出视口」而不是 display:none
  host.style.cssText =
    'position:fixed;left:-10000px;top:0;background:#fff;z-index:-1;pointer-events:none;';
  document.body.appendChild(host);
  return host;
}

/**
 * 把渲染好的 HTML 转成 PDF Blob。
 * @param html renderHTML() 的输出（内含 .hp-page）
 * @param pageSize 单页尺寸（pt），来自 layout 结果
 */
export async function renderPdf(
  html: string,
  pageSize: PdfPageSize,
  opts: PdfOptions = {},
): Promise<Blob> {
  if (typeof document === 'undefined') throw new Error('renderPdf 只能在浏览器里调用');

  const scale = opts.scale ?? 2;
  const quality = opts.quality ?? 0.92;
  const host = ensureHost();
  host.innerHTML = `<style>${BASE_CSS}</style>${html}`;

  try {
    // 字体与图片就绪后再光栅化，否则首屏可能是空白
    if (document.fonts) await document.fonts.ready;
    await Promise.all(
      Array.from(host.querySelectorAll('img')).map((img) =>
        img.complete ? Promise.resolve() : new Promise((r) => { img.onload = img.onerror = r; }),
      ),
    );

    const pages = Array.from(host.querySelectorAll<HTMLElement>('.hp-page'));
    if (!pages.length) throw new Error('renderPdf: 没有可输出的页面');

    const pdf = new jsPDF({
      unit: 'pt',
      format: [pageSize.widthPt, pageSize.heightPt],
      orientation: pageSize.widthPt > pageSize.heightPt ? 'landscape' : 'portrait',
      compress: true,
    });

    for (let i = 0; i < pages.length; i++) {
      const canvas = await html2canvas(pages[i]!, {
        scale,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false,
        // 尺寸严格按 pt 换算成 px，避免 html2canvas 自己缩放导致错版
        width: pages[i]!.offsetWidth,
        height: pages[i]!.offsetHeight,
      });

      if (i > 0) pdf.addPage([pageSize.widthPt, pageSize.heightPt], pageSize.widthPt > pageSize.heightPt ? 'landscape' : 'portrait');
      pdf.addImage(
        canvas.toDataURL('image/jpeg', quality),
        'JPEG',
        0,
        0,
        pageSize.widthPt,
        pageSize.heightPt,
        undefined,
        'FAST',
      );
    }

    return pdf.output('blob');
  } finally {
    host.innerHTML = '';
  }
}

/** 生成并触发下载 */
export async function downloadPdf(
  html: string,
  pageSize: PdfPageSize,
  opts: PdfOptions = {},
): Promise<{ bytes: number; pages: number }> {
  const blob = await renderPdf(html, pageSize, opts);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = opts.filename ?? 'print.pdf';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { bytes: blob.size, pages: (html.match(/class="hp-page"/g) ?? []).length };
}
