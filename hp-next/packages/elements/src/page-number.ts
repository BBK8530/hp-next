import { defineElement, escapeHtml, type RenderContext } from '@hp/core';
import { fontSizeOptions } from './legacy-controls.js';

/**
 * 页码元素：repeat='each'，由引擎在算出总页数后逐页渲染。
 * 参照实现靠 `hinnn._paperList` 全局状态推进页码，多实例会互相串号；
 * 这里页码是引擎回填进 ctx 的，实例之间天然隔离。
 */
export const pageNumberElement = defineElement({
  type: 'pageNumber',
  name: '页码',
  group: '基础',
  repeat: 'each',
  defaultOptions: {
    format: '第 {{pageNumber}} 页 / 共 {{totalPages}} 页',
    fontSize: 8,
    textAlign: 'right',
    color: '#000000',
  },
  schema: [
    // 与其它元素统一的 Tab 呈现（自定义元素，无参照版对照）
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            {
              kind: 'field',
              key: 'format',
              label: '格式',
              control: { type: 'text', placeholder: '第 {{pageNumber}} 页 / 共 {{totalPages}} 页' },
            },
          ],
        },
        {
          title: '样式',
          children: [
            { kind: 'field', key: 'fontSize', label: '字号', control: { type: 'select', options: fontSizeOptions } },
            { kind: 'field', key: 'color', label: '颜色', control: { type: 'color' } },
            {
              kind: 'field', key: 'textAlign', label: '对齐',
              control: {
                type: 'select', options: [
                  { label: '左', value: 'left' },
                  { label: '中', value: 'center' },
                  { label: '右', value: 'right' },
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
    const fmt = String(o.format ?? '第 {{pageNumber}} 页 / 共 {{totalPages}} 页');
    const text = fmt
      .replace(/\{\{\s*pageNumber\s*\}\}/g, String(ctx.pageNumber ?? 1))
      .replace(/\{\{\s*totalPages\s*\}\}/g, String(ctx.totalPages ?? 1));
    const n = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Number(v) : d);
    return {
      html: `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:${
        o.textAlign === 'center' ? 'center' : o.textAlign === 'right' ? 'flex-end' : 'flex-start'
      };font-size:${n(o.fontSize, 8)}pt;color:${String(o.color ?? '#000')};${ctx.style}">${escapeHtml(text)}</div>`,
    };
  },
});
