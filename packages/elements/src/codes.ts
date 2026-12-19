/**
 * 条码 / 二维码编码。
 *
 * 用 `bwip-js` 直接输出 **SVG 字符串**，有两个硬要求：
 *   1. 不依赖 DOM —— 否则 Node 里跑不了、diff 和单测都做不了；
 *   2. 必须是矢量 —— 光栅图进 PDF 会糊，而且不同 DPI 打印会失真。
 * bwip-js 同时满足：它在 Node 里就能 `toSVG()`。
 *
 * 有**两套**编码器：`text` 元素 + `textType: barcode` 走 JsBarcode，
 * 独立的 `barcode` / `qrcode` 控件走 bwip-js。两者的属性名还不一样
 * （`barcodeMode` vs `barcodeType`、`color` vs `barColor`）。
 * 这里统一收口到 bwip-js —— 它两种都覆盖，且能在 Node 里跑。
 * 差异只在明文渲染细节上，已记入 COMPAT。
 */
import bwipjs from 'bwip-js';

/**
 * 模板的条码格式 → bwip-js 的 bcid（key 是 norm() 后的形式：小写、去空格/连字符/下划线）。
 *
 * 覆盖参照设计器的全部 100 个 bcid（barcodeType 82 + qrcodeType 18），已实测
 * bwip-js 4.11.4 全部支持。绝大多数 key 就等于 bcid 自身；特例是 bcid 里含
 * 连字符或大写的几个（gs1-128→gs1128、rationalizedCodabar、gs1-cc→gs1cc），
 * 以及旧清单/JsBarcode 风格的兼容别名（code128a/b/c、upc、itf、msi10…）。
 */
const SYMBOLOGY: Record<string, string> = {
  // —— 兼容别名（旧扁平清单 / JsBarcode 风格 / 旧模板） ——
  code128a: 'code128',
  code128b: 'code128',
  code128c: 'code128',
  upc: 'upca',
  // 参照列 tableBarcodeMode 写出的全角括号值 UPC（A）（norm 只删 \s_-，括号保留），
  // 归一后是 upc（a），需显式映射，否则回落 code128
  'upc（a）': 'upca',
  itf: 'interleaved2of5',
  msi10: 'msi',
  msi11: 'msi',
  msi1010: 'msi',
  msi1110: 'msi',
  pdf417: 'pdf417',
  codabar: 'rationalizedCodabar',
  // —— 参照全部 bcid（key=norm(bcid)，value=真实 bcid） ——
  "ean13": "ean13",
  "ean8": "ean8",
  "upca": "upca",
  "upce": "upce",
  "isbn": "isbn",
  "ismn": "ismn",
  "issn": "issn",
  "code39": "code39",
  "code39ext": "code39ext",
  "code93": "code93",
  "code93ext": "code93ext",
  "code128": "code128",
  "interleaved2of5": "interleaved2of5",
  "ean14": "ean14",
  "gs1128": "gs1-128",
  "itf14": "itf14",
  "sscc18": "sscc18",
  "databarexpanded": "databarexpanded",
  "databarexpandedstacked": "databarexpandedstacked",
  "databarlimited": "databarlimited",
  "databaromni": "databaromni",
  "databarstacked": "databarstacked",
  "databarstackedomni": "databarstackedomni",
  "databartruncated": "databartruncated",
  "gs1northamericancoupon": "gs1northamericancoupon",
  "auspost": "auspost",
  "identcode": "identcode",
  "leitcode": "leitcode",
  "japanpost": "japanpost",
  "kix": "kix",
  "royalmail": "royalmail",
  "mailmark": "mailmark",
  "maxicode": "maxicode",
  "symbol": "symbol",
  "onecode": "onecode",
  "planet": "planet",
  "postnet": "postnet",
  "code32": "code32",
  "pharmacode": "pharmacode",
  "pzn": "pzn",
  "pharmacode2": "pharmacode2",
  "hibcazteccode": "hibcazteccode",
  "hibccodablockf": "hibccodablockf",
  "hibccode128": "hibccode128",
  "hibccode39": "hibccode39",
  "code11": "code11",
  "code16k": "code16k",
  "code2of5": "code2of5",
  "code49": "code49",
  "codeone": "codeone",
  "rationalizedcodabar": "rationalizedCodabar",
  "codablockf": "codablockf",
  "bc412": "bc412",
  "coop2of5": "coop2of5",
  "channelcode": "channelcode",
  "datalogic2of5": "datalogic2of5",
  "dotcode": "dotcode",
  "iata2of5": "iata2of5",
  "msi": "msi",
  "matrix2of5": "matrix2of5",
  "plessey": "plessey",
  "posicode": "posicode",
  "telepen": "telepen",
  "telepennumeric": "telepennumeric",
  "ean13composite": "ean13composite",
  "ean8composite": "ean8composite",
  "upcacomposite": "upcacomposite",
  "upcecomposite": "upcecomposite",
  "databarexpandedstackedcomposite": "databarexpandedstackedcomposite",
  "databarexpandedcomposite": "databarexpandedcomposite",
  "databarlimitedcomposite": "databarlimitedcomposite",
  "databaromnicomposite": "databaromnicomposite",
  "databarstackedcomposite": "databarstackedcomposite",
  "databarstackedomnicomposite": "databarstackedomnicomposite",
  "databartruncatedcomposite": "databartruncatedcomposite",
  "gs1128composite": "gs1-128composite",
  "ean2": "ean2",
  "ean5": "ean5",
  "gs1cc": "gs1-cc",
  "raw": "raw",
  "daft": "daft",
  "flattermarken": "flattermarken",
  "qrcode": "qrcode",
  "microqrcode": "microqrcode",
  "swissqrcode": "swissqrcode",
  "rectangularmicroqrcode": "rectangularmicroqrcode",
  "azteccode": "azteccode",
  "aztecrune": "aztecrune",
  "azteccodecompact": "azteccodecompact",
  "datamatrix": "datamatrix",
  "datamatrixrectangular": "datamatrixrectangular",
  "hanxin": "hanxin",
  "gs1datamatrix": "gs1datamatrix",
  "gs1datamatrixrectangular": "gs1datamatrixrectangular",
  "gs1qrcode": "gs1qrcode",
  "hibcdatamatrix": "hibcdatamatrix",
  "hibcdatamatrixrectangular": "hibcdatamatrixrectangular",
  "hibcmicropdf417": "hibcmicropdf417",
  "hibcpdf417": "hibcpdf417",
  "hibcqrcode": "hibcqrcode",
};

