/**
 * 压测用 Worker：接收主线程切好的每页 JPEG，按顺序写成一个 PDF。
 * 每写完一页就丢掉这份 JPEG，只留下 PDF 字节分片，最后拼成 Blob 传回主线程。
 */
import { StreamPdfWriter } from '/tools/stream-pdf.mjs';

let writer = null;
let parts = [];
let appendMs = 0;

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'start') {
      parts = [];
      appendMs = 0;
      writer = new StreamPdfWriter(msg.pageSize.widthPt, msg.pageSize.heightPt, async (u8) => {
        parts.push(u8);
      });
      await writer.start();
      self.postMessage({ type: 'started' });
    } else if (msg.type === 'page') {
      const t = performance.now();
      await writer.addJpegPage(new Uint8Array(msg.jpeg), msg.imgW, msg.imgH);
      appendMs += performance.now() - t;
      self.postMessage({ type: 'pageDone', index: msg.index, appendMs });
    } else if (msg.type === 'finish') {
      const t = performance.now();
      const info = await writer.finish();
      const blob = new Blob(parts, { type: 'application/pdf' });
      const outputMs = performance.now() - t;
      parts = [];
      writer = null;
      self.postMessage({ type: 'done', info, outputMs, appendMs, blob });
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err?.message ?? err) });
  }
};
