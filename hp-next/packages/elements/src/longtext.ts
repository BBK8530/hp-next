import { defineElement, escapeHtml, lineHeightOf, wrapLines, paginateLines, pt, type RenderContext, type TextStyle } from '@hp/core';

const num = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

function styleOf(ctx: RenderContext): TextStyle & {
  lineHeight: number;
  color: string;
  align: string;
  /** 渲染用的字体：元素没设时写 inherit，交给面板字体 */
  cssFont: string;
  /** 测量用的字体：Canvas 不接受 inherit，必须有具体字体名 */
  measureFont: string;
} {
  const o = ctx.options;
  const fontSize = num(o.fontSize, 9);
  return {
    fontSize,
    // 渲染与测量分开：写 inherit 才能继承面板字体，但量宽必须拿到具体字体
    cssFont: typeof o.fontFamily === 'string' && o.fontFamily.trim() ? o.fontFamily.trim() : 'inherit',
    measureFont: ctx.fontFamily ?? 'sans-serif',
    fontFamily: String(o.fontFamily ?? 'inherit'),
    fontWeight: o.fontWeight as string | number | undefined,
    letterSpacing: num(o.letterSpacing, 0),
    lineHeight: lineHeightOf({ fontSize, lineHeight: num(o.lineHeight, 0) || undefined }),
    color: String(o.color ?? '#000000'),
    align: String(o.textAlign ?? 'left'),
  };
}

function linesHtml(lines: string[], st: ReturnType<typeof styleOf>, indent = 0): string {
  // 没有缩进时不要多写一个分号：多余字符会让基于样式串的断言/工具失效
  const base = `height:${st.lineHeight}pt;line-height:${st.lineHeight}pt`;
  // 折行是按「含字间距」的宽度算的（measure.ts 已经把 letterSpacing 计入），
  // 输出也必须写出来，否则算得宽、排得窄，右侧会空出一块。
  const ls = st.letterSpacing && st.letterSpacing > 0 ? `;letter-spacing:${st.letterSpacing}pt` : '';
  const style = indent > 0 ? `${base};padding-left:${indent}pt${ls}` : `${base}${ls}`;
  return lines.map((l) => `<div style="${style}">${escapeHtml(l) || '&nbsp;'}</div>`).join('');
}

/**
 * 取文本。旧引擎默认会移除每段左侧空白（`0 != leftSpaceRemoved` 就 strip），
 * 只有显式 `false` / `'false'` / `0` 才保留。
 */
function textOf(ctx: RenderContext): string {
  const raw = ctx.value == null ? '' : String(ctx.value);
  const keep = ctx.options.leftSpaceRemoved === false || ctx.options.leftSpaceRemoved === 'false' || ctx.options.leftSpaceRemoved === 0;
  if (keep) return raw;
  return raw
    .split(/\r|\n/)
    .map((l) => l.replace(/^\s+/, ''))
    .join('\n');
}

/** 每行缩进（pt） */
function indentOf(ctx: RenderContext): number {
  return Math.max(0, num(ctx.options.longTextIndent, 0));
}

function shell(
  ctx: RenderContext,
  st: ReturnType<typeof styleOf>,
  inner: string,
  minHeight = 0,
): string {
  const h = minHeight > 0 ? `min-height:${minHeight}pt;` : '';
  return `<div style="width:100%;height:100%;${h}overflow:hidden;font-size:${st.fontSize}pt;font-family:${st.cssFont};font-weight:${st.fontWeight ?? 400};color:${st.color};text-align:${st.align};${ctx.style}">${inner}</div>`;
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
    const text = textOf(ctx);
    const indent = indentOf(ctx);
    // 缩进占宽度：按「宽度 − 缩进」折行，保证不溢出
    const lines = wrapLines(text, { ...st, fontFamily: st.measureFont }, Math.max(1, (ctx.width as number) - indent), ctx.measurer);
    const maxLines = Math.max(1, Math.floor((ctx.height as number) / st.lineHeight + 1e-6));
    const shown = lines.slice(0, maxLines);
    const contentH = shown.length * st.lineHeight;
    // 旧引擎 lHeight：内容过短或为空时的最低高度
    const minH = Math.max(contentH, num(ctx.options.lHeight, 0));
    return {
      html: shell(ctx, st, linesHtml(shown, st, indent), minH),
      height: pt(minH),
      breakable: true,
    };
  },
  paginate(ctx: RenderContext, { usableHeight, continuationHeight, continuationHeightAt }) {
    const st = styleOf(ctx);
    const text = textOf(ctx);
    const indent = indentOf(ctx);
    const lines = wrapLines(text, { ...st, fontFamily: st.measureFont }, Math.max(1, (ctx.width as number) - indent), ctx.measurer);

    // 首页和续页的可用高度不同：续页从 paperHeader 开始，能多排几行。
    const perPage = (h: number) => Math.max(1, Math.floor(h / st.lineHeight + 1e-6));
    const firstPer = perPage(usableHeight as number);
    const contPer = perPage((continuationHeight as number | undefined) ?? (usableHeight as number));

    if (!lines.length) return [{ html: shell(ctx, st, linesHtml([], st)), height: pt(0) }];

    const pages: string[][] = [];
    let i = 0;
    while (i < lines.length) {
      // 续页容量可能逐页不同（面板配了 first/odd/evenPaperFooter）
      const cap =
        pages.length === 0
          ? firstPer
          : continuationHeightAt
            ? perPage(continuationHeightAt(pages.length - 1) as number)
            : contPer;
      pages.push(lines.slice(i, i + cap));
      i += cap;
    }
    const minH = num(ctx.options.lHeight, 0);
    return pages.map((p) => ({
      html: shell(ctx, st, linesHtml(p, st, indent), pages.length === 1 ? minH : 0),
      // lHeight 只在「单页」时有意义：多页说明内容已经超过它了
      height: pt(pages.length === 1 ? Math.max(p.length * st.lineHeight, minH) : p.length * st.lineHeight),
    }));
  },
});
