import { defineElement, elementTitle, type RenderContext } from '@hp/core';
import { isAutoWidth, renderCodeView } from './code-view.js';
import {
  barTextModeOptions,
  barWidthOptions,
  fontSizeOptions,
  fontWeightOptions,
  letterSpacingOptions,
  lineHeightOptions,
  qrCodeLevelOptions,
  textAlignOptions,
} from './legacy-controls.js';

const num = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

const valueText = (ctx: RenderContext) => {
  /**
   * 码值的优先级用 `||` 而不是 `??`。
   *
   * 取值为 `text: text || options.testData || options.title` —— 空串会**穿过去**
   * 取下一个。用 `??` 时空串是"有值"，title 永远不生效：面板里改「标题」看不出
   * 任何变化（矩阵测出来的正是这一条）。
   */
  const raw = ctx.value || ctx.options.testData || ctx.options.title;
  return raw === undefined || raw === null ? '' : String(raw);
};

/**
 * 明文是否显示。
 *
 * 判据是 `!hideTitle` —— 默认显示明文，只有显式 `hideTitle: true` 才隐藏。
 * `includeText` 是等价别名：显式 false 同样隐藏。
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
    // 3 Tab：基础 / 样式 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'title', label: '标题', control: { type: 'text' }, row: true },
            { kind: 'field', key: 'field', label: '字段名', control: { type: 'field-picker' } },
            { kind: 'field', key: 'testData', label: '测试数据', control: { type: 'text', placeholder: '仅字段名称存在时有效' }, row: true },
            {
              kind: 'field', key: 'barcodeType', label: '条码类型',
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
            { kind: 'field', key: 'barWidth', label: '条码宽度', control: { type: 'select', options: barWidthOptions } },
            {
              kind: 'field', key: 'barAutoWidth', label: '条码自动增宽',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '自动', value: 'true' },
                  { label: '不自动', value: 'false' },
                ],
              },
            },
            { kind: 'field', key: 'barTextMode', label: '条码文本模式', control: { type: 'select', options: barTextModeOptions }, when: (o) => !hiddenOf(o) },
            {
              kind: 'field', key: 'hideTitle', label: '标题显示隐藏',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '显示', value: 'false' },
                  { label: '隐藏', value: 'true' },
                ],
              },
            },
            {
              kind: 'field', key: 'fixed', label: '位置固定',
              control: {
                type: 'select', valueType: 'boolean', options: [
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
            { kind: 'field', key: 'fontSize', label: '字体大小', control: { type: 'select', options: fontSizeOptions } },
            { kind: 'field', key: 'fontWeight', label: '字体粗细', control: { type: 'select', options: fontWeightOptions } },
            { kind: 'field', key: 'letterSpacing', label: '字间距', control: { type: 'select', options: letterSpacingOptions } },
            { kind: 'field', key: 'color', label: '字体颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '背景颜色', control: { type: 'color' } },
            { kind: 'field', key: 'barColor', label: '条码颜色', control: { type: 'color' } },
            { kind: 'field', key: 'textAlign', label: '左右对齐', control: { type: 'select', options: textAlignOptions } },
            // 上下对齐作用于码图与明文整体在元素框内的位置，由 renderCodeView 统一渲染
            { kind: 'field', key: 'lineHeight', label: '字体行高', control: { type: 'select', options: lineHeightOptions } },
            { kind: 'field', key: 'zIndex', label: '元素层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
            {
              kind: 'field', key: 'pageBreak', label: '强制分页',
              control: {
                type: 'select', valueType: 'boolean', options: [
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
      textVerticalAlign: o.textContentVerticalAlign === undefined ? undefined : String(o.textContentVerticalAlign),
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
    // 3 Tab：基础 / 样式 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'title', label: '标题', control: { type: 'text' }, row: true },
            { kind: 'field', key: 'field', label: '字段名', control: { type: 'field-picker' } },
            { kind: 'field', key: 'testData', label: '测试数据', control: { type: 'text', placeholder: '仅字段名称存在时有效' }, row: true },
            {
              kind: 'field', key: 'qrcodeType', label: '二维码类型',
              control: {
                type: 'select', options: [
                  { label: 'QR Code', value: 'qrcode' },
                  { label: 'Micro QR', value: 'microqrcode' },
                  { label: 'DataMatrix', value: 'datamatrix' },
                  { label: 'PDF417', value: 'pdf417' },
                ],
              },
            },
            { kind: 'field', key: 'qrCodeLevel', label: '二维码容错率', control: { type: 'select', options: qrCodeLevelOptions } },
            {
              kind: 'field', key: 'hideTitle', label: '标题显示隐藏',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '显示', value: 'false' },
                  { label: '隐藏', value: 'true' },
                ],
              },
            },
            {
              kind: 'field', key: 'fixed', label: '位置固定',
              control: {
                type: 'select', valueType: 'boolean', options: [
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
            { kind: 'field', key: 'fontSize', label: '字体大小', control: { type: 'select', options: fontSizeOptions } },
            { kind: 'field', key: 'fontWeight', label: '字体粗细', control: { type: 'select', options: fontWeightOptions } },
            { kind: 'field', key: 'letterSpacing', label: '字间距', control: { type: 'select', options: letterSpacingOptions } },
            { kind: 'field', key: 'color', label: '字体颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '背景颜色', control: { type: 'color' } },
            { kind: 'field', key: 'barColor', label: '条码颜色', control: { type: 'color' } },
            { kind: 'field', key: 'textAlign', label: '左右对齐', control: { type: 'select', options: textAlignOptions } },
            // 上下对齐作用于码图与明文整体在元素框内的位置，由 renderCodeView 统一渲染
            { kind: 'field', key: 'lineHeight', label: '字体行高', control: { type: 'select', options: lineHeightOptions } },
            { kind: 'field', key: 'zIndex', label: '元素层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
            {
              kind: 'field', key: 'pageBreak', label: '强制分页',
              control: {
                type: 'select', valueType: 'boolean', options: [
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
       * 标题拼接为 `titleText = title ? title + (text ? ':' : '') : ''`，用半角冒号。
       * 标题同样走 `options.title || printElementType.title`，模板里通常只有后者。
       * 码图约定使用半角冒号。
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
      textVerticalAlign: o.textContentVerticalAlign === undefined ? undefined : String(o.textContentVerticalAlign),
      style: ctx.style,
    });
    return { html: view.html };
  },
});
