/**
 * 拖动与越界两个开关的判定逻辑（抽成纯函数便于单测）。
 *
 * 1) element.options.draggable === false  → 元素禁止拖动（默认 true）。
 *    拖动入口与多选平移都做 `false === options.draggable` 判断；
 *    选择（含框选）不受影响，锁定元素照样能进选区、改属性，只是整组移动时留在原位。
 *
 * 2) template.willOutOfBounds（默认 false）→ 禁止元素超出纸张。
 *    =false 时由 settleRect 把落点**钳到纸边**：元素停在边界上、可沿边滑动，
 *    不再整次拒绝（旧实现越界即 return 回原位，手感是「弹回去」）。
 *    判定用的是「(a) 元素左上角、(b) 纸张宽高」和元素当前 width/height。
 */
import { mmToPt } from '@hp/core';
import type { ElementOptions, Panel } from '@hp/core';
import type { Axis } from './align.js';
import type { Rect } from './commands.js';

/** 元素是否允许拖动；undefined / true / 'true' 都视为允许（默认 true） */
export function isDraggable(options: ElementOptions | Record<string, unknown>): boolean {
  const v = (options as Record<string, unknown>).draggable;
  return v !== false && v !== 'false';
}

/** 框选矩形：页面坐标下的左上 / 右下边界 */
export interface MarqueeBox { left: number; top: number; right: number; bottom: number }

