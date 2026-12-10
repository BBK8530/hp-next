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
 * 拖动/缩放后的吸附：把移动盒的 6 条对齐线（左/中/右、上/中/下）
 * 与参考盒的对齐线 + 画布边界比较，最近且小于阈值的方向吸附过去。
 *
 * @param moving 移动后的候选盒
 * @param others 其它元素盒（不含自己）
 * @param canvas { width, height } 画布尺寸（pt），用于边界吸附
 * @param threshold 吸附阈值（pt），一般 3
 */
export function snapRect(
  moving: SnapTarget,
  others: SnapTarget[],
  canvas: { width: number; height: number },
  threshold = 3,
): SnapResult {
  const guides: GuideLine[] = [];
  let { left, top } = moving;

  const movingX = [left, left + moving.width / 2, left + moving.width];
  const movingY = [top, top + moving.height / 2, top + moving.height];

  const targetX: number[] = [0, canvas.width / 2, canvas.width];
  const targetY: number[] = [0, canvas.height / 2, canvas.height];
  for (const o of others) {
    targetX.push(o.left, o.left + o.width / 2, o.left + o.width);
    targetY.push(o.top, o.top + o.height / 2, o.top + o.height);
  }

  // 水平方向：每个 movingX 找最近的 targetX，取位移最小的一个
  let bestDx = 0;
  let bestDxAbs = threshold + 1;
  let bestGx: number | undefined;
  for (const mx of movingX) {
    for (const tx of targetX) {
      const d = tx - mx;
      const a = Math.abs(d);
      if (a <= threshold && a < bestDxAbs) {
        bestDxAbs = a;
        bestDx = d;
        bestGx = tx;
      }
    }
  }
  if (bestGx !== undefined) {
    left += bestDx;
    guides.push({ axis: 'x', pos: bestGx });
  }

  let bestDy = 0;
  let bestDyAbs = threshold + 1;
  let bestGy: number | undefined;
  for (const my of movingY) {
    for (const ty of targetY) {
      const d = ty - my;
      const a = Math.abs(d);
      if (a <= threshold && a < bestDyAbs) {
        bestDyAbs = a;
        bestDy = d;
        bestGy = ty;
      }
    }
  }
  if (bestGy !== undefined) {
    top += bestDy;
    guides.push({ axis: 'y', pos: bestGy });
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
): ResizeSnapResult {
  const guides: GuideLine[] = [];
  let { left, top, width, height } = moved;
  const MIN = 8;

  const targetX: number[] = [0, canvas.width / 2, canvas.width];
  const targetY: number[] = [0, canvas.height / 2, canvas.height];
  for (const o of others) {
    targetX.push(o.left, o.left + o.width / 2, o.left + o.width);
    targetY.push(o.top, o.top + o.height / 2, o.top + o.height);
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

  const hasW = dir.includes('w');
  const hasE = dir.includes('e');
  const hasN = dir.includes('n');
  const hasS = dir.includes('s');

  // 水平：右边界固定时吸附左边；左边界固定时吸附右边
  if (hasW || hasE) {
    const right = left + width;
    const edge = hasW ? left : right;
    const hit = nearest(edge, targetX);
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

  // 垂直：下边界固定时吸附上边；上边界固定时吸附下边
  if (hasN || hasS) {
    const bottom = top + height;
    const edge = hasN ? top : bottom;
    const hit = nearest(edge, targetY);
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
