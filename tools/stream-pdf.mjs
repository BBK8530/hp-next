/**
 * 光栅 PDF 流式写出的参考实现（保留供后续优化参考）。
 * 每页 JPEG 直接当 /DCTDecode 图像流写出，不保留图片数据，只记每个对象的字节偏移。
 * sink 可以是「推入 Uint8Array 分片数组」或「直接写文件」，两者共用同一份写字节逻辑。
 * 配套测试脚本：tools/perf-stream-pdf.mjs
 */

const enc = new TextEncoder();

export class StreamPdfWriter {
  constructor(widthPt, heightPt, sink) {
    this.widthPt = widthPt;
    this.heightPt = heightPt;
    this.sink = sink;
    this.offset = 0;
    this.offsets = [0]; // 1-based 对象号 -> 字节偏移
    this.pageCount = 0;
    this.kids = [];
    this.started = false;
    this.finished = false;
  }

  async writeBytes(u8) {
    await this.sink(u8);
    this.offset += u8.length;
  }

  async writeAscii(str) {
    await this.writeBytes(enc.encode(str));
  }

  async start() {
    if (this.started) return;
    this.started = true;
    await this.writeBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x33, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    this.offsets[1] = this.offset;
    await this.writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  }

  async addJpegPage(jpeg, imgW, imgH) {
    const w = this.widthPt.toFixed(2);
    const h = this.heightPt.toFixed(2);
    const pageObj = 3 + this.pageCount * 3;
    const contentObj = pageObj + 1;
    const imgObj = pageObj + 2;

    this.offsets[pageObj] = this.offset;
    await this.writeAscii(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] ` +
      `/Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`,
    );

    const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q\n`;
    this.offsets[contentObj] = this.offset;
    await this.writeAscii(`${contentObj} 0 obj\n<< /Length ${enc.encode(content).length} >>\nstream\n${content}endstream\nendobj\n`);

    this.offsets[imgObj] = this.offset;
    await this.writeAscii(
      `${imgObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
    );
    await this.writeBytes(jpeg);
    await this.writeAscii('\nendstream\nendobj\n');

    this.kids.push(`${pageObj} 0 R`);
    this.pageCount++;
  }

  async finish() {
    if (this.finished) return;
    this.finished = true;
    this.offsets[2] = this.offset;
    await this.writeAscii(`2 0 obj\n<< /Type /Pages /Kids [${this.kids.join(' ')}] /Count ${this.pageCount} >>\nendobj\n`);

    const xrefOffset = this.offset;
    const size = this.offsets.length;
    let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
    for (let i = 1; i < size; i++) {
      xref += `${String(this.offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
    }
    xref += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    await this.writeAscii(xref);
    return { bytes: this.offset, pages: this.pageCount, objects: size - 1 };
  }
}

export function base64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
