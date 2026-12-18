import { defineElement, elementTitle, escapeHtml, wrapLines, paginateLines, pt, LINE_RATIO, type RenderContext, type TextStyle } from '@hp/core';
import { fontSizeOptions, fontWeightOptions, letterSpacingOptions, lineHeightOptions, longTextIndentOptions, textAlignOptions } from './legacy-controls.js';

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
  /**
   * 默认 9pt：长文本字号的默认值，渲染写死 inline 字号。
   */
  const fontSize = num(o.fontSize, 9);
  const declaredLine = num(o.lineHeight, 0);
  return {
    fontSize,
    // 渲染与测量分开：写 inherit 才能继承面板字体，但量宽必须拿到具体字体
    cssFont: typeof o.fontFamily === 'string' && o.fontFamily.trim() ? o.fontFamily.trim() : 'inherit',
    measureFont: ctx.fontFamily ?? 'sans-serif',
    fontFamily: String(o.fontFamily ?? 'inherit'),
    fontWeight: o.fontWeight as string | number | undefined,
    letterSpacing: num(o.letterSpacing, 0),
    /**
     * 行高：显式声明优先，否则按 9.75pt / 9pt 比例计算。
     */
    lineHeight: declaredLine > 0 ? declaredLine : fontSize * LINE_RATIO,
    color: String(o.color ?? '#000000'),
    align: String(o.textAlign ?? 'left'),
  };
}

/** 排版后的一行：text 是该行内容，indent 表示它是某个段落的第一行（缩进只加在这里） */
interface LongTextLine {
  text: string;
  indent: boolean;
}

/**
 * 按参照的 text-indent 语义折行：每个段落第一行缩进（第一行可用宽度扣掉缩进），
 * 段落内折出的续行不缩进、按完整宽度排版。
 */
function wrapLongLines(
  text: string,
  st: ReturnType<typeof styleOf>,
  width: number,
  indent: number,
  measurer: RenderContext['measurer'],
): LongTextLine[] {
  const out: LongTextLine[] = [];
  for (const paragraph of String(text).split(/\r?\n/)) {
    if (paragraph === '') {
      out.push({ text: '', indent: false });
      continue;
    }
    const wrapped = wrapLines(paragraph, { ...st, fontFamily: st.measureFont }, width, measurer, indent);
    wrapped.forEach((t, i) => out.push({ text: t, indent: indent > 0 && i === 0 }));
  }
  return out;
}

function linesHtml(lines: LongTextLine[], st: ReturnType<typeof styleOf>, indent = 0): string {
  // 没有缩进时不要多写一个分号：多余字符会让基于样式串的断言/工具失效。
  // white-space:nowrap：折行已经由 wrapLines 算好，每行必须原样排在一行里。
  // 浏览器不允许再二次折行——测量与 DOM 字宽哪怕差零点几 pt，折行都会撑出
  // 固定的行高、压到下一行上，表现为文字重叠。
  const base = `height:${st.lineHeight}pt;line-height:${st.lineHeight}pt;white-space:nowrap`;
  // 折行是按「含字间距」的宽度算的（measure.ts 已经把 letterSpacing 计入），
  // 输出也必须写出来，否则算得宽、排得窄，右侧会空出一块。
  const ls = st.letterSpacing && st.letterSpacing > 0 ? `;letter-spacing:${st.letterSpacing}pt` : '';
  return lines
    .map((l) => {
      const pad = indent > 0 && l.indent ? `;padding-left:${indent}pt` : '';
      return `<div style="${base}${pad}${ls}">${escapeHtml(l.text) || '&nbsp;'}</div>`;
    })
    .join('');
}

/**
 * 取文本。默认会移除每段左侧空白，只有显式 `false` / `'false'` / `0` 才保留。
 *
 * 绑了字段时输出「标题：值」，hideTitle 可关掉标题；没绑字段时标题本身就是内容，
 * hideTitle 不起作用。
 *
 * 标题取 `options.title || printElementType.title`；模板里通常只有后者，
 * 因此绑定字段的元素会带「长文本：」这类前缀。
 */
function textOf(ctx: RenderContext): string {
  const o = ctx.options;
  const title = elementTitle(ctx);
  const bound = typeof o.field === 'string' && o.field.trim() !== '';
  const body = ctx.value == null ? '' : String(ctx.value);
  const raw = bound ? (o.hideTitle ? '' : title ? `${title}：` : '') + body : title;
  const keep = o.leftSpaceRemoved === false || o.leftSpaceRemoved === 'false' || o.leftSpaceRemoved === 0;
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
  // 上下对齐：与文本元素同口径（默认/空 顶部对齐，middle 居中，bottom 底部）。
  // 盒高大于内容高度（如设了「最低高度」）时才看得出效果；用纵向 flex 排版，
  // 默认不加，保持与之前完全一致的输出。
  const vAlign = String(ctx.options.textContentVerticalAlign ?? '');
  const vertical = vAlign === 'middle'
    ? 'display:flex;flex-direction:column;justify-content:center;'
    : vAlign === 'bottom'
      ? 'display:flex;flex-direction:column;justify-content:flex-end;'
      : '';
  return `<div style="width:100%;height:100%;${h}overflow:hidden;${vertical}font-size:${st.fontSize}pt;font-family:${st.cssFont};font-weight:${st.fontWeight ?? 400};color:${st.color};text-align:${st.align};${ctx.style}">${inner}</div>`;
}

