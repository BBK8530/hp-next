import { defineElement, escapeHtml, type RenderContext } from '@hp/core';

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
    const text = raw === undefined || raw === null ? '' : String(raw);
    const showTitle = !o.hideTitle && o.title;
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

    const titleHtml = showTitle ? `<span class="hp-text-title">${escapeHtml(o.title)}：</span>` : '';
    return {
      html: `<div class="hp-text" style="width:100%;height:100%;overflow:hidden;${style}"><span>${titleHtml}${escapeHtml(text)}</span></div>`,
    };
  },
});
