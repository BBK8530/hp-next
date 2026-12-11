/**
 * 装饰（面板水印 / 元素旋转）在矢量 PDF 里的坐标数学。
 *
 * 这里只放纯函数与数据解析，不碰 PDF 组装，便于 Node 单测：
 *   - pdfRotateMatrix：CSS `transform: rotate(θ)`（屏幕坐标 y 向下，视觉顺时针为正）
 *     换算成 PDF 用户空间（y 向上，原点左下）的 `cm` 矩阵。
 *   - parseWatermarkSvg：解析 watermarkHtml 产出的 SVG 字符串，拿到平铺单元、
 *     旋转角与每行文字（含 rgba / fill-opacity），供矢量抄录器生成平铺文字图元。
 *
 * 背景：矢量抄录器只收集 DOM 文本节点、内联 <svg>、<img>、纯色 background-color。
 * 水印是 `background-image:url(data:image/svg+xml,...)`，四类都看不到，必须单独解析。
 */

/** CSS 旋转角 + PDF 坐标下的旋转中心（原点左下，y 向上） */
export interface PdfRotate {
  /** CSS 屏幕角：正值视觉顺时针 */
  angleDeg: number;
  cx: number;
  cy: number;
}

export interface PdfMatrix {
  a: number; b: number; c: number; d: number; e: number; f: number;
}

/**
 * CSS rotate(θ) → PDF cm 矩阵。
 *
 * 推导：CSS 屏幕系 (x, y 向下) 的旋转是 [cos -sin; sin cos]（视觉顺时针）。
 * 切到 PDF 的 y 向上系后矩阵变为 [cos -sin; sin cos] 的镜像，落到 PDF 的
 * `cm a b c d` 约定（x'=a·x+c·y+e, y'=b·x+d·y+f）就是：
 *   a=cosθ, b=-sinθ, c=sinθ, d=cosθ
 * 绕中心 (cx,cy) 旋转时补上平移 e/f。
 *
 * 验证：绕 (100,100) 转 90°，点 (110,100) → (100,90)（右侧转到下方）。
 */
export function pdfRotateMatrix(r: PdfRotate): PdfMatrix {
  const rad = (r.angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    a: cos,
    b: -sin,
    c: sin,
    d: cos,
    e: r.cx * (1 - cos) - sin * r.cy,
    f: r.cy * (1 - cos) + sin * r.cx,
  };
}

/** 矩阵 → PDF `cm` 操作符串 */
export function pdfMatrixCm(m: PdfMatrix): string {
  const n = (v: number) => (Math.abs(v) < 1e-9 ? '0' : v.toFixed(4));
  return `${n(m.a)} ${n(m.b)} ${n(m.c)} ${n(m.d)} ${n(m.e)} ${n(m.f)} cm`;
}

/** 屏幕坐标（y 向下）里把点绕原点旋转 α 度 */
export function rotateInScreen(x: number, y: number, alphaDeg: number): [number, number] {
  const rad = (alphaDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [x * c - y * s, x * s + y * c];
}

/**
 * 屏幕坐标（y 向下）里把点 (px,py) 绕中心 (cx,cy) 反向旋转 angleDeg。
 * 用途：DOM 的 getBoundingClientRect 给的是 CSS rotate 后的轴对齐坐标，
 * 先反旋转回未旋转坐标，再让 PDF 用 cm 正向旋转，才能还原文字角度/位置。
 */
export function unrotateAround(
  px: number, py: number, cx: number, cy: number, angleDeg: number,
): [number, number] {
  const [dx, dy] = rotateInScreen(px - cx, py - cy, -angleDeg);
  return [cx + dx, cy + dy];
}

export interface WmTextSpec {
  text: string;
  /** CSS font-size 原值，如 '14px' */
  fontSize: string;
  /** 相对平铺单元中心的局部坐标（SVG g 的 transform 之前，单位 px） */
  x: number;
  y: number;
  fill: string;
  /** fill-opacity，默认 1 */
  opacity: number;
  fontFamily: string;
}

export interface WatermarkSvgSpec {
  /** 平铺单元宽高（px，与 SVG 的 width/height 一致） */
  cellW: number;
  cellH: number;
  /** watermarkHtml 里的 rotate 选项（正值为 canvas 逆时针），SVG 里写作 rotate(-R) */
  rotate: number;
  texts: WmTextSpec[];
}

const attr = (el: Element, name: string, fallback = ''): string => el.getAttribute(name) ?? fallback;
const num = (v: string, fallback = 0): number => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * 解析 watermarkHtml 的 SVG。DOMParser 在浏览器里可用；本函数由矢量抄录器
 * 在浏览器端调用，Node 单测可注入等价的 DOMParser（或只测下游纯计算）。
 */
export function parseWatermarkSvg(markup: string, parser?: { parseFromString(s: string, t: string): Document }): WatermarkSvgSpec | undefined {
  const P = parser ?? (typeof DOMParser !== 'undefined' ? new DOMParser() : undefined);
  if (!P) return undefined;
  const doc = P.parseFromString(markup, 'image/svg+xml');
  const svg = doc.documentElement;
  if (!svg || svg.tagName.toLowerCase() !== 'svg') return undefined;
  const cellW = num(attr(svg, 'width'), 200);
  const cellH = num(attr(svg, 'height'), 200);
  if (cellW <= 0 || cellH <= 0) return undefined;

  let rotate = 25;
  const g = doc.getElementsByTagName('g')[0];
  if (g) {
    const m = /rotate\(\s*(-?[\d.]+)\s*\)/.exec(attr(g, 'transform'));
    // SVG 里是 rotate(-R)，取回原始 R
    if (m) rotate = -num(m[1], -25);
  }

  const texts: WmTextSpec[] = [];
  for (const t of Array.from(doc.getElementsByTagName('text'))) {
    const content = (t.textContent ?? '').trim();
    if (!content) continue;
    texts.push({
      text: content,
      fontSize: attr(t, 'font-size', '14px'),
      x: num(attr(t, 'x'), 0),
      y: num(attr(t, 'y'), 0),
      fill: attr(t, 'fill', 'rgb(184,184,184)'),
      opacity: num(attr(t, 'fill-opacity'), 1),
      fontFamily: attr(t, 'font-family', 'sans-serif'),
    });
  }
  return texts.length ? { cellW, cellH, rotate, texts } : undefined;
}

/** rgba/rgb → 混白底后的 "r g b"（PDF 文字色不带 alpha，预先混合以还原半透明观感） */
export function blendFillOnWhite(fill: string, opacity: number): string | undefined {
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(fill.trim());
  if (!m) return undefined;
  const a = Number.isFinite(opacity) ? Math.min(1, Math.max(0, opacity)) : 1;
  const mix = (v: string) => ((Number(v) / 255) * a + (1 - a)).toFixed(3);
  return `${mix(m[1]!)} ${mix(m[2]!)} ${mix(m[3]!)}`;
}

/** 粗估文本宽度（pt）：中文/全角按 1em，ASCII 按 0.55em。用于 text-anchor=middle 居中。 */
export function estimateTextWidth(text: string, fontSizePt: number): number {
  let em = 0;
  for (const ch of text) em += ch.charCodeAt(0) <= 255 ? 0.55 : 1;
  return em * fontSizePt;
}