/**
 * 长文本：先折行、再按页切分。
 * 折行交给 measurer（浏览器用 canvas，Node 用估算），所以分页逻辑在两端一致。
 */
export const longTextElement = defineElement({
  type: 'longText',
  name: '长文本',
  group: '基础',
  /**
   * 字号 9pt / 行高 9.75pt：长文本的默认值。
   * 行高按 9.75/9 的比例跟着字号走。
   */
  defaultOptions: { fontSize: 9, textAlign: 'left', color: '#000000' },
  schema: [
    // 3 Tab：基础 / 样式 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'title', label: '标题', control: { type: 'textarea', placeholder: '未绑定字段时，这里就是显示的文字；绑定字段后作为前缀' } },
            { kind: 'field', key: 'field', label: '字段名', control: { type: 'field-picker' } },
            { kind: 'field', key: 'testData', label: '测试数据', control: { type: 'text', placeholder: '仅字段名称存在时有效' }, row: true },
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
            // 与文本 / 码元素一致：字体组 → 颜色组 → 对齐组 → 长文本特有项 → 层级与旋转
            { kind: 'field', key: 'fontFamily', label: '字体', control: { type: 'font' } },
            { kind: 'field', key: 'fontSize', label: '字体大小', control: { type: 'select', options: fontSizeOptions } },
            { kind: 'field', key: 'fontWeight', label: '字体粗细', control: { type: 'select', options: fontWeightOptions } },
            { kind: 'field', key: 'letterSpacing', label: '字间距', control: { type: 'select', options: letterSpacingOptions } },
            { kind: 'field', key: 'lineHeight', label: '字体行高', control: { type: 'select', options: lineHeightOptions } },
            { kind: 'field', key: 'longTextIndent', label: '每行缩进', control: { type: 'select', options: longTextIndentOptions } },
            { kind: 'field', key: 'color', label: '字体颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '背景颜色', control: { type: 'color' } },
            { kind: 'field', key: 'textAlign', label: '左右对齐', control: { type: 'select', options: textAlignOptions } },
            {
              kind: 'field', key: 'textContentVerticalAlign', label: '上下对齐',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '垂直居中', value: 'middle' },
                  { label: '底部', value: 'bottom' },
                ],
              },
            },
            {
              kind: 'field', key: 'leftSpaceRemoved', label: '移除段落左侧空白',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '移除', value: 'true' },
                  { label: '不移除', value: 'false' },
                ],
              },
            },
            { kind: 'field', key: 'lHeight', label: '最低高度', control: { type: 'number', suffix: 'pt', min: 0, max: 2000, step: 1 } },
            { kind: 'field', key: 'zIndex', label: '元素层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
            // 显式声明旋转，避免 compat 注入顺序变化影响面板排列
            { kind: 'field', key: 'rotate', label: '旋转', control: { type: 'number', suffix: 'deg', step: 1 } },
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
            {
              kind: 'field', key: 'formatter', label: '格式化函数',
              control: { type: 'code', lang: 'js', signature: '(value, options, data) => any' },
            },
            {
              kind: 'field', key: 'styler', label: '样式函数',
              control: { type: 'code', lang: 'js', signature: '(value, options, data) => CSSProperties' },
            },
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const st = styleOf(ctx);
    const text = textOf(ctx);
    const indent = indentOf(ctx);
    // 按完整宽度折行，缩进只作用于每个段落的第一行（见 wrapLongLines）
    const lines = wrapLongLines(text, st, Math.max(1, ctx.width as number), indent, ctx.measurer);
    const maxLines = Math.max(1, Math.floor((ctx.height as number) / st.lineHeight + 1e-6));
    const shown = lines.slice(0, maxLines);
    const contentH = shown.length * st.lineHeight;
    // lHeight：内容过短或为空时的最低高度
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
    const lines = wrapLongLines(text, st, Math.max(1, ctx.width as number), indent, ctx.measurer);

    // 首页和续页的可用高度不同：续页从 paperHeader 开始，能多排几行。
    const perPage = (h: number) => Math.max(1, Math.floor(h / st.lineHeight + 1e-6));
    const firstPer = perPage(usableHeight as number);
    const contPer = perPage((continuationHeight as number | undefined) ?? (usableHeight as number));

    if (!lines.length) return [{ html: shell(ctx, st, linesHtml([], st)), height: pt(0) }];

    const pages: LongTextLine[][] = [];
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
