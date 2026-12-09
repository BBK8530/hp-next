/**
 * 旧引擎 hiprint 属性面板的「下拉档位」定义。
 *
 * 为什么要集中在这里：旧版 fontSize / lineHeight / letterSpacing / padding /
 * 边框宽度 等数值属性都是 `<select>` 固定档位（步长 0.75pt），新引擎原先一律用
 * 自由 number 输入框，配置手感与旧版差异很大。这里把旧版档位原样搬过来，
 * 供各元素 schema 复用，保证「和旧版一致」且只有一份事实来源。
 *
 * 档位与选项顺序逐字抄自 hiprint.bundle.js 中各 optionItem 的 createTarget：
 *   fontSize: 6, 6.75, ... 21.75；首项 value="" 表示「默认」（不写该属性）。
 * 类型：旧版 getValue 用 parseFloat，空项返回 undefined —— 所以这里 value 用 number，
 * 空项用 ''，select 控件已实现「空项 -> undefined」与「非档位值 -> 自定义项」。
 */

/** 生成 [start, start+step, ... end] 的数值档位（避免浮点误差，保留 2 位小数） */
function steps(start: number, end: number, step = 0.75): number[] {
  const out: number[] = [];
  for (let v = start; v <= end + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

type Opt = { label: string; value: string | number };
/** 带「默认」首项的档位下拉 */
const withDefault = (values: Array<string | number>, fmt: (v: string | number) => string): Opt[] => [
  { label: '默认', value: '' },
  ...values.map((v) => ({ label: fmt(v), value: v })),
];
const pt = (v: string | number) => `${v}pt`;

/** 字号：旧版 6pt ~ 21.75pt，步长 0.75（text / longText / barcode / qrcode / pageNumber / table 表体） */
export const fontSizeOptions: Opt[] = withDefault(steps(6, 21.75), pt);

/** 表头字号：与 fontSize 同档位（旧版 tableHeaderFontSize） */
export const tableHeaderFontSizeOptions: Opt[] = fontSizeOptions;

/** 行高 / 文本行高：旧版 6pt ~ 35.25pt，步长 0.75（lineHeight / tableHeaderRowHeight / tableBodyRowHeight / longTextIndent） */
export const lineHeightOptions: Opt[] = withDefault(steps(6, 35.25), pt);

/** 字间距：旧版 0.75pt ~ 12pt，步长 0.75（letterSpacing） */
export const letterSpacingOptions: Opt[] = withDefault(steps(0.75, 12), pt);

/** 边框宽度：旧版 0.75pt ~ 6pt，步长 0.75（borderWidth） */
export const borderWidthOptions: Opt[] = withDefault(steps(0.75, 6), pt);

/** 内边距 / 表格单元格 padding：旧版 0.75pt ~ 21.75pt（paddingLeft/Right / contentPadding*） */
export const paddingOptions: Opt[] = withDefault(steps(0.75, 21.75), pt);

/** 表格边框枚举：旧版 8 档（border / noBorder / leftBorder / ...） */
export const tableBorderOptions: Opt[] = withDefault(
  ['border', 'noBorder', 'leftBorder', 'rightBorder', 'leftRightBorder', 'topBorder', 'bottomBorder', 'topBottomBorder'],
  (v) => String(v),
);

/** 表格单元格边框：旧版 2 档 */
export const tableCellBorderOptions: Opt[] = withDefault(['border', 'noBorder'], (v) => String(v));
