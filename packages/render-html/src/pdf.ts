/**
 * PDF 输出（默认实现：光栅）。
 *
 * 把每页 HTML 光栅化成图，再塞进 PDF。
 * 优点是实现简单、渲染与屏幕完全一致；代价是 **PDF 里的文字不可选中/不可搜索**，
 * 放大后会发虚（本质是图片）。矢量 PDF 另行实现，届时
 * 元素接口要新增 `drawToPdf` 方法。
 */
import { BASE_CSS } from './index.js';
import { fitImageIntoBox, objectPositionOf } from './image-fit.js';
import { createPdfAssembler, type PdfAssembler } from './pdf-assembler.js';

export interface PdfPageSize {
  /** 页宽，pt */
  widthPt: number;
  /** 页高，pt */
  heightPt: number;
}

/**
 * 浏览器 Canvas 上限：单边 16384px、总面积约 2.68 亿像素。
 * 超过后静默输出空白画布，因此逐页光栅化并加自适应缩放，确保单页不超限。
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
   * 把多页排进同一张画布一次性截图，再按页切开（默认开）。
   * 每组页数按画布单边上限和面积上限动态算出来；传 false 改回逐页截图。
   */
  batch?: boolean;
  /** 单张画布最多放几页，用来限制内存；不传则只按画布上限计算 */
  maxBatchPages?: number;
  /**
   * 把写 PDF 字节放到 Worker 里做（默认开）：
   * 主线程只负责截图、切格和编 JPEG，逐页把图片字节交给 Worker 写进一份 PDF，
   * 写完一页就丢掉这份 JPEG，最后 Worker 返回一个完整 Blob 供下载。
   * 传 false 改在主线程写字节，便于对比或排查。开启 sharedGroupImage 时仍走 jsPDF。
   */
  worker?: boolean;
  /**
   * 同组页面共用一张大图（默认关，供性能对比用）：整组只编码一次 JPEG，
   * 每页用 x/y 偏移露出自己那一格，同组用同一个 alias 让 PDF 只存一份图片字节。
   * 实测体积和逐页切图差不多（每页内容不同，大图包含全部页的像素），
   * 但阅读器每页要解整组大图，翻页明显变慢，所以默认仍是逐页切图。
   */
  sharedGroupImage?: boolean;
  /**
   * 共用大图时用 toDataURL 代替 toBlob（默认关，供性能对比）：
   * 实测 toDataURL 要先同步编 JPEG 再转 base64、jsPDF 再解码，组装耗时多 1.5~4 倍，
   * 体积不变，因此默认仍走 toBlob → Uint8Array。
   */
  sharedGroupImageDataUrl?: boolean;
  /**
   * 页面样式，默认 `BASE_CSS`。
   *
   * 模板自带的 `extendCss` 必须拼进来，否则导出的 PDF 会丢掉自定义样式
   * （`.products{display:flex}` 失效，卡片直接塌成一行行文字）。
   */
  css?: string;
  /**
   * 使用 html2canvas 的实验性 `foreignObjectRendering`（默认 true，由浏览器 CSS 引擎排版）。
   *
   * 开启后能正确还原字重、字距、text-decoration、对齐、
   * 圆角/渐变/阴影/伪元素/object-fit 等 CanvasRenderer 不支持的样式，且更快；
   * 代价是仅支持内联样式与内联图片（外链 CSS/字体/图片无法加载），且仍是位图输出、
   * 文字不可选中。不同浏览器（尤其 Safari/Firefox）兼容性请以实际环境为准；
   * 如需回退旧的 CanvasRenderer，传 `false`。
   */
  foreignObjectRendering?: boolean;
  /**
   * 阶段耗时回调（可选，仅用于测量）：
   *   prepare  = 挂载 HTML、等待字体与图片就绪
   *   raster   = html2canvas 把各页转成画布
   *   assemble = 切片、JPEG 编码与 jsPDF 组装输出
   */
  onPhase?: (phase: 'prepare' | 'raster' | 'assemble', ms: number) => void;
}

/** 大文档阈值与降采样目标倍率 */
const LARGE_DOC_PAGES = 50;
const LARGE_DOC_SCALE = 1.5;

