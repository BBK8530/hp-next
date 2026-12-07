import { defineElement, escapeHtml, lineHeightOf, wrapLines, paginateLines, pt, type RenderContext, type TextStyle } from '@hp/core';

const num = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

function styleOf(ctx: RenderContext): TextStyle & { lineHeight: number; color: string; align: string } {
  const o = ctx.options;
  const fontSize = num(o.fontSize, 9);
  return {
    fontSize,
    fontFamily: String(o.fontFamily ?? 'SimSun, serif'),
    fontWeight: o.fontWeight as string | number | undefined,
    letterSpacing: num(o.letterSpacing, 0),
    lineHeight: lineHeightOf({ fontSize, lineHeight: num(o.lineHeight, 0) || undefined }),
    color: String(o.color ?? '#000000'),
    align: String(o.textAlign ?? 'left'),
  };
}

function linesHtml(lines: string[], st: ReturnType<typeof styleOf>): string {
  return lines
    .map((l) => `<div style="height:${st.lineHeight}pt;line-height:${st.lineHeight}pt">${escapeHtml(l) || '&nbsp;'}</div>`)
    .join('');
}

function shell(ctx: RenderContext, st: ReturnType<typeof styleOf>, inner: string): string {
  return `<div style="width:100%;height:100%;overflow:hidden;font-size:${st.fontSize}pt;font-family:${st.fontFamily};font-weight:${st.fontWeight ?? 400};color:${st.color};text-align:${st.align};${ctx.style}">${inner}</div>`;
}

/**
 * 长文本：先折行、再按页切分。
 * 折行交给 measurer（浏览器用 canvas，Node 用估算），所以分页逻辑在两端一致。
 */
export const longTextElement = defineElement({
  type: 'longText',
  name: '长文本',
  group: '基础',
  defaultOptions: { fontSize: 9, lineHeight: 13, textAlign: 'left', color: '#000000' },
  schema: [
    { kind: 'field', key: 'field', label: '绑定字段', control: { type: 'field-picker' } },
    { kind: 'field', key: 'fontSize', label: '字号', control: { type: 'number', suffix: 'pt', min: 1, max: 72, step: 0.5 } },
    { kind: 'field', key: 'lineHeight', label: '行高', control: { type: 'number', suffix: 'pt', min: 1, max: 100, step: 0.5 } },
    { kind: 'field', key: 'textAlign', label: '对齐', control: { type: 'select', options: [
      { label: '左', value: 'left' }, { label: '中', value: 'center' }, { label: '右', value: 'right' },
    ] } },
  ],
  render(ctx: RenderContext) {
    const st = styleOf(ctx);
    const text = ctx.value == null ? '' : String(ctx.value);
    const lines = wrapLines(text, st, ctx.width as number, ctx.measurer);
    const maxLines = Math.max(1, Math.floor((ctx.height as number) / st.lineHeight + 1e-6));
    return { html: shell(ctx, st, linesHtml(lines.slice(0, maxLines), st)), breakable: true };
  },
  paginate(ctx: RenderContext, { usableHeight, continuationHeight }) {
    const st = styleOf(ctx);
    const text = ctx.value == null ? '' : String(ctx.value);
    const lines = wrapLines(text, st, ctx.width as number, ctx.measurer);

    // 首页和续页的可用高度不同：续页从 paperHeader 开始，能多排几行。
    const perPage = (h: number) => Math.max(1, Math.floor(h / st.lineHeight + 1e-6));
    const firstPer = perPage(usableHeight as number);
    const contPer = perPage((continuationHeight as number | undefined) ?? (usableHeight as number));

    if (!lines.length) return [{ html: shell(ctx, st, linesHtml([], st)), height: pt(0) }];

    const pages: string[][] = [];
    let i = 0;
    while (i < lines.length) {
      const cap = pages.length === 0 ? firstPer : contPer;
      pages.push(lines.slice(i, i + cap));
      i += cap;
    }
    return pages.map((p) => ({
      html: shell(ctx, st, linesHtml(p, st)),
      height: pt(p.length * st.lineHeight),
    }));
  },
});