function optionNumber(options: Record<string, unknown>, key: string, fallback: number): number {
  const v = options[key];
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 框选命中：元素矩形与选框相交即入选。
 *
 * draggable 不参与命中判定 —— 它只约束「位置变化」，不约束「被选中」。
 * 锁定元素因此可以框选、批量改属性；整组拖动/对齐时由各自的 isDraggable 过滤保持原位。
 */
export function elementsInMarquee<T extends { options: ElementOptions }>(
  elements: T[],
  box: MarqueeBox,
): T[] {
  return elements.filter((el) => {
    const o = el.options as Record<string, unknown>;
    const l = optionNumber(o, 'left', 0);
    const t = optionNumber(o, 'top', 0);
    const w = optionNumber(o, 'width', 100);
    const h = optionNumber(o, 'height', 20);
    return l < box.right && l + w > box.left && t < box.bottom && t + h > box.top;
  });
}

/** 拖动方向：'h' 仅横向、'v' 仅竖向，其余（空/未设/非法值）不限 */
export type DragAxis = Axis | undefined;

/**
 * 读取 element.options.axis。
 * 只认 'h' / 'v' 两个精确值：'H'、'horizontal'、空串都不约束，
 * 避免面板下拉外的脏数据把元素锁死。
 */
export function dragAxisOf(options: ElementOptions | Record<string, unknown>): DragAxis {
  const v = (options as Record<string, unknown>).axis;
  return v === 'h' || v === 'v' ? v : undefined;
}

/**
 * 按拖动方向抹掉不应发生的位移。
 * 'h' 只保留 dx、'v' 只保留 dy；调用方仍需把不动轴的位置还原为起点，
 * 否则吸附可能把该轴拉走。
 */
export function constrainDelta(
  axis: DragAxis,
  dx: number,
  dy: number,
): { dx: number; dy: number } {
  if (axis === 'h') return { dx, dy: 0 };
  if (axis === 'v') return { dx: 0, dy };
  return { dx, dy };
}

/**
 * 纸内判定，检查四条边界：
 *   left < 0 || top < 0 || left + width > panelW || top + height > panelH
 */
export function withinPaper(rect: Rect, panel: Panel): boolean {
  const w = mmToPt(panel.width ?? 210);
  const h = mmToPt(panel.height ?? 297);
  return rect.left >= 0 && rect.top >= 0
    && rect.left + rect.width <= w
    && rect.top + rect.height <= h;
}

/**
 * 越界策略：willOutOfBounds=true 时不处理边界（允许越界）；
 * =false 时把落点**钳到纸边**，元素停在边界上、可沿边滑动。
 *
 * - 移动 / 对齐（不传 dir）：位置夹在 [0, 纸宽 - 宽] × [0, 纸高 - 高]；
 *   元素本身比纸还大时只保证左上角不外露（left/top 取 0）。
 * - 缩放（传手把方向 dir）：只钳**被拖动的那条边**，对边固定不动 ——
 *   否则拖右下角时元素会被整体推回去，表现为「缩到边界跳一下」。
 *   宽高随被钳的边一起收，不会为负。
 *
 * 第 2 个参数 from 保留在签名里只为既有调用兼容：钳制只依赖候选矩形自身，
 * 不再需要「越界就回到原矩形」。
 */
export function settleRect(
  rect: Rect,
  _from: Rect,
  allowOutOfBounds: boolean,
  panel: Panel,
  dir?: string,
): Rect {
  if (allowOutOfBounds) return rect;
  const pw = mmToPt(panel.width ?? 210);
  const ph = mmToPt(panel.height ?? 297);

  if (!dir) {
    const maxLeft = Math.max(0, pw - rect.width);
    const maxTop = Math.max(0, ph - rect.height);
    const left = Math.min(Math.max(rect.left, 0), maxLeft);
    const top = Math.min(Math.max(rect.top, 0), maxTop);
    return left === rect.left && top === rect.top ? rect : { ...rect, left, top };
  }

  let { left, top, width, height } = rect;
  const right = left + width;
  const bottom = top + height;
  if (dir.includes('w')) {
    if (left < 0) { left = 0; width = Math.max(0, right); }
  } else if (dir.includes('e') && right > pw) {
    width = Math.max(0, pw - left);
  }
  if (dir.includes('n')) {
    if (top < 0) { top = 0; height = Math.max(0, bottom); }
  } else if (dir.includes('s') && bottom > ph) {
    height = Math.max(0, ph - top);
  }
  if (left === rect.left && top === rect.top && width === rect.width && height === rect.height) return rect;
  return { ...rect, left, top, width, height };
}

/**
 * 多选整组平移的边界约束（willOutOfBounds=false）。
 *
 * 整组必须保持相对位置，不能对每个元素各自 settleRect：否则碰边的元素停下、
 * 其余元素继续移动，整组会被压扁/重叠（且是否压扁取决于锚点在不在移动方向最外侧）。
 * 这里把所有可移动元素的原矩形取并集，按整组包围盒的四条边统一约束位移：
 * 任一元素碰边即整组停下，仍可沿边滑动。
 *
 * 返回修正后的位移 { dx, dy }；整组比纸张还大（可位移区间为空）时，
 * 与 settleRect 处理超大元素一致，让包围盒左/上贴 0。
 */
export function clampGroupDelta(
  dx: number,
  dy: number,
  rects: Rect[],
  panel: Panel,
  rotations?: number[],
): { dx: number; dy: number } {
  if (!rects.length) return { dx, dy };
  const pw = mmToPt(panel.width ?? 210);
  const ph = mmToPt(panel.height ?? 297);
  let minLeft = Infinity;
  let minTop = Infinity;
  let maxRight = -Infinity;
  let maxBottom = -Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    const rot = rotations?.[i] ?? 0;
    if (!rot) {
      if (r.left < minLeft) minLeft = r.left;
      if (r.top < minTop) minTop = r.top;
      if (r.left + r.width > maxRight) maxRight = r.left + r.width;
      if (r.top + r.height > maxBottom) maxBottom = r.top + r.height;
      continue;
    }
    // 旋转元素按外接矩形计入整组包围盒，整组碰边时旋转后的角也不会伸出纸
    const { ex, ey } = rotatedHalfExtents(r.width, r.height, rot);
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (cx - ex < minLeft) minLeft = cx - ex;
    if (cy - ey < minTop) minTop = cy - ey;
    if (cx + ex > maxRight) maxRight = cx + ex;
    if (cy + ey > maxBottom) maxBottom = cy + ey;
  }
  const clamp = (v: number, lo: number, hi: number): number =>
    lo > hi ? lo : Math.min(Math.max(v, lo), hi);
  return {
    dx: clamp(dx, -minLeft, pw - maxRight),
    dy: clamp(dy, -minTop, ph - maxBottom),
  };
}

/**
 * 页眉线 / 页脚线拖动后的落点钳制：
 *   - 页眉：n >= paperFooter 时 n = paperFooter - 10；再钳到 >= 0
 *   - 页脚：n <= paperHeader 时 n = paperHeader + 10（无上限）
 * 两条线始终保留至少 10pt 的内容区间；未设置的另一条用纸张高度兜底。
 */
