/**
 * 码元素的 HTML 组装 —— `text` 元素（`textType: barcode|qrcode`）、
 * 独立 `barcode` / `qrcode` 控件、以及表格列（`tableTextType`）共用这一份。
 *
 * 三处来源的属性差异都在这里被抹平：
 *   - 格式属性：`barcodeMode`（text 元素）/ `barcodeType`（barcode 控件）
 *   - 颜色属性：`color`（text 元素）/ `barColor`（控件）
 *   - 明文位置：JsBarcode 的 displayValue / bwip 的 includetext / 独立 div
 * 优先级统一为「专属属性优先，回落到通用属性」。
 */
import { escapeHtml } from '@hp/core';
import { codeSvg, ecLevelOf, isMatrixCode } from './codes.js';

export interface CodeViewInput {
  /** 码值 */
  text: string;
  kind: 'barcode' | 'qrcode';
  /** 符号体系（barcodeMode / barcodeType / qrcodeType） */
  symbology?: string;
  /** barWidth，默认 1 */
  scale?: number;
  /** barColor，未给时由调用方回落 color */
  barcolor?: string;
  /** 纠错等级原始值（qrCodeLevel / tableQRCodeLevel） */
  level?: unknown;
  /** 是否隐藏明文（属性 hideTitle） */
  hideTitle?: boolean;
  /** 明文渲染方式：'text'（独立 div，默认）| 'svg'（画进符号里） */
  barTextMode?: string;
  /** 明文前缀，如 `"二维码："`；仅二维码用 */
  label?: string;
  /** 是否显示码值文本（表格列的 showCodeTitle） */
  showCodeTitle?: boolean;
  /** 元素框尺寸 */
  width: number;
  height: number;
  /**
   * 元素框四周留白（pt）。表格列条码传左右 10 / 上下 5，
   * 对齐参照 `margin:5pt 10pt`；其它调用方不传，行为不变。
   */
  insetX?: number;
  insetY?: number;
  /** barAutoWidth：符号自然宽度超出元素框时，撑开元素 */
  autoWidth?: boolean;
  /** 明文样式 */
  fontSize?: number;
  lineHeight?: number;
  /**
   * 码值文字行的行高覆盖（pt）。表格列用参照口径（≈字号，浏览器 normal 行高）
   * 而非表格的 lineHeight，避免行高被多算。未给时走 lineHeight/fontSize*1.5。
   */
  titleLineOverride?: number;
  /**
   * 二维码用宽高独立尺寸（表格列）：div 铺满单元格宽，但符号本体仍按
   * SVG 默认 `xMidYMid meet` 等比居中、左右自然留白（参照口径）。
   * 独立二维码元素仍是正方形，不传此参数。
   */
  qrStretch?: boolean;
  textAlign?: string;
  /** 明文字重（属性 `fontWeight`） */
  fontWeight?: string | number;
  /** 明文字间距，pt（同上） */
  letterSpacing?: number;
  /** 明文颜色（属性 `color`）：与符号颜色 `barcolor` 是两回事 */
  plainColor?: string;
  /** 额外内联样式 */
  style?: string;
  /** 明文/符号整体在元素框内的垂直位置，对应 textContentVerticalAlign */
  textVerticalAlign?: string;
}

export interface CodeViewResult {
  html: string;
  /** 撑开后的宽度，仅在 autoWidth 且自然宽度更大时有值 */
  width?: number;
}

const n = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

/** `barAutoWidth` 的判定：只有字符串 "true" 才算开 */
export function isAutoWidth(v: unknown): boolean {
  return v === true || v === 'true';
}

/**
 * 生成失败时的降级提示。与参照 hiprint 一致：只给固定文案，不把原值拼进去。
 * 否则超长值（如 N-08 的 5000 字符）会把提示淹没，观感就是直接显示原文，
 * 还可能把提示框撑破。overflow:hidden 兜底防止任何残留长内容溢出。
 * 文案按参照 i18n 区分：条码「此格式不支持该文本」，二维码「二维码生成失败」。
 */
function fail(style: string, box: string, message = '此格式不支持该文本'): string {
  return `<div style="${box};display:flex;align-items:center;justify-content:center;overflow:hidden;font-size:7pt;color:#c0392b;border:0.5pt dashed #c0392b;${style}">${message}</div>`;
}

