/**
 * 从 TTC 字体集合里提取单个字体，重打包成独立 TTF。
 * subset-font（harfbuzz）不认 ttcf，微软雅黑 msyh.ttc 要先过这一步。
 *
 * 用法：node tools/ttc-extract.mjs <in.ttc> <out.ttf> [字体索引，默认 0]
 * 产物是临时文件，只需在 npm run font:subset 之前生成一次。
 */
import fs from 'node:fs/promises';

const [input, output, indexArg] = process.argv.slice(2);
if (!input || !output) {
  console.error('用法: node tools/ttc-extract.mjs <in.ttc> <out.ttf> [index]');
  process.exit(1);
}
const index = Number(indexArg ?? 0);
const src = await fs.readFile(input);
const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
if (dv.getUint32(0) !== 0x74746366) throw new Error('不是 TTC 文件（缺少 ttcf 标记）');

const numFonts = dv.getUint32(8);
if (index >= numFonts) throw new Error(`字体索引 ${index} 越界（共 ${numFonts} 个）`);
const fontOffset = dv.getUint32(12 + index * 4);
const fdv = new DataView(src.buffer, src.byteOffset + fontOffset, src.byteLength - fontOffset);

const numTables = fdv.getUint16(4);
const tables = [];
for (let i = 0; i < numTables; i++) {
  const p = 12 + i * 16;
  const tag = String.fromCharCode(...src.subarray(fontOffset + p, fontOffset + p + 4));
  const checksum = fdv.getUint32(p + 4);
  const offset = fdv.getUint32(p + 8);
  const length = fdv.getUint32(p + 12);
  tables.push({ tag, checksum, offset, length, data: src.subarray(offset, offset + length) });
}

// sfnt 头 + numTables 个 16 字节表目录，表数据按 4 字节对齐
const headerSize = 12 + numTables * 16;
let cursor = headerSize;
for (const t of tables) {
  t.newOffset = cursor;
  cursor += t.length;
  cursor = (cursor + 3) & ~3;
}
const out = Buffer.alloc(cursor);
const odv = new DataView(out.buffer, out.byteOffset, out.byteLength);
odv.setUint32(0, 0x00010000); // TrueType sfnt
odv.setUint16(4, numTables);
odv.setUint16(6, 0); // searchRange 等字段留 0，阅读器会自己算
odv.setUint16(8, 0);
odv.setUint16(10, 0);
tables.forEach((t, i) => {
  const p = 12 + i * 16;
  out.write(t.tag, p, 4, 'ascii');
  odv.setUint32(p + 4, t.checksum);
  odv.setUint32(p + 8, t.newOffset);
  odv.setUint32(p + 12, t.length);
  t.data.copy(out, t.newOffset);
});
await fs.writeFile(output, out);
console.log(`已提取 ${input} #${index} → ${output}（${Math.round(out.length / 1024)} KB，${numTables} 张表）`);
