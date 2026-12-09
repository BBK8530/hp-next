import { defineElement, elementTitle, type RenderContext } from '@hp/core';
import { isAutoWidth, renderCodeView } from './code-view.js';
import { fontSizeOptions, letterSpacingOptions, lineHeightOptions } from './legacy-controls.js';

const num = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

const valueText = (ctx: RenderContext) => {
  /**
   * 码值的优先级用 `||` 而不是 `??`。
   *
   * 旧引擎是 `text: text || options.testData || options.title` —— 空串会**穿过去**
   * 取下一个。用 `??` 时空串是"有值"，title 永远不生效：面板里改「标题」看不出
   * 任何变化（矩阵测出来的正是这一条）。
   */
  const raw = ctx.value || ctx.options.testData || ctx.options.title;
  return raw === undefined || raw === null ? '' : String(raw);
};

/**
 * 明文是否显示。
 *
 * 旧引擎的判据是 `!hideTitle` —— 也就是说**默认显示明文**，
 * 只有显式 `hideTitle: true` 才隐藏。我们早期版本加了 `includeText` 开关，
 * 这里作为兼容别名保留：显式 false 仍然隐藏。
 */
function hiddenOf(o: Record<string, unknown>): boolean {
  if (o.hideTitle !== undefined && o.hideTitle !== null) return !!o.hideTitle;
  return o.includeText === false;
}

