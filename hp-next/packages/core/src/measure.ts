/**
 * 文本测量层。
 *
 * 旧引擎是「边渲染边累加行高」，量测隐式依赖真实 DOM，所以分页逻辑无法单测，
 * 也是合并单元格跨页反复出 bug 的根因。这里把量测抽成接口：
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
 * 浏览器测量。注意：我们让「1 个 canvas px」等价于「1 个 pt」，
 * 因为整份布局与输出都用 pt，按同比例测量即不影响换行决策。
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
 */
export function wrapLines(
  text: string,
  style: TextStyle,
  maxWidth: number,
  measurer: TextMeasurer,
): string[] {
  if (!text) return [];
  const lines: string[] = [];
  for (const paragraph of String(text).split(/\r?\n/)) {
    if (paragraph === '') {
      lines.push('');
      continue;
    }
    let line = '';
    let width = 0;
    const tokens = tokenize(paragraph);
    for (const token of tokens) {
      const tw = measurer.width(token, style);
      if (width + tw <= maxWidth || line === '') {
        // 单 token 本身就超宽：逐字硬切
        if (tw > maxWidth && line === '') {
          for (const ch of token) {
            const cw = measurer.width(ch, style);
            if (width + cw > maxWidth && line !== '') {
              lines.push(line);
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
        lines.push(line);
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

/** 行高：未显式指定时按 1.4 倍字号 */
export function lineHeightOf(style: TextStyle & { lineHeight?: number }): number {
  const lh = style.lineHeight;
  return typeof lh === 'number' && lh > 0 ? lh : style.fontSize * 1.4;
}

/** 任意 HTML 的高度测量。旧引擎靠真实 DOM 量，我们把它做成可注入的能力。 */
export interface HtmlMeasurer {
  readonly kind: string;
  /** 返回该 HTML 在给定宽度下渲染后的高度（pt）；无法测量时返回 undefined */
  height(html: string, width: number, fontSize?: number): Pt | undefined;
}

/**
 * 浏览器实现：挂一个离屏容器量完即删。
 * 这是 `renderFormatter` 一类「返回自定义 HTML」的属性唯一可靠的量法 ——
 * 纯数学估算对它无效，所以宁可把它做成可选依赖，也不假装能算准。
 */
export class DomHtmlMeasurer implements HtmlMeasurer {
  readonly kind = 'dom';
  private host: HTMLElement | null = null;

  private ensureHost(): HTMLElement | null {
    if (this.host) return this.host;
    if (typeof document === 'undefined' || !document.body) return null;
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText =
      'position:absolute;left:-99999px;top:0;width:0;height:0;overflow:hidden;visibility:hidden;';
    document.body.appendChild(host);
    this.host = host;
    return host;
  }

  height(html: string, width: number, fontSize = 8): Pt | undefined {
    const host = this.ensureHost();
    if (!host) return undefined;
    const box = document.createElement('div');
    box.style.cssText = `width:${width}px;font-size:${fontSize}px;line-height:1.35;box-sizing:border-box;`;
    box.innerHTML = html;
    host.appendChild(box);
    const h = box.getBoundingClientRect().height;
    host.removeChild(box);
    return (Number.isFinite(h) ? h : 0) as Pt;
  }
}
