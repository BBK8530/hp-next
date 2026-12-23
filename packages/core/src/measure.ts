/**
 * 文本测量层。
 *
 * 量测抽成独立接口，与渲染解耦，因此分页逻辑可以单测：
 *   - CanvasMeasurer：浏览器里用 canvas.measureText，准
 *   - ApproxMeasurer：Node 里按字符类别估算，确定、可在单测里断言
 * 两者都返回「pt 宽度」，上层分页只依赖接口。
 */
import type { Pt } from './units.js';

export interface TextStyle {
  /** pt */
  fontSize: number;
  fontFamily?: string;
  fontWeight?: string | number;
  letterSpacing?: number;
}

export interface TextMeasurer {
  readonly kind: string;
  /** 单行文本宽度，单位 pt */
  width(text: string, style: TextStyle): Pt;
}

/** CJK / 全角标点：按 1em 计 */
const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F\u3040-\u30FF]/;
const NARROW = /[iljI.,:;'!|()\[\]{}]/;
const DIGIT = /[0-9]/;
const UPPER = /[A-Z]/;

export class ApproxMeasurer implements TextMeasurer {
  readonly kind = 'approx';

  width(text: string, style: TextStyle): Pt {
    let em = 0;
    for (const ch of text) {
      if (ch === '\t') em += 2;
      else if (ch === ' ') em += 0.28;
      else if (CJK.test(ch)) em += 1;
      else if (DIGIT.test(ch)) em += 0.55;
      else if (UPPER.test(ch)) em += 0.66;
      else if (NARROW.test(ch)) em += 0.28;
      else em += 0.52;
    }
    return (em * style.fontSize + (style.letterSpacing ?? 0) * [...text].length) as Pt;
  }
}

/**
 * 浏览器测量：1 个 canvas px 等价于 1 个 pt。
 * 布局与输出都用 pt，同比例测量不影响换行决策。
 */
export class CanvasMeasurer implements TextMeasurer {
  readonly kind = 'canvas';
  private ctx: CanvasRenderingContext2D | null = null;
  private cache = new Map<string, number>();

  constructor(private fallback: TextMeasurer = new ApproxMeasurer()) {
    if (typeof document !== 'undefined') {
      this.ctx = document.createElement('canvas').getContext('2d');
    }
  }

  width(text: string, style: TextStyle): Pt {
    if (!this.ctx) return this.fallback.width(text, style);
    const key = `${style.fontWeight ?? 400}|${style.fontSize}|${style.fontFamily ?? ''}|${text}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit as Pt;
    this.ctx.font = `${style.fontWeight ?? 400} ${style.fontSize}px ${style.fontFamily ?? 'sans-serif'}`;
    const w = this.ctx.measureText(text).width + (style.letterSpacing ?? 0) * [...text].length;
    this.cache.set(key, w);
    return w as Pt;
  }
}

/**
 * 贪心换行：CJK 逐字断，拉丁按词断（超长单词退化为逐字断）。
 * 返回每行文本，不含换行符。
 *
 * firstLineIndent：每个段落第一行的缩进（pt）。第一行可用宽度扣除缩进，
 * 段落内折出的续行不缩进、按完整 maxWidth 排版 —— 对齐参照的 text-indent 语义，
 * 而不是给每一行都加左边距。
 */
export function wrapLines(
  text: string,
  style: TextStyle,
  maxWidth: number,
  measurer: TextMeasurer,
  firstLineIndent = 0,
): string[] {
  if (!text) return [];
  const indent = Math.max(0, firstLineIndent);
  const firstLimit = Math.max(1, maxWidth - indent);
  const lines: string[] = [];
  for (const paragraph of String(text).split(/\r?\n/)) {
    if (paragraph === '') {
      lines.push('');
      continue;
    }
    let line = '';
    let width = 0;
    let first = true;
    const limitOf = () => (first ? firstLimit : maxWidth);
    const push = () => {
      lines.push(line);
      line = '';
      width = 0;
      first = false;
    };
    const tokens = tokenize(paragraph);
    for (const token of tokens) {
      const tw = measurer.width(token, style);
      const lim = limitOf();
      if (width + tw <= lim || line === '') {
        // 单 token 本身就超宽：逐字硬切
        if (tw > lim && line === '') {
          for (const ch of token) {
            const cw = measurer.width(ch, style);
            const cut = limitOf();
            if (width + cw > cut && line !== '') {
              push();
              line = ch;
              width = cw;
            } else {
              line += ch;
              width += cw;
            }
          }
          continue;
        }
        line += token;
        width += tw;
      } else {
        push();
        line = token.trimStart() === token ? token : token.trimStart();
        width = measurer.width(line, style);
      }
    }
    if (line !== '') lines.push(line);
  }
  return lines;
}

/** 拆成「可断点单元」：CJK 单字、拉丁词、空格 */
function tokenize(text: string): string[] {
  const out: string[] = [];
  let buf = '';
  const flush = () => {
    if (buf) {
      out.push(buf);
      buf = '';
    }
  };
  for (const ch of text) {
    if (CJK.test(ch)) {
      flush();
      out.push(ch);
    } else if (ch === ' ') {
      flush();
      out.push(' ');
    } else {
      buf += ch;
    }
  }
  flush();
  return out;
}

/**
 * 行高 / 字号 的默认比例 = 9.75 / 9 ≈ 1.083。
 *
 * 对应 9pt 字号下浏览器对中文字体的排版结果。renderFormatter 一类的自定义 HTML
 * 也按这一口径测量；未显式指定 lineHeight 时统一使用这个常量，
 * 使测量盒与实际排版一致。
 */
export const LINE_RATIO = 9.75 / 9;

/** 行高：未显式指定时按 {@link LINE_RATIO} 从字号推导 */
export function lineHeightOf(style: TextStyle & { lineHeight?: number }): number {
  const lh = style.lineHeight;
  return typeof lh === 'number' && lh > 0 ? lh : style.fontSize * LINE_RATIO;
}

/** 任意 HTML 的高度测量，做成可注入的能力，便于单测与替换实现。 */
export interface HtmlMeasurer {
  readonly kind: string;
  /**
   * 返回该 HTML 在给定宽度下渲染后的高度（pt）；无法测量时返回 undefined。
   *
   * `fontFamily` 必须传：字体决定字宽，字宽决定折行，折行决定高度。
   * 不传时用宿主文档默认字体，和真实渲染（面板字体 / 元素字体）不一致，
   * 量出来的高度会系统性偏差（template4 差 48pt）。
   */
  height(html: string, width: number, fontSize?: number, fontFamily?: string, lineHeight?: number): Pt | undefined;
  /**
   * 量一整张表里**每一行**的实际高度（pt），顺序与 `tbody > tr` 一致。
   *
   * 为什么不能只量整张表：分页要按行切，必须知道每一行多高；而表格行高由
   * 「内容 + 内边距 + 边框 + rowspan 分摊」共同决定，纯数学算不准，
   * 因此靠真实 DOM 逐行量，而不是按 `行数 × lineHeight + cellExtra` 估算。
   *
   * 传进来的 HTML 必须是**没有写死 height** 的表格：写了 height 就只能量回自己写的值。
   * 无法测量时返回 undefined，调用方退化为估算。
   */
  rowHeights?(tableHtml: string, width: number, fontSize: number, fontFamily?: string): Pt[] | undefined;
}

/**
 * 浏览器实现：挂一个离屏容器量完即删。
 * 这是 `renderFormatter` 一类「返回自定义 HTML」的属性唯一可靠的量法 ——
 * 纯数学估算对它无效，所以宁可把它做成可选依赖，也不假装能算准。
 */
export class DomHtmlMeasurer implements HtmlMeasurer {
  readonly kind = 'dom';
  private host: HTMLElement | null = null;

  /**
   * @param extendCss 模板自带的 CSS（`extendCss` 字段）。
   *
   * 必须注入，否则量出来会偏小：template4 的 `.products{padding:5pt}` 不生效时
   * 表格量到 407pt，而实际应为 484.5pt —— 差 77pt，整张表的分页全错位。
   * 这里在测量时统一注入这份 CSS。
   */
  constructor(private readonly extendCss?: string) {}

  private ensureHost(): HTMLElement | null {
    if (this.host) return this.host;
    if (typeof document === 'undefined' || !document.body) return null;
    if (this.extendCss && this.extendCss.trim()) {
      const id = 'hp-extend-css';
      // extendCss 通常整段是 `<style>…</style>`，直接塞进 head 由浏览器解析
      const css = stripStyleTag(this.extendCss);
      let style = document.getElementById(id);
      if (style && style.innerHTML !== css) {
        // 同一 document 上换模板时，旧实例的 extendCss 可能残留在同名 style 节点里。
        // 若内容不同必须更新，否则新模板量高会沿用上一个模板的 CSS（golden 里
        // biz-inspection 的 .qa-sign 先注入，template4 的 .products 就量错，行高 134→234pt）。
        style.innerHTML = css;
      } else if (!style) {
        style = document.createElement('style');
        style.id = id;
        style.innerHTML = css;
        document.head.appendChild(style);
      }
    }
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText =
      'position:absolute;left:-99999px;top:0;width:0;height:0;overflow:hidden;visibility:hidden;';
    document.body.appendChild(host);
    this.host = host;
    return host;
  }

  height(html: string, width: number, fontSize = 9, fontFamily?: string, lineHeight?: number): Pt | undefined {
    const host = this.ensureHost();
    if (!host) return undefined;
    const box = document.createElement('div');
    /**
     * 入参是 **pt**，CSS 也必须写 pt；写成 px 会让量出的高度小 25%。
     */
    /**
     * line-height 必须写**绝对 pt**，不能用 `1.35` 这种倍数。
     * 倍数会跟着每个子元素自己的字号缩放，而真实 td 上写的是
     * `line-height:9.75pt`（绝对），子元素一律继承这个值。
     *
     * 比例也必须用 {@link LINE_RATIO}：写 1.35 时 template4 的 renderFormatter 单元格
     * 每行虚高 2.4pt，24 行差出 58pt，整张表被顶到下一页。
     */
    const lh = lineHeight && lineHeight > 0 ? lineHeight : fontSize * LINE_RATIO;
    box.style.cssText =
      `width:${width}pt;font-size:${fontSize}pt;line-height:${lh}pt;box-sizing:border-box;` +
      (fontFamily ? `font-family:${fontFamily};` : '');
    box.innerHTML = html;
    host.appendChild(box);
    const h = box.getBoundingClientRect().height; // px
    host.removeChild(box);
    return (Number.isFinite(h) ? h * PX_PER_PT : 0) as Pt;
  }

  /**
   * 逐行量表格高度。
   *
   * 整张表要在**元素宽度**里量（`width:100%` + `table-layout:fixed` + colgroup），
   * 否则列宽按内容自适应，折行位置和真实输出不一样，行高就白量了。
   */
  rowHeights(tableHtml: string, width: number, fontSize = 9, fontFamily?: string): Pt[] | undefined {
    const host = this.ensureHost();
    if (!host) return undefined;
    const box = document.createElement('div');
    // 与 height() 同样的两条约束：pt 写 pt、line-height 写绝对 pt
    box.style.cssText =
      `width:${width}pt;font-size:${fontSize}pt;line-height:${fontSize * LINE_RATIO}pt;box-sizing:border-box;` +
      (fontFamily ? `font-family:${fontFamily};` : '');
    box.innerHTML = tableHtml;
    host.appendChild(box);
    try {
      const table = box.querySelector('table');
      if (!table) return undefined;
      return Array.from(table.querySelectorAll('tbody > tr')).map((tr) => {
        const r = tr.getBoundingClientRect().height;
        return (Number.isFinite(r) ? r * PX_PER_PT : 0) as Pt;
      });
    } finally {
      host.removeChild(box);
    }
  }
}

/** 1px = 0.75pt（CSS 参考像素 96dpi） */
const PX_PER_PT = 72 / 96;

/**
 * 把 HTML 摊成纯文本：块级闭合标签和 `<br>` 变换行，其余标签剥掉，实体还原。
 *
 * **源码里的缩进和换行必须折叠掉**。`renderFormatter` 常写多行模板字符串，
 * 里面的 `\n        ` 在浏览器里只是空白，但直接 split('\n') 会变成几十个"空行"，
 * 高度估算瞬间翻十几倍（template4 一度算出 1446pt，实际 656pt）。
 * 所以先用哨兵字符标出**真正的**换行，折叠所有空白后再还原。
 *
 * 只服务于高度估算，不做完整 HTML 解析 —— 需要精确高度时用 `DomHtmlMeasurer`。
 */
const NL = '\u0000';

/**
 * 剥掉 `extendCss` 外层的 `<style>` 标签。
 *
 * `extendCss` 整段就是一个 `<style>…</style>` 字符串。直接塞进另一个
 * `<style>` 里会变成非法嵌套，整段 CSS 静默失效（踩过：注入后 `.products` 的
 * padding 仍不生效，表格量出来矮 46pt/行）。
 */
export function stripStyleTag(css: string): string {
  return css
    .replace(/^\s*<style[^>]*>/i, '')
    .replace(/<\/style>\s*$/i, '')
    .trim();
}

export function htmlToText(html: string): string {
  const marked = html
    .replace(/<br\s*\/?>/gi, NL)
    .replace(/<\/(?:div|p|tr|li|h[1-6]|table|thead|tbody|section|article|header|footer)>/gi, NL)
    .replace(/<[^>]*>/g, '');
  const decoded = marked
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
  // 折叠所有空白（含源码里的缩进 / 换行），只留哨兵
  const flat = decoded.replace(/[ \t\r\n\f\v]+/g, ' ');
  const lines = flat.split(NL).map((s) => s.trim());
  // 去掉首尾的空段，中间的空段保留（空 div 也是占一行的块）
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.join('\n');
}

/**
 * Node 侧的 HTML 高度估算 —— 没有 DOM 时的兜底。
 *
 * 剥出文本按宽度折行累加行高。对 `renderFormatter` 返回的纯文本 / 简单标记够用；
 * 含图片、canvas、复杂 flex 布局时会偏小，所以它只是**近似值**，
 * 能拿到 DOM 就应该用 `DomHtmlMeasurer`。
 */
export class TextHtmlMeasurer implements HtmlMeasurer {
  readonly kind = 'text-estimate';
  constructor(private readonly measurer: TextMeasurer) {}

  height(html: string, width: number, fontSize = 9, fontFamily?: string, lineHeight?: number): Pt | undefined {
    const text = htmlToText(html);
    if (!text) return 0 as Pt;
    const style = { fontSize, ...(fontFamily ? { fontFamily } : {}) };
    const lines = text
      .split('\n')
      .flatMap((seg) => (seg ? wrapLines(seg, style, Math.max(1, width), this.measurer) : ['']));
    return (lines.length * (lineHeight && lineHeight > 0 ? lineHeight : lineHeightOf(style))) as Pt;
  }
}
