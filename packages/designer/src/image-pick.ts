/**
 * 图片选择/回填契约。
 *
 * 要解决的问题：属性面板负责「弹出文件选择框拿到 File」，但「File 变成哪个 URL」
 * 可能要交给外部（上传到对象存储 / 走内网图床 / 换压缩参数）。外部处理完需要一条
 * 明确的通道把地址写回当前图片元素的 src。这里给出三条、优先级从高到低：
 *
 *   1) handler 返回非空字符串  -> 用它（支持 Promise，异步上传最常见）
 *   2) handler 调用 ctx.setUrl -> 用它（多张/多次回填、或回调式 API 的场景）
 *   3) 都没给                   -> 视为取消，不改 src
 *
 * 另外 ctx.toDataUrl() 把内置压缩暴露给外部，外部可「先本地压缩预览、再异步上传返回」，
 * 不必自己重复实现 canvas 压缩。
 */
import type { ImageCompressOptions } from './image-compress.js';

/** 交给外部处理图片时可用的上下文 */
export interface ImagePickContext {
  /** 用户选中的原始文件 */
  file: File;
  /** 当前图片元素（可读 element.id / options 等） */
  element: {
    id?: string;
    options: Record<string, unknown>;
    [key: string]: unknown;
  };
  /** 当前 src（编辑前的值），方便外部做对比/取消 */
  currentSrc: string;
  /**
   * 显式回填地址：调用即写回当前元素的 src（走撤销栈）。
   * 与 return 并存时 return 优先；可在异步回调里多次调用（每次一条撤销记录）。
   */
  setUrl: (url: string) => void;
  /** 内置压缩：返回 base64 dataURL，外部可直接用或改造后再 setUrl */
  toDataUrl: (options?: ImageCompressOptions) => Promise<string>;
}

/**
 * 图片选择回调。
 * - 返回 string/Promise<string>：直接写回（最常用）
 * - 返回 null/undefined/void：交给 ctx.setUrl 异步回填，或表示取消
 * - 不传回调：属性面板走默认压缩并写回
 */
export type ImagePickHandler = (
  ctx: ImagePickContext,
) => string | null | undefined | void | Promise<string | null | undefined | void>;