export interface PdfResult {
  blob: Blob;
  pages: number;
  /** 因超出画布上限而被自动降采样的页码（1-based） */
  clampedPages: number[];
  /** 其它提示（如大文档自动降倍率），用于显示给用户 */
  notes: string[];
}

/** 离屏容器 id，避免与宿主样式互相污染 */
const HOST_ID = '__hp_pdf_host__';
const WRAPPER_ID = '__hp_pdf_host_wrap__';

function ensureHost(foreignObject: boolean): HTMLElement {
  // 每次重建，避免前后两次调用切换渲染模式时残留旧样式
  document.getElementById(HOST_ID)?.remove();
  document.getElementById(WRAPPER_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.setAttribute('aria-hidden', 'true');
  if (foreignObject) {
    // foreignObject 渲染把克隆节点直接塞进 SVG 视口，节点自身带 left:-10000px 会整体错位。
    // 改为让 host 位于 (0,0)，外层用 0×0 overflow:hidden 裁掉显示；外层不在克隆子树内，
    // 因此不影响 SVG 内的坐标与样式。
    const wrap = document.createElement('div');
    wrap.id = WRAPPER_ID;
    wrap.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;z-index:-1;pointer-events:none;';
    host.style.cssText = 'background:#fff;';
    wrap.appendChild(host);
    document.body.appendChild(wrap);
  } else {
    // 必须在文档流里 html2canvas 才能量到尺寸，所以用「移出视口」而不是 display:none
    host.style.cssText =
      'position:fixed;left:-10000px;top:0;background:#fff;z-index:-1;pointer-events:none;';
    document.body.appendChild(host);
  }
  return host;
}

/**
 * HTML 里 `border-collapse:collapse` 会把相邻单元格共用的边合并成一条；
 * html2canvas 却按每个单元格各画一次，于是内部边线在 PDF 里接近双倍粗。
 * 同时 html2canvas 还会把 `<tr>` 的横线画穿 rowspan 合并区域。
 *
 * 这里统一改 PDF 离屏 DOM：
 *  1. 每行只保留「左边 + 上边」两个方向的边框（内部线只画一次）；
 *  2. 表格最右列补右边、最后一行补下边，外框不丢；
 *  3. 行线不再放在 `<tr>` 上，避免压到合并单元格里的文字。
 * 只改 PDF 输出用的 DOM，不改 renderHTML 的 HTML，避免影响 golden/浏览器打印。
 */
function normalizeTableBordersForPdf(root: HTMLElement): void {
  for (const table of root.querySelectorAll<HTMLTableElement>('table')) {
    // 用 table.rows 而不是 querySelectorAll('tr')：避免把单元格里嵌套表的行算进来。
    const rows = Array.from(table.rows);
    if (!rows.length) continue;

    const colgroupCols = table.querySelectorAll(':scope > colgroup > col').length;
    const rowCols = rows.map((tr) =>
      Array.from(tr.children).reduce(
        (n, el) => n + (el instanceof HTMLTableCellElement ? Math.max(1, el.colSpan || 1) : 0),
        0,
      ),
    );
    const colCount = Math.max(colgroupCols, ...rowCols, 1);
    const grid: Array<Array<HTMLTableCellElement | null>> = rows.map(() => Array(colCount).fill(null));

    interface PlacedCell {
      cell: HTMLTableCellElement;
      row: number;
      col: number;
      rowSpan: number;
      colSpan: number;
      left: string;
      right: string;
      top: string;
      bottom: string;
    }
    const placed: PlacedCell[] = [];

    rows.forEach((tr, r) => {
      const trStyle = tr.style;
      const trEdge = trStyle.border || '';
      let c = 0;
      for (const child of Array.from(tr.children)) {
        if (!(child instanceof HTMLTableCellElement)) continue;
        while (c < colCount && grid[r]![c]) c++;
        const rowSpan = Math.max(1, child.rowSpan || 1);
        const colSpan = Math.max(1, child.colSpan || 1);
        placed.push({
          cell: child,
          row: r,
          col: c,
          rowSpan,
          colSpan,
          // 边框可能写在单元格上，也可能写在 tr 上（rowBorder），简写也要取到。
          left: child.style.borderLeft || trStyle.borderLeft || trEdge,
          right: child.style.borderRight || trStyle.borderRight || trEdge,
          top: child.style.borderTop || trStyle.borderTop || trEdge,
          bottom: child.style.borderBottom || trStyle.borderBottom || trEdge,
        });
        for (let rr = r; rr < Math.min(r + rowSpan, rows.length); rr++) {
          for (let cc = c; cc < Math.min(c + colSpan, colCount); cc++) grid[rr]![cc] = child;
        }
        c += colSpan;
      }
      // tr 上的四边全部清掉：横线交给单元格后才不会穿 rowspan，竖线也不会重复画。
      trStyle.border = '';
      trStyle.borderLeft = '';
      trStyle.borderRight = '';
      trStyle.borderTop = '';
      trStyle.borderBottom = '';
    });

    for (const p of placed) {
      const s = p.cell.style;
      s.border = '';
      s.borderLeft = '';
      s.borderRight = '';
      s.borderTop = '';
      s.borderBottom = '';
      // 内部线统一由「左/上」两条边承担，避免 collapse 在 html2canvas 下画两遍。
      if (p.left) s.borderLeft = p.left;
      if (p.top) s.borderTop = p.top;
      if (p.col + p.colSpan === colCount && p.right) s.borderRight = p.right;
      if (Math.min(p.row + p.rowSpan, rows.length) === rows.length && p.bottom) s.borderBottom = p.bottom;
    }
  }
}

/**
 * html2canvas 不实现 object-fit：四种值全部按拉伸填满处理（2:1 图塞进
 * 1:1 盒子比例恒为 1）。
 *
 * 做法：光栅化前把每张图按 computed object-fit / object-position 预渲染成
 * 「盒子像素尺寸、内容已 fit 好」的位图，替换 src 并把 object-fit 改成 fill。
 * 这样 html2canvas 只做原样搬运，不需要理解 object-fit。
 *
 * 只改 PDF 离屏 DOM，不影响浏览器打印；跨域图 drawImage 会污染画布，
 * toDataURL 抛错时保留原图。
 */
async function normalizeImageFitForRasterPdf(root: HTMLElement, rasterScale: number): Promise<void> {
  // 替换 src 后必须等新 dataURL 解码完成，否则 html2canvas 会画到未解码的内容。
  const pending: Promise<void>[] = [];
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>('img'))) {
    const natW = img.naturalWidth, natH = img.naturalHeight;
    if (!natW || !natH) continue;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;

    const cs = getComputedStyle(img);
    const fit = cs.objectFit || 'fill';
    const [posX, posY] = objectPositionOf(cs.objectPosition || undefined, rect.width, rect.height);
    // 预渲染分辨率跟光栅倍率一致，避免二次放大发虚；上限 3 防止大图爆画布。
    const factor = Math.max(1, Math.min(3, rasterScale));
    const r = fitImageIntoBox(natW, natH, rect.width, rect.height, fit, posX, posY);

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(rect.width * factor));
    canvas.height = Math.max(1, Math.round(rect.height * factor));
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    try {
      // 白底与 html2canvas 的 backgroundColor:'#ffffff' 一致；contain 留白处为白。
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      // 超出盒子的部分（cover / none 大图）被画布边界自然裁掉，等效 PDF 裁剪路径。
      ctx.drawImage(img, r.x * factor, r.y * factor, r.width * factor, r.height * factor);
      const dataUrl = canvas.toDataURL('image/png');
      img.style.objectFit = 'fill';
      // 先挂 onload 再改 src，避免同步 dataURL 加载漏掉事件。
      pending.push(new Promise<void>((resolve) => {
        img.onload = img.onerror = () => resolve();
        img.src = dataUrl;
        if (img.complete && img.naturalWidth) resolve();
      }));
    } catch {
      // 跨域图片污染画布：保留原 src，退回拉伸（至少图片还在）
    }
  }
  await Promise.all(pending);
}

