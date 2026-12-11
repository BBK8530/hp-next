/**
 * 面板级装饰：自动页码与水印。
 *
 * 这两样在参照实现里都不是「元素」，而是纸张（panel）自带的属性：
 *   - `paperNumberLeft/Top/Disabled/Format/Continue` → 每页右下角一个 `<span>`
 *   - `watermarkOptions` → 每页铺一层平铺文字
 * 参照实现分别用 DOM 与 canvas 实现；这里都做成**纯字符串生成**，
 * 因此 Node 里也能跑、也能单测，而且水印是矢量的（光栅 PDF 与放大打印都不虚）。
 */

/** 参照实现 timeFormat 的等价实现（只保留模板里真正会用到的记号） */
export function timeFormat(date: Date, format = 'YYYY-MM-DD'): string {
  const pad = (n: number) => `0${n}`.slice(-2);
  const map: Record<string, string | number> = {
    YYYY: date.getFullYear(),
    MM: pad(date.getMonth() + 1),
    MMMM: `${date.getMonth() + 1}月`,
    M: date.getMonth() + 1,
    DD: pad(date.getDate()),
    D: date.getDate(),
    HH: pad(date.getHours()),
    H: date.getHours(),
    mm: pad(date.getMinutes()),
    m: date.getMinutes(),
    ss: pad(date.getSeconds()),
    s: date.getSeconds(),
  };
  return format.replace(/Y+|M+|D+|H+|h+|m+|s+/g, (token) => String(map[token] ?? token));
}

/**
 * 页码文本。参照实现是 `eval("`" + fmt + "`")` 模板字符串，占位符是 `${paperNo}` / `${paperCount}`。
 * 这里改成**纯字符串替换**：同样的模板写法照旧可用，但不再执行任何代码。
 */
export function formatPageNumber(
  format: string | undefined,
  pageNo: number,
  pageCount: number,
): string {
  const tpl = format && format.trim() ? format : '${paperNo}-${paperCount}';
  return tpl
    .replace(/\$\{paperNo\}/g, String(pageNo))
    .replace(/\$\{paperCount\}/g, String(pageCount))
    // 兼容没写 ${} 的简写（参照实现的 replace 也能命中这种写法）
    .replace(/paperNo/g, String(pageNo))
    .replace(/paperCount/g, String(pageCount));
}

export interface WatermarkOptions {
  content?: string;
  /** 例如 'rgba(184, 184, 184, 0.3)' */
  fillStyle?: string;
  /** 例如 '14px'，默认 '14px' */
  fontSize?: string;
  fontFamily?: string;
  /** 逆时针角度，默认 25 */
  rotate?: number;
  /** 平铺单元宽高（**px**，与参照实现 canvas 一致），默认 200 */
  width?: number;
  height?: number;
  timestamp?: boolean;
  format?: string;
}

/** rgba()/rgb() 拆成 fill + fill-opacity，SVG 里更稳 */
function splitColor(color: string): { fill: string; opacity?: number } {
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(color.trim());
  if (!m) return { fill: color };
  const [, r, g, b, a] = m;
  return { fill: `rgb(${r},${g},${b})`, opacity: a === undefined ? undefined : Number(a) };
}

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * 水印图层。用 SVG 平铺背景，而不是 canvas：
 * 矢量、无 DOM 依赖、`print-color-adjust: exact` 保证打印不被浏览器丢掉背景色。
 */
