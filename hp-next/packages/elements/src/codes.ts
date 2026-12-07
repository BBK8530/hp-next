/**
 * 条码 / 二维码编码。
 *
 * 用 `bwip-js` 直接输出 **SVG 字符串**，有两个硬要求：
 *   1. 不依赖 DOM —— 否则 Node 里跑不了、diff 和单测都做不了；
 *   2. 必须是矢量 —— 光栅图进 PDF 会糊，而且不同 DPI 打印会失真。
 * bwip-js 同时满足：它在 Node 里就能 `toSVG()`。
 */
import bwipjs from 'bwip-js';

/** 旧模板里的 barcodeType → bwip-js 的 bcid */
const SYMBOLOGY: Record<string, string> = {
  code128: 'code128',
  code128a: 'code128',
  code128b: 'code128',
  code128c: 'code128',
  code39: 'code39',
  code93: 'code93',
  ean13: 'ean13',
  ean8: 'ean8',
  ean5: 'ean5',
  upca: 'upca',
  upce: 'upce',
  itf14: 'interleaved2of5',
  itf: 'interleaved2of5',
  interleaved2of5: 'interleaved2of5',
  codabar: 'rationalizedCodabar',
  datamatrix: 'datamatrix',
  datamatrixrectangular: 'datamatrixrectangular',
  pdf417: 'pdf417',
  qrcode: 'qrcode',
  microqrcode: 'microqrcode',
};

export interface CodeSvgOptions {
  /** 旧模板的 barcodeType / qrcodeType，未知值一律回落 code128 */
  symbology?: string;
  /** 缩放系数，越大越清晰，默认 2 */
  scale?: number;
  /** 是否在条码下方打印明文 */
  includeText?: boolean;
  /** 条码高度（pt），仅条码类生效 */
  height?: number;
}

/**
 * 生成 SVG 字符串；失败返回 undefined（由调用方降级为文本 + 告警）。
 * 返回值不含 XML 声明，宽度高度被改成 100%，便于撑满元素框。
 */
export function codeSvg(value: string, opts: CodeSvgOptions = {}): string | undefined {
  const text = value == null ? '' : String(value);
  if (!text.trim()) return undefined;

  const key = String(opts.symbology ?? 'code128').toLowerCase().replace(/[\s_-]/g, '');
  const bcid = SYMBOLOGY[key] ?? 'code128';
  const isMatrix = bcid === 'qrcode' || bcid === 'microqrcode' || bcid.startsWith('datamatrix') || bcid === 'pdf417';

  try {
    const svg = (bwipjs as unknown as { toSVG: (o: Record<string, unknown>) => string }).toSVG({
      bcid,
      text,
      scale: opts.scale ?? 2,
      ...(isMatrix ? {} : { height: Math.max(4, opts.height ?? 10) }),
      includetext: !!opts.includeText,
      textxalign: 'center',
    });
    // 让 SVG 撑满外层元素：bwip 输出是 `<svg viewBox=...>`，补上 width/height
    return svg.replace('<svg ', '<svg width="100%" height="100%" preserveAspectRatio="none" ');
  } catch {
    return undefined;
  }
}

/** 该 symbology 是否是二维码/矩阵码（用于决定是否按方形容器渲染） */
export function isMatrixCode(symbology?: string): boolean {
  const key = String(symbology ?? '').toLowerCase().replace(/[\s_-]/g, '');
  const bcid = SYMBOLOGY[key] ?? '';
  return bcid === 'qrcode' || bcid === 'microqrcode' || bcid.startsWith('datamatrix') || bcid === 'pdf417';
}
