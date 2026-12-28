/**
 * 单位层：这是重写里最容易被忽略、也最容易产生 0.5mm 偏移的地方。
 * 模板里混用两套单位：
 *   - 面板 width/height 是 mm
 *   - 元素几何 left/top/width/height、paperHeader/paperFooter 是 pt
 * 用 branded type 把两者在类型层面区分开，混用直接编译报错。
 *
 * 换算时 px 按 96dpi 算（1px = 0.75pt），与浏览器 CSS 像素一致。
 */
export type Pt = number & { readonly __unit: 'pt' };
export type Mm = number & { readonly __unit: 'mm' };

export const pt = (v: number): Pt => v as Pt;
export const mm = (v: number): Mm => v as Mm;

export type LengthUnit = 'pt' | 'mm' | 'cm' | 'in' | 'px';
export type AngleUnit = 'deg' | 'rad';

export const DPI = 96;
export const PT_PER_INCH = 72;
export const INCH_PER_PT = 1 / 72;
export const MM_PER_INCH = 25.4;
export const INCH_PER_MM = 1 / 25.4;
export const PT_PER_MM = 72 / 25.4; // 2.8346456692913384
export const MM_PER_PT = 25.4 / 72; // 0.35277777777777775
export const PT_PER_CM = 72 / 2.54;
export const CM_PER_PT = 2.54 / 72;
export const MM_PER_CM = 10;
export const CM_PER_MM = 0.1;
export const PT_PER_PX = 72 / DPI; // 0.75
export const PX_PER_PT = DPI / 72;
export const MM_PER_PX = 25.4 / DPI;
export const PX_PER_MM = DPI / 25.4;

const TO_PT: Record<LengthUnit, number> = {
  pt: 1,
  mm: PT_PER_MM,
  cm: PT_PER_CM,
  in: PT_PER_INCH,
  px: PT_PER_PX,
};

const FROM_PT: Record<LengthUnit, number> = {
  pt: 1,
  mm: MM_PER_PT,
  cm: CM_PER_PT,
  in: INCH_PER_PT,
  px: PX_PER_PT,
};

export function isLengthUnit(v: unknown): v is LengthUnit {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(TO_PT, v);
}

export function isAngleUnit(v: unknown): v is AngleUnit {
  return v === 'deg' || v === 'rad';
}

/** 任意长度换算成 pt */
export function toPt(value: number, from: LengthUnit = 'pt'): Pt {
  return pt(value * TO_PT[from]);
}

/** 从 pt 换算成指定长度单位 */
export function fromPt(value: number, to: LengthUnit = 'pt'): number {
  return value * FROM_PT[to];
}

/** 长度单位之间直接换算；from 与 to 相同则原样返回 */
export function convertLength(value: number, from: LengthUnit, to: LengthUnit): number {
  if (from === to) return value;
  return value * TO_PT[from] * FROM_PT[to];
}

export const mmToPt = (v: number): Pt => toPt(v, 'mm');
export const ptToMm = (v: number | Pt): Mm => mm((v as number) * MM_PER_PT);
export const cmToPt = (v: number): Pt => toPt(v, 'cm');
export const ptToCm = (v: number | Pt): number => fromPt(v as number, 'cm');
export const inchToPt = (v: number): Pt => toPt(v, 'in');
export const ptToInch = (v: number | Pt): number => fromPt(v as number, 'in');
export const pxToPt = (v: number): Pt => toPt(v, 'px');
export const ptToPx = (v: number | Pt): number => fromPt(v as number, 'px');

export const mmToCm = (v: number): number => v * CM_PER_MM;
export const cmToMm = (v: number): number => v * MM_PER_CM;
export const mmToInch = (v: number): number => v * INCH_PER_MM;
export const inchToMm = (v: number): number => v * MM_PER_INCH;
export const mmToPx = (v: number): number => v * PX_PER_MM;
export const pxToMm = (v: number): number => v * MM_PER_PX;

export const degToRad = (deg: number): number => deg * Math.PI / 180;
export const radToDeg = (rad: number): number => rad * 180 / Math.PI;

/** 角度换算；from 与 to 相同则原样返回 */
export function convertAngle(value: number, from: AngleUnit, to: AngleUnit): number {
  if (from === to) return value;
  return from === 'deg' ? degToRad(value) : radToDeg(value);
}

export interface ParsedLength {
  value: number;
  unit: LengthUnit;
}

const LENGTH_TEXT = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*(pt|mm|cm|in|px)?$/i;

/** 解析 "12.5pt" / "10mm" / "2 cm" / 裸数字（按 fallbackUnit 算）；不合法返回 undefined */
export function parseLength(input: string | number, fallbackUnit: LengthUnit = 'pt'): ParsedLength | undefined {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? { value: input, unit: fallbackUnit } : undefined;
  }
  const m = LENGTH_TEXT.exec(String(input).trim());
  if (!m) return undefined;
  const value = Number(m[1]);
  if (!Number.isFinite(value)) return undefined;
  const unit = (m[2] ? m[2].toLowerCase() : fallbackUnit) as LengthUnit;
  return { value, unit };
}

/**
 * 规整数值精度、去掉浮点二进制尾噪：251.77600000000007 -> 251.776。
 * 默认保留 3 位小数（0.001pt，与本工程坐标取整精度一致，远小于打印误差），
 * 用于属性面板显示与命令落库，避免长串无意义小数出现在输入框与导出 JSON 中。
 */
export function cleanNumber(value: number, maxDecimals = 3): number {
  if (!Number.isFinite(value)) return value;
  return Number(value.toFixed(Math.max(0, Math.min(6, maxDecimals))));
}

/** 把数值格式化成带单位的字符串，去掉多余的小数尾零 */
export function formatLength(value: number, unit: LengthUnit, digits = 2): string {
  if (!Number.isFinite(value)) return '';
  const fixed = Number(value.toFixed(Math.max(0, Math.min(6, digits))));
  return `${fixed}${unit}`;
}

/** 一步完成「解析带单位文字 → 换算 → 格式化」；解析失败返回 undefined */
export function convertLengthText(
  input: string | number,
  to: LengthUnit,
  from?: LengthUnit,
  digits = 2,
): string | undefined {
  const parsed = parseLength(input, from ?? to);
  if (!parsed) return undefined;
  return formatLength(convertLength(parsed.value, parsed.unit, to), to, digits);
}

/** ISO A / B 系列常见纸型，尺寸以 mm 表述 */
export const PAPER_MM = {
  A3: { width: 297, height: 420 },
  A4: { width: 210, height: 297 },
  A5: { width: 148, height: 210 },
  B5: { width: 176, height: 250 },
  LETTER: { width: 215.9, height: 279.4 },
} as const;

export type PaperType = keyof typeof PAPER_MM;

export function paperSizePt(type: PaperType) {
  const p = PAPER_MM[type];
  return { width: mmToPt(p.width), height: mmToPt(p.height) };
}