export function clampLineTop(
  which: 'header' | 'footer',
  value: number,
  panel: Panel,
): number {
  const pageH = mmToPt(panel.height ?? 297);
  const header = typeof panel.paperHeader === 'number' ? panel.paperHeader : 0;
  const footer = typeof panel.paperFooter === 'number' ? panel.paperFooter : pageH;
  if (which === 'header') {
    const n = value >= footer ? footer - 10 : value;
    return n >= 0 ? n : 0;
  }
  return value <= header ? header + 10 : value;
}

// ---------------------------------------------------------------------------
// 旋转元素的几何与越界约束
// ---------------------------------------------------------------------------

/** 缩放拖动方向：手柄 data-h 里除了旋转 r 之外的 8 向 */
export type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const RESIZE_MIN = 8;

/** 向量绕原点旋转（屏幕坐标：x 右、y 下，正值顺时针） */
function rotateVec(x: number, y: number, deg: number): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: x * c - y * s, y: x * s + y * c };
}

/** 旋转后外接矩形的半宽 / 半高 */
function rotatedHalfExtents(w: number, h: number, deg: number): { ex: number; ey: number } {
  const rad = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  return { ex: (w * c + h * s) / 2, ey: (w * s + h * c) / 2 };
}

/**
 * 缩放时保持不动的「对边 / 对角」在元素局部坐标系里的符号：
 *   sx = ±1 表示对边在局部 x 的哪一侧（拖 e → 锚在西侧 -1；拖 w → 锚在东侧 +1）
 *   sy 同理（拖 s → 锚在北侧 -1；拖 n → 锚在南侧 +1）；不含该方向时为 0。
 */
function resizeAnchorSigns(dir: string): { sx: number; sy: number } {
  return {
    sx: dir.includes('w') ? 1 : dir.includes('e') ? -1 : 0,
    sy: dir.includes('n') ? 1 : dir.includes('s') ? -1 : 0,
  };
}

/** 缩放前 from 盒的锚点（旋转后的页面坐标） */
function resizeAnchorPoint(from: Rect, dir: string, deg: number): { x: number; y: number } {
  const { sx, sy } = resizeAnchorSigns(dir);
  const off = rotateVec((sx * from.width) / 2, (sy * from.height) / 2, deg);
  return { x: from.left + from.width / 2 + off.x, y: from.top + from.height / 2 + off.y };
}

/** 已知固定锚点与世界尺寸 w/h，反算旋转盒的轴对齐 left/top */
function rectFromAnchor(
  anchor: { x: number; y: number },
  w: number,
  h: number,
  dir: string,
  deg: number,
): Rect {
  const { sx, sy } = resizeAnchorSigns(dir);
  const off = rotateVec((sx * w) / 2, (sy * h) / 2, deg);
  const cx = anchor.x - off.x;
  const cy = anchor.y - off.y;
  return { left: cx - w / 2, top: cy - h / 2, width: w, height: h };
}

/**
 * 旋转元素的缩放几何：
 *   1. 指针位移是世界坐标，先投影到元素局部坐标（逆旋转），单边手柄只改对应局部尺寸；
 *   2. 被拖边改尺寸后，保持「对边 / 对角」在世界坐标里不动，反算新的 left/top。
 * 未旋转时与 resizeRect + pinResizeEdges 等价。
 */