export function watermarkHtml(opts: WatermarkOptions | undefined, now: Date = new Date()): string | undefined {
  const content = (opts?.content ?? '').trim();
  if (!content) return undefined;

  const w = Number(opts?.width) > 0 ? Number(opts!.width) : 200;
  const h = Number(opts?.height) > 0 ? Number(opts!.height) : 200;
  const rotate = Number.isFinite(Number(opts?.rotate)) ? Number(opts!.rotate) : 25;
  const fontSize = opts?.fontSize ?? '14px';
  const fontFamily = opts?.fontFamily ?? 'Microsoft Yahei, sans-serif';
  const { fill, opacity } = splitColor(opts?.fillStyle ?? 'rgba(184, 184, 184, 0.3)');
  const opacityAttr = opacity === undefined ? '' : ` fill-opacity="${opacity}"`;
  const fsNum = parseFloat(fontSize) || 14;

  const textY = opts?.timestamp ? -fsNum / 2 : 0;
  const lines = [
    `<text x="0" y="${textY}" text-anchor="middle" dominant-baseline="central" font-family="${escapeXml(fontFamily)}" font-size="${escapeXml(fontSize)}" fill="${fill}"${opacityAttr}>${escapeXml(content)}</text>`,
  ];
  if (opts?.timestamp) {
    const stamp = timeFormat(now, opts.format || 'YYYY-MM-DD HH:mm');
    lines.push(
      `<text x="0" y="${fsNum / 2 + 5}" text-anchor="middle" dominant-baseline="central" font-family="${escapeXml(fontFamily)}" font-size="${escapeXml(fontSize)}" fill="${fill}"${opacityAttr}>${escapeXml(stamp)}</text>`,
    );
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
    `<g transform="translate(${w / 2},${h / 2}) rotate(${-rotate})">${lines.join('')}</g>` +
    `</svg>`;
  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

  return (
    `<div class="hp-watermark" style="position:absolute;top:0;left:0;width:100%;height:100%;` +
    `pointer-events:none;background-repeat:repeat;background-size:${w}px ${h}px;` +
    `background-image:url('${uri}');-webkit-print-color-adjust:exact;print-color-adjust:exact"></div>`
  );
}

/**
 * 元素通用盒样式：背景、四边边框、四向内边距、层级、文本修饰。
 *
 * 这些属性在参照实现里由「选项 → jQuery css()」逐条写进元素外壳，与元素类型无关。
 * 我们统一在外壳层生成，各元素不用重复实现 —— 但 `hline/vline/rect/oval` 要排除边框，
 * 因为它们自己用 `borderWidth` 当**线宽**画线，语义不同。
 */
const BORDERLESS_TYPES = new Set(['hline', 'vline', 'rect', 'oval']);

export function boxStyleOf(o: Record<string, unknown>, type: string): string {
  const css: string[] = [];
  const num = (v: unknown, d: number) => {
    const n = typeof v === 'string' ? parseFloat(v) : (v as number);
    return Number.isFinite(n) ? n : d;
  };

  if (o.backgroundColor) css.push(`background-color:${String(o.backgroundColor)}`);

  if (!BORDERLESS_TYPES.has(type)) {
    // borderWidth 默认 0.75pt（= 参照实现的 1px），颜色默认黑
    const w = num(o.borderWidth, 0.75);
    const color = String(o.borderColor ?? '#000000');
    for (const [key, side] of [
      ['borderLeft', 'left'],
      ['borderTop', 'top'],
      ['borderRight', 'right'],
      ['borderBottom', 'bottom'],
    ] as const) {
      const style = o[key];
      // 值就是 CSS 边框样式（solid / dashed / dotted），空表示这一边没有边框
      if (typeof style !== 'string' || !style.trim()) continue;
      css.push(`border-${side}:${w}pt ${style.trim()} ${color}`);
    }
  }

  for (const [key, side] of [
    ['contentPaddingTop', 'top'],
    ['contentPaddingRight', 'right'],
    ['contentPaddingBottom', 'bottom'],
    ['contentPaddingLeft', 'left'],
  ] as const) {
    const v = o[key];
    if (v === undefined || v === null || v === '') continue;
    css.push(`padding-${side}:${num(v, 0)}pt`);
  }

  if (o.zIndex !== undefined && o.zIndex !== null && o.zIndex !== '') {
    css.push(`z-index:${num(o.zIndex, 0)}`);
  }
  if (o.textDecoration) css.push(`text-decoration:${String(o.textDecoration)}`);

  return css.join(';');
}
