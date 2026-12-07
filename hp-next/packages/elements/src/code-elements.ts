import { defineElement, type RenderContext } from '@hp/core';
import { isAutoWidth, renderCodeView } from './code-view.js';

const num = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

const valueText = (ctx: RenderContext) => {
  // 无 field 时回落到 testData / title，与旧引擎的取值顺序一致
  const raw = ctx.value ?? ctx.options.testData ?? ctx.options.title;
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
    {
      kind: 'group',
      title: '内容',
      children: [
        { kind: 'field', key: 'field', label: '绑定字段', control: { type: 'field-picker' } },
        { kind: 'field', key: 'testData', label: '预览值', control: { type: 'text' } },
        {
          kind: 'field',
          key: 'barcodeType',
          label: '码制',
          control: {
            type: 'select',
            options: [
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
        { kind: 'field', key: 'hideTitle', label: '隐藏明文', control: { type: 'switch' } },
        {
          kind: 'field',
          key: 'barTextMode',
          label: '明文位置',
          control: {
            type: 'select',
            options: [
              { label: '单独文本', value: 'text' },
              { label: '画进条码', value: 'svg' },
            ],
          },
          when: (o) => !hiddenOf(o),
        },
      ],
    },
    {
      kind: 'group',
      title: '条码',
      children: [
        {
          kind: 'field',
          key: 'barWidth',
          label: '条宽',
          control: {
            type: 'select',
            options: [
              { label: '1', value: 1 },
              { label: '2', value: 2 },
              { label: '3', value: 3 },
              { label: '4', value: 4 },
            ],
          },
        },
        { kind: 'field', key: 'barColor', label: '条码颜色', control: { type: 'color' } },
        { kind: 'field', key: 'barAutoWidth', label: '自动增宽', control: { type: 'switch' } },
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
    {
      kind: 'group',
      title: '内容',
      children: [
        { kind: 'field', key: 'field', label: '绑定字段', control: { type: 'field-picker' } },
        { kind: 'field', key: 'testData', label: '预览值', control: { type: 'text' } },
        {
          kind: 'field',
          key: 'qrcodeType',
          label: '码制',
          control: {
            type: 'select',
            options: [
              { label: 'QR Code', value: 'qrcode' },
              { label: 'Micro QR', value: 'microqrcode' },
              { label: 'DataMatrix', value: 'datamatrix' },
              { label: 'PDF417', value: 'pdf417' },
            ],
          },
        },
        { kind: 'field', key: 'hideTitle', label: '隐藏码值', control: { type: 'switch' } },
      ],
    },
    {
      kind: 'group',
      title: '二维码',
      children: [
        {
          kind: 'field',
          key: 'qrCodeLevel',
          label: '容错率',
          control: {
            type: 'select',
            options: [
              { label: '7% L', value: 1 },
              { label: '15% M', value: 0 },
              { label: '25% Q', value: 3 },
              { label: '30% H', value: 2 },
            ],
          },
        },
        { kind: 'field', key: 'barColor', label: '码颜色', control: { type: 'color' } },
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
      label: o.title && !hiddenOf(o) ? `${String(o.title)}：` : '',
      width: ctx.width,
      height: ctx.height,
      fontSize: num(o.fontSize, 10),
      lineHeight: num(o.lineHeight, 0),
      textAlign: String(o.textAlign ?? 'center'),
      style: ctx.style,
    });
    return { html: view.html };
  },
});
