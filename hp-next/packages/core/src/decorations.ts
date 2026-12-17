/**
 * 面板级装饰：自动页码与水印。
 *
 * 这两样是纸张（panel）自带的属性，不是独立元素：
 *   - `paperNumberLeft/Top/Disabled/Format/Continue` → 每页右下角一个 `<span>`
 *   - `watermarkOptions` → 每页铺一层平铺文字
 * 两者都做成**纯字符串生成**，
 * 因此 Node 里也能跑、也能单测，而且水印是矢量的（光栅 PDF 与放大打印都不虚）。
 */

/** timeFormat 格式化（只保留模板里真正会用到的记号） */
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
 * 自动页码的默认格式。渲染侧空格式时按它兜底，属性面板用它作输入框 placeholder，
 * 两处共用同一常量，避免默认值与提示文案漂移。
 */
export const DEFAULT_PAGE_NUMBER_FORMAT = '${paperNo}-${paperCount}';

/**
 * 页码文本。用**纯字符串替换**解析模板：支持 `${paperNo}` / `${paperCount}` 占位符，
 * 不执行任何代码。
 */
export function formatPageNumber(
  format: string | undefined,
  pageNo: number,
  pageCount: number,
): string {
  const tpl = format && format.trim() ? format : DEFAULT_PAGE_NUMBER_FORMAT;
  return tpl
    .replace(/\$\{paperNo\}/g, String(pageNo))
    .replace(/\$\{paperCount\}/g, String(pageCount))
    // 兼容没写 ${} 的简写
    .replace(/paperNo/g, String(pageNo))
    .replace(/paperCount/g, String(pageCount));
}

/**
 * 页码文本宽度估算（pt），纯字符串、Node 与浏览器同算，保证打印/设计一致。
 * 字号按自动页码固定的 9pt：全角（中日韩/全角标点）按 1em，空格约 0.3em，
 * 其余半角字符约 0.56em。仅用于定位与盒子宽度，不追求字形级精确。
 */
export function pageNumberTextWidth(text: string, fontSize = 9): number {
  let w = 0;
  for (const ch of Array.from(text)) {
    const c = ch.codePointAt(0) ?? 0;
    const fullWidth = c >= 0x1100 && (
      c <= 0x115f || c === 0x2329 || c === 0x232a ||
      (c >= 0x2e80 && c <= 0xa4cf && c !== 0x303f) ||
      (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe10 && c <= 0xfe19) || (c >= 0xfe30 && c <= 0xfe6f) ||
      (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6)
    );
    if (fullWidth) w += fontSize;
    else if (ch === ' ') w += fontSize * 0.3;
    else w += fontSize * 0.56;
  }
  return Math.round(w * 10) / 10;
}

/** 自动页码的布局盒（pt）。设计器辅助层与打印侧共用，保证所见即所得。 */
export interface PageNumberBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * 计算自动页码位置：
 * - 显式 paperNumberLeft/Top 是文本**左上角**坐标（保留既有模板语义）。
 * - 未设置（含保存模板里常见的 0）时走右下角：宽度贴合文本，右边缘距右 30pt、
 *   顶距底 22pt。长格式向左延伸，不会溢出纸张右边。
 * - 任何来源的 X 都被钳在纸内：显式坐标（如拖过之后）再换成长格式时，
 *   右缘不能越出纸张；极端超长格式则从纸左缘起排。
 * - `mirror=true`（对应参照打印参数 `paperNumberToggleInEven` 的偶数页）：
 *   把正常页的页码盒水平镜像放置。显式 `paperNumberLeft` 时等价于参照的
 *   `right: paperNumberLeft`（右边缘距右 `paperNumberLeft`）；未设置时贴在距左 30pt。
 */
