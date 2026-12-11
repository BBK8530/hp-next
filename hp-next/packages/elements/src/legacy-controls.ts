/**
 * 参照实现 hiprint 属性面板的「下拉档位」定义。
 *
 * 为什么要集中在这里：参照版 fontSize / lineHeight / letterSpacing / padding /
 * 边框宽度 等数值属性都是 `<select>` 固定档位（步长 0.75pt），本工程原先一律用
 * 自由 number 输入框，配置手感与参照版差异很大。这里把参照版档位原样搬过来，
 * 供各元素 schema 复用，保证「和参照版一致」且只有一份事实来源。
 *
 * 档位与选项顺序逐字抄自 hiprint.bundle.js 中各 optionItem 的 createTarget：
 *   fontSize: 6, 6.75, ... 21.75；首项 value="" 表示「默认」（不写该属性）。
 * 类型：参照版 getValue 用 parseFloat，空项返回 undefined —— 所以这里 value 用 number，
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

/** 字号：参照版 6pt ~ 21.75pt，步长 0.75（text / longText / barcode / qrcode / pageNumber / table 表体） */
export const fontSizeOptions: Opt[] = withDefault(steps(6, 21.75), pt);

/** 表头字号：与 fontSize 同档位（参照版 tableHeaderFontSize） */
export const tableHeaderFontSizeOptions: Opt[] = fontSizeOptions;

/** 行高 / 文本行高：参照版 6pt ~ 36pt，步长 0.75（lineHeight / tableHeaderRowHeight / tableBodyRowHeight / longTextIndent） */
export const lineHeightOptions: Opt[] = withDefault(steps(6, 36), pt);

/** 字间距：参照版 0.75pt ~ 12pt，步长 0.75（letterSpacing） */
export const letterSpacingOptions: Opt[] = withDefault(steps(0.75, 12), pt);

/** 边框宽度：参照版 0.75pt ~ 6.75pt，步长 0.75（borderWidth） */
export const borderWidthOptions: Opt[] = withDefault(steps(0.75, 6.75), pt);

/** 内边距 / 表格单元格 padding：参照版 0.75pt ~ 21.75pt（paddingLeft/Right / contentPadding*） */
export const paddingOptions: Opt[] = withDefault(steps(0.75, 21.75), pt);

/** 表格边框枚举：参照版 8 档，标签逐字抄自参照版 createTarget */
export const tableBorderOptions: Opt[] = [
  { label: '默认', value: '' },
  { label: '有边框', value: 'border' },
  { label: '无边框', value: 'noBorder' },
  { label: '左边框', value: 'leftBorder' },
  { label: '右边框', value: 'rightBorder' },
  { label: '左右边框', value: 'leftRightBorder' },
  { label: '上边框', value: 'topBorder' },
  { label: '下边框', value: 'bottomBorder' },
  { label: '上下边框', value: 'topBottomBorder' },
];

/** 表格单元格边框：参照版 2 档 */
export const tableCellBorderOptions: Opt[] = [
  { label: '默认', value: '' },
  { label: '有边框', value: 'border' },
  { label: '无边框', value: 'noBorder' },
];

/**
 * 字重（fontWeight / tableHeaderFontWeight）：参照版 13 档。
 * 参照版 label「字体粗细」/「表头字体粗细」，选项逐字抄自 createTarget：
 * 默认 / 更细 lighter / 粗体 bold / 粗体+ bolder / 100..900。
 * 值用字符串（参照版 getValue 返回字符串，模板里存的也是 '400'/'700'）。
 */
export const fontWeightOptions: Opt[] = [
  { label: '默认', value: '' },
  { label: '更细', value: 'lighter' },
  { label: '粗体', value: 'bold' },
  { label: '粗体+', value: 'bolder' },
  ...steps(100, 900, 100).map((v) => ({ label: String(v), value: String(v) })),
];
export const tableHeaderFontWeightOptions: Opt[] = fontWeightOptions;

/* 以下枚举档位同样逐字抄自参照版 createTarget；首项「默认」=空值，交给渲染兜底 */

/** 条码条宽：默认 / 1 / 2 / 3 / 4 */
export const barWidthOptions: Opt[] = withDefault([1, 2, 3, 4], (v) => String(v));
/** 条码明文位置：默认 / 单独文本 / svg文本 */
export const barTextModeOptions: Opt[] = [
  { label: '默认', value: '' },
  { label: '单独文本', value: 'text' },
  { label: 'svg文本', value: 'svg' },
];
/** 二维码容错：默认 / 7% L / 15% M / 25% Q / 30% H（顺序与参照版一致：1,0,3,2） */
export const qrCodeLevelOptions: Opt[] = [
  { label: '默认', value: '' },
  { label: '7% L', value: 1 },
  { label: '15% M', value: 0 },
  { label: '25% Q', value: 3 },
  { label: '30% H', value: 2 },
];
/** 左右对齐：默认 / 居左 / 居中 / 居右 / 两端对齐 */
export const textAlignOptions: Opt[] = [
  { label: '默认', value: '' },
  { label: '居左', value: 'left' },
  { label: '居中', value: 'center' },
  { label: '居右', value: 'right' },
  { label: '两端对齐', value: 'justify' },
];
/** 图片填充：默认 / 等比 / 剪裁 / 填充 / 原始尺寸 */
export const fitOptions: Opt[] = [
  { label: '默认', value: '' },
  { label: '等比', value: 'contain' },
  { label: '剪裁', value: 'cover' },
  { label: '填充', value: 'fill' },
  { label: '原始尺寸', value: 'none' },
];
/** 线型（横线/竖线/矩形/椭圆）：默认 / 实线 / 长虚线 / 短虚线 */
export const borderStyleOptions: Opt[] = [
  { label: '默认', value: '' },
  { label: '实线', value: 'solid' },
  { label: '长虚线', value: 'dashed' },
  { label: '短虚线', value: 'dotted' },
];
/** 一行多组：默认 / 一行二列 / 一行三列 / 一行四列 */
export const gridColumnsOptions: Opt[] = [
  { label: '默认', value: '' },
  { label: '一行二列', value: 2 },
  { label: '一行三列', value: 3 },
  { label: '一行四列', value: 4 },
];
/** 文本四边框：否 / 实线 / 虚线（参照版 borderTop/Bottom/Left/Right） */
export const textBorderOptions: Opt[] = [
  { label: '否', value: '' },
  { label: '实线', value: 'solid' },
  { label: '虚线', value: 'dotted' },
];
