/**
 * 生成矢量 PDF 用的轻量中文字体子集（可选 embedGlyphs 模式）。
 *
 * 为什么不把字体塞进前端 bundle：
 *   - 浏览器读不到系统字体字节（沙箱），必须用一份可合法分发的字体；
 *   - 全量思源黑体 ~9MB，前端不可接受；
 *   - 按「测试数据实际用到的字符」子集化后通常只有几十 KB。
 *
 * 用法：
 *   node tools/font-subset.mjs                    # 用内置扫描到的字形集
 *   node tools/font-subset.mjs --font <path.ttf>  # 指定字体（默认优先思源黑体/黑体）
 *   node tools/font-subset.mjs --text "额外字符"   # 追加自定义字符
 *
 * 产物：`packages/render-html/src/font-subset.generated.ts`
 *   export const FONT_SUBSET_BASE64 = '...';  // renderVectorPdf({ embedGlyphs: true, fontSubset: FONT_SUBSET_BASE64 })
 *
 * 默认字体选择顺序（都能合法分发）：项目内 fonts/*.ttf > 系统 NotoSansSC > 系统 SimHei。
 * 注意：SimHei/微软雅黑是商业授权字体，子集**仅供内部验证**，对外分发请换成
 * 思源黑体（SIL OFL）或提供自有授权字体（--font）。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import subsetFont from 'subset-font';
import { create as createFont } from 'fontkit';

const ROOT = path.resolve(import.meta.dirname, '..');
const ARGS = process.argv.slice(2);
const fontArg = ARGS.indexOf('--font');
const textArg = ARGS.indexOf('--text');

// ---- 收集字形集：扫描 fixtures 的 JSON（模板 + 数据里的所有中文/符号） ----
async function collectChars() {
  // 常见补充：运行时生成的页码/日期/标点，未必出现在 fixture 原文里。
  const set = new Set(
    '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ' +
    ' .,:;-_()[]{}<>/\'"!?@#$%^&*+=~`\\|°￥元§①②③④⑤⑥⑦⑧⑨⑩' +
    '…—–“”‘’•·《》〈〉「」『』（）【】、。，！？；：第页共年月日时分秒',
  );
  const dir = path.join(ROOT, 'fixtures/templates');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    const raw = await fs.readFile(path.join(dir, f), 'utf8');
    for (const ch of raw) {
      const cp = ch.codePointAt(0);
      // 不能只挑 CJK 段：模板里混着 …（U+2026）、“”（U+201C/D）等，
      // 漏掉的字形会变成 .notdef（显示空白、提取出 \u0000）。
      if (cp >= 0x20 && cp !== 0x7f) set.add(ch);
    }
  }
  if (textArg >= 0) for (const ch of ARGS[textArg + 1] ?? '') set.add(ch);
  return [...set].join('');
}

// ---- 选字体 ----
async function pickFont() {
  if (fontArg >= 0) {
    const p = ARGS[fontArg + 1];
    await fs.access(p);
    return p;
  }
  const candidates = [
    // 思源黑体（SIL OFL）可自由分发，默认用它。
    // 若内网已有 Microsoft YaHei 授权，可用 `node tools/ttc-extract.mjs
    // C:/Windows/Fonts/msyh.ttc fonts/MicrosoftYaHei.ttf` 提取后放到 fonts/ 下，
    // 排在思源黑体之前即可让 PDF 字形与页面完全一致（不入库商业字体）。
    path.join(ROOT, 'fonts/MicrosoftYaHei.ttf'),
    path.join(ROOT, 'fonts/NotoSansSC-Regular.ttf'),
    path.join(ROOT, 'fonts/SourceHanSansSC-Regular.otf'),
    'C:/Windows/Fonts/NotoSansSC-VF.ttf',
    'C:/Windows/Fonts/simhei.ttf',
    '/System/Library/Fonts/PingFang.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  ];
  for (const p of candidates) {
    try { await fs.access(p); return p; } catch { /* 试下一个 */ }
  }
  throw new Error('找不到可用字体。请用 --font <path.ttf> 指定，或放一份到 fonts/ 目录。');
}

const chars = await collectChars();
const fontPath = await pickFont();
const full = await fs.readFile(fontPath);
const subset = await subsetFont(full, chars, { targetFormat: 'truetype' });
const b64 = Buffer.from(subset).toString('base64');

// 关键：PDF 内嵌 CIDFontType2 用 /CIDToGIDMap /Identity 时，CID 必须等于
// 字体文件里的真实 glyph id。子集化会重新编号字形，所以要在**子集字体**
// 上查 cmap，生成 char → GID 映射随字体一起打包。缺了这一步，文字会显示成
// 随机符号（CID 被当成 GID 直接查表），ToUnicode 仍正确所以只看文本提取
// 发现不了。
const font = createFont(subset);
const glyphMap = {};
// 字形真实宽度（1000 单位制）。PDF 的 CIDFontType2 若不写 /W，默认 DW 1000，
// 会把英文/数字全部当全角，画面上 "4 2 0" 被拉散 —— 和页面排版差十万八千里。
const glyphWidths = {};
const upm = font.unitsPerEm || 1000;
let missing = 0;
for (const ch of chars) {
  const glyph = font.glyphsForString(ch)[0];
  const gid = glyph?.id ?? 0;
  if (!gid) missing++;
  glyphMap[ch] = gid;
  glyphWidths[ch] = glyph ? Math.round((glyph.advanceWidth / upm) * 1000) : 1000;
}
const out = path.join(ROOT, 'packages/render-html/src/font-subset.generated.ts');
await fs.writeFile(
  out,
  `// 由 tools/font-subset.mjs 生成，勿手改。\n` +
  `// 字形来源：${path.basename(fontPath)} · ${chars.length} 字符 · ${Math.round(subset.length / 1024)} KB\n` +
  `export const FONT_SUBSET_BASE64 = '${b64}';\n` +
  `export const FONT_SUBSET_GLYPHS: Record<string, number> = ${JSON.stringify(glyphMap)};\n` +
  `export const FONT_SUBSET_WIDTHS: Record<string, number> = ${JSON.stringify(glyphWidths)};\n`,
  'utf8',
);
console.log(`字体: ${fontPath}`);
console.log(`字形: ${chars.length} 个字符（映射不到: ${missing}）`);
console.log(`子集: ${Math.round(subset.length / 1024)} KB (base64 ${Math.round(b64.length / 1024)} KB)`);
console.log(`已写入: ${path.relative(ROOT, out)}`);
console.log('用法: renderVectorPdf(html, pageSize, { embedGlyphs: true, fontSubset: FONT_SUBSET_BASE64, glyphMap: FONT_SUBSET_GLYPHS })');