export function pageNumberBox(
  panel: { paperNumberLeft?: number; paperNumberTop?: number },
  text: string,
  pageW: number,
  pageH: number,
  mirror = false,
): PageNumberBox {
  const width = Math.max(10, pageNumberTextWidth(text));
  const height = 12;
  const wanted = panel.paperNumberLeft || pageW - 30 - width;
  // 文本宽度会随格式变化；显式 X 不能让右缘跑出纸张，默认锚点也不能从左缘溢出
  const normalLeft = Math.max(0, Math.min(wanted, pageW - width));
  // 镜像后仍在 [0, pageW - width] 内，无需再次钳制，但保留 Math.max 防浮点误差
  const left = mirror ? Math.max(0, pageW - normalLeft - width) : normalLeft;
  const top = panel.paperNumberTop || pageH - 22;
  return { left, top, width, height };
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
  /** 平铺单元宽高（**px**），默认 200 */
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
 * 水印文字宽度估算（px，偏保守）：CJK/全角按 1em，空格 0.35em，其余 0.62em。
 * 水印平铺单元是 SVG 视口，超出单元的文字会被裁掉；这里估算外接矩形，
 * 用于保证单元至少放得下一整个水印。
 */
function estimateWatermarkTextWidth(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    const fullWidth = c >= 0x1100 && (
      c <= 0x115f || c === 0x2329 || c === 0x232a ||
      (c >= 0x2e80 && c <= 0xa4cf && c !== 0x303f) ||
      (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe10 && c <= 0xfe19) || (c >= 0xfe30 && c <= 0xfe6f) ||
      (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6)
    );
    if (fullWidth) w += fontSize;
    else if (ch === ' ') w += fontSize * 0.35;
    else w += fontSize * 0.62;
  }
  return w;
}

/**
 * 水印图层。用 SVG 平铺背景，而不是 canvas：
 * 矢量、无 DOM 依赖、`print-color-adjust: exact` 保证打印不被浏览器丢掉背景色。
 *
 * 平铺单元（宽高）就是 SVG 视口，落在视口外的文字会被裁掉；水平/垂直密度
 * 设得比水印本身还小时，单个水印就会缺半截。这里按旋转后的文字外接矩形
 * 兜底：实际单元取 `max(设定密度, 外接矩形 + 余量)`，密度只会被放大而不会
 * 小于完整水印，保证每个水印完整可见。
 */
export function watermarkHtml(opts: WatermarkOptions | undefined, now: Date = new Date()): string | undefined {
  const content = (opts?.content ?? '').trim();
  if (!content) return undefined;

  const wantedW = Number(opts?.width) > 0 ? Number(opts!.width) : 200;
  const wantedH = Number(opts?.height) > 0 ? Number(opts!.height) : 200;
  const rotate = Number.isFinite(Number(opts?.rotate)) ? Number(opts!.rotate) : 25;
  const fontSize = opts?.fontSize ?? '14px';
  const fontFamily = opts?.fontFamily ?? 'Microsoft Yahei, sans-serif';
  const { fill, opacity } = splitColor(opts?.fillStyle ?? 'rgba(184, 184, 184, 0.3)');
  const opacityAttr = opacity === undefined ? '' : ` fill-opacity="${opacity}"`;
  const fsNum = parseFloat(fontSize) || 14;

  const stamp = opts?.timestamp ? timeFormat(now, opts.format || 'YYYY-MM-DD HH:mm') : '';
  const textW = Math.max(
    estimateWatermarkTextWidth(content, fsNum),
    stamp ? estimateWatermarkTextWidth(stamp, fsNum) : 0,
  );
  // 文本行高（含两行时间时的偏移），按半高对称估算，偏保守
  const halfH = stamp ? fsNum * 1.15 + 5 : fsNum * 0.65;
  const rad = (rotate * Math.PI) / 180;
  const absCos = Math.abs(Math.cos(rad));
  const absSin = Math.abs(Math.sin(rad));
  const needW = Math.ceil((textW * absCos + halfH * 2 * absSin) * 1.06 + 4);
  const needH = Math.ceil((textW * absSin + halfH * 2 * absCos) * 1.06 + 4);
  const w = Math.max(wantedW, needW);
  const h = Math.max(wantedH, needH);

  const textY = opts?.timestamp ? -fsNum / 2 : 0;
  const lines = [
    `<text x="0" y="${textY}" text-anchor="middle" dominant-baseline="central" font-family="${escapeXml(fontFamily)}" font-size="${escapeXml(fontSize)}" fill="${fill}"${opacityAttr}>${escapeXml(content)}</text>`,
  ];
  if (stamp) {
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
 * 这些属性写进元素外壳，与元素类型无关。
 * `hline/vline/rect/oval` 排除边框：它们用 `borderWidth` 当线宽画线。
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
    // borderWidth 默认 0.75pt，颜色默认黑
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
