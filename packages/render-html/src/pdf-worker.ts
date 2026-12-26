/**
 * PDF 写出 Worker：主线程把切好的每页 JPEG 传进来，
 * 这里按顺序写成一个 PDF，最后把完整 Blob 传回去。
 * JPEG 传进来后转移所有权，主线程不用再留副本。
 */
import { StreamPdfWriter } from './stream-pdf';

type InMessage =
  | { type: 'start'; widthPt: number; heightPt: number }
  | { type: 'page'; jpeg: ArrayBuffer; imgW: number; imgH: number }
  | { type: 'finish' };

const scope = globalThis as unknown as {
  onmessage: ((e: MessageEvent<InMessage>) => void) | null;
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
};

let writer: StreamPdfWriter | null = null;
let parts: Uint8Array<ArrayBuffer>[] = [];

scope.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'start') {
      parts = [];
      writer = new StreamPdfWriter(msg.widthPt, msg.heightPt, (u8) => { parts.push(u8); });
      await writer.start();
      scope.postMessage({ type: 'started' });
    } else if (msg.type === 'page') {
      if (!writer) throw new Error('PDF Worker 尚未初始化');
      await writer.addJpegPage(new Uint8Array(msg.jpeg), msg.imgW, msg.imgH);
      scope.postMessage({ type: 'pageDone' });
    } else if (msg.type === 'finish') {
      if (!writer) throw new Error('PDF Worker 尚未初始化');
      await writer.finish();
      const blob = new Blob(parts, { type: 'application/pdf' });
      parts = [];
      writer = null;
      scope.postMessage({ type: 'done', blob });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    scope.postMessage({ type: 'error', message });
  }
};
