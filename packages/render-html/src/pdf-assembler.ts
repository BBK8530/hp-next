/**
 * PDF 组装方式：
 *   - 同组共用大图（实验选项）必须用 jsPDF 的 alias 复用图片字节；
 *   - 常规逐页切图默认交给 Worker 逐页写字节，主线程只负责截图和切图；
 *     浏览器不支持 Worker 时改在主线程写字节，两者产出同样的 PDF 结构。
 */
import { StreamPdfWriter } from './stream-pdf';

export interface PdfImagePlacement {
  imageData: Uint8Array<ArrayBuffer> | string;
  /** 放在纸上的位置和尺寸，仅 jsPDF 分支用 */
  x: number;
  y: number;
  w: number;
  h: number;
  alias: string;
  /** 图片自身像素尺寸，写进 PDF 的 /Width /Height */
  imgW: number;
  imgH: number;
}

export interface PdfAssembler {
  addPageJpeg(p: PdfImagePlacement): Promise<void>;
  finish(): Promise<Blob>;
  dispose(): void;
}

export interface PdfAssemblerOptions {
  useWorker: boolean;
  sharedGroupImage: boolean;
  sharedGroupImageDataUrl: boolean;
}

export async function createPdfAssembler(
  pageSize: { widthPt: number; heightPt: number },
  orientation: 'portrait' | 'landscape',
  opts: PdfAssemblerOptions,
): Promise<PdfAssembler> {
  if (opts.sharedGroupImage) return createJsPdfAssembler(pageSize, orientation);
  if (opts.useWorker && canUseWorker()) {
    try {
      return await createWorkerAssembler(pageSize);
    } catch {
      // 浏览器限制 blob: Worker（如 CSP）时直接改在主线程写，不影响导出
    }
  }
  return createMainThreadAssembler(pageSize);
}

function canUseWorker(): boolean {
  return typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
}

async function createJsPdfAssembler(
  pageSize: { widthPt: number; heightPt: number },
  orientation: 'portrait' | 'landscape',
): Promise<PdfAssembler> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    unit: 'pt',
    format: [pageSize.widthPt, pageSize.heightPt],
    orientation,
    compress: true,
  });
  let pageIndex = 0;
  return {
    async addPageJpeg(p) {
      if (pageIndex > 0) pdf.addPage([pageSize.widthPt, pageSize.heightPt], orientation);
      pdf.addImage(p.imageData, 'JPEG', p.x, p.y, p.w, p.h, p.alias, 'FAST');
      pageIndex++;
    },
    async finish() {
      return pdf.output('blob');
    },
    dispose() {},
  };
}

async function createMainThreadAssembler(pageSize: { widthPt: number; heightPt: number }): Promise<PdfAssembler> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const writer = new StreamPdfWriter(pageSize.widthPt, pageSize.heightPt, (u8) => { parts.push(u8); });
  await writer.start();
  return {
    async addPageJpeg(p) {
      if (typeof p.imageData === 'string') throw new Error('逐页写字节只接受 Uint8Array');
      await writer.addJpegPage(p.imageData, p.imgW, p.imgH);
    },
    async finish() {
      await writer.finish();
      const blob = new Blob(parts, { type: 'application/pdf' });
      parts.length = 0;
      return blob;
    },
    dispose() {},
  };
}

async function createWorkerAssembler(pageSize: { widthPt: number; heightPt: number }): Promise<PdfAssembler> {
  const { default: PdfWorker } = await import('./pdf-worker?worker&inline');
  const worker = new PdfWorker();
  let pending: { resolve: () => void; reject: (err: Error) => void } | null = null;
  let resultBlob: Blob | null = null;

  const wait = () => new Promise<void>((resolve, reject) => { pending = { resolve, reject }; });
  const fail = (err: Error) => {
    const p = pending;
    pending = null;
    p?.reject(err);
  };
  const done = () => {
    const p = pending;
    pending = null;
    p?.resolve();
  };

  worker.onerror = (e) => fail(new Error(e.message || 'PDF Worker 出错'));
  worker.onmessage = (e) => {
    const msg = e.data;
    if (msg?.type === 'error') fail(new Error(msg.message));
    else {
      if (msg?.type === 'done') resultBlob = msg.blob;
      done();
    }
  };

  try {
    let p = wait();
    worker.postMessage({ type: 'start', widthPt: pageSize.widthPt, heightPt: pageSize.heightPt });
    await p;

    return {
      async addPageJpeg(placement) {
        if (typeof placement.imageData === 'string') throw new Error('Worker 写页只接受 Uint8Array');
        // 转移 buffer 给 Worker，主线程不再保留这份 JPEG
        const buf = placement.imageData.byteOffset === 0 && placement.imageData.byteLength === placement.imageData.buffer.byteLength
          ? placement.imageData.buffer as ArrayBuffer
          : placement.imageData.slice().buffer as ArrayBuffer;
        p = wait();
        worker.postMessage({ type: 'page', jpeg: buf, imgW: placement.imgW, imgH: placement.imgH }, [buf]);
        await p;
      },
      async finish() {
        p = wait();
        worker.postMessage({ type: 'finish' });
        await p;
        if (!resultBlob) throw new Error('PDF Worker 没有返回文件');
        return resultBlob;
      },
      dispose() {
        worker.terminate();
      },
    };
  } catch (err) {
    worker.terminate();
    throw err;
  }
}