/**
 * 矩阵码（没有"条宽"概念，按正方形排）的 bcid 集合。
 *
 * 收全参照 qrcodeType 的 18 个 2D 符号，以及旧表里的 pdf417。
 * 注意：symbology 先经 SYMBOLOGY 归一成 bcid 再判 2D，所以这里存的是 bcid。
 * 二维码元素（kind='qrcode'）本身已强制走 2D 分支，这个集合主要用于
 * 条码元素里选到 2D 符号时的兜底，以及 codeSvg 的 eclevel / 正方形渲染判定。
 */
const MATRIX = new Set([
  'qrcode', 'microqrcode', 'swissqrcode', 'rectangularmicroqrcode',
  'azteccode', 'aztecrune', 'azteccodecompact',
  'datamatrix', 'datamatrixrectangular', 'hanxin',
  'gs1datamatrix', 'gs1datamatrixrectangular', 'gs1qrcode',
  'hibcdatamatrix', 'hibcdatamatrixrectangular', 'hibcmicropdf417', 'hibcpdf417', 'hibcqrcode',
  'pdf417',
]);

/**
 * 只有这些 2D 符号接受 bwip 的 `eclevel` 参数——其余（Aztec 系列、Han Xin、
 * PDF417、hibcpdf417）传了会抛 `invalidOptionType`，导致整码渲染失败降级成文本。
 * 已用 bwip-js 4.11.4 实测。二维码容错率属性只对这些符号生效。
 */
const ECLEVEL_BCIDS = new Set([
  'qrcode', 'microqrcode', 'swissqrcode', 'rectangularmicroqrcode',
  'datamatrix', 'datamatrixrectangular',
  'gs1datamatrix', 'gs1datamatrixrectangular', 'gs1qrcode',
  'hibcdatamatrix', 'hibcdatamatrixrectangular', 'hibcmicropdf417', 'hibcqrcode',
]);

