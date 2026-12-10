/**
 * 图片压缩：把用户选择的本地 File 转成可写回 src 的 base64 dataURL。
 *
 * 设计约束：
 * - 顶层不碰 DOM / File / Image / document，纯函数 fitImageSize 可在 Node 单测。
 *   只有 compressImageFile 内部才在浏览器里构造 Image + canvas。
 * - 默认走「等比缩放 + JPEG 质量压缩」；PNG 透明图转成 PNG 以保留 alpha。
 * - 压缩失败不抛给属性面板之外：调用方 catch 后走 onError / 状态提示。
 */

export interface ImageCompressOptions {
  /** 最长边像素上限（默认 1600）；等比缩放，超出才缩，不放大 */
  maxEdge?: number;
  /** JPEG 质量 0~1（默认 0.82）；PNG 输出时忽略 */
  quality?: number;
  /**
   * 输出类型：
   * - 'auto'（默认）：源图 PNG/WebP 走 image/png 保留透明，其余走 image/jpeg
   * - 显式指定则强制该类型（image/jpeg 会丢透明，白底替代）
   */
  outputType?: 'auto' | 'image/jpeg' | 'image/png';
}

export interface CompressedImage {
  /** dataURL，可直接写回 src */
  dataUrl: string;
  width: number;
  height: number;
  /** 输出 dataURL 的长度估算（字节） */
  bytes: number;
  mimeType: string;
}

/** 默认最长边：A4 300dpi 下够清晰，同时把 dataURL 体积压在可接受范围 */
export const DEFAULT_MAX_EDGE = 1600;
export const DEFAULT_QUALITY = 0.82;

/**
 * 等比计算目标尺寸：最长边不超过 maxEdge，不放大，至少 1px。
 * 纯函数，便于单测；非法输入回退到安全值。
 */
export function fitImageSize(
  srcW: number,
  srcH: number,
  maxEdge: number = DEFAULT_MAX_EDGE,
): { width: number; height: number } {
  const w = Number.isFinite(srcW) && srcW > 0 ? Math.floor(srcW) : 0;
  const h = Number.isFinite(srcH) && srcH > 0 ? Math.floor(srcH) : 0;
  if (!w || !h) return { width: 0, height: 0 };
  const cap = Number.isFinite(maxEdge) && maxEdge > 0 ? Math.floor(maxEdge) : DEFAULT_MAX_EDGE;
  const longest = Math.max(w, h);
  if (longest <= cap) return { width: w, height: h };
  const scale = cap / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

/** 按 MIME 决定输出类型：auto 时透明可能源图（png/webp）保留 PNG */
export function outputMimeOf(sourceType: string, outputType: ImageCompressOptions['outputType']): string {
  if (outputType === 'image/jpeg' || outputType === 'image/png') return outputType;
  const t = String(sourceType ?? '').toLowerCase();
  return t === 'image/png' || t === 'image/webp' || t === 'image/gif' ? 'image/png' : 'image/jpeg';
}

/**
 * 浏览器内压缩 File -> dataURL。仅在调用时访问 DOM，Node 里 import 本模块安全。
 */
export async function compressImageFile(file: File, options: ImageCompressOptions = {}): Promise<CompressedImage> {
  if (!file || typeof file.type !== 'string' || !file.type.startsWith('image/')) {
    throw new Error('请选择图片文件');
  }
  const mimeType = outputMimeOf(file.type, options.outputType);
  const qualityRaw = options.quality ?? DEFAULT_QUALITY;
  const quality = Number.isFinite(qualityRaw) ? Math.min(1, Math.max(0, qualityRaw)) : DEFAULT_QUALITY;

  const bitmap = await decodeImage(file);
  const { width, height } = fitImageSize(bitmap.naturalWidth, bitmap.naturalHeight, options.maxEdge);
  if (!width || !height) throw new Error('图片尺寸无效');

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 canvas 上下文');
  // JPEG 不支持透明：先铺白底，避免透明区变黑
  if (mimeType === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  releaseImage(bitmap);

  const dataUrl = canvas.toDataURL(mimeType, quality);
  return { dataUrl, width, height, mimeType, bytes: dataUrl.length };
}

type DecodedImage = HTMLImageElement & { close?: () => void };

/** Image.decode() 优先，onload 兜底；objectURL 及时回收，避免大图驻留 */
function decodeImage(file: File): Promise<DecodedImage> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image() as DecodedImage;
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      if (err) {
        URL.revokeObjectURL(url);
        reject(err);
      } else {
        resolve(img);
      }
    };
    img.onload = () => finish();
    img.onerror = () => finish(new Error('图片解码失败，请确认文件未损坏'));
    img.src = url;
    // 老浏览器没有 decode() 也不会卡住：onload 已覆盖
    if (typeof img.decode === 'function') {
      img.decode().then(() => finish()).catch(() => { /* onload 仍可能成功 */ });
    }
  });
}

function releaseImage(img: DecodedImage): void {
  try {
    if (typeof img.close === 'function') img.close();
    img.src = '';
  } catch { /* 释放失败不影响结果 */ }
}
