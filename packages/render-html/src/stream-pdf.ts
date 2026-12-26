/**
 * 逐页写出光栅 PDF 的字节。
 *
 * JPEG 本身已经是压缩好的字节，直接当 /DCTDecode 图像流放进 PDF，
 * 不用交给 jsPDF 攒着再统一输出。每写完一页就把这份 JPEG 丢掉，
 * 内存里只留每个对象的字节位置；最后补写页列表、xref 和 trailer。
 */
const enc = new TextEncoder();

export type PdfByteSink = (u8: Uint8Array<ArrayBuffer>) => void | Promise<void>;

export class StreamPdfWriter {
  readonly widthPt: number;
  readonly heightPt: number;
  private sink: PdfByteSink;
  private offset = 0;
  /** 1 开始的对象号 -> 字节偏移 */
  private offsets: number[] = [0];
  private kids: string[] = [];
  private started = false;
  private finished = false;

  constructor(widthPt: number, heightPt: number, sink: PdfByteSink) {
    this.widthPt = widthPt;
    this.heightPt = heightPt;
    this.sink = sink;
  }

  private async writeBytes(u8: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.sink(u8);
    this.offset += u8.length;
  }

  private async writeAscii(str: string): Promise<void> {
    await this.writeBytes(enc.encode(str));
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await this.writeBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x33, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    this.offsets[1] = this.offset;
    await this.writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  }

  /** 追加一页，图片铺满整张纸；jpeg 写完就不再保留 */
  async addJpegPage(jpeg: Uint8Array<ArrayBuffer>, imgW: number, imgH: number): Promise<void> {
    const w = this.widthPt.toFixed(2);
    const h = this.heightPt.toFixed(2);
    const pageObj = 3 + this.kids.length * 3;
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
  }

  async finish(): Promise<{ bytes: number; pages: number; objects: number }> {
    const pages = this.kids.length;
    if (this.finished) return { bytes: this.offset, pages, objects: this.offsets.length - 1 };
    this.finished = true;
    this.offsets[2] = this.offset;
    await this.writeAscii(`2 0 obj\n<< /Type /Pages /Kids [${this.kids.join(' ')}] /Count ${pages} >>\nendobj\n`);

    const xrefOffset = this.offset;
    const size = this.offsets.length;
    let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
    for (let i = 1; i < size; i++) {
      xref += `${String(this.offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
    }
    xref += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    await this.writeAscii(xref);
    return { bytes: this.offset, pages, objects: size - 1 };
  }
}