/**
 * `qrCodeLevel` → bwip 的 `eclevel`。
 *
 * **注意顺序不是 L/M/Q/H**。映射是 `['M','L','H','Q'][level]`，
 * 对应设计器下拉框里「0=15% M / 1=7% L / 2=30% H / 3=25% Q」的排列，
 * 与 QRCode.js 的常量（L=1,M=0,Q=3,H=2）对应，不要调整顺序。
 */
const EC_LEVEL = ['M', 'L', 'H', 'Q'] as const;

export function ecLevelOf(level: unknown): string {
  const n = typeof level === 'string' ? parseInt(level, 10) : (level as number);
  const i = Number.isFinite(n) ? Math.trunc(n) : 0;
  return EC_LEVEL[i] ?? 'M';
}

export interface CodeOptions {
  /** 模板的 barcodeType / qrcodeType / barcodeMode，未知值回落 code128 */
  symbology?: string;
  /** 条宽缩放（模板键 barWidth），默认 1 */
  scale?: number;
  /** 条码颜色（barColor / color） */
  barcolor?: string;
  /** 纠错等级，已由 ecLevelOf 归一成 L/M/Q/H */
  eclevel?: string;
  /** 是否把明文画进 SVG（仅条码类） */
  includeText?: boolean;
  /** 明文行高（pt）。> 0 时在 SVG 底部插入 `<text>`，符号本体高度不变 */
  textRowPt?: number;
  /** 明文颜色，默认跟随条码色 */
  textColor?: string;
  /** 明文字重（模板键 fontWeight） */
  fontWeight?: string | number;
  /** 明文字间距 pt（模板键 letterSpacing） */
  letterSpacing?: number;
  /** 明文水平对齐，默认居中 */
  textAlign?: 'left' | 'center' | 'right';
  /** 条码本体高度（pt，不含明文那一行），按 `元素高 − 标题行高` 算 */
  heightPt?: number;
  /** 固定宽度（mm）。给了就压到这个宽度，不给则由 bwip 按内容算 */
  widthMm?: number;
  /** 矩阵码的左右 / 上下留白（bwip 的 paddingwidth / paddingheight，单位 pt） */
  padX?: number;
  padY?: number;
}

export interface CodeResult {
  /** 已注入 width="100%" height="100%" 的 SVG */
  svg: string;
  /** bwip 算出的自然宽度（pt），供 `barAutoWidth` 判断是否需要撑宽元素 */
  widthPt: number;
  /** 自然高度（pt） */
  heightPt: number;
}

const PT_PER_MM = 72 / 25.4;
/** 1px = 0.75pt（CSS 参考像素 96dpi），与 core/measure 的 PX_PER_PT 同口径 */
const PX_PER_PT = 72 / 96;
/**
 * 参照 barAutoWidth 给符号自然宽度留 5% 余量：ceil(px→pt(1.05 × viewBox宽))。
 * bwip 的 viewBox 宽是 px，必须换算成 pt 再和元素声明宽度（pt）比较——
 * 直接拿 px 当 pt 会虚高约 33%，把本不该撑宽的条码撑出纸张。
 */
const AUTO_WIDTH_SLACK = 1.05;

function norm(v?: string): string {
  return String(v ?? '')
    .toLowerCase()
    .replace(/[\s_-]/g, '');
}

/** 该 symbology 是否是矩阵码（没有条宽概念，按正方形渲染） */
export function isMatrixCode(symbology?: string): boolean {
  return MATRIX.has(SYMBOLOGY[norm(symbology)] ?? '');
}

function viewBoxOf(svg: string): { w: number; h: number } {
  const m = svg.match(/viewBox="([^"]+)"/);
  if (!m) return { w: 0, h: 0 };
  const parts = m[1]!.trim().split(/[\s,]+/).map(Number);
  return { w: parts[2] ?? 0, h: parts[3] ?? 0 };
}

function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&apos;',
  );
}

/**
 * 生成 SVG；失败返回 undefined（由调用方降级为文本 + 告警）。
 */
