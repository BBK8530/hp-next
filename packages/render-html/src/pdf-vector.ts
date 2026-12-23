/**
 * 浏览器端静默矢量 PDF 输出。
 *
 * 与 `pdf.ts`（光栅：html2canvas → JPEG → jsPDF）互补：这里产出**文字可选中/
 * 可搜索**的矢量 PDF，不经过系统打印对话框，直接下载 Blob。
 *
 * ## 为什么自己组装 PDF，而不用 jsPDF 的字体 API
 *
 * jsPDF 的 `addFont()` 会把 TTF 写进 `/FontFile2`（内嵌字形）。但 PDF 规范里
 * 「文字可选中」只依赖字体字典的 **ToUnicode CMap**，与是否内嵌字形无关：
 *   - 显示字形：靠 `/BaseFont` 指向的字体（阅读器在本机找，或内嵌 FontFile2）；
 *   - 选中/搜索：靠 `/ToUnicode` 把字符编码映射回 Unicode。
 *
 * 字体做法：默认「系统字体 + UniGB-UCS2-H 编码」，不内嵌字形字节。PDF 只写
 * 标准中文编码与字体名（BaseFont /SimHei，阅读器用本机中文字体替代显示），
 * 任意汉字（GB1 覆盖约 2 万字）都能显示，不受构建期字符集限制；文字可选中/
 * 可搜索。代价是显示字形取决于阅读端字体，未装中文字体的机器会缺字。
 *
 * 不再内置静态字符集子集：打印内容不可预知，静态子集必然存在未收录字符被
 * 静默渲染成空白的风险（且不报错）。需要内嵌字形时由调用方显式传
 * `embedGlyphs: true` 及自备的 `fontSubset / glyphMap`。
 *
 * 这里自己拼 PDF 对象与内容流 —— 只用到 PDF 基础操作符（BT/Tj、re、m/l、SVG path）。
 * 图元坐标全部来自浏览器排版后的 DOM。
 */
import type { PdfPageSize, PdfResult } from './pdf.js';
import { fitImageIntoBox, objectPositionOf as objectPositionCore } from './image-fit.js';
import { pdfMatrixCm, pdfRotateMatrix, type PdfRotate } from './decor-pdf.js';

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

export interface VectorPdfOptions {
  /** 输出文件名（downloadVectorPdf 用） */
  filename?: string;
  /** 页面样式（一般无需传，调用方传 renderTemplate 的 css） */
  css?: string;
  /**
   * 是否内嵌字形子集（默认 false）。
   * false（默认）：系统字体 + UniGB-UCS2-H 标准中文编码，不嵌字体字节。
   *   任意常见汉字都能显示（阅读器用本机中文字体），PDF 极小、文字可选中。
   * true：必须同时传 fontSubset 与 glyphMap（不再自动加载任何内置/静态字符集）。
   *   字符集外的字符会写 .notdef（空白），因此不适用于不可预知的打印内容。
   */
  embedGlyphs?: boolean;
  /** embedGlyphs 时的自定义字体子集字节（由调用方生成并提供） */
  fontSubset?: Uint8Array | ArrayBuffer | string;
  /** 子集字体 PostScript 名，默认 HpVectorFont */
  fontSubsetName?: string;
  /**
   * 系统字体模式（embedGlyphs: false）下写入 PDF 的 BaseFont 名，默认 SimHei。
   * 阅读器优先用它对应的本机字体（Chrome/PDFium 识别 SimHei、SimSun 等），
   * 找不到时回退阅读器自带的中文字体。需为合法 PostScript 名。
   */
  systemFont?: string;
  /**
   * 字符 → 子集字体真实 glyph id。embedGlyphs 时**必须**传。
   * CIDFontType2 + /CIDToGIDMap /Identity 下 CID 就是 GID，按出现顺序编号会
   * 显示成随机符号；ToUnicode 仍然正确，所以文本提取检查发现不了。
   */
  glyphMap?: Record<string, number>;
  /**
   * 字符 → 字形宽度（1000 单位制），与 glyphMap 配套（仅 embedGlyphs 用）。
   * 不传则 CIDFont 用默认 DW 1000，英文/数字会被当全角拉散。
   */
  glyphWidths?: Record<string, number>;
  /** 逐页进度回调 */
  onProgress?: (page: number, total: number) => void;
  /** 备用字体（CSS 字体名无法映射时用），默认 SimSun */
  fallbackFont?: string;
}

/** CSS font-family → PDF BaseFont 名 */
const FONT_ALIASES: Array<[RegExp, string]> = [
  [/microsoft\s*yahei|微软雅黑/i, 'MicrosoftYaHei'],
  [/simsun|宋体/i, 'SimSun'],
  [/simhei|黑体/i, 'SimHei'],
  [/kaiti|楷体/i, 'KaiTi'],
  [/fangsong|仿宋/i, 'FangSong'],
  [/noto\s*sans\s*(sc|cjk)?|思源黑体|source\s*han/i, 'NotoSansCJKsc'],
  [/noto\s*serif\s*(sc|cjk)?|思源宋体/i, 'NotoSerifCJKsc'],
  [/pingfang/i, 'PingFangSC'],
  [/helvetica|arial/i, 'Helvetica'],
  [/times/i, 'Times-Roman'],
  [/courier/i, 'Courier'],
];

