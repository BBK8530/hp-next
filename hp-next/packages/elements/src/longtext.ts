import { defineElement, elementTitle, escapeHtml, wrapLines, paginateLines, pt, LINE_RATIO, type RenderContext, type TextStyle } from '@hp/core';
import { fontSizeOptions, letterSpacingOptions, lineHeightOptions } from './legacy-controls.js';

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
   * 默认 9pt —— print-lock.css 在 print 媒体下给 `...-longText` 的字号。
   *
   * 旧引擎的长文本本身不写 font-size，于是字号跟着媒体走：screen 下继承 body 的
   * 16px（=12pt），print 下被 `.hiprint-printElement-longText { font-size: 9pt }` 覆盖。
   * 屏幕上看到的是 12pt、纸上打到的是 9pt —— 那是旧引擎两套口径不一致的 bug。
   * 我们的渲染写死 inline 字号，两边只会有一套：所以按**纸面**取 9pt。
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
     * 行高：显式声明优先，否则按 print-lock.css 的 9.75pt / 9pt 比例。
     *
     * **不再量自然行高**：`normal` 对 9pt 量出 12.8pt，而旧引擎 print 下是显式的
     * 9.75pt —— 每行差 3pt，折行越多偏差越大，页数直接对不上。
     */
    lineHeight: declaredLine > 0 ? declaredLine : fontSize * LINE_RATIO,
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
 *
 * 有字段和没字段是两条完全不同的路（旧引擎 `getText(title, value)`）：
 *
 * ```js
 * getField()
 *   ? (getHideTitle() ? "" : (title ? title + "：" : "")) + 值
 *   : 标题                     // 没有字段时，title 就是内容，hideTitle 不起作用
 * ```
 *
 * 前缀这一步以前整个漏了：模拟的 6 个业务样本**全部**在纸面上被打出
 * 「长文本：」，我们一个字都没有 —— 因为模板里长文本几乎都不写 `options.title`，
 * 标题只存在于 `printElementType.title`（设计器拖进去就是「长文本」），
 * 而旧引擎 `getTitle() = options.title || printElementType.title`。
 * 官方样本 template1 的快照里就是 `长文：浙江在线3月29日讯…`。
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
  /**
   * 字号 9pt / 行高 9.75pt：print-lock.css 在 print 媒体下给 `...-longText` 的值。
   *
   * screen 下旧引擎继承 body 的 16px（=12pt），那是没套上样式的草稿；纸上打出来
   * 是 9pt。默认值按纸面定，行高按 9.75/9 的比例跟着字号走。
   */
  defaultOptions: { fontSize: 9, textAlign: 'left', color: '#000000' },
  schema: [
    // 对齐旧设计器 3 Tab：基础 / 样式 / 高级（hiprint.config.js longText.tabs）
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'title', label: '文字内容', control: { type: 'textarea', placeholder: '未绑定字段时，这里就是显示的文字；绑定字段后作为前缀' } },
            { kind: 'field', key: 'field', label: '绑定字段', control: { type: 'field-picker' } },
            { kind: 'field', key: 'testData', label: '测试数据', control: { type: 'text', placeholder: '仅字段名称存在时有效' } },
            {
              kind: 'field', key: 'hideTitle', label: '标题显示',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '显示', value: 'false' },
                  { label: '隐藏', value: 'true' },
                ],
              },
            },
            {
              kind: 'field', key: 'fixed', label: '位置固定',
              control: {
                type: 'select', options: [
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
            { kind: 'field', key: 'fontSize', label: '字号', control: { type: 'select', options: fontSizeOptions } },
            {
              kind: 'field', key: 'fontWeight', label: '字重',
              control: {
                type: 'select', options: [
                  { label: '常规', value: '400' },
                  { label: '中粗', value: '600' },
                  { label: '加粗', value: '700' },
                ],
              },
            },
            { kind: 'field', key: 'letterSpacing', label: '字间距', control: { type: 'select', options: letterSpacingOptions } },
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
            { kind: 'field', key: 'lineHeight', label: '行高', control: { type: 'select', options: lineHeightOptions } },
            { kind: 'field', key: 'color', label: '颜色', control: { type: 'color' } },
            {
              kind: 'field', key: 'longTextIndent', label: '首行缩进',
              control: {
                type: 'select', options: [
                  { label: '默认(不缩进)', value: '' },
                  { label: '缩进两字符', value: '2' },
                ],
              },
            },
            {
              kind: 'field', key: 'leftSpaceRemoved', label: '去左侧空白',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '是', value: 'true' },
                  { label: '否', value: 'false' },
                ],
              },
            },
            { kind: 'field', key: 'lHeight', label: '最低高度', control: { type: 'number', suffix: 'pt', min: 0, max: 2000, step: 1 } },
            { kind: 'field', key: 'zIndex', label: '层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
            {
              kind: 'field', key: 'pageBreak', label: '强制分页',
              control: {
                type: 'select', options: [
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