/** 条形码元素：输出矢量 SVG，可进 PDF、跨印刷设备不失真 */
export const barcodeElement = defineElement({
  type: 'barcode',
  name: '条形码',
  group: '基础',
  defaultOptions: { barcodeType: 'code128' },
  schema: [
    // 对齐旧设计器 3 Tab：基础 / 样式 / 高级（hiprint.config.js barcode.tabs）
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'title', label: '标题', control: { type: 'text' } },
            { kind: 'field', key: 'field', label: '绑定字段', control: { type: 'field-picker' } },
            { kind: 'field', key: 'testData', label: '测试数据', control: { type: 'text', placeholder: '仅字段名称存在时有效' } },
            {
              kind: 'field', key: 'barcodeType', label: '码制',
              control: {
                type: 'select', options: [
                  { label: 'Code128', value: 'code128' },
                  { label: 'Code128A', value: 'code128a' },
                  { label: 'Code128B', value: 'code128b' },
                  { label: 'Code128C', value: 'code128c' },
                  { label: 'Code39', value: 'code39' },
                  { label: 'Code93', value: 'code93' },
                  { label: 'EAN-13', value: 'ean13' },
                  { label: 'EAN-8', value: 'ean8' },
                  { label: 'EAN-5', value: 'ean5' },
                  { label: 'EAN-2', value: 'ean2' },
                  { label: 'UPC-A', value: 'upc' },
                  { label: 'ITF', value: 'itf' },
                  { label: 'ITF-14', value: 'itf14' },
                  { label: 'MSI', value: 'msi' },
                  { label: 'Pharmacode', value: 'pharmacode' },
                  { label: 'DataMatrix', value: 'datamatrix' },
                  { label: 'PDF417', value: 'pdf417' },
                ],
              },
            },
            {
              kind: 'field', key: 'barWidth', label: '条宽',
              control: {
                type: 'select', options: [
                  { label: '1', value: 1 },
                  { label: '2', value: 2 },
                  { label: '3', value: 3 },
                  { label: '4', value: 4 },
                ],
              },
            },
            { kind: 'field', key: 'barAutoWidth', label: '自动增宽', control: { type: 'switch' } },
            {
              kind: 'field', key: 'barTextMode', label: '明文位置',
              control: {
                type: 'select', options: [
                  { label: '单独文本', value: 'text' },
                  { label: '画进条码', value: 'svg' },
                ],
              },
              when: (o) => !hiddenOf(o),
            },
            {
              kind: 'field', key: 'hideTitle', label: '标题显示',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '显示', value: 'false' },
                  { label: '隐藏', value: 'true' },
                ],
              },
            },
            {
              kind: 'field', key: 'fixed', label: '位置固定',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '否', value: 'false' },
                  { label: '是', value: 'true' },
                ],
              },
            },
          ],
        },
        {
          title: '样式',
          children: [
            { kind: 'field', key: 'fontFamily', label: '字体', control: { type: 'font' } },
            { kind: 'field', key: 'fontSize', label: '字号', control: { type: 'select', options: fontSizeOptions } },
            {
              kind: 'field', key: 'fontWeight', label: '字重',
              control: {
                type: 'select', options: [
                  { label: '常规', value: '400' },
                  { label: '中粗', value: '600' },
                  { label: '加粗', value: '700' },
                ],
              },
            },
            { kind: 'field', key: 'letterSpacing', label: '字间距', control: { type: 'select', options: letterSpacingOptions } },
            { kind: 'field', key: 'color', label: '颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '背景色', control: { type: 'color' } },
            { kind: 'field', key: 'barColor', label: '码颜色', control: { type: 'color' } },
            {
              kind: 'field', key: 'textAlign', label: '左右对齐',
              control: {
                type: 'select', options: [
                  { label: '左', value: 'left' },
                  { label: '中', value: 'center' },
                  { label: '右', value: 'right' },
                ],
              },
            },
            // 原「上下对齐」(textContentVerticalAlign) 已删：符号本体占满可用高度，
            // 明文行没有上下移动的余地，旧引擎同样不生效（bwip 自己决定明文位置）。
            { kind: 'field', key: 'lineHeight', label: '行高', control: { type: 'select', options: lineHeightOptions } },
            { kind: 'field', key: 'zIndex', label: '层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
            {
              kind: 'field', key: 'pageBreak', label: '强制分页',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '是', value: 'true' },
                ],
              },
            },
            {
              kind: 'field', key: 'axis', label: '拖动方向',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '横向', value: 'h' },
                  { label: '竖向', value: 'v' },
                ],
              },
            },
            {
              kind: 'field', key: 'formatter', label: '格式化函数',
              control: { type: 'code', lang: 'js', signature: '(value, options, data) => any' },
            },
            {
              kind: 'field', key: 'styler', label: '样式函数',
              control: { type: 'code', lang: 'js', signature: '(value, options, data) => CSSProperties' },
            },
            {
              kind: 'field', key: 'showInPage', label: '显示规则',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '始终隐藏', value: 'none' },
                  { label: '首页', value: 'first' },
                  { label: '奇数页', value: 'odd' },
                  { label: '偶数页', value: 'even' },
                  { label: '尾页', value: 'last' },
                ],
              },
            },
            {
              kind: 'field', key: 'unShowInPage', label: '隐藏规则',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '首页', value: 'first' },
                  { label: '奇数页', value: 'odd' },
                  { label: '偶数页', value: 'even' },
                  { label: '尾页', value: 'last' },
                ],
              },
            },
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const o = ctx.options;
    const view = renderCodeView({
      text: valueText(ctx),
      kind: 'barcode',
      symbology: String(o.barcodeType ?? 'code128'),
      scale: num(o.barWidth, 1),
      barcolor: o.barColor === undefined ? undefined : String(o.barColor),
      hideTitle: hiddenOf(o),
      barTextMode: o.barTextMode === undefined ? undefined : String(o.barTextMode),
      autoWidth: isAutoWidth(o.barAutoWidth),
      width: ctx.width,
      height: ctx.height,
      fontSize: num(o.fontSize, 10),
      lineHeight: num(o.lineHeight, 0),
      textAlign: String(o.textAlign ?? 'center'),
      fontWeight: o.fontWeight as string | number | undefined,
      letterSpacing: num(o.letterSpacing, 0),
      plainColor: o.color === undefined ? undefined : String(o.color),
      style: ctx.style,
    });
    return { html: view.html, ...(view.width ? { width: view.width as typeof ctx.width } : {}) };
  },
});