/**
 * 渲染一个码。
 *
 * 布局要点：
 *   - 明文占用一行高度，符号本体拿到剩下的（`元素高 − 明文行高`）；
 *   - 二维码永远是正方形，取 `min(宽, 剩余高)` 居中，不拉成椭圆；
 *   - 条码横向铺满元素（`preserveAspectRatio="none"` 硬拉伸）。
 */
export function renderCodeView(i: CodeViewInput): CodeViewResult {
  const text = i.text ?? '';
  const style = i.style ?? '';
  const fontSize = n(i.fontSize, 10);
  const lineHeight = n(i.lineHeight, 0);
  const titleLine = i.titleLineOverride !== undefined
    ? Math.max(1, n(i.titleLineOverride, fontSize))
    : lineHeight > 0 ? lineHeight : fontSize * 1.5;
  const align = i.textAlign ?? 'center';
  /**
   * 明文的字形样式。`fontWeight` / `letterSpacing` / `color` 三个控件作用于
   * 自己渲染的 `<text>` / div，符号内部的明文（bwip 的 includetext）只认字体大小。
   */
  const fw = i.fontWeight === undefined || i.fontWeight === '' ? '' : `;font-weight:${i.fontWeight}`;
  const lsp = i.letterSpacing && i.letterSpacing > 0 ? `;letter-spacing:${i.letterSpacing}pt` : '';
  const fg = i.plainColor ? `;color:${i.plainColor}` : '';
  /**
   * 两端对齐：码值明文是单个不可分割的 token（纯数字 / 带连字符编码），
   * 只写 text-align:justify + text-align-last:justify 对单行单 token 不拉伸。
   * 需再用 word-break:break-all 拆出断行机会、text-justify:inter-character
   * 按字符均匀拉开，才能让明文真正铺满整行、两端对齐生效。
   */
  const justifyCss = align === 'justify'
    ? ';text-align-last:justify;text-justify:inter-character;word-break:break-all'
    : '';
  const textCss = `font-size:${fontSize}pt;line-height:${titleLine}pt;text-align:${align}${justifyCss};white-space:nowrap;overflow:hidden;text-overflow:ellipsis${fw}${lsp}${fg}`;

  const showPlain = !i.hideTitle || !!i.showCodeTitle;
  /**
   * 明文放在哪，决定符号本体能拿多少高度。
   *
   *   二维码      → 明文永远在符号下方（独立 div）
   *   条码 text   → 明文另起一行 div（默认）
   *   条码 svg    → 明文画进符号里，**不占额外高度**
   *
   * 最后这种如果也扣掉一行，符号会按「高度 − 明文行」生成、却被放进整框，
   * 被纵向拉伸 1.6 倍，明文就顶到条线上了。
   */
  const plainInDiv = i.kind === 'qrcode' || isMatrixCode(i.symbology) || (i.barTextMode ?? 'text') === 'text';
  /**
   * 四周留白（pt）：表格列条码用 10/5，对齐参照 `margin:5pt 10pt`。
   * 留白算在元素框内，符号本体只能拿剩余高度；容器用 padding 承载留白，
   * content-box 下 padding 会额外加宽，所以配 box-sizing:border-box。
   */
  const insetX = Math.max(0, i.insetX ?? 0);
  const insetY = Math.max(0, i.insetY ?? 0);
  const bodyH = Math.max(4, i.height - insetY * 2 - (showPlain && plainInDiv ? titleLine : 0));
  /**
   * 容器高度写死成 pt，不用 100%。
   *
   * 在 `text` 元素里外层有确定高度，100% 能解析；但表格单元格里没有 ——
   * td 的高度由内容决定，svg 的 `height:100%` 会退回固有尺寸，
   * 结果条码把整行撑到 51pt（声明 30pt），第二行的条码直接压到第三行上。
   */
  /**
   * textContentVerticalAlign 只改变内容在框内的垂直位置，不改符号本体尺寸。
   * 未设置时不写 justify-content，保持原有 HTML 输出不变。
   */
  const vAlign = i.textVerticalAlign === 'middle'
    ? ';justify-content:center'
    : i.textVerticalAlign === 'bottom'
      ? ';justify-content:flex-end'
      : '';
  const padCss = insetX || insetY
    ? `;padding:${insetY.toFixed(2)}pt ${insetX.toFixed(2)}pt;box-sizing:border-box`
    : '';
  const box = `width:100%;height:${i.height.toFixed(2)}pt${padCss}${vAlign}`;

  if (!text.trim()) return { html: `<div style="${box};${style}"></div>` };

  if (i.kind === 'qrcode' || isMatrixCode(i.symbology)) {
    const side = Math.max(4, Math.min(i.width, bodyH));
    const sideW = i.qrStretch ? Math.max(4, i.width) : side;
    const sideH = i.qrStretch ? Math.max(4, bodyH) : side;
    const r = codeSvg(text, {
      symbology: i.symbology ?? 'qrcode',
      scale: 1,
      barcolor: i.barcolor,
      eclevel: ecLevelOf(i.level),
    });
    if (!r) return { html: fail(style, box, '二维码生成失败') };
    const label = i.label ?? '';
    /**
     * codeSvg 默认给条码用 `preserveAspectRatio="none"` 硬拉伸铺满宽度；
     * 二维码本体是方形（viewBox 宽高相等），必须等比居中才能保留左右留白，
     * 否则表格列里会被 sideW(=整列宽) × sideH 拉成扁条。改回默认的
     * `xMidYMid meet`：SVG 在铺满的 div 里按较短边等比缩放并居中。
     */
    const qrSvg = r.svg.replace('preserveAspectRatio="none"', 'preserveAspectRatio="xMidYMid meet"');
    return {
      html:
        `<div style="${box};display:flex;flex-direction:column;align-items:center;overflow:hidden;${style}">` +
        `<div style="width:${sideW.toFixed(2)}pt;height:${sideH.toFixed(2)}pt;flex:0 0 auto">${qrSvg}</div>` +
        (showPlain
          // 外层 flex 的 align-items:center 会把明文 div 收缩到文字宽，
          // text-align 便无从生效（一直居中）。显式铺满让左右对齐真正生效；
          // 二维码符号本体 div 有固定宽度、仍由 align-items:center 居中，不受影响。
          ? `<div class="hp-code-text" style="${textCss};flex:0 0 ${titleLine.toFixed(2)}pt;width:100%;box-sizing:border-box">${escapeHtml(label)}${escapeHtml(text)}</div>`
          : '') +
        `</div>`,
    };
  }

  // 条码：'text' = 明文另起一行 div；其它（'svg'）= 画进符号里
  const divMode = (i.barTextMode ?? 'text') === 'text';
  const inSvg = showPlain && !divMode;
  /**
   * 明文画进 SVG 时，条码本体拿「整框 − 明文行」，文本行由 codeSvg 自己插进去。
   * 这样 viewBox 的总高正好等于元素框，SVG 不会被拉伸变形。
   */
  const r = codeSvg(text, {
    symbology: i.symbology,
    scale: i.scale,
    barcolor: i.barcolor,
    includeText: inSvg,
    textRowPt: inSvg ? titleLine : 0,
    textColor: i.plainColor ?? i.barcolor,
    fontWeight: i.fontWeight,
    letterSpacing: i.letterSpacing,
    textAlign: (i.textAlign as 'left' | 'center' | 'right') ?? 'center',
    heightPt: inSvg ? Math.max(4, i.height - insetY * 2 - titleLine) : bodyH,
  });
  if (!r) return { html: fail(style, box) };

  const widen = i.autoWidth && r.widthPt > i.width + 0.01 ? Math.ceil(r.widthPt) : undefined;

  return {
    html:
      `<div style="${box};display:flex;flex-direction:column;overflow:hidden;${style}">` +
      `<div style="flex:1 1 auto;min-height:0;width:100%">${r.svg}</div>` +
      (showPlain && divMode
        ? `<div class="hp-code-text" style="${textCss};flex:0 0 ${titleLine.toFixed(2)}pt">${escapeHtml(text)}</div>`
        : '') +
      `</div>`,
    ...(widen ? { width: widen } : {}),
  };
}
