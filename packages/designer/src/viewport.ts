/**
 * 视口：pt ↔ 屏幕 px、缩放、吸附。
 *
 * 画布内部一切坐标都是 pt（与打印同源），只有最外层容器用 `transform: scale()`。
 * 换算集中在这里，避免交互代码到处写 clientX / scale。
 */
/** CSS：1pt = 96/72 px（与浏览器默认 96dpi 一致） */
export const PX_PER_PT = 96 / 72;

export function ptToPx(pt: number, zoom = 1): number {
  return pt * PX_PER_PT * zoom;
}

export function pxToPt(px: number, zoom = 1): number {
  return px / (PX_PER_PT * zoom);
}

/** 吸附方向：元素自身的边/中线，对齐到目标线 */
export interface GuideLine {
  axis: 'x' | 'y';
  /** 参考线的 pt 坐标 */
  pos: number;
}

export interface SnapResult {
  left: number;
  top: number;
  /** 命中的参考线，供 overlay 画出来 */
  guides: GuideLine[];
}

export interface SnapTarget {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * 画布边缘的"同侧配对"吸附目标。
 *
 * 画布边缘（0 / 宽 / 高）不能像其它元素那样和移动盒的任意一条线全连接——
 * 否则元素中线会吸到画布左边缘、底边会吸到画布上边缘，把整个元素拽出画布。
 * 合法的只有同侧配对：
 *   - 移动盒左边   ↔ 画布左边缘 0 / 中线
 *   - 移动盒中线   ↔ 画布中线
 *   - 移动盒右边   ↔ 画布中线 / 右边缘 canvas.width
 * 垂直方向同理（top↔0、中线↔中线、bottom↔canvas.height）。
 * 中线参与配对，用于元素在画布里居中；但任一"边"都不吸到对侧画布边缘。
 */
function canvasEdgeTargets(
  axis: 'x' | 'y',
  side: 0 | 1 | 2, // 0=起始边(左/上) 1=中线 2=结束边(右/下)
  canvas: { width: number; height: number },
): number[] {
  const start = 0;
  const mid = (axis === 'x' ? canvas.width : canvas.height) / 2;
  const end = axis === 'x' ? canvas.width : canvas.height;
  if (side === 0) return [start, mid];
  if (side === 1) return [mid];
  return [mid, end];
}

/**
 * 拖动/缩放后的吸附：把移动盒的 6 条对齐线（左/中/右、上/中/下）
 * 与参考盒的对齐线比较，画布边界则按"同侧配对"参与，最近且小于阈值的方向吸附过去。
 *
 * @param moving 移动后的候选盒
 * @param others 其它元素盒（不含自己）
 * @param canvas { width, height } 画布尺寸（pt），用于边界吸附
 * @param threshold 吸附阈值（pt），一般 3
 */
export interface SnapSession {
  /** 上一帧吸附住的线：side 为移动盒的哪条线（0=左/上，1=中，2=右/下），pos 为参考线坐标 */
  x?: { side: 0 | 1 | 2; pos: number };
  y?: { side: 0 | 1 | 2; pos: number };
}

export interface SnapOptions {
  /** 已吸附后释放的阈值（pt），应 >= threshold；缺省与进入阈值相同（无滞回） */
  releaseThreshold?: number;
  /** 跨帧复用的滞回状态，函数就地更新；缺省每次独立判断 */
  state?: SnapSession;
}

interface SnapPick {
  /** 目标线相对移动线的偏移，需加到位移上 */
  offset: number;
  pos: number;
  side: 0 | 1 | 2;
}

/**
 * 拖动/缩放后的吸附：把移动盒的 6 条对齐线（左/中/右、上/中/下）
 * 与参考盒的对齐线比较，画布边界则按"同侧配对"参与，最近且小于阈值的方向吸附过去。
 *
 * 传入 options.state 时启用滞回：已经吸附住的线要拉开到 releaseThreshold 才释放，
 * 避免指针在进入阈值边缘抖动时反复「吸住 / 弹开」。
 *
 * @param moving 移动后的候选盒
 * @param others 其它元素盒（不含自己）
 * @param canvas { width, height } 画布尺寸（pt），用于边界吸附
 * @param threshold 进入吸附的阈值（pt），一般 3
 * @param options 滞回释放阈值与跨帧状态
 */
export function snapRect(
  moving: SnapTarget,
  others: SnapTarget[],
  canvas: { width: number; height: number },
  threshold = 3,
  options?: SnapOptions,
): SnapResult {
  const guides: GuideLine[] = [];
  let { left, top } = moving;
  const releaseThreshold = Math.max(threshold, options?.releaseThreshold ?? threshold);
  const state = options?.state;

  const movingX = [left, left + moving.width / 2, left + moving.width];
  const movingY = [top, top + moving.height / 2, top + moving.height];

  // 其它元素：任意线全连接（元素之间允许任意边/中线互相对齐）
  const otherX: number[] = [];
  const otherY: number[] = [];
  for (const o of others) {
    otherX.push(o.left, o.left + o.width / 2, o.left + o.width);
    otherY.push(o.top, o.top + o.height / 2, o.top + o.height);
  }

  const pick = (
    axis: 'x' | 'y',
    lines: number[],
    targetSets: number[][],
  ): SnapPick | undefined => {
    const prev = state?.[axis];
    if (prev) {
      const line = lines[prev.side]!;
      if (Math.abs(prev.pos - line) <= releaseThreshold) {
        // 仍在释放阈值内：维持原吸附，不因进入阈值已过就弹开
        return { offset: prev.pos - line, pos: prev.pos, side: prev.side };
      }
      delete state![axis];
    }
    let best: SnapPick | undefined;
    let bestAbs = threshold + 1;
    for (let side = 0; side < 3; side++) {
      const mx = lines[side]!;
      for (const tx of targetSets[side]!) {
        const d = tx - mx;
        const a = Math.abs(d);
        if (a <= threshold && a < bestAbs) {
          bestAbs = a;
          best = { offset: d, pos: tx, side: side as 0 | 1 | 2 };
        }
      }
    }
    if (best && state) state[axis] = { side: best.side, pos: best.pos };
    return best;
  };

  const targetsX = [0, 1, 2].map((side) => [...otherX, ...canvasEdgeTargets('x', side as 0 | 1 | 2, canvas)]);
  const pickX = pick('x', movingX, targetsX);
  if (pickX) {
    left += pickX.offset;
    guides.push({ axis: 'x', pos: pickX.pos });
  }

  const targetsY = [0, 1, 2].map((side) => [...otherY, ...canvasEdgeTargets('y', side as 0 | 1 | 2, canvas)]);
  const pickY = pick('y', movingY, targetsY);
  if (pickY) {
    top += pickY.offset;
    guides.push({ axis: 'y', pos: pickY.pos });
  }

  return { left, top, guides };
}

export interface ResizeSnapResult extends SnapResult {
  width: number;
  height: number;
}

/**
 * resize 专用吸附：只吸附"正在被拖动的边"，对边固定在原位。
 *
 * 和 snapRect（移动用，整体平移 left/top）不同——resize 若也整体平移，
 * 会把本该固定的锚定边（如拖右下角时的左上）挪走，表现为"调尺寸时位置乱跳"。
 * 这里按方向选边：
 *   - 含 w：吸附左边，右边保持（改 left + width）
 *   - 含 e：吸附右边，左边保持（只改 width）
 *   - 含 n：吸附上边，下边保持（改 top + height）
 *   - 含 s：吸附下边，上边保持（只改 height）
 * 吸附命中时同步修正 width/height，使对边坐标不变。
 *
 * @param moved    resizeRect 算出的候选盒
 * @param dir      手柄方向（w/e/n/s 组合，'r' 表示旋转不做吸附）
 * @param others   其它元素盒
 * @param canvas   画布尺寸（pt）
 * @param threshold 吸附阈值（pt）
 */
export function snapResizeRect(
  moved: SnapTarget,
  dir: string,
  others: SnapTarget[],
  canvas: { width: number; height: number },
  threshold = 3,
  options?: SnapOptions,
): ResizeSnapResult {
  const guides: GuideLine[] = [];
  let { left, top, width, height } = moved;
  const MIN = 8;
  const releaseThreshold = Math.max(threshold, options?.releaseThreshold ?? threshold);
  const state = options?.state;

  const otherX: number[] = [];
  const otherY: number[] = [];
  for (const o of others) {
    otherX.push(o.left, o.left + o.width / 2, o.left + o.width);
    otherY.push(o.top, o.top + o.height / 2, o.top + o.height);
  }
  const nearest = (v: number, ts: number[]): number | undefined => {
    let best: number | undefined;
    let bestAbs = threshold + 1;
    for (const t of ts) {
      const a = Math.abs(t - v);
      if (a <= threshold && a < bestAbs) { bestAbs = a; best = t; }
    }
    return best;
  };
  /** 单边吸附：已吸附住的边在 releaseThreshold 内保持，不因超出进入阈值立刻弹开 */
  const pickEdge = (axis: 'x' | 'y', side: 0 | 2, edge: number, targets: number[]): number | undefined => {
    const prev = state?.[axis];
    if (prev) {
      if (prev.side === side && Math.abs(prev.pos - edge) <= releaseThreshold) return prev.pos;
      delete state![axis];
    }
    const hit = nearest(edge, targets);
    if (hit !== undefined && state) state[axis] = { side, pos: hit };
    return hit;
  };

  const hasW = dir.includes('w');
  const hasE = dir.includes('e');
  const hasN = dir.includes('n');
  const hasS = dir.includes('s');

  // 水平：右边界固定时吸附左边；左边界固定时吸附右边。
  // 画布边缘按"同侧配对"参与：拖左边只用 [0, 中线]，拖右边只用 [中线, W]，
  // 避免拖左边却吸到画布右边缘把元素拉长到画布外（垂直同理）。
  if (hasW || hasE) {
    const right = left + width;
    const edge = hasW ? left : right;
    const side: 0 | 2 = hasW ? 0 : 2;
    const targets = [...otherX, ...canvasEdgeTargets('x', side, canvas)];
    const hit = pickEdge('x', side, edge, targets);
    if (hit !== undefined) {
      guides.push({ axis: 'x', pos: hit });
      if (hasW) {
        const newLeft = Math.min(hit, right - MIN);
        width = right - newLeft;
        left = newLeft;
      } else {
        width = Math.max(MIN, hit - left);
      }
    }
  }

  // 垂直：下边界固定时吸附上边；上边界固定时吸附下边（同侧配对）
  if (hasN || hasS) {
    const bottom = top + height;
    const edge = hasN ? top : bottom;
    const side: 0 | 2 = hasN ? 0 : 2;
    const targets = [...otherY, ...canvasEdgeTargets('y', side, canvas)];
    const hit = pickEdge('y', side, edge, targets);
    if (hit !== undefined) {
      guides.push({ axis: 'y', pos: hit });
      if (hasN) {
        const newTop = Math.min(hit, bottom - MIN);
        height = bottom - newTop;
        top = newTop;
      } else {
        height = Math.max(MIN, hit - top);
      }
    }
  }

  return { left, top, width, height, guides };
}

/** 把值限制在画布内（拖动不拖出纸张） */
export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** 四舍五入到 0.5pt，避免浮点尾巴污染模板 JSON */
export function snapHalf(v: number): number {
  return Math.round(v * 2) / 2;
}
