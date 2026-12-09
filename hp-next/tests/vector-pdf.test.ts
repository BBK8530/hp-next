import { describe, expect, it } from 'vitest';
import { create as createFont } from 'fontkit';
import { allocateCids, toPdfBaseFont } from '@hp/render-html';
import { FONT_SUBSET_BASE64, FONT_SUBSET_GLYPHS } from '../packages/render-html/src/font-subset.generated.js';

describe('矢量 PDF：CSS 字体名 → PDF BaseFont 映射', () => {
  it('模板里实际用到的字体都能映射到标准 PDF 名', () => {
    expect(toPdfBaseFont('微软雅黑', 'SimSun')).toBe('MicrosoftYaHei');
    expect(toPdfBaseFont('SimSun', 'SimSun')).toBe('SimSun');
    expect(toPdfBaseFont('"Microsoft YaHei", sans-serif', 'SimSun')).toBe('MicrosoftYaHei');
  });

  it('CSS 字体栈取第一个，忽略引号与大小写', () => {
    expect(toPdfBaseFont('"宋体", "Times New Roman"', 'SimSun')).toBe('SimSun');
    expect(toPdfBaseFont('SIMHEI', 'SimSun')).toBe('SimHei');
    expect(toPdfBaseFont('  Noto Sans SC , sans-serif  ', 'SimSun')).toBe('NotoSansCJKsc');
  });

  it('无法识别时：已是 PostScript 名则照用，否则回落兜底字体', () => {
    expect(toPdfBaseFont('MyCustomFont', 'SimSun')).toBe('MyCustomFont');
    expect(toPdfBaseFont('中文自定义字体, sans', 'SimSun')).toBe('SimSun');
    expect(toPdfBaseFont(undefined, 'SimSun')).toBe('SimSun');
  });
});

describe('矢量 PDF：CID 分配（视觉正确性的关键）', () => {
  it('内嵌字形时 CID 必须取字体真实 GID，不能按出现顺序编号', () => {
    // 回归：按出现顺序编号会让 CID 被当成 GID 查表，中文显示成随机 ASCII 符号。
    expect([...allocateCids(['姓', '名'], true, { '姓': 10, '名': 9 })]).toEqual([['姓', 10], ['名', 9]]);
  });

  it('非内嵌模式仍按出现顺序分配', () => {
    expect([...allocateCids(['姓', '名'], false)]).toEqual([['姓', 1], ['名', 2]]);
  });

  it('字体里没有的字形不登记，避免多个字符共用一个 CID', () => {
    expect([...allocateCids(['中', '𐀀'], true, { '中': 42 })]).toEqual([['中', 42]]);
  });
});

describe('矢量 PDF：内置字体子集与 GID 映射表', () => {
  const ttf = Buffer.from(FONT_SUBSET_BASE64, 'base64');
  const font = createFont(ttf);

  it('覆盖模板与运行时常见字符（含省略号、中文引号）', () => {
    for (const ch of '姓名黄磊…—“”‘’第页共年月日0123456789') {
      expect(FONT_SUBSET_GLYPHS[ch], `缺字形: ${ch}`).toBeGreaterThan(0);
    }
  });

  it('映射表与子集字体 cmap 完全一致', () => {
    // 回归：映射表若与字体字节不匹配，PDF 画面会乱而文本提取仍正确。
    for (const [ch, gid] of Object.entries(FONT_SUBSET_GLYPHS)) {
      expect(font.glyphsForString(ch)[0]?.id, `GID 不匹配: ${ch}`).toBe(gid);
    }
  });
});
