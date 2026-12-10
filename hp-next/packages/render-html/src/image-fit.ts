/**
 * CSS object-fit 的坐标系无关计算核心。
 *
 * 矢量 PDF（pdf-vector.ts，y 向上、pt）与光栅 PDF（pdf.ts，y 向下、px）
 * 需要同一套 fit 语义。把纯计算抽到这里，两条链路只负责坐标系换算，
 * 避免"修了矢量忘了光栅"这类分叉 bug。
 */

/** 绘制结果（与输入同单位，y 从盒子顶向下，CSS 习惯） */
export interface FitImageRect {
  /** 绘制区域左上角 x（相对盒子左） */
  x: number;
  /** 绘制区域左上角 y（相对盒子顶） */
  y: number;
  width: number;
  height: number;
  /** 绘制区域超出盒子，需要裁剪（cover / none 的大图） */
  overflow: boolean;
}

/**
 * 按 CSS object-fit 计算图片在盒子里的绘制矩形。
 * 输入输出单位一致即可（px 或 pt 都行），不假设坐标系原点方向。
 *
 * - fill（含 ''/未知）：拉伸铺满盒子
 * - contain：等比完整放入
 * - cover：等比铺满盒子，超出部分裁剪
 * - none：按原始尺寸绘制，超出部分裁剪
 * - scale-down：取 contain 与 none 中较小的缩放
 */
export function fitImageIntoBox(
  sourceW: number,
  sourceH: number,
  boxW: number,
  boxH: number,
  fit: string,
  posX = 0.5,
  posY = 0.5,
): FitImageRect {
  const sw = Math.max(1, sourceW), sh = Math.max(1, sourceH);
  const bw = boxW, bh = boxH;
  let dw = sw, dh = sh;
  switch (fit) {
    case 'contain': {
      const s = Math.min(bw / sw, bh / sh);
      dw = sw * s; dh = sh * s;
      break;
    }
    case 'cover': {
      const s = Math.max(bw / sw, bh / sh);
      dw = sw * s; dh = sh * s;
      break;
    }
    case 'none':
      break;
    case 'scale-down': {
      const s = Math.min(1, bw / sw, bh / sh);
      dw = sw * s; dh = sh * s;
      break;
    }
    default: // fill / '' / 未知值：拉伸铺满
      return { x: 0, y: 0, width: bw, height: bh, overflow: false };
  }
  const x = (bw - dw) * posX;
  const y = (bh - dh) * posY;
  // 正偏移是往盒内缩进（contain 留白），只有尺寸本身超出才是溢出。
  const overflow = dw > bw + 0.01 || dh > bh + 0.01;
  return { x, y, width: dw, height: dh, overflow };
}

/** 把 CSS object-position 解析成 0..1 的比例（支持百分比、px、left/center/right 等） */
export function objectPositionOf(raw: string | undefined, boxW: number, boxH: number): [number, number] {
  const parts = (raw || '').trim().split(/\s+/).filter(Boolean);
  const parse = (v: string | undefined, size: number, fallback: number): number => {
    if (!v) return fallback;
    if (v.endsWith('%')) {
      const n = parseFloat(v);
      return Number.isFinite(n) ? Math.min(1, Math.max(0, n / 100)) : fallback;
    }
    if (v === 'left' || v === 'top') return 0;
    if (v === 'right' || v === 'bottom') return 1;
    if (v === 'center') return 0.5;
    const n = parseFloat(v);
    return Number.isFinite(n) && size > 0 ? Math.min(1, Math.max(0, n / size)) : fallback;
  };
  // CSS 单值：center → 两轴居中；left/right/百分比/px → 第二轴仍居中（规范默认 center）
  const second = parts[1] ?? (parts[0] === 'center' ? 'center' : undefined);
  return [parse(parts[0], boxW, 0.5), parse(second, boxH, 0.5)];
}