export function resizeRotatedRect(
  from: Rect,
  dir: ResizeDir | string,
  dx: number,
  dy: number,
  rotation: number,
): Rect {
  const rad = (rotation * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  // 世界位移 → 局部位移（旋转的逆变换）
  const dlx = dx * c + dy * s;
  const dly = -dx * s + dy * c;
  let w = from.width;
  let h = from.height;
  if (dir.includes('e')) w = Math.max(RESIZE_MIN, from.width + dlx);
  else if (dir.includes('w')) w = Math.max(RESIZE_MIN, from.width - dlx);
  if (dir.includes('s')) h = Math.max(RESIZE_MIN, from.height + dly);
  else if (dir.includes('n')) h = Math.max(RESIZE_MIN, from.height - dly);
  return rectFromAnchor(resizeAnchorPoint(from, dir, rotation), w, h, dir, rotation);
}

/** 旋转元素落盘量化：被拖方向取 0.5pt，对边锚点保持不动，再裁掉浮点尾巴 */
export function quantizeRotatedResize(
  rect: Rect,
  from: Rect,
  dir: ResizeDir | string,
  rotation: number,
): Rect {
  const roundHalf = (v: number): number => Math.round(v * 2) / 2;
  const dragW = dir.includes('e') || dir.includes('w');
  const dragH = dir.includes('n') || dir.includes('s');
  const w = dragW ? Math.max(RESIZE_MIN, roundHalf(rect.width)) : from.width;
  const h = dragH ? Math.max(RESIZE_MIN, roundHalf(rect.height)) : from.height;
  const r = rectFromAnchor(resizeAnchorPoint(from, dir, rotation), w, h, dir, rotation);
  return {
    left: Math.round(r.left * 1000) / 1000,
    top: Math.round(r.top * 1000) / 1000,
    width: Math.round(r.width * 1000) / 1000,
    height: Math.round(r.height * 1000) / 1000,
  };
}

/** 把旋转盒整体平移进纸张（AABB 贴边；AABB 比纸大时居中放置） */
export function clampRotatedRectToPaper(rect: Rect, rotation: number, panel: Panel): Rect {
  const pw = mmToPt(panel.width ?? 210);
  const ph = mmToPt(panel.height ?? 297);
  const { ex, ey } = rotatedHalfExtents(rect.width, rect.height, rotation);
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const aabbW = ex * 2;
  const aabbH = ey * 2;
  let dx = 0;
  let dy = 0;
  if (aabbW <= pw + 1e-6) {
    const l = cx - ex;
    const r = cx + ex;
    if (l < 0) dx = -l;
    else if (r > pw) dx = pw - r;
  } else {
    dx = pw / 2 - cx;
  }
  if (aabbH <= ph + 1e-6) {
    const t = cy - ey;
    const b = cy + ey;
    if (t < 0) dy = -t;
    else if (b > ph) dy = ph - b;
  } else {
    dy = ph / 2 - cy;
  }
  if (dx === 0 && dy === 0) return rect;
  return { ...rect, left: rect.left + dx, top: rect.top + dy };
}

/** 单元素移动越界约束（旋转元素用外接矩形判定；未旋转语义与 settleRect 相同） */
export function settleRotatedMove(
  rect: Rect,
  rotation: number,
  allowOutOfBounds: boolean,
  panel: Panel,
): Rect {
  if (allowOutOfBounds) return rect;
  if (!rotation) return settleRect(rect, rect, false, panel);
  return clampRotatedRectToPaper(rect, rotation, panel);
}

/**
 * 旋转元素的缩放越界约束（willOutOfBounds=false）：
 * 对边锚点不动、只把尺寸从 from 向目标值收敛，直到旋转后的 AABB 四边都在纸内。
 * 四条边界关于宽高都是线性的，因此沿 from→目标 的比例 λ 可直接解析求出。
 */
export function settleRotatedResize(
  rect: Rect,
  from: Rect,
  dir: ResizeDir | string,
  rotation: number,
  allowOutOfBounds: boolean,
  panel: Panel,
): Rect {
  if (allowOutOfBounds) return rect;
  const pw = mmToPt(panel.width ?? 210);
  const ph = mmToPt(panel.height ?? 297);
  const anchor = resizeAnchorPoint(from, dir, rotation);
  const slackAt = (w: number, h: number): number[] => {
    const r = rectFromAnchor(anchor, w, h, dir, rotation);
    const { ex, ey } = rotatedHalfExtents(w, h, rotation);
    const cx = r.left + w / 2;
    const cy = r.top + h / 2;
    return [cx - ex, pw - (cx + ex), cy - ey, ph - (cy + ey)];
  };
  const fromSlack = slackAt(from.width, from.height);
  // 起始盒本身已经越界（如旋转后才关闭越界开关）：保持目标尺寸整体平移进纸
  if (fromSlack.some((v) => v < -1e-4)) return clampRotatedRectToPaper(rect, rotation, panel);
  const want = slackAt(rect.width, rect.height);
  if (want.every((v) => v >= -1e-6)) return rect;

  const dw = rect.width - from.width;
  const dh = rect.height - from.height;
  let lambda = 1;
  for (let i = 0; i < 4; i++) {
    const v0 = Math.max(0, fromSlack[i]!);
    const v1 = want[i]!;
    if (v1 < 0) {
      const bound = v0 / Math.max(1e-9, v0 - v1);
      if (bound < lambda) lambda = bound;
    }
  }
  lambda = Math.max(0, Math.min(1, lambda));
  return rectFromAnchor(anchor, from.width + dw * lambda, from.height + dh * lambda, dir, rotation);
}

/** 当前矩形以中心旋转到 deg 后，外接矩形是否完全在纸张内 */
export function rotationFitsPaper(rect: Rect, rotation: number, panel: Panel): boolean {
  const pw = mmToPt(panel.width ?? 210);
  const ph = mmToPt(panel.height ?? 297);
  const { ex, ey } = rotatedHalfExtents(rect.width, rect.height, rotation);
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const EPS = 1e-6;
  return cx - ex >= -EPS && cx + ex <= pw + EPS && cy - ey >= -EPS && cy + ey <= ph + EPS;
}

/**
 * 旋转手柄的角度越界约束（willOutOfBounds=false）。
 *
 * 旋转绕元素中心进行，位置不变；角度变化让外接矩形四边变化。候选角度可放行时原样返回；
 * 若候选越界，则从上一个合法角度沿旋转方向逐步逼近，二分找到刚好贴边的最大合法角度
 * （0.5° 取整并保证不越界）。上一个角度本身已越界时保持不动，避免继续恶化。
 */
export function clampRotationToPaper(
  rect: Rect,
  candidate: number,
  previous: number,
  panel: Panel,
): number {
  const fits = (deg: number): boolean => rotationFitsPaper(rect, deg, panel);
  if (fits(candidate)) return candidate;
  if (!fits(previous)) return previous;
  const dir = candidate >= previous ? 1 : -1;
  const total = Math.abs(candidate - previous);
  if (total < 1e-9) return previous;
  const STEP = 1;
  let lastValid = previous;
  let firstInvalid = candidate;
  for (let i = 1; i <= Math.ceil(total / STEP); i++) {
    const a = previous + dir * Math.min(total, i * STEP);
    if (!fits(a)) {
      firstInvalid = a;
      break;
    }
    lastValid = a;
  }
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const a = lastValid + (firstInvalid - lastValid) * mid;
    if (fits(a)) lo = mid;
    else hi = mid;
  }
  const boundary = lastValid + (firstInvalid - lastValid) * lo;
  const snapped = dir > 0 ? Math.floor(boundary * 2) / 2 : Math.ceil(boundary * 2) / 2;
  return fits(snapped) ? snapped : Math.round(boundary * 1000) / 1000;
}