export function toPdfBaseFont(cssFamily: string | undefined, fallback: string): string {
  const raw = (cssFamily ?? '').split(',')[0]!.trim().replace(/^["']|["']$/g, '');
  for (const [re, name] of FONT_ALIASES) if (re.test(raw)) return name;
  return raw && /^[\w-]+$/.test(raw) ? raw : fallback;
}

// ---------------------------------------------------------------------------
// PDF 对象写入器
// ---------------------------------------------------------------------------

class PdfDoc {
  private objs: Array<string | Uint8Array> = [];

  add(obj: string | Uint8Array): number {
    this.objs.push(obj);
    return this.objs.length;
  }

  set(num: number, obj: string | Uint8Array): void {
    this.objs[num - 1] = obj;
  }

  /** 追加 stream 对象（字节安全） */
  addStream(data: string | Uint8Array, extraDict = ''): number {
    const bytes = typeof data === 'string' ? enc(data) : data;
    const head = enc(`<< /Length ${bytes.length}${extraDict} >>\nstream\n`);
    const tail = enc('\nendstream');
    const obj = new Uint8Array(head.length + bytes.length + tail.length);
    obj.set(head, 0);
    obj.set(bytes, head.length);
    obj.set(tail, head.length + bytes.length);
    return this.add(obj);
  }

  build(rootNum: number): Blob {
    const chunks: Uint8Array[] = [];
    let pos = 0;
    const push = (data: string | Uint8Array) => {
      const b = typeof data === 'string' ? enc(data) : data;
      chunks.push(b);
      pos += b.length;
    };
    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    const offsets = [0];
    this.objs.forEach((obj, i) => {
      offsets.push(pos);
      push(`${i + 1} 0 obj\n`);
      push(obj);
      push('\nendobj\n');
    });
    const xref = pos;
    let x = `xref\n0 ${this.objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= this.objs.length; i++) {
      x += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    push(x);
    push(`trailer\n<< /Size ${this.objs.length + 1} /Root ${rootNum} 0 R >>\nstartxref\n${xref}\n%%EOF`);
    return new Blob(chunks as BlobPart[], { type: 'application/pdf' });
  }
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

function toBytes(v: Uint8Array | ArrayBuffer | string): Uint8Array {
  if (typeof v === 'string') {
    const bin = atob(v);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return v instanceof Uint8Array ? v : new Uint8Array(v);
}

// ---------------------------------------------------------------------------
// 字体与字符编码
// ---------------------------------------------------------------------------

interface PdfFont {
  objNum: number;
  cids: Map<string, number>;
  baseFont: string;
  /** 文本 → 内容流 <...> 内的十六进制串 */
  encode(text: string): string;
}

/**
 * 给一组字符分配 CID。
 * 内嵌字形时必须用字体的真实 GID（/CIDToGIDMap /Identity），否则文字会
 * 显示成随机符号——ToUnicode 仍正确，只看文本提取发现不了。
 */
export function allocateCids(
  chars: Iterable<string>,
  byGlyph: boolean,
  glyphMap?: Record<string, number>,
): Map<string, number> {
  const cids = new Map<string, number>();
  for (const ch of chars) {
    if (byGlyph) {
      const gid = glyphMap?.[ch];
      if (gid) cids.set(ch, gid);
    } else {
      cids.set(ch, cids.size + 1);
    }
  }
  return cids;
}

class FontBook {
  private groups = new Map<string, Set<string>>();
  private fonts = new Map<string, PdfFont>();

  constructor(
    private fallback: string,
    private embedName: string,
    private glyphMap?: Record<string, number>,
    private glyphWidths?: Record<string, number>,
  ) {}

  mark(cssFamily: string | undefined, text: string): void {
    if (!text) return;
    const base = toPdfBaseFont(cssFamily, this.fallback);
    let set = this.groups.get(base);
    if (!set) { set = new Set(); this.groups.set(base, set); }
    for (const ch of text) set.add(ch);
  }

  materialize(
    doc: PdfDoc,
    embedGlyphs: boolean,
    fontSubset?: Uint8Array | ArrayBuffer | string,
    systemFont = 'SimHei',
  ): void {
    // 系统字体模式：所有分组共用同一个 Type0 字体对象（UniGB-UCS2-H 编码）。
    // 字符码直接写 UTF-16BE，阅读器用内置 CMap 映射到 GB1 并用本机中文字体
    // 显示；无需字符白名单，也不会出现「不在子集里就空白」的情况。
    if (!(embedGlyphs && fontSubset)) {
      const name = /^[\w-]+$/.test(systemFont) ? systemFont : 'SimHei';
      // ToUnicode：UniGB-UCS2-H 的源编码就是 UTF-16BE，这里把每个码元映射回自身，
      // 保证 pdfjs 等解析器复制/提取文本时拿到原始 Unicode（不依赖预定义 CMap 反查）。
      const used = new Set<string>();
      for (const chars of this.groups.values()) for (const ch of chars) for (let i = 0; i < ch.length; i++) used.add(ch[i]!);
      const bfchar = cMapBfCharBlocks([...used].map((u) => {
        const h = u.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase();
        return `<${h}> <${h}>`;
      }));
      const cmap =
        `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n` +
        `/CIDSystemInfo <</Registry (Adobe)/Ordering (UCS)/Supplement 0>> def\n` +
        `/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n` +
        `1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n` +
        `${bfchar}\nendcmap\n` +
        `CMapName currentdict /CMap defineresource pop\nend\nend`;
      const cmapNum = doc.addStream(cmap);
      const cidFontNum = doc.add(
        `<< /Type /Font /Subtype /CIDFontType0 /BaseFont /${name} ` +
        `/CIDSystemInfo <</Registry (Adobe)/Ordering (GB1)/Supplement 2>> ` +
        // GB1 的 CID 1..95 对应 ASCII 0x20..0x7E，按半角 500 计宽；
        // 其余（中文等全角字符）走默认 DW 1000。不写 /W 时英文数字会被拉成全角。
        `/DW 1000 /W [1 95 500] >>`,
      );
      const objNum = doc.add(
        `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /UniGB-UCS2-H ` +
        `/DescendantFonts [${cidFontNum} 0 R] /ToUnicode ${cmapNum} 0 R >>`,
      );
      const shared: PdfFont = { objNum, cids: new Map(), baseFont: name, encode: utf16Hex };
      for (const base of this.groups.keys()) this.fonts.set(base, shared);
      return;
    }

    for (const [base, chars] of this.groups) {
      const sorted = [...chars];
      const cids = allocateCids(sorted, true, this.glyphMap);
      // 查不到的字形不登记，hexOf 会写 0000（.notdef，空白），比乱显示符号好。

      const bfchar = cMapBfCharBlocks([...cids].map(([ch, cid]) => {
        const c = cid.toString(16).padStart(4, '0').toUpperCase();
        const uni = ch.codePointAt(0)!.toString(16).padStart(4, '0').toUpperCase();
        return `<${c}> <${uni}>`;
      }));
      // /W：逐 CID 写真实字宽。缺失时退回 1000，但内嵌模式下 glyphWidths 一定有值。
      const widthArray = this.glyphWidths
        ? `/W [${[...cids].map(([ch, cid]) => `${cid} [${this.glyphWidths![ch] ?? 1000}]`).join(' ')}] `
        : '';
      const cmap =
        `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n` +
        `/CIDSystemInfo <</Registry (Adobe)/Ordering (UCS)/Supplement 0>> def\n` +
        `/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n` +
        // CID 从 1 分配。起点写 0001 或 0000 都不影响正确性：
        // 未嵌字形时 pdfjs 提取会带前导 \\u0000，实测是它把 2 字节 CID 按单字节
        // 读的解析行为（嵌字形后同一份 CMap 提取就干净），与此处起点无关。
        `1 begincodespacerange\n<0001> <FFFF>\nendcodespacerange\n` +
        `${bfchar}\nendcmap\n` +
        `CMapName currentdict /CMap defineresource pop\nend\nend`;
      const cmapNum = doc.addStream(cmap);

      const fontFileNum = doc.addStream(toBytes(fontSubset));
      const descriptorNum = doc.add(
        `<< /Type /FontDescriptor /FontName /${this.embedName} /Flags 4 ` +
        `/FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 800 /Descent -200 ` +
        `/CapHeight 700 /StemV 80 /FontFile2 ${fontFileNum} 0 R >>`,
      );
      const baseFont = this.embedName;
      const cidFontDict =
        `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${baseFont} ` +
        `/CIDSystemInfo <</Registry (Adobe)/Ordering (Identity)/Supplement 0>> ` +
        `/FontDescriptor ${descriptorNum} 0 R /CIDToGIDMap /Identity /DW 1000 ${widthArray}>>`;
      const cidFontNum = doc.add(cidFontDict);
      const objNum = doc.add(
        `<< /Type /Font /Subtype /Type0 /BaseFont /${baseFont} /Encoding /Identity-H ` +
        `/DescendantFonts [${cidFontNum} 0 R] /ToUnicode ${cmapNum} 0 R >>`,
      );
      this.fonts.set(base, {
        objNum,
        cids,
        baseFont,
        encode: (text) => hexOf(text, cids),
      });
    }
  }

  get(base: string): PdfFont | undefined { return this.fonts.get(base); }
  /** 字体资源名：系统字体模式下多个 CSS 分组共享同一字体对象，按 objNum 去重 */
  keys(): string[] {
    const seen = new Set<number>();
    const out: string[] = [];
    for (const [base, font] of this.fonts) {
      if (seen.has(font.objNum)) continue;
      seen.add(font.objNum);
      out.push(base);
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// DOM 抄录
// ---------------------------------------------------------------------------

/**
 * 图元可选的旋转变换（元素 CSS `transform: rotate()` 的等价 PDF 表达）。
 * 有 rot 的图元在输出内容流时用 `q <cm> … Q` 包裹，坐标仍是未旋转坐标系。
 */
interface Rotated { rot?: PdfRotate }
interface TextRun extends Rotated { text: string; x: number; y: number; fontSize: number; color: string; font: string }
interface RectPrim extends Rotated { x: number; y: number; w: number; h: number; fill?: string; stroke?: string; lineWidth: number }
interface LinePrim extends Rotated { x1: number; y1: number; x2: number; y2: number; color: string; width: number }
interface PathPrim extends Rotated {
  ops: string;
  fill?: string;
  stroke?: string;
  fillRule: 'nonzero' | 'evenodd';
  lineWidth: number;
}
interface ImagePrim extends Rotated {
  url: string; x: number; y: number; w: number; h: number; pxW: number; pxH: number;
  /** CSS object-fit（默认 fill：拉伸填满盒子） */
  fit: string;
  /** CSS object-position 归一化到 0..1，默认居中 */
  posX: number; posY: number;
  /** 水印等背景纹理：最先绘制，让正文文字/图形压在其上 */
  behind?: boolean;
}
interface PagePrims { texts: TextRun[]; rects: RectPrim[]; lines: LinePrim[]; paths: PathPrim[]; images: ImagePrim[] }

const PX_TO_PT = 0.75;

/**
 * 抄录旋转元素的处理：先把所有带 `transform: rotate()` 的 .hp-el 临时设为 none，
 * 让后续所有 getBoundingClientRect / Range 坐标都落在**未旋转坐标系**（与 PDF 无旋转
 * 抄录完全一致），同时记下每个元素的角度与旋转中心（PDF pt）。抄录完成后恢复 transform。
 *
 * 为什么这样而不是逐点反旋转：逐字符 Range 的包围盒在旋转后是轴对齐的，反旋回来并不
 * 等于原字形位置（尤其多行/中文），会错位；移除 transform 后量取的是真实未旋转布局，
 * 再用 PDF 的 `cm` 矩阵整体旋转回去，角度与位置都精确。
 */
interface RotationScope {
  /** 取节点所属旋转元素的变换（含祖先），没有则 undefined */
  rotFor: (node: Node) => PdfRotate | undefined;
  /** 恢复所有被临时移除的 transform */
  restore: () => void;
}
function prepareRotations(
  pageEl: HTMLElement,
  toX: (n: number) => number,
  toY: (n: number) => number,
): RotationScope {
  const map = new Map<Element, PdfRotate>();
  const originals: Array<[HTMLElement, string]> = [];
  for (const el of Array.from(pageEl.querySelectorAll<HTMLElement>('.hp-el'))) {
    const tr = getComputedStyle(el).transform;
    if (!tr || tr === 'none') continue;
    const m = /matrix\(([^)]+)\)/.exec(tr);
    if (!m) continue;
    const parts = m[1]!.split(',').map(Number);
    // matrix(a,b,c,d,e,f)：角度 = atan2(b, a)。屏幕 y 向下，正值视觉为顺时针。
    const deg = Math.atan2(parts[1]!, parts[0]!) * 180 / Math.PI;
    if (Math.abs(deg) < 0.01) continue;
    // 旋转绕元素中心，中心在旋转前后不变；此刻取的就是未旋转盒中心。
    const r = el.getBoundingClientRect();
    map.set(el, { angleDeg: deg, cx: toX(r.left + r.width / 2), cy: toY(r.top + r.height / 2) });
    originals.push([el, el.style.transform]);
    el.style.transform = 'none';
  }
  const rotFor = (node: Node): PdfRotate | undefined => {
    let el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    while (el) {
      const r = map.get(el);
      if (r) return r;
      if (el === pageEl) break;
      el = el.parentElement;
    }
    return undefined;
  };
  const restore = () => {
    for (const [el, tr] of originals) el.style.transform = tr;
  };
  return { rotFor, restore };
}

/** 图片绘制盒（PDF pt，y 为底边，原点左下） */
export interface ImageBox { x: number; y: number; w: number; h: number }
/** 按 object-fit 算出的实际绘制矩形；clip 存在时表示需要裁到盒子内 */
export interface ImageDrawRect extends ImageBox { clip?: ImageBox }

/**
 * 按 CSS object-fit 计算图片在盒子里的绘制矩形。
 *
 * 拿到的 img 盒是 CSS 盒（已按 object-fit 渲染），XObject 按
 * 「原始像素 × 0.75」以正确比例铺进去，保留 object-fit 的取值含义。
 *
 * - fill（含 ''/未知）：拉伸铺满盒子
 * - contain：等比缩放完整放入，居中
 * - cover：等比缩放铺满盒子，超出部分由 clip 裁掉
 * - none：按原始像素尺寸绘制，超出部分裁掉
 * - scale-down：取 contain 与 none 中较小的缩放
 */
export function imageDrawRect(
  box: ImageBox,
  pxW: number,
  pxH: number,
  fit: string,
  posX = 0.5,
  posY = 0.5,
): ImageDrawRect {
  // 核心用 CSS 坐标（y 向下）算，这里换算到 PDF（y 向上、原点左下）。
  const r = fitImageIntoBox(pxW * PX_TO_PT, pxH * PX_TO_PT, box.w, box.h, fit, posX, posY);
  const draw: ImageDrawRect = {
    x: box.x + r.x,
    y: box.y + box.h - r.y - r.height,
    w: r.width,
    h: r.height,
  };
  if (r.overflow) draw.clip = { ...box };
  return draw;
}

export function objectPositionOf(raw: string | undefined, boxW: number, boxH: number): [number, number] {
  return objectPositionCore(raw, boxW, boxH);
}

/** 供裁剪用的最小线段结构（PDF pt 坐标） */
export interface ClipLine { x1: number; y1: number; x2: number; y2: number }
/** 遮挡矩形：x 区间 + PDF y 区间（yLo < yHi，原点左下） */
export interface ClipRect { x1: number; x2: number; yLo: number; yHi: number }

/**
 * 挖掉被遮挡矩形覆盖的水平线段内部。
 *
 * border-collapse 表格里 `<tr>` 有整行横线，跨行单元格（rowspan>1）
 * 的不透明背景会盖住这段线；这里把背景与线条分组绘制（先背景后线），
 * `<tr>` 横线会穿过跨行表头文字，需要按遮挡矩形切断。
 * 这里按遮挡矩形把横线切成多段，保留两端、挖掉中间。
 * 竖线与非水平线原样保留；正好落在矩形上下边界的线也保留（那是单元格自身的框）。
 */
export function clipHorizontalLines<T extends ClipLine>(lines: T[], rects: ClipRect[]): T[] {
  if (!rects.length) return lines;
  const out: T[] = [];
  for (const l of lines) {
    if (Math.abs(l.y1 - l.y2) > 0.01) { out.push(l); continue; }
    const lx1 = Math.min(l.x1, l.x2), lx2 = Math.max(l.x1, l.x2);
    const ly = l.y1;
    let segments: Array<[number, number]> = [[lx1, lx2]];
    for (const r of rects) {
      const EPS = 0.4;
      const next: Array<[number, number]> = [];
      for (const [sx, ex] of segments) {
        if (ly <= r.yLo + EPS || ly >= r.yHi - EPS) { next.push([sx, ex]); continue; }
        if (ex <= r.x1 || sx >= r.x2) { next.push([sx, ex]); continue; }
        if (sx < r.x1) next.push([sx, r.x1]);
        if (ex > r.x2) next.push([r.x2, ex]);
      }
      segments = next;
    }
    for (const [sx, ex] of segments) {
      if (ex - sx < 0.1) continue;
      out.push({ ...l, x1: sx, x2: ex });
    }
  }
  return out;
}

/** SVG fill-rule → PDF 填充操作符。bwip-js 的二维码路径用 evenodd，必须译成 f*。 */
export function svgFillRuleToPdfOp(fillRule?: string | null): 'f' | 'f*' {
  return fillRule === 'evenodd' ? 'f*' : 'f';
}

function rgbOf(color: string): [number, number, number] | null {
  const m = color.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  if (m) return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255];
  const h = color.match(/^#([0-9a-f]{6})$/i);
  if (h) {
    const n = parseInt(h[1]!, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const named: Record<string, [number, number, number]> = {
    black: [0, 0, 0], white: [1, 1, 1], red: [1, 0, 0], gray: [0.5, 0.5, 0.5],
  };
  return named[color.toLowerCase()] ?? null;
}
const rgbStr = (rgb: [number, number, number]) => `${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)}`;

/**
 * 抄录一页的外壳：先临时移除元素旋转让坐标落在未旋转系，抄录后恢复。
 * 这样旋转元素内部所有图元共用同一个 PDF cm 变换，角度/位置都精确。
 */
function collectPage(pageEl: HTMLElement, pageHeightPt: number): PagePrims {
  const scope = prepareRotations(pageEl,
    (px) => (px - pageEl.getBoundingClientRect().left) * PX_TO_PT,
    (px) => (pageEl.getBoundingClientRect().bottom - px) * PX_TO_PT,
  );
  try {
    return collectPageInner(pageEl, pageHeightPt, scope.rotFor);
  } finally {
    scope.restore();
  }
}

/** 抄录一页：文字逐字符 Range 定位后按行合并；边框背景/SVG/图片转图元 */
function collectPageInner(
  pageEl: HTMLElement,
  pageHeightPt: number,
  rotFor: (node: Node) => PdfRotate | undefined,
): PagePrims {
  const prims: PagePrims = { texts: [], rects: [], lines: [], paths: [], images: [] };
  const pageRect = pageEl.getBoundingClientRect();
  const toX = (px: number) => (px - pageRect.left) * PX_TO_PT;
  const toY = (px: number) => (pageRect.bottom - px) * PX_TO_PT;

  // --- 文字：逐字符 Range → 按 (行top, 字体, 字号, 颜色) 合并成行 ---
  const walker = document.createTreeWalker(pageEl, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const raw = node.textContent ?? '';
    if (!raw.trim()) continue;
    const parent = node.parentElement;
    if (!parent || parent.closest('script,style')) continue;
    const cs = getComputedStyle(parent);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
    const fontSize = parseFloat(cs.fontSize) * PX_TO_PT || 9;
    const color = rgbStr(rgbOf(cs.color) ?? [0, 0, 0]);
    const font = cs.fontFamily || '';

    interface Ch { c: string; left: number; top: number; bottom: number; width: number }
    const chars: Ch[] = [];
    for (let i = 0; i < raw.length; i++) {
      const cr = document.createRange();
      cr.setStart(node, i); cr.setEnd(node, i + 1);
      const r = cr.getBoundingClientRect();
      if (!r.width && raw[i]!.trim()) continue;
      chars.push({ c: raw[i]!, left: r.left, top: r.top, bottom: r.bottom, width: r.width });
    }
    // 按行分组：top 相差 < 字号一半视为同一行
    const lines: Ch[][] = [];
    for (const ch of chars) {
      let line = lines.find((l) => Math.abs(l[0]!.top - ch.top) < fontSize / PX_TO_PT / 2);
      if (!line) { line = []; lines.push(line); }
      line.push(ch);
    }
    for (const line of lines) {
      const text = line.map((c) => c.c).join('');
      if (!text.trim()) continue;
      const first = line[0]!;
      // 基线估算：用字符盒 bottom 减去 descent（约 0.2em）。
      // 按字符盒 bottom 减去 descent 估基线，行高≠字号时不会挤压行距。
      const fontPx = fontSize / PX_TO_PT;
      const baselinePx = first.bottom - fontPx * 0.2;
      prims.texts.push({
        text,
        x: toX(first.left),
        y: toY(baselinePx),
        fontSize, color, font,
        rot: rotFor(node),
      });
    }
  }

  // --- HTML 元素：背景 + 四边边框 ---
  // 跨行单元格（rowspan>1）覆盖的矩形，用于裁掉内部横线。
  // 浏览器里 border-collapse 下 <tr> 的边被跨行单元格的不透明背景盖住，
  // 绘制顺序是先背景后线，需要按遮挡矩形把这段线切掉。
  const rowSpanRects: DOMRect[] = [];
  for (const el of pageEl.querySelectorAll<HTMLElement>('*')) {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const cs = getComputedStyle(el);
    if ('rowSpan' in el && (el as HTMLTableCellElement).rowSpan > 1) rowSpanRects.push(rect);
    const elRot = rotFor(el);
    const bg = rgbOf(cs.backgroundColor);
    const hasBg = bg && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent';
    if (hasBg) {
      prims.rects.push({
        x: toX(rect.left), y: toY(rect.bottom),
        w: rect.width * PX_TO_PT, h: rect.height * PX_TO_PT,
        fill: rgbStr(bg!), lineWidth: 0,
        rot: elRot,
      });
    }
    const sides = [
      { i: 0, x1: rect.left, y1: rect.top, x2: rect.right, y2: rect.top },
      { i: 1, x1: rect.right, y1: rect.top, x2: rect.right, y2: rect.bottom },
      { i: 2, x1: rect.right, y1: rect.bottom, x2: rect.left, y2: rect.bottom },
      { i: 3, x1: rect.left, y1: rect.bottom, x2: rect.left, y2: rect.top },
    ];
    for (const s of sides) {
      const w = parseFloat((cs as unknown as Record<string, string>)[`border${['Top','Right','Bottom','Left'][s.i]}Width`] ?? '0');
      const cStr = (cs as unknown as Record<string, string>)[`border${['Top','Right','Bottom','Left'][s.i]}Color`] ?? '#000';
      const rgb = rgbOf(cStr);
      if (w > 0 && rgb && cStr !== 'rgba(0, 0, 0, 0)') {
        prims.lines.push({
          x1: toX(s.x1), y1: toY(s.y1),
          x2: toX(s.x2), y2: toY(s.y2),
          color: rgbStr(rgb), width: Math.max(0.1, w * PX_TO_PT),
          rot: elRot,
        });
      }
    }
  }

  // --- SVG（条码/二维码）：解析 path 的 M/L/H/V/Z/C 转 PDF 图元 ---
  for (const svg of pageEl.querySelectorAll<SVGSVGElement>('svg')) {
    const sr = svg.getBoundingClientRect();
    if (!sr.width || !sr.height) continue;
    const vb = svg.viewBox?.baseVal;
    // 注意 || 优先级：必须先把 viewBox 尺寸取出来再算，否则 `(vb.height || sr.height - y)`
    // 会在 vb.height 存在时把 `- y` 吃掉，导致所有 SVG 点被压成同一条水平线
    // （条码只剩两道横杠、二维码完全消失）。回归见 codes-demo。
    const vbW = vb?.width || sr.width;
    const vbH = vb?.height || sr.height;
    const vbX = vb?.x || 0;
    const vbY = vb?.y || 0;
    const sx = (sr.width * PX_TO_PT) / vbW;
    const sy = (sr.height * PX_TO_PT) / vbH;
    // SVG 内坐标 (x,y)（y 向下）→ PDF（原点左下，y 向上）
    const X = (x: number) => toX(sr.left) + (x - vbX) * sx;
    const Y = (y: number) => toY(sr.bottom) + (vbH - (y - vbY)) * sy;
    for (const shape of svg.querySelectorAll<SVGPathElement | SVGRectElement | SVGLineElement>('path,rect,line')) {
      // 关键：SVG 的 fill/stroke 默认来自 CSS，不是“有属性才算”。
      // bwip-js 的二维码 path 既没有 fill 也没有 stroke 属性——浏览器里默认
      // fill:black 画成实心矩阵；二维码需要实心填充。
      // 条码的 path 只有 stroke，不能因为默认 fill:black 就错误地填充。
      const cs = getComputedStyle(shape);
      const fillAttr = svgPaintOf(shape, 'fill', cs.fill);
      const strokeAttr = svgPaintOf(shape, 'stroke', cs.stroke);
      const fillRgb = fillAttr && fillAttr !== 'none' ? rgbOf(fillAttr) : null;
      const strokeRgb = strokeAttr && strokeAttr !== 'none' ? rgbOf(strokeAttr) : null;
      if (!fillRgb && !strokeRgb) continue;
      const fill = fillRgb ? rgbStr(fillRgb) : undefined;
      const stroke = strokeRgb ? rgbStr(strokeRgb) : undefined;
      // stroke-width 是 viewBox 单位，需换算到 PDF pt；描边至少 0.3pt 保证可见。
      const sw = parseFloat(shape.getAttribute('stroke-width') ?? cs.strokeWidth ?? '1');
      const lineWidth = Math.max(0.3, (Number.isFinite(sw) ? sw : 1) * Math.min(sx, sy));
      const fillRule = (shape.getAttribute('fill-rule') ?? cs.fillRule ?? 'nonzero') === 'evenodd'
        ? 'evenodd'
        : 'nonzero';
      let ops = '';
      const tag = shape.tagName.toLowerCase();
      if (tag === 'rect') {
        const x = Number(shape.getAttribute('x') ?? 0);
        const y = Number(shape.getAttribute('y') ?? 0);
        const w = Number(shape.getAttribute('width') ?? 0);
        const h = Number(shape.getAttribute('height') ?? 0);
        ops = `${X(x).toFixed(2)} ${Y(y + h).toFixed(2)} ${(w * sx).toFixed(2)} ${(h * sy).toFixed(2)} re`;
      } else if (tag === 'line') {
        const x1 = Number(shape.getAttribute('x1') ?? 0), y1 = Number(shape.getAttribute('y1') ?? 0);
        const x2 = Number(shape.getAttribute('x2') ?? 0), y2 = Number(shape.getAttribute('y2') ?? 0);
        ops = `${X(x1).toFixed(2)} ${Y(y1).toFixed(2)} m ${X(x2).toFixed(2)} ${Y(y2).toFixed(2)} l`;
      } else {
        ops = svgPathToPdf(shape.getAttribute('d') ?? '', X, Y, sx, sy);
      }
      if (ops) prims.paths.push({ ops, fill, stroke, fillRule, lineWidth, rot: rotFor(svg) });
    }
  }

  // --- 图片 ---
  for (const img of pageEl.querySelectorAll<HTMLImageElement>('img')) {
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const url = imgToDataUrl(img);
    if (url) {
      // 必须读计算值：元素可能靠 CSS 类或继承设置 object-fit/position，
      // 只读属性会漏掉（和二维码 fill 的教训一样）。
      const cs = getComputedStyle(img);
      const [posX, posY] = objectPositionOf(
        cs.objectPosition || undefined, rect.width, rect.height,
      );
      prims.images.push({
        url, x: toX(rect.left), y: toY(rect.bottom),
        w: rect.width * PX_TO_PT, h: rect.height * PX_TO_PT,
        pxW: img.naturalWidth || rect.width, pxH: img.naturalHeight || rect.height,
        fit: cs.objectFit || 'fill', posX, posY,
        rot: rotFor(img),
      });
    }
  }

  // 裁掉跨行单元格内部的横线（见 clipHorizontalLines 注释）
  if (rowSpanRects.length) {
    const masks: ClipRect[] = rowSpanRects.map((r) => ({
      x1: toX(r.left), x2: toX(r.right),
      // PDF 原点左下：top 的 y 值大，bottom 的 y 值小
      yLo: toY(r.bottom), yHi: toY(r.top),
    }));
    prims.lines = clipHorizontalLines(prims.lines, masks);
  }

  return prims;
}

/** 取 SVG 绘图的 fill/stroke：优先显式属性，其余用浏览器计算值（含 inherited / 默认值）。 */
function svgPaintOf(el: Element, name: 'fill' | 'stroke', computed: string): string | null {
  const attr = el.getAttribute(name);
  // currentColor / inherit 等关键字让浏览器解析，比直接读属性字符串可靠。
  if (attr && !/^(currentcolor|inherit)$/i.test(attr)) return attr;
  return computed || null;
}

/** SVG path d → PDF 路径操作符（支持 M/mL/l/H/h/V/v/Z/z/C/c，条码主要用 M/L/H/V） */
function svgPathToPdf(
  d: string,
  X: (n: number) => number,
  Y: (n: number) => number,
  sx: number,
  sy: number,
): string {
  const tokens = d.match(/[MmLlHhVvZzCc]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi);
  if (!tokens) return '';
  const out: string[] = [];
  let i = 0;
  let cx = 0, cy = 0;
  const num = () => Number(tokens[i++] ?? 0);
  while (i < tokens.length) {
    const op = tokens[i++]!;
    switch (op) {
      case 'M': cx = num(); cy = num(); out.push(`${X(cx).toFixed(2)} ${Y(cy).toFixed(2)} m`); break;
      case 'm': cx += num(); cy += num(); out.push(`${X(cx).toFixed(2)} ${Y(cy).toFixed(2)} m`); break;
      case 'L': cx = num(); cy = num(); out.push(`${X(cx).toFixed(2)} ${Y(cy).toFixed(2)} l`); break;
      case 'l': cx += num(); cy += num(); out.push(`${X(cx).toFixed(2)} ${Y(cy).toFixed(2)} l`); break;
      case 'H': cx = num(); out.push(`${X(cx).toFixed(2)} ${Y(cy).toFixed(2)} l`); break;
      case 'h': cx += num(); out.push(`${X(cx).toFixed(2)} ${Y(cy).toFixed(2)} l`); break;
      case 'V': cy = num(); out.push(`${X(cx).toFixed(2)} ${Y(cy).toFixed(2)} l`); break;
      case 'v': cy += num(); out.push(`${X(cx).toFixed(2)} ${Y(cy).toFixed(2)} l`); break;
      case 'Z': case 'z': out.push('h'); break;
      case 'C': {
        const x1 = num(), y1 = num(), x2 = num(), y2 = num(), x3 = num(), y3 = num();
        out.push(`${X(x1).toFixed(2)} ${Y(y1).toFixed(2)} ${X(x2).toFixed(2)} ${Y(y2).toFixed(2)} ${X(x3).toFixed(2)} ${Y(y3).toFixed(2)} c`);
        cx = x3; cy = y3;
        break;
      }
      case 'c': {
        const x1 = cx + num(), y1 = cy + num(), x2 = cx + num(), y2 = cy + num(), x3 = cx + num(), y3 = cy + num();
        out.push(`${X(x1).toFixed(2)} ${Y(y1).toFixed(2)} ${X(x2).toFixed(2)} ${Y(y2).toFixed(2)} ${X(x3).toFixed(2)} ${Y(y3).toFixed(2)} c`);
        cx = x3; cy = y3;
        break;
      }
      default: break;
    }
  }
  return out.join(' ');
}

function imgToDataUrl(img: HTMLImageElement): string | null {
  try {
    // 统一经 canvas 转 JPEG：PDF 用 DCTDecode 直接嵌入 JPEG 字节。
    // 不能把 data:image/svg+xml / png / webp 原样塞进去（pdfjs 报 "SOI not found"，图片丢失）。
    const w = img.naturalWidth || Math.round(img.getBoundingClientRect().width) || 1;
    const h = img.naturalHeight || Math.round(img.getBoundingClientRect().height) || 1;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h); // SVG/透明 PNG 的背景填白，避免 JPEG 变黑
    ctx.drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.92);
  } catch {
    return null;
  }
}

/**
 * 抄录面板水印到图片图元。
 *
 * 水印在 DOM 里是 `<div class="hp-watermark" style="background-image:url(data:image/svg+xml,…);
 * background-size:Wpx Hpx;background-repeat:repeat">`。矢量抄录器的文本/SVG/img/纯色背景
 * 四类收集器都看不到它（SVG 藏在 CSS background 的 dataURL 里），因此这里单独处理：
 *   1. 从 background-image 取出 SVG dataURL；
 *   2. 用 canvas 栅格化成 JPEG（PDF 用 DCTDecode 直接嵌入，和 img 同一条 XObject 路径）；
 *   3. 按 background-size 的平铺单元在整页铺满。
 *
 * 栅格化而非解析 SVG 文字的好处：不依赖字体子集（水印中文「内部资料」等未必在子集里），
 * 视觉与浏览器/CSS 渲染完全一致；水印本身是浅色纹理，位图放大也够清晰。
 */
async function collectWatermark(pageEl: HTMLElement): Promise<ImagePrim[]> {
  const wm = pageEl.querySelector<HTMLElement>('.hp-watermark');
  if (!wm) return [];
  const bg = getComputedStyle(wm).backgroundImage.trim();
  // 注意：SVG 里的 `translate(...)` 括号未被 encodeURIComponent 编码，URL 中含裸括号，
  // 不能用 [^)]+ 截断。去掉外层 url( ... ) 与两端引号，保留完整 dataURL。
  let dataUrl = '';
  if (bg.startsWith('url(') && bg.endsWith(')')) {
    dataUrl = bg.slice(4, -1).trim().replace(/^["']|["']$/g, '');
  }
  if (!dataUrl.startsWith('data:image/svg+xml')) return [];
  const tile = getComputedStyle(wm).backgroundSize || '200px 200px';
  const [cw, ch] = tile.split(/\s+/).map((v) => parseFloat(v) || 200);
  const cellW = Math.max(1, cw!), cellH = Math.max(1, ch!);

  try {
    const img = new Image();
    img.src = dataUrl;
    if (!img.complete) await new Promise<void>((r) => { img.onload = img.onerror = () => r(); });
    if (!img.naturalWidth) return [];

    // 2x 超采样，浅色文字在放大打印时保持清晰
    const scale = 2;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(cellW * scale));
    c.height = Math.max(1, Math.round(cellH * scale));
    const ctx = c.getContext('2d');
    if (!ctx) return [];
    ctx.fillStyle = '#fff'; // 与页面白底一致，避免 JPEG 透明区变黑
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const jpeg = c.toDataURL('image/jpeg', 0.9);

    // 平铺：从页面左上角铺到右下角，XObject 按 url 去重只嵌一份位图。
    const pageRect = pageEl.getBoundingClientRect();
    const pageWPt = pageRect.width * PX_TO_PT;
    const pageHPt = pageRect.height * PX_TO_PT;
    const tileWPt = cellW * PX_TO_PT;
    const tileHPt = cellH * PX_TO_PT;
    const out: ImagePrim[] = [];
    for (let y = 0; y < pageHPt; y += tileHPt) {
      for (let x = 0; x < pageWPt; x += tileWPt) {
        out.push({
          url: jpeg,
          x, y: pageHPt - y - tileHPt, // PDF 原点左下：给定顶边 y，底边 = H - y - tileH
          w: tileWPt, h: tileHPt,
          pxW: c.width, pxH: c.height,
          fit: 'fill', posX: 0.5, posY: 0.5,
          behind: true,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// 内容流
// ---------------------------------------------------------------------------


/** ToUnicode 的 bfchar 区块规范要求每块最多 100 条，超出的分块写 */
function cMapBfCharBlocks(entries: string[]): string {
  const blocks: string[] = [];
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    blocks.push(`${chunk.length} beginbfchar\n${chunk.join('\n')}\nendbfchar`);
  }
  return blocks.join('\n');
}

function hexOf(text: string, cids: Map<string, number>): string {
  let out = '';
  for (const ch of text) {
    const cid = cids.get(ch);
    out += cid === undefined ? '0000' : cid.toString(16).padStart(4, '0').toUpperCase();
  }
  return out;
}

/** 系统字体模式：UniGB-UCS2-H 的字符码就是 UCS-2（UTF-16BE），按 UTF-16 码元写 */
function utf16Hex(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    out += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  }
  return out;
}

/** 旋转签名：同一元素（角度+旋转中心）的文字可共用一组 BT/ET + cm */
function rotKey(rot: PdfRotate | undefined): string {
  if (!rot) return '';
  return `${rot.angleDeg.toFixed(3)}|${rot.cx.toFixed(2)}|${rot.cy.toFixed(2)}`;
}

function contentStream(prims: PagePrims, book: FontBook, images: Array<{ num: number; url: string }>): string {
  const parts: string[] = ['q'];

  // 背景纹理（水印）：最先绘制，正文文字/图形随后压在其上，避免不透明 JPEG 盖住内容。
  const drawImage = (img: ImagePrim) => {
    const xo = images.find((x) => x.url === img.url);
    if (!xo) return;
    const box: ImageBox = { x: img.x, y: img.y, w: img.w, h: img.h };
    const draw = imageDrawRect(box, img.pxW, img.pxH, img.fit, img.posX, img.posY);
    parts.push('q');
    if (img.rot) parts.push(pdfMatrixCm(pdfRotateMatrix(img.rot)));
    if (draw.clip) {
      const c = draw.clip;
      parts.push(`${c.x.toFixed(2)} ${c.y.toFixed(2)} ${c.w.toFixed(2)} ${c.h.toFixed(2)} re W n`);
    }
    parts.push(`${draw.w.toFixed(2)} 0 0 ${draw.h.toFixed(2)} ${draw.x.toFixed(2)} ${draw.y.toFixed(2)} cm /${xo.num} Do`);
    parts.push('Q');
  };
  for (const img of prims.images) if (img.behind) drawImage(img);

  for (const r of prims.rects) {
    if (!r.fill) continue;
    const body = `${r.fill} rg ${r.x.toFixed(2)} ${r.y.toFixed(2)} ${r.w.toFixed(2)} ${r.h.toFixed(2)} re f`;
    if (r.rot) parts.push('q', pdfMatrixCm(pdfRotateMatrix(r.rot)), body, 'Q');
    else parts.push(body);
  }
  for (const p of prims.paths) {
    // fill / stroke 可以并存（例如带描边的方块）；bwip 二维码只有 fill + evenodd。
    const body: string[] = [];
    if (p.fill) body.push(`${p.fill} rg ${p.ops} ${svgFillRuleToPdfOp(p.fillRule)}`);
    if (p.stroke) body.push(`${p.lineWidth.toFixed(2)} w ${p.stroke} RG ${p.ops} S`);
    if (!body.length) continue;
    if (p.rot) parts.push('q', pdfMatrixCm(pdfRotateMatrix(p.rot)), ...body, 'Q');
    else parts.push(...body);
  }
  for (const l of prims.lines) {
    const body = `${l.width.toFixed(2)} w ${l.color} RG ${l.x1.toFixed(2)} ${l.y1.toFixed(2)} m ${l.x2.toFixed(2)} ${l.y2.toFixed(2)} l S`;
    if (l.rot) parts.push('q', pdfMatrixCm(pdfRotateMatrix(l.rot)), body, 'Q');
    else parts.push(body);
  }
  // 文字按 (字体, 旋转) 分组：旋转图元必须单独一组，否则同一个 BT/ET 里混用 cm 会串行。
  const byFont = new Map<string, { base: string; rot?: PdfRotate; runs: TextRun[] }>();
  for (const t of prims.texts) {
    const base = toPdfBaseFont(t.font, 'SimSun');
    const key = `${base}#${rotKey(t.rot)}`;
    let g = byFont.get(key);
    if (!g) { g = { base, rot: t.rot, runs: [] }; byFont.set(key, g); }
    g.runs.push(t);
  }
  for (const g of byFont.values()) {
    const font = book.get(g.base);
    if (!font) continue;
    if (g.rot) parts.push('q', pdfMatrixCm(pdfRotateMatrix(g.rot)));
    parts.push('BT');
    let lastColor = '';
    for (const t of g.runs) {
      if (t.color !== lastColor) { parts.push(`${t.color} rg`); lastColor = t.color; }
      parts.push(`/${font.objNum} ${t.fontSize.toFixed(2)} Tf 1 0 0 1 ${t.x.toFixed(2)} ${t.y.toFixed(2)} Tm <${font.encode(t.text)}> Tj`);
    }
    parts.push('ET');
    if (g.rot) parts.push('Q');
  }
  for (const img of prims.images) if (!img.behind) drawImage(img);
  parts.push('Q');
  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// 公开 API
// ---------------------------------------------------------------------------

const HOST_ID = '__hp_vector_pdf_host__';
function ensureHost(): HTMLElement {
  const existing = document.getElementById(HOST_ID);
  if (existing) return existing;
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;background:#fff;z-index:-1;pointer-events:none;';
  document.body.appendChild(host);
  return host;
}

/**
 * HTML（含 .hp-page）→ 矢量 PDF Blob。
 * 默认系统字体模式：UniGB-UCS2-H 标准中文编码 + BaseFont（默认 SimHei），
 * 不嵌字体字节；任意常见汉字都由阅读端本机字体显示，文字可选中/可搜索。
 * 显式传 embedGlyphs: true 时才按调用方提供的 fontSubset/glyphMap 内嵌字形。
 */
export async function renderVectorPdf(
  html: string,
  pageSize: PdfPageSize,
  opts: VectorPdfOptions = {},
): Promise<PdfResult> {
  if (typeof document === 'undefined') throw new Error('renderVectorPdf 只能在浏览器里调用');

  const embedGlyphs = opts.embedGlyphs ?? false;
  const fontSubset = opts.fontSubset;
  const glyphMap = opts.glyphMap;
  const glyphWidths = opts.glyphWidths;
  if (embedGlyphs && !fontSubset) {
    throw new Error('embedGlyphs 需同时提供 fontSubset 与 glyphMap（不再内置静态字符集子集）');
  }
  if (embedGlyphs && !glyphMap) {
    throw new Error('embedGlyphs 必须同时提供 glyphMap（字符→子集字体 GID），否则中文会显示成随机符号');
  }

  const host = ensureHost();
  host.innerHTML = `${opts.css ? `<style>${opts.css}</style>` : ''}${html}`;
  try {
    if (document.fonts) await document.fonts.ready;
    await Promise.all(
      Array.from(host.querySelectorAll('img')).map((img) =>
        img.complete ? Promise.resolve() : new Promise((r) => { img.onload = img.onerror = r; }),
      ),
    );

    const pageEls = Array.from(host.querySelectorAll<HTMLElement>('.hp-page'));
    if (!pageEls.length) throw new Error('renderVectorPdf: 没有可输出的页面');

    // 第一遍：抄录 + 登记字体。水印是 CSS background 里的 SVG，常规抄录看不到，
    // 单独栅格化成平铺位图图元合并进各页（走统一的图片 XObject 路径）。
    const book = new FontBook(opts.fallbackFont ?? 'SimSun', opts.fontSubsetName ?? 'HpVectorFont', glyphMap, glyphWidths);
    const prims = pageEls.map((el) => collectPage(el, pageSize.heightPt));
    const watermarks = await Promise.all(pageEls.map((el) => collectWatermark(el)));
    for (let i = 0; i < prims.length; i++) prims[i]!.images.push(...watermarks[i]!);
    for (const p of prims) for (const t of p.texts) book.mark(t.font, t.text);

    const doc = new PdfDoc();
    book.materialize(doc, embedGlyphs, fontSubset, opts.systemFont ?? 'SimHei');

    // 图片 XObject（按 url 去重，记录像素宽高供 XObject 字典用）
    const seen = new Map<string, { w: number; h: number }>();
    for (const p of prims) for (const im of p.images) {
      if (!seen.has(im.url)) seen.set(im.url, { w: im.pxW, h: im.pxH });
    }
    const images: Array<{ num: number; url: string }> = [];
    for (const [url, size] of seen) {
      const base64 = url.split(',')[1];
      if (!base64) continue;
      const dict =
        ` /Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 ` +
        `/Filter /DCTDecode /Width ${size.w} /Height ${size.h}`;
      const num = doc.addStream(toBytes(base64), dict);
      images.push({ num, url });
    }

    const rootNum = doc.add('');
    const pagesNum = doc.add('');
    const pageNums: number[] = [];
    for (let i = 0; i < prims.length; i++) {
      const stream = contentStream(prims[i]!, book, images);
      const contentNum = doc.addStream(stream);
      const fontRes = book.keys().map((b) => `/${book.get(b)!.objNum} ${book.get(b)!.objNum} 0 R`).join(' ');
      const xoRes = images.map((x) => `/${x.num} ${x.num} 0 R`).join(' ');
      const pageNum = doc.add(
        `<< /Type /Page /Parent ${pagesNum} 0 R /MediaBox [0 0 ${pageSize.widthPt} ${pageSize.heightPt}] ` +
        `/Resources << /Font << ${fontRes} >> /XObject << ${xoRes} >> >> /Contents ${contentNum} 0 R >>`,
      );
      pageNums.push(pageNum);
      opts.onProgress?.(i + 1, prims.length);
    }
    doc.set(pagesNum, `<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageNums.length} >>`);
    doc.set(rootNum, `<< /Type /Catalog /Pages ${pagesNum} 0 R >>`);

    const notes = ['文字可选中/可搜索'];
    notes.push(embedGlyphs ? '内嵌自定义字形子集' : `系统字体显示（UniGB-UCS2-H + ${opts.systemFont ?? 'SimHei'}），不嵌字形`);
    return { blob: doc.build(rootNum), pages: prims.length, clampedPages: [], notes };
  } finally {
    host.innerHTML = '';
  }
}

/** 生成并触发下载 */
export async function downloadVectorPdf(
  html: string,
  pageSize: PdfPageSize,
  opts: VectorPdfOptions = {},
): Promise<{ bytes: number; pages: number; notes: string[] }> {
  const { blob, pages, notes } = await renderVectorPdf(html, pageSize, opts);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = opts.filename ?? 'print-vector.pdf';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { bytes: blob.size, pages, notes };
}
