import { defineElement, escapeHtml, type RenderContext } from '@hp/core';
import { codeSvg, isMatrixCode } from './codes.js';

const n = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

/**
 * 文本元素。
 *
 * 注意 formatter 已经在 layout 的「预取」阶段求值完毕，所以 render 里的 ctx.value
 * 已经是格式化后的结果 —— render 保持纯函数，不碰代码执行。
 */
export const textElement = defineElement({
  type: 'text',
  name: '文本',
  group: '基础',
  defaultOptions: {
    fontSize: 10,
    fontWeight: '400',
    textAlign: 'left',
    lineHeight: 1.4,
    color: '#000000',
    textContentVerticalAlign: 'middle',
  },
  schema: [
    {
      kind: 'group',
      title: '内容',
      children: [
        { kind: 'field', key: 'title', label: '标题', control: { type: 'text' } },
        { kind: 'field', key: 'field', label: '绑定字段', control: { type: 'field-picker' } },
        {
          kind: 'field',
          key: 'formatter',
          label: '格式化函数',
          control: { type: 'code', lang: 'js', signature: '(value, options, data) => any' },
        },
      ],
    },
    {
      kind: 'group',
      title: '样式',
      children: [
        { kind: 'field', key: 'fontSize', label: '字号', control: { type: 'number', suffix: 'pt', min: 1, max: 200, step: 0.5 } },
        {
          kind: 'field',
          key: 'fontWeight',
          label: '字重',
          control: {
            type: 'select',
            options: [
              { label: '常规', value: '400' },
              { label: '中粗', value: '600' },
              { label: '加粗', value: '700' },
            ],
          },
        },
        {
          kind: 'field',
          key: 'textAlign',
          label: '水平对齐',
          control: {
            type: 'select',
            options: [
              { label: '左', value: 'left' },
              { label: '中', value: 'center' },
              { label: '右', value: 'right' },
            ],
          },
        },
        { kind: 'field', key: 'color', label: '颜色', control: { type: 'color' } },
        { kind: 'field', key: 'styler', label: '样式函数', control: { type: 'code', lang: 'js', signature: '(value, options, data) => CSSProperties' } },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const o = ctx.options;
    const raw = ctx.value;

    // 旧引擎允许 text 元素通过 textType 直接画条码/二维码（template1 就是这种写法）
    const textType = String(o.textType ?? 'text');
    if (textType === 'barcode' || textType === 'qrcode') {
      // 没有绑定 field 时，码值常写在 title / testData 上（template1 正是如此）
      const source = raw ?? o.testData ?? o.title;
      const text = source === undefined || source === null ? '' : String(source);
      const svg = codeSvg(text, {
        symbology: String(o.barcodeType ?? o.qrcodeType ?? (textType === 'qrcode' ? 'qrcode' : 'code128')),
        scale: n(o.scale, 2),
        includeText: !!o.includeText,
      });
      if (svg) {
        return { html: `<div style="width:100%;height:100%;${ctx.style}">${svg}</div>` };
      }
      return {
        html: `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:7pt;color:#c0392b;border:0.5pt dashed #c0392b;${ctx.style}">码生成失败：${escapeHtml(text)}</div>`,
      };
    }
    void isMatrixCode;
    const value = raw === undefined || raw === null ? '' : String(raw);
    const title = o.title === undefined || o.title === null ? '' : String(o.title);

    /**
     * 标题的两种角色（旧引擎实测）：
     *   - 有值时：标题是前缀「标题：」，`hideTitle` 可关掉它
     *     （template4「企业名称」hideTitle=true → 只输出「XXXX有限公司」）
     *   - 无值时：标题**就是内容**，`hideTitle` 不起作用
     *     （template4「订单备注」hideTitle=true 仍输出「订单备注」；
     *       之前我们把它整块隐藏了，纯标题元素会变成空白）
     */
    const hasValue = value !== '';
    const text = hasValue ? value : title;
    const showTitle = hasValue && !o.hideTitle && title;
    const vAlign = String(o.textContentVerticalAlign ?? 'middle');

    const style = [
      `font-size:${n(o.fontSize, 10)}pt`,
      `font-weight:${o.fontWeight ?? 400}`,
      `text-align:${o.textAlign ?? 'left'}`,
      `line-height:${n(o.lineHeight, 1.4)}`,
      `color:${o.color ?? '#000000'}`,
      `display:flex`,
      `align-items:${vAlign === 'middle' ? 'center' : vAlign === 'bottom' ? 'flex-end' : 'flex-start'}`,
      `justify-content:${o.textAlign === 'center' ? 'center' : o.textAlign === 'right' ? 'flex-end' : 'flex-start'}`,
      ctx.style,
    ]
      .filter(Boolean)
      .join(';');

    const titleHtml = showTitle ? `<span class="hp-text-title">${escapeHtml(title)}：</span>` : '';
    return {
      html: `<div class="hp-text" style="width:100%;height:100%;overflow:hidden;${style}"><span>${titleHtml}${escapeHtml(text)}</span></div>`,
    };
  },
});