/** 8 向缩放手柄的局部方向角（度，屏幕坐标：0° 向右，顺时针为正） */
const HANDLE_LOCAL_DEG: Record<ResizeDir, number> = {
  e: 0, se: 45, s: 90, sw: 135, w: 180, nw: 225, n: 270, ne: 315,
};

/** 旋转后手柄显示的原生 resize cursor（仅 4 个轴向，双向箭头） */
export type RotatedResizeCursor = 'ew-resize' | 'nwse-resize' | 'ns-resize' | 'nesw-resize';
const CURSOR_BY_OCTANT: RotatedResizeCursor[] = [
  'ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize',
  'ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize',
];

/**
 * 旋转后缩放手柄的 cursor：手柄局部方向角 + 元素旋转角 = 世界方向角，
 * 按 45° 扇区就近吸附到 4 个原生 resize cursor（双向箭头，180° 翻转等价）。
 *
 * 未旋转时与 CSS 静态规则完全一致（e/w→ew、n/s→ns、nw/se→nwse、ne/sw→nesw）；
 * 非 45° 倍数按最近方向显示（最多 22.5° 近似，例如 30° 的 e 显示 nwse）。
 */
export function rotatedHandleCursor(dir: ResizeDir, rotation: number): RotatedResizeCursor {
  const world = HANDLE_LOCAL_DEG[dir] + (Number.isFinite(rotation) ? rotation : 0);
  const octant = ((Math.round(world / 45) % 8) + 8) % 8;
  return CURSOR_BY_OCTANT[octant]!;
}