export function codeSvg(value: string, opts: CodeOptions = {}): CodeResult | undefined {
  const text = value == null ? '' : String(value);
  if (!text.trim()) return undefined;

  const bcid = SYMBOLOGY[norm(opts.symbology)] ?? 'code128';
  const matrix = MATRIX.has(bcid);

  const params: Record<string, unknown> = {
    bcid,
    text,
    scale: opts.scale && opts.scale > 0 ? opts.scale : 1,
  };
  if (opts.barcolor) params.barcolor = opts.barcolor;

  if (matrix) {
    // 部分 2D 符号（Aztec / Han Xin / PDF417…）不接受 eclevel，传了会整码失败
    if (opts.eclevel && ECLEVEL_BCIDS.has(bcid)) params.eclevel = opts.eclevel;
    if (opts.widthMm) {
      params.width = opts.widthMm;
      params.height = opts.widthMm;
    }
    if (opts.padX) params.paddingwidth = Math.max(0, Math.round(opts.padX * PT_PER_MM));
    if (opts.padY) params.paddingheight = Math.max(0, Math.round(opts.padY * PT_PER_MM));
  } else {
    /**
     * bwip 的 `scale` 会**同时**放大宽和高，而 `barWidth` 只放大条宽
     * （JsBarcode 的 width 参数就是单个窄条的像素宽）。直接透传会让 `barWidth: 2`
     * 的条码高度也翻倍，再被 SVG 压回元素框，结果又矮又胖。
     * 所以 height 要按 scale 反算：`scale=2` 时给一半的高度，输出才是原高度。
     */
    const scale = typeof params.scale === 'number' ? params.scale : 1;
    // 用浮点 mm —— 取整会让 scale=3 的条码高度误差到 20%
    params.height = Math.max(0.5, (opts.heightPt ?? 10) / PT_PER_MM / scale);
    if (opts.widthMm) params.width = opts.widthMm;
  }

  let raw: string;
  try {
    raw = (bwipjs as unknown as { toSVG: (o: Record<string, unknown>) => string }).toSVG(params);
  } catch {
    return undefined;
  }

  let box = viewBoxOf(raw);

  /**
   * 明文插进 SVG 自己的 `<text>`，不用 bwip 的 `includetext`。
   * 条码本体高度不变，文本作为单独一行加在下面，viewBox 同步加高。
   * 导出 SVG 时文本仍在里面（不是 div），符合 `barTextMode: 'svg'` 的语义。
   */
  if (!matrix && opts.includeText && (opts.textRowPt ?? 0) > 0) {
    const row = opts.textRowPt!;
    const totalH = box.h + row;
    const fs = Math.max(4, row * 0.82);
    const anchor = opts.textAlign === 'left' ? 'start' : opts.textAlign === 'right' ? 'end' : 'middle';
    const tx = opts.textAlign === 'left' ? 0 : opts.textAlign === 'right' ? box.w : box.w / 2;
    const fill = opts.textColor ?? opts.barcolor ?? '#000000';
    const fw = opts.fontWeight === undefined || opts.fontWeight === '' ? '' : ` font-weight="${opts.fontWeight}"`;
    const lsp = opts.letterSpacing && opts.letterSpacing > 0 ? ` letter-spacing="${opts.letterSpacing}"` : '';
    const label = escapeXml(text);
    const node =
      `<text x="${tx.toFixed(2)}" y="${(box.h + row * 0.82).toFixed(2)}" text-anchor="${anchor}" ` +
      `font-family="monospace" font-size="${fs.toFixed(2)}" fill="${fill}"${fw}${lsp}>${label}</text>`;
    raw = raw
      .replace(/viewBox="[^"]*"/, `viewBox="0 0 ${box.w} ${totalH}"`)
      .replace(/<\/svg>\s*$/, `${node}</svg>`);
    box = { w: box.w, h: totalH };
  }
  // 让 SVG 撑满外层元素：bwip 输出是 `<svg viewBox=...>`，补上 width/height。
  // preserveAspectRatio 保持 none —— 条码硬拉伸（`none slice`），
  // 拉伸到元素宽度才是用户预期的"条码铺满这个框"。
  const svg = raw.replace('<svg ', '<svg width="100%" height="100%" preserveAspectRatio="none" ');
  // 自然宽度按参照口径换算成 pt（含 5% 余量），供 barAutoWidth 判断/撑宽
  return { svg, widthPt: Math.ceil(PX_PER_PT * AUTO_WIDTH_SLACK * box.w), heightPt: box.h };
}
