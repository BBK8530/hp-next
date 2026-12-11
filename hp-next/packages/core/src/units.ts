/**
 * 单位层：这是重写里最容易被忽略、也最容易产生 0.5mm 偏移的地方。
 * 参照实现混用两套单位：
 *   - 面板 width/height 是 mm
 *   - 元素几何 left/top/width/height、paperHeader/paperFooter 是 pt
 * 新架构里用 branded type 把两者在类型层面区分开，混用直接编译报错。
 */

export type Pt = number & { readonly __unit: 'pt' };
export type Mm = number & { readonly __unit: 'mm' };

export const PT_PER_MM = 72 / 25.4; // 2.8346456692913384
export const MM_PER_PT = 25.4 / 72; // 0.35277777777777775

export const pt = (v: number): Pt => v as Pt;
export const mm = (v: number): Mm => v as Mm;

export const mmToPt = (v: number): Pt => pt(v * PT_PER_MM);
export const ptToMm = (v: number | Pt): Mm => mm((v as number) * MM_PER_PT);

/** ISO A 系列，尺寸以 mm 表述（与旧模板一致） */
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
