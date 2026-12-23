import { defineElement, elementTitle, escapeHtml, wrapLines, paginateLines, pt, type RenderContext, type TextStyle } from '@hp/core';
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
     * 行高：显式声明优先，否则固定 9.75pt。
     * 参照 print-lock.css 的 .hiprint-printElement-longText 默认写死 line-height:9.75pt，
     * 不随 font-size 缩放；未显式设 lineHeight 时改字号只改字形大小，行距保持不变。
     * 分页按浏览器实际内容高度（即该行高）切分，故行高口径同时决定渲染与分页。
     */
    lineHeight: declaredLine > 0 ? declaredLine : 9.75,
    color: String(o.color ?? '#000000'),
    align: String(o.textAlign ?? 'left'),
  };
}

/**
 * 缩进 span：参照无论有没有缩进都在每段首输出一个 long-text-indent span，
 * 有缩进时带 margin-left:Npt（证据：compare/legacy/vendor/vue-plugin-hiprint.js
 * 的 getPaperHtmlResult 把 "<br/>"+getLongTextIndent() 插进字符序列）。
 */
function indentSpan(indent: number): string {
  return indent > 0
    ? `<span class="long-text-indent" style="margin-left:${indent}pt"></span>`
    : '<span class="long-text-indent"></span>';
}

/** 排版后的一行：paraStart 表示它是一个段落的首行（用于输出 <br> + indent span） */
interface LongTextLine {
  text: string;
  paraStart: boolean;
}

/**
 * 按 measurer 折行。行文本用于分页容量计算；paraStart 标记段落首行，
 * 供输出时还原成参照的「<br> 分段 + indent span」结构。
 */
function wrapLongLines(
  text: string,
  st: ReturnType<typeof styleOf>,
  width: number,
  indent: number,
  measurer: RenderContext['measurer'],
): LongTextLine[] {
  const out: LongTextLine[] = [];
  const paras = String(text).split(/\r?\n/);
  paras.forEach((paragraph, pi) => {
    if (paragraph === '') {
      out.push({ text: '', paraStart: true });
      return;
    }
    const wrapped = wrapLines(paragraph, { ...st, fontFamily: st.measureFont }, width, measurer, indent);
    wrapped.forEach((t, i) => out.push({ text: t, paraStart: i === 0 }));
  });
  return out;
}

/**
 * 把折行后的行序列还原成参照结构：段首放 indent span，段间用 <br>。
 * 段内多个折行会被重新拼成一段连续文本，交给浏览器自然折行——这正是参照行为。
 */
function linesHtml(lines: LongTextLine[], indent: number): string {
  let html = '';
  let first = true;
  for (const line of lines) {
    if (line.paraStart) {
      if (!first) html += '<br>';
      html += indentSpan(indent);
    }
    html += escapeHtml(line.text);
    first = false;
  }
  return html;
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
): string {
  // 参照结构：内容 div 是 height:100%;width:100%，打印态不写 overflow（内容
  // 自然撑开、由浏览器折行）；设计态才 overflow:hidden —— 参照里这条来自
  // print-lock.css 的 .design 规则，本工程没有 .design class，改由内联在
  // ctx.design 时写出，保证拖动高度仍裁切可见行。
  // 上下对齐：与文本元素同口径（默认/空 顶部对齐，middle 居中，bottom 底部）。
  const vAlign = String(ctx.options.textContentVerticalAlign ?? '');
  const vertical = vAlign === 'middle'
    ? 'display:flex;flex-direction:column;justify-content:center;'
    : vAlign === 'bottom'
      ? 'display:flex;flex-direction:column;justify-content:flex-end;'
      : '';
  const overflow = ctx.design ? 'overflow:hidden;' : '';
  const ls = st.letterSpacing && st.letterSpacing > 0 ? `letter-spacing:${st.letterSpacing}pt;` : '';
  // 两端对齐：参照对 justify 同时补 text-align-last 与 text-justify，让最后一行
  // 也拉满。长文本段内是 JS 预折行后交给浏览器自然折行，缺这两条时最后一行不撑开。
  const isJustify = st.align === 'justify';
  const justifyCss = isJustify ? 'text-align-last:justify;text-justify:distribute-all-lines;' : '';
  // 断词对标参照 print-lock.css 的 .hiprint-printElement-longText-content：按字符断行。
  // 段内文本原样交给浏览器折行，必须与参照同为 break-all，否则英文/数字串断行点不同。
  return `<div style="width:100%;height:100%;${overflow}${vertical}font-size:${st.fontSize}pt;font-family:${st.cssFont};font-weight:${st.fontWeight ?? 400};color:${st.color};text-align:${st.align};${justifyCss}line-height:${st.lineHeight}pt;word-wrap:break-word;word-break:break-all;${ls}${ctx.style}">${inner}</div>`;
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
   * 行高未显式设置时固定 9.75pt，不随字号缩放。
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
    // 参照：设计态把全部内容生成到 DOM（不按 height 截断），靠浏览器自然折行，
    // 可见行数由外层盒高（options.height）+ shell 在 design 时的 overflow:hidden 裁切。
    // 所以高度把手可拖动、改高度即改变可见行数；lHeight 不参与设计态。
    const lines = wrapLongLines(text, st, Math.max(1, ctx.width as number), indent, ctx.measurer);
    const contentH = Math.max(1, lines.length) * st.lineHeight;
    return {
      html: shell(ctx, st, linesHtml(lines, indent)),
      height: pt(contentH),
      breakable: true,
    };
  },
  paginate(ctx: RenderContext, { usableHeight, continuationHeight, continuationHeightAt }) {
    const st = styleOf(ctx);
    const text = textOf(ctx);
    const indent = indentOf(ctx);
    const width = Math.max(1, ctx.width as number);
    const lines = wrapLongLines(text, st, width, indent, ctx.measurer);

    if (!lines.length) return [{ html: shell(ctx, st, ''), height: pt(0) }];

    const minH = num(ctx.options.lHeight, 0);
    // 每页容量 = 可用高度 / 行高；首页和续页不同（续页从 paperHeader 起）
    const perPage = (h: number) => Math.max(1, Math.floor(h / st.lineHeight + 1e-6));

    const pages: LongTextLine[][] = [];
    let i = 0;
    while (i < lines.length) {
      const h = pages.length === 0
        ? (usableHeight as number)
        : continuationHeightAt
          ? (continuationHeightAt(pages.length - 1) as number)
          : ((continuationHeight as number | undefined) ?? (usableHeight as number));
      const cap = perPage(h);
      pages.push(lines.slice(i, i + cap));
      i += cap;
    }

    return pages.map((seg, idx) => {
      // 输出参照结构：段首 indent span + <br> 分段，段内交给浏览器自然折行。
      // 每段的行序列可能从折行中间开始（paraStart=false），此时不补 indent span，
      // 与参照 getStringBySpecificHeight 的切分点语义一致。
      const html = linesHtml(seg, indent);
      // 浏览器里按真实 DOM 量高度：canvas 估算与浏览器折行在临界处可能差 1 行，
      // 少算一行会让占位高度偏小、后续元素（如哨兵文字）整体上移。参照同样按实际 DOM 高度定位。
      const contentH =
        ctx.measureHtml?.(html, width, st.fontSize, st.lineHeight) ??
        seg.length * st.lineHeight;
      const isLast = idx === pages.length - 1;
      return {
        html: shell(ctx, st, html),
        height: pt(contentH),
        ...(isLast && minH > 0 ? { flowHeight: pt(Math.max(contentH, minH)) } : {}),
      };
    });
  },
});