/**
 * 直接构造 foreignObject SVG 光栅化，绕开 html2canvas 的 DocumentCloner。
 *
 * html2canvas 的 foreignObject 模式会给每个 DOM 节点内联**全部** computed style
 * （8 页 A4 实测序列化 19MB，其中 99.5% 是 style 属性），再经 encodeURIComponent
 * 变成 ~26MB 的 dataURL 交给浏览器。这里只把已有的 `<style>` 与页面 DOM 一起序列化，
 * 实测降到 ~0.5MB（38 倍），单组截图 1706ms → 147ms，像素差异 0.7%（肉眼不可见）。
 *
 * 尺寸/缩放语义与 html2canvas 的 ForeignObjectRenderer 保持一致：
 *   svg 宽高 = W*scale × H*scale，foreignObject x/y = scale，内容按 1× CSS 像素布局，
 *   最后 ctx.scale(scale) 后 drawImage。
 *
 * 必须用 data:image/svg+xml 而非 blob: URL：Chrome 下 blob: SVG 会污染画布，
 * 导致后续 toBlob / getImageData 抛 SecurityError。
 */
async function rasterizeForeignObject(
  element: HTMLElement,
  css: string,
  width: number,
  height: number,
  scale: number,
): Promise<HTMLCanvasElement> {
  const w = Math.max(1, Math.floor(width * scale));
  const h = Math.max(1, Math.floor(height * scale));
  const content = new XMLSerializer().serializeToString(element);
  const escapedCss = css.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const markup =
    `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px;height:${height}px">` +
    `<style>${escapedCss}</style>${content}</div>`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
    `<foreignObject width="100%" height="100%" x="${scale}" y="${scale}" externalResourcesRequired="true">` +
    `${markup}</foreignObject></svg>`;

  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('renderPdf: SVG 光栅化失败'));
  });

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('renderPdf: 无法创建 2D context');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0);
  return canvas;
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

  const t0 = performance.now();
  // 只在真正导出 PDF 时按需加载组装模块（jsPDF 或 Worker），不拖累设计器首屏与打印；
  // html2canvas 仅在 CanvasRenderer 回退路径或 SVG 光栅化失败时才加载。
  const quality = opts.quality ?? 0.92;
  const useForeignObject = opts.foreignObjectRendering !== false;
  const notes: string[] = [];
  const host = ensureHost(useForeignObject);
  // foreignObject 下由浏览器原生处理 border-collapse 与 object-fit，不需要两套补丁；
  // 同时清掉 .hp-page 的 auto 外边距，避免 host 宽度为 0 时页面被居中到负坐标。
  const extraCss = useForeignObject ? '\n.hp-page{margin:0}' : '';
  const cssText = `${opts.css ?? BASE_CSS}${extraCss}`;
  host.innerHTML = `<style>${cssText}</style>${html}`;
  if (!useForeignObject) normalizeTableBordersForPdf(host);

  let assembler: PdfAssembler | undefined;
  try {
    const orientation = pageSize.widthPt > pageSize.heightPt ? 'landscape' : 'portrait';
    assembler = await createPdfAssembler(pageSize, orientation, {
      useWorker: opts.worker !== false,
      sharedGroupImage: Boolean(opts.sharedGroupImage),
      sharedGroupImageDataUrl: Boolean(opts.sharedGroupImageDataUrl),
    });

    // 字体与图片就绪后再光栅化，否则首屏可能是空白
    if (document.fonts) await document.fonts.ready;
    await Promise.all(
      Array.from(host.querySelectorAll('img')).map((img) =>
        img.complete ? Promise.resolve() : new Promise((r) => { img.onload = img.onerror = r; }),
      ),
    );

    const pages = Array.from(host.querySelectorAll<HTMLElement>('.hp-page'));
    if (!pages.length) throw new Error('renderPdf: 没有可输出的页面');

    // 大文档先把基础倍率压下来，再逐页做上限保护
    const autoScale = opts.autoScale !== false;
    let scale = opts.scale ?? 2;
    if (autoScale && !opts.scale && pages.length >= LARGE_DOC_PAGES && scale > LARGE_DOC_SCALE) {
      scale = LARGE_DOC_SCALE;
      notes.push(`${pages.length} 页大文档，已自动把光栅倍率降到 ${LARGE_DOC_SCALE}（可传 scale 覆盖）`);
    }

    // CanvasRenderer 不支持 object-fit，光栅化前先把图片预渲染成已 fit 的盒子位图。
    if (!useForeignObject) await normalizeImageFitForRasterPdf(host, scale);

    const clampedPages: number[] = [];
    const useBatch = opts.batch !== false && pages.length > 1;
    // 分组模式下把剩余页面从文档里摘出来，html2canvas 每次克隆当前组，不克隆整份文档。
    // 摘出前先量好每页尺寸，脱离文档后 offsetWidth 会变成 0。
    const dims = useBatch ? pages.map((p) => ({ w: p.offsetWidth || 1, h: p.offsetHeight || 1 })) : [];
    if (useBatch) host.querySelector('.hp-root')?.remove();

    opts.onPhase?.('prepare', performance.now() - t0);
    let rasterMs = 0;
    let assembleMs = 0;
    let i = 0;
    let groups = 0;
    let maxBatch = 0;
    while (i < pages.length) {
      const tLoop = performance.now();
      const first = pages[i]!;
      // 自适应倍率：保证单页 w*scale 与 h*scale 都不超限
      const cw = dims[i]?.w ?? (first.offsetWidth || 1);
      const ch = dims[i]?.h ?? (first.offsetHeight || 1);
      const byArea = Math.sqrt(MAX_CANVAS_AREA / (cw * ch));
      const bySide = Math.min(MAX_CANVAS_SIDE / cw, MAX_CANVAS_SIDE / ch);
      const effective = Math.max(0.5, Math.min(scale, byArea, bySide));
      const clamped = effective < scale - 1e-6;

      // 按画布单边与面积上限算一组能放几页，留出少量余量防四舍五入越界
      const pw = Math.ceil(cw * effective);
      const ph = Math.ceil(ch * effective);
      const cols = Math.max(1, Math.floor((MAX_CANVAS_SIDE - 2) / pw));
      const rows = Math.max(1, Math.floor((MAX_CANVAS_SIDE - 2) / ph));
      const byCanvasArea = Math.max(1, Math.floor((MAX_CANVAS_AREA * 0.96) / (pw * ph)));
      const capacity = Math.min(
        cols * rows,
        byCanvasArea,
        opts.maxBatchPages ?? Number.POSITIVE_INFINITY,
        pages.length - i,
      );
      let count = 1;
      if (useBatch && capacity > 1) {
        while (count < capacity && i + count < pages.length) {
          const p = pages[i + count]!;
          // 页尺寸不同就不并排，避免格子错位
          if (Math.abs((dims[i + count]?.w ?? 1) - cw) > 1 || Math.abs((dims[i + count]?.h ?? 1) - ch) > 1) break;
          count++;
        }
      }

      let canvas: HTMLCanvasElement;
      const batchPages = pages.slice(i, i + count);
      let colsUsed = 1;
      let rowsUsed = 1;
      let batchEl: HTMLDivElement | null = null;
      if (count > 1) {
        colsUsed = Math.min(cols, count);
        rowsUsed = Math.ceil(count / colsUsed);
        batchEl = document.createElement('div');
        batchEl.style.cssText =
          `display:grid;grid-template-columns:repeat(${colsUsed},${cw}px);` +
          `grid-auto-rows:${ch}px;gap:0;width:${colsUsed * cw}px;height:${rowsUsed * ch}px;` +
          `margin:0;padding:0;`;
        for (const p of batchPages) {
          p.style.margin = '0';
          p.style.boxShadow = 'none';
          batchEl.appendChild(p);
        }
        host.appendChild(batchEl);
      }
      const shotEl = batchEl ?? first;
      const shotW = batchEl ? colsUsed * cw : cw;
      const shotH = batchEl ? rowsUsed * ch : ch;
      const tShot = performance.now();
      try {
        if (useForeignObject) {
          try {
            canvas = await rasterizeForeignObject(shotEl, cssText, shotW, shotH, effective);
          } catch {
            // 个别浏览器不支持 foreignObject SVG 时回退 html2canvas
            const { default: html2canvas } = await import('html2canvas');
            canvas = await html2canvas(shotEl, {
              scale: effective,
              backgroundColor: '#ffffff',
              useCORS: true,
              logging: false,
              foreignObjectRendering: true,
              width: shotW,
              height: shotH,
            });
          }
        } else {
          const { default: html2canvas } = await import('html2canvas');
          canvas = await html2canvas(shotEl, {
            scale: effective,
            backgroundColor: '#ffffff',
            useCORS: true,
            logging: false,
            foreignObjectRendering: false,
            width: shotW,
            height: shotH,
          });
        }
      } finally {
        batchEl?.remove();
      }

      const shotMs = performance.now() - tShot;
      rasterMs += shotMs;
      groups++;
      if (count > maxBatch) maxBatch = count;
      if (clamped) {
        for (let k = i; k < i + count; k++) clampedPages.push(k + 1);
      }
      const cellW = Math.floor(canvas.width / colsUsed);
      const cellH = Math.floor(canvas.height / rowsUsed);
      const cell = count > 1 ? document.createElement('canvas') : canvas;
      const cellCtx = count > 1 ? cell.getContext('2d') : null;
      if (count > 1) { cell.width = cellW; cell.height = cellH; }

      try {
        if (opts.sharedGroupImage) {
          // 整组画布只编码一次；每页靠负 x/y 把对应格子对准纸面，纸边就是裁剪框。
          const imageData = opts.sharedGroupImageDataUrl
            ? canvas.toDataURL('image/jpeg', quality)
            : await (async () => {
              const groupBlob = await new Promise<Blob | null>((resolve) =>
                canvas.toBlob(resolve, 'image/jpeg', quality),
              );
              return groupBlob
                ? new Uint8Array(await groupBlob.arrayBuffer())
                : canvas.toDataURL('image/jpeg', quality);
            })();
          // 画布像素换算回 pt，让每页步进与格子实际像素严格对齐
          const ptPerPxX = pageSize.widthPt / (cw * effective);
          const ptPerPxY = pageSize.heightPt / (ch * effective);
          const stepW = cellW * ptPerPxX;
          const stepH = cellH * ptPerPxY;
          const alias = `g${groups - 1}`;
          for (let k = 0; k < count; k++) {
            const globalIdx = i + k;
            await assembler!.addPageJpeg({
              imageData,
              x: -(k % colsUsed) * stepW,
              y: -Math.floor(k / colsUsed) * stepH,
              w: canvas.width * ptPerPxX,
              h: canvas.height * ptPerPxY,
              alias,
              imgW: canvas.width,
              imgH: canvas.height,
            });
            // 已处理完的页面清空 DOM，压低峰值内存
            if (pages.length > 20) batchPages[k]!.innerHTML = '';
            opts.onProgress?.(globalIdx + 1, pages.length);
          }
        } else {
          for (let k = 0; k < count; k++) {
            const globalIdx = i + k;
            if (count > 1 && cellCtx) {
              cellCtx.clearRect(0, 0, cellW, cellH);
              cellCtx.drawImage(
                canvas,
                (k % colsUsed) * cellW,
                Math.floor(k / colsUsed) * cellH,
                cellW,
                cellH,
                0,
                0,
                cellW,
                cellH,
              );
            }
            // toBlob 异步编码，比同步的 toDataURL 更快，且不产生 base64 字符串中转；
            // Uint8Array 可以直接转给 Worker，省掉 base64 编解码。
            const jpegBlob = await new Promise<Blob | null>((resolve) =>
              cell.toBlob(resolve, 'image/jpeg', quality),
            );
            const imageData = jpegBlob
              ? new Uint8Array(await jpegBlob.arrayBuffer())
              : cell.toDataURL('image/jpeg', quality);
            await assembler!.addPageJpeg({
              imageData,
              x: 0,
              y: 0,
              w: pageSize.widthPt,
              h: pageSize.heightPt,
              alias: `p${globalIdx}`,
              imgW: cellW,
              imgH: cellH,
            });
            // 已处理完的页面清空 DOM，压低峰值内存
            if (pages.length > 20) batchPages[k]!.innerHTML = '';
            opts.onProgress?.(globalIdx + 1, pages.length);
          }
        }
      } finally {
        if (count > 1) { cell.width = 0; cell.height = 0; }
        canvas.width = 0;
        canvas.height = 0;
      }
      assembleMs += performance.now() - tLoop - shotMs;
      i += count;
    }

    if (useBatch) notes.push(`分 ${groups} 组截图，单组最多 ${maxBatch} 页`);
    const tOut = performance.now();
    const blob = await assembler!.finish();
    opts.onPhase?.('raster', rasterMs);
    opts.onPhase?.('assemble', assembleMs + (performance.now() - tOut));
    return { blob, pages: pages.length, clampedPages, notes };
  } finally {
    assembler?.dispose();
    host.innerHTML = '';
    host.remove();
    document.getElementById(WRAPPER_ID)?.remove();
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