/** 二维码元素 */
export const qrcodeElement = defineElement({
  type: 'qrcode',
  name: '二维码',
  group: '基础',
  defaultOptions: { qrcodeType: 'qrcode' },
  schema: [
    // 对齐旧设计器 3 Tab：基础 / 样式 / 高级（hiprint.config.js barcode.tabs）
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'title', label: '标题', control: { type: 'text' } },
            { kind: 'field', key: 'field', label: '绑定字段', control: { type: 'field-picker' } },
            { kind: 'field', key: 'testData', label: '测试数据', control: { type: 'text', placeholder: '仅字段名称存在时有效' } },
            {
              kind: 'field', key: 'qrcodeType', label: '码制',
              control: {
                type: 'select', options: [
                  { label: 'QR Code', value: 'qrcode' },
                  { label: 'Micro QR', value: 'microqrcode' },
                  { label: 'DataMatrix', value: 'datamatrix' },
                  { label: 'PDF417', value: 'pdf417' },
                ],
              },
            },
            {
              kind: 'field', key: 'qrCodeLevel', label: '容错率',
              control: {
                type: 'select', options: [
                  { label: '7% L', value: 1 },
                  { label: '15% M', value: 0 },
                  { label: '25% Q', value: 3 },
                  { label: '30% H', value: 2 },
                ],
              },
            },
            {
              kind: 'field', key: 'hideTitle', label: '标题显示',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '显示', value: 'false' },
                  { label: '隐藏', value: 'true' },
                ],
              },
            },
            {
              kind: 'field', key: 'fixed', label: '位置固定',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '否', value: 'false' },
                  { label: '是', value: 'true' },
                ],
              },
            },
          ],
        },
        {
          title: '样式',
          children: [
            { kind: 'field', key: 'fontFamily', label: '字体', control: { type: 'font' } },
            { kind: 'field', key: 'fontSize', label: '字号', control: { type: 'select', options: fontSizeOptions } },
            {
              kind: 'field', key: 'fontWeight', label: '字重',
              control: {
                type: 'select', options: [
                  { label: '常规', value: '400' },
                  { label: '中粗', value: '600' },
                  { label: '加粗', value: '700' },
                ],
              },
            },
            { kind: 'field', key: 'letterSpacing', label: '字间距', control: { type: 'select', options: letterSpacingOptions } },
            { kind: 'field', key: 'color', label: '颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '背景色', control: { type: 'color' } },
            { kind: 'field', key: 'barColor', label: '码颜色', control: { type: 'color' } },
            {
              kind: 'field', key: 'textAlign', label: '左右对齐',
              control: {
                type: 'select', options: [
                  { label: '左', value: 'left' },
                  { label: '中', value: 'center' },
                  { label: '右', value: 'right' },
                ],
              },
            },
            // 原「上下对齐」(textContentVerticalAlign) 已删：符号本体占满可用高度，
            // 明文行没有上下移动的余地，旧引擎同样不生效（bwip 自己决定明文位置）。
            { kind: 'field', key: 'lineHeight', label: '行高', control: { type: 'select', options: lineHeightOptions } },
            { kind: 'field', key: 'zIndex', label: '层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
            {
              kind: 'field', key: 'pageBreak', label: '强制分页',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '是', value: 'true' },
                ],
              },
            },
            {
              kind: 'field', key: 'axis', label: '拖动方向',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '横向', value: 'h' },
                  { label: '竖向', value: 'v' },
                ],
              },
            },
            {
              kind: 'field', key: 'formatter', label: '格式化函数',
              control: { type: 'code', lang: 'js', signature: '(value, options, data) => any' },
            },
            {
              kind: 'field', key: 'styler', label: '样式函数',
              control: { type: 'code', lang: 'js', signature: '(value, options, data) => CSSProperties' },
            },
            {
              kind: 'field', key: 'showInPage', label: '显示规则',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '始终隐藏', value: 'none' },
                  { label: '首页', value: 'first' },
                  { label: '奇数页', value: 'odd' },
                  { label: '偶数页', value: 'even' },
                  { label: '尾页', value: 'last' },
                ],
              },
            },
            {
              kind: 'field', key: 'unShowInPage', label: '隐藏规则',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '首页', value: 'first' },
                  { label: '奇数页', value: 'odd' },
                  { label: '偶数页', value: 'even' },
                  { label: '尾页', value: 'last' },
                ],
              },
            },
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const o = ctx.options;
    const view = renderCodeView({
      text: valueText(ctx),
      kind: 'qrcode',
      symbology: String(o.qrcodeType ?? 'qrcode'),
      barcolor: o.barColor === undefined ? undefined : String(o.barColor),
      level: o.qrCodeLevel,
      hideTitle: hiddenOf(o),
      /**
       * 明文行「标题:码值」。
       *
       * 旧引擎写的是 `titleText = title ? title + (text ? ':' : '') : ''`，
       * **半角冒号**，而且标题同样走 `options.title || printElementType.title`
       * （模板里通常只有后者，于是纸面上出现「二维码:SF77…」）。
       * 用全角「：」的话字符集合就和旧引擎对不上。
       */
      label: elementTitle(ctx) && !hiddenOf(o) ? `${elementTitle(ctx)}:` : '',
      width: ctx.width,
      height: ctx.height,
      fontSize: num(o.fontSize, 10),
      lineHeight: num(o.lineHeight, 0),
      textAlign: String(o.textAlign ?? 'center'),
      fontWeight: o.fontWeight as string | number | undefined,
      letterSpacing: num(o.letterSpacing, 0),
      plainColor: o.color === undefined ? undefined : String(o.color),
      style: ctx.style,
    });
    return { html: view.html };
  },
});
