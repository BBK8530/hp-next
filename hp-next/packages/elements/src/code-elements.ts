import { defineElement, escapeHtml, type RenderContext } from '@hp/core';
import { codeSvg } from './codes.js';

const num = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

const valueText = (ctx: RenderContext) => {
  // 无 field 时回落到 testData / title，与旧引擎的取值顺序一致
  const raw = ctx.value ?? ctx.options.testData ?? ctx.options.title;
  return raw === undefined || raw === null ? '' : String(raw);
};

function codeHtml(ctx: RenderContext, symbology: string): string {
  const text = valueText(ctx);
  const svg = codeSvg(text, {
    symbology,
    scale: num(ctx.options.scale, 2),
    includeText: !!ctx.options.includeText,
  });
  if (svg) return `<div style="width:100%;height:100%;${ctx.style}">${svg}</div>`;
  return `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:7pt;color:#c0392b;border:0.5pt dashed #c0392b;${ctx.style}">码生成失败：${escapeHtml(text)}</div>`;
}

/** 条形码元素：输出矢量 SVG，可进 PDF、跨印刷设备不失真 */
export const barcodeElement = defineElement({
  type: 'barcode',
  name: '条形码',
  group: '基础',
  defaultOptions: { barcodeType: 'code128', scale: 2, includeText: false },
  schema: [
    { kind: 'field', key: 'field', label: '绑定字段', control: { type: 'field-picker' } },
    {
      kind: 'field',
      key: 'barcodeType',
      label: '码制',
      control: {
        type: 'select',
        options: [
          { label: 'Code128', value: 'code128' },
          { label: 'Code39', value: 'code39' },
          { label: 'EAN-13', value: 'ean13' },
          { label: 'UPC-A', value: 'upca' },
          { label: 'ITF-14', value: 'itf14' },
          { label: 'DataMatrix', value: 'datamatrix' },
          { label: 'PDF417', value: 'pdf417' },
        ],
      },
    },
    { kind: 'field', key: 'includeText', label: '显示明文', control: { type: 'switch' } },
  ],
  render(ctx: RenderContext) {
    return { html: codeHtml(ctx, String(ctx.options.barcodeType ?? 'code128')) };
  },
});

/** 二维码元素 */
export const qrcodeElement = defineElement({
  type: 'qrcode',
  name: '二维码',
  group: '基础',
  defaultOptions: { qrcodeType: 'qrcode', scale: 2 },
  schema: [
    { kind: 'field', key: 'field', label: '绑定字段', control: { type: 'field-picker' } },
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
        ],
      },
    },
  ],
  render(ctx: RenderContext) {
    return { html: codeHtml(ctx, String(ctx.options.qrcodeType ?? 'qrcode')) };
  },
});
