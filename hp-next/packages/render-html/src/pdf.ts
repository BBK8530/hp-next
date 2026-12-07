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

/**
 * 浏览器 Canvas 上限（Chrome 实测）：单边 16384px、总面积约 2.68 亿像素。
 * 超过不会报错，而是**静默输出空白画布** —— 原版插件在上千行数据出 PDF 时
 * 白页就是这个原因（它把整份 HTML 一次性丢给 html2canvas）。
 * 我们本来就是逐页光栅化，这里再加一道自适应缩放的兜底，确保任何单页都不会超限。
 */
const MAX_CANVAS_SIDE = 16384;
const MAX_CANVAS_AREA = 268_435_456;

export interface PdfOptions {
  /** 光栅倍率：2 ≈ 192dpi，3 ≈ 288dpi（默认 2） */
  scale?: number;
  /** JPEG 质量 0–1，默认 0.92 */
  quality?: number;
  /** 输出文件名（downloadPdf 用） */
  filename?: string;
  /** 每页留白，pt */
  margin?: number;
  /** 逐页进度回调，便于大数据量时给用户反馈 */
  onProgress?: (page: number, total: number) => void;
  /**
   * 大文档自动降采样（默认开）：页数 ≥ 50 时把基础倍率压到 1.5。
   * 理由：html2canvas 是逐节点渲染，耗时和画布像素成正比；
   * 百页文档按 scale 2 要 4~5 分钟，压到 1.5 约省 45% 时间，打印观感差别很小。
   */
  autoScale?: boolean;
  /**
   * 页面样式，默认 `BASE_CSS`。
   *
   * 模板自带的 `extendCss` 必须拼进来，否则导出的 PDF 会丢掉自定义样式
   * （`.products{display:flex}` 失效，卡片直接塌成一行行文字）。
   */
  css?: string;
}

/** 大文档阈值与降采样目标倍率 */
const LARGE_DOC_PAGES = 50;
const LARGE_DOC_SCALE = 1.5;

export interface PdfResult {
  blob: Blob;
  pages: number;
  /** 因超出画布上限而被自动降采样的页码（1-based） */
  clampedPages: number[];
  /** 其它提示（如大文档自动降倍率），用于回显给用户 */
  notes: string[];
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
): Promise<PdfResult> {
  if (typeof document === 'undefined') throw new Error('renderPdf 只能在浏览器里调用');

  const quality = opts.quality ?? 0.92;
  const notes: string[] = [];
  const host = ensureHost();
  host.innerHTML = `<style>${opts.css ?? BASE_CSS}</style>${html}`;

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

    // 大文档先把基础倍率压下来，再逐页做上限保护
    const autoScale = opts.autoScale !== false;
    let scale = opts.scale ?? 2;
    if (autoScale && !opts.scale && pages.length >= LARGE_DOC_PAGES && scale > LARGE_DOC_SCALE) {
      scale = LARGE_DOC_SCALE;
      notes.push(`${pages.length} 页大文档，已自动把光栅倍率降到 ${LARGE_DOC_SCALE}（可传 scale 覆盖）`);
    }

    const clampedPages: number[] = [];

    for (let i = 0; i < pages.length; i++) {
      const el = pages[i]!;
      // 自适应倍率：保证 w*scale 与 h*scale 都不超限
      const cw = el.offsetWidth || 1;
      const ch = el.offsetHeight || 1;
      const byArea = Math.sqrt(MAX_CANVAS_AREA / (cw * ch));
      const bySide = Math.min(MAX_CANVAS_SIDE / cw, MAX_CANVAS_SIDE / ch);
      const effective = Math.max(0.5, Math.min(scale, byArea, bySide));
      if (effective < scale - 1e-6) clampedPages.push(i + 1);

      const canvas = await html2canvas(el, {
        scale: effective,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false,
        // 尺寸严格按元素实际像素，避免 html2canvas 自己缩放导致错版
        width: cw,
        height: ch,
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

      // 及时释放画布：百页级文档不释放会累积成几百 MB
      canvas.width = 0;
      canvas.height = 0;
      // 已处理完的页面清空 DOM，进一步压低峰值内存
      if (pages.length > 20) el.innerHTML = '';
      opts.onProgress?.(i + 1, pages.length);
    }

    return { blob: pdf.output('blob'), pages: pages.length, clampedPages, notes };
  } finally {
    host.innerHTML = '';
  }
}

/** 生成并触发下载 */
export async function downloadPdf(
  html: string,
  pageSize: PdfPageSize,
  opts: PdfOptions = {},
): Promise<{ bytes: number; pages: number; clampedPages: number[]; notes: string[] }> {
  const { blob, pages, clampedPages, notes } = await renderPdf(html, pageSize, opts);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = opts.filename ?? 'print.pdf';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { bytes: blob.size, pages, clampedPages, notes };
}
