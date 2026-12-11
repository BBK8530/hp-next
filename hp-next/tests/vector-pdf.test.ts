import { describe, expect, it } from 'vitest';
import { create as createFont } from 'fontkit';
import { allocateCids, blendFillOnWhite, clipHorizontalLines, estimateTextWidth, fitImageIntoBox, imageDrawRect, objectPositionOf, pdfMatrixCm, pdfRotateMatrix, rotateInScreen, svgFillRuleToPdfOp, toPdfBaseFont, unrotateAround } from '@hp/render-html';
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

describe('矢量 PDF：跨行单元格横线裁剪', () => {
  // 回归：border-collapse 表格里 <tr> 的横线被抄录后穿过 rowspan 表头文字
  // （数量/单价/金额/备注），必须挖掉遮挡区内的那段线。
  const mask = { x1: 100, x2: 200, yLo: 10, yHi: 30 };

  it('横线穿过遮挡矩形：切成左右两段', () => {
    const lines = [{ x1: 0, y1: 20, x2: 300, y2: 20, color: 'k', width: 1 }];
    const out = clipHorizontalLines(lines, [mask]);
    expect(out).toHaveLength(2);
    expect(out[0]!.x1).toBe(0);
    expect(out[0]!.x2).toBe(100);
    expect(out[1]!.x1).toBe(200);
    expect(out[1]!.x2).toBe(300);
  });

  it('整条横线都在遮挡区内：完全挖掉', () => {
    const lines = [{ x1: 120, y1: 20, x2: 180, y2: 20 }];
    expect(clipHorizontalLines(lines, [mask])).toHaveLength(0);
  });

  it('横线在遮挡区上下边界之外：原样保留', () => {
    const lines = [
      { x1: 0, y1: 10, x2: 300, y2: 10 },  // 等于下边界
      { x1: 0, y1: 30, x2: 300, y2: 30 },  // 等于上边界
      { x1: 0, y1: 40, x2: 300, y2: 40 },  // 区外
    ];
    expect(clipHorizontalLines(lines, [mask])).toEqual(lines);
  });

  it('竖线不受影响', () => {
    const lines = [{ x1: 150, y1: 0, x2: 150, y2: 40 }];
    expect(clipHorizontalLines(lines, [mask])).toEqual(lines);
  });
});

describe('矢量 PDF：SVG fill-rule → PDF 填充操作符', () => {
  it('bwip-js 二维码的 evenodd 必须译成 f*（否则定位角会被填实）', () => {
    expect(svgFillRuleToPdfOp('evenodd')).toBe('f*');
  });

  it('默认 / 未知规则沿用 nonzero 填充', () => {
    expect(svgFillRuleToPdfOp('nonzero')).toBe('f');
    expect(svgFillRuleToPdfOp(undefined)).toBe('f');
    expect(svgFillRuleToPdfOp(null)).toBe('f');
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

describe('图片 object-fit：坐标系无关核心（矢量与光栅共用）', () => {
  // y 从盒子顶向下，与 CSS / canvas 一致；源图 200×100 放进 160×160 盒
  it('contain：等比完整放入、居中、不溢出', () => {
    const r = fitImageIntoBox(200, 100, 160, 160, 'contain');
    expect(r.width).toBeCloseTo(160, 2);
    expect(r.height).toBeCloseTo(80, 2);
    expect(r.x).toBeCloseTo(0, 2);
    expect(r.y).toBeCloseTo(40, 2);
    expect(r.overflow).toBe(false);
  });

  it('cover：等比铺满盒子，标记溢出（调用方裁剪）', () => {
    const r = fitImageIntoBox(200, 100, 160, 160, 'cover');
    expect(r.width).toBeCloseTo(320, 2);
    expect(r.height).toBeCloseTo(160, 2);
    expect(r.x).toBeCloseTo(-80, 2);
    expect(r.y).toBeCloseTo(0, 2);
    expect(r.overflow).toBe(true);
  });

  it('none：原始尺寸居中，大图标记溢出', () => {
    const r = fitImageIntoBox(200, 100, 160, 160, 'none');
    expect(r.width).toBe(200);
    expect(r.height).toBe(100);
    expect(r.x).toBe(-20);
    expect(r.y).toBe(30);
    expect(r.overflow).toBe(true);
  });

  it('fill / 空值 / 未知：拉伸铺满盒子', () => {
    for (const fit of ['fill', '', 'stretch']) {
      expect(fitImageIntoBox(200, 100, 160, 160, fit)).toEqual({ x: 0, y: 0, width: 160, height: 160, overflow: false });
    }
  });

  it('scale-down：小图不放大', () => {
    const r = fitImageIntoBox(50, 25, 160, 160, 'scale-down');
    expect(r.width).toBe(50);
    expect(r.height).toBe(25);
    expect(r.overflow).toBe(false);
  });

  it('object-position 改变锚点：left top 贴左上', () => {
    const r = fitImageIntoBox(200, 100, 160, 160, 'contain', 0, 0);
    expect(r.x).toBeCloseTo(0, 2);
    expect(r.y).toBeCloseTo(0, 2);
  });
});

describe('矢量 PDF：图片 object-fit 绘制矩形', () => {
  // 盒子 120×120pt；图片 200×100px → 原始 150×75pt（宽高比 2:1）
  const box = { x: 20, y: 60, w: 120, h: 120 };
  const pxW = 200, pxH = 100;

  it('contain：等比放进盒子居中，保持 2:1，不裁剪', () => {
    const r = imageDrawRect(box, pxW, pxH, 'contain');
    expect(r.w).toBeCloseTo(120, 2);
    expect(r.h).toBeCloseTo(60, 2);
    expect(r.w / r.h).toBeCloseTo(2, 3);
    // PDF y 原点左下：盒 y=60..180，绘制 y=90..150 居中
    expect(r.x).toBeCloseTo(20, 2);
    expect(r.y).toBeCloseTo(90, 2);
    expect(r.clip).toBeUndefined();
  });

  it('cover：等比铺满盒子并裁剪，保持 2:1', () => {
    const r = imageDrawRect(box, pxW, pxH, 'cover');
    expect(r.w).toBeCloseTo(240, 2);
    expect(r.h).toBeCloseTo(120, 2);
    expect(r.w / r.h).toBeCloseTo(2, 3);
    // 水平居中：x = 20 + (120-240)/2 = -40
    expect(r.x).toBeCloseTo(-40, 2);
    expect(r.y).toBeCloseTo(60, 2);
    expect(r.clip).toEqual(box);
  });

  it('fill（含空值/未知）：拉伸铺满盒子，与旧行为一致', () => {
    for (const fit of ['fill', '', 'stretch']) {
      expect(imageDrawRect(box, pxW, pxH, fit)).toEqual(box);
    }
  });

  it('none：按原始 150×75pt 居中绘制，超出部分裁剪', () => {
    const r = imageDrawRect(box, pxW, pxH, 'none');
    expect(r.w).toBeCloseTo(150, 2);
    expect(r.h).toBeCloseTo(75, 2);
    expect(r.x).toBeCloseTo(5, 2);
    expect(r.y).toBeCloseTo(82.5, 2);
    expect(r.clip).toEqual(box);
  });

  it('scale-down：小图不放大', () => {
    const r = imageDrawRect(box, 50, 25, 'scale-down');
    expect(r.w).toBeCloseTo(37.5, 2);
    expect(r.h).toBeCloseTo(18.75, 2);
    expect(r.clip).toBeUndefined();
  });

  it('object-position 影响偏移方向：left top 贴左上，right bottom 贴右下', () => {
    const lt = imageDrawRect(box, pxW, pxH, 'contain', 0, 0);
    expect(lt.x).toBeCloseTo(20, 2);
    expect(lt.y).toBeCloseTo(120, 2); // 盒顶 180 - 60 = 120
    const rb = imageDrawRect(box, pxW, pxH, 'contain', 1, 1);
    expect(rb.x).toBeCloseTo(20, 2);  // 宽正好等于盒宽，x 不变
    expect(rb.y).toBeCloseTo(60, 2);  // 贴底
  });

  it('object-position 解析：百分比 / px / 关键字 / 单值', () => {
    expect(objectPositionOf('0% 100%', 120, 120)).toEqual([0, 1]);
    expect(objectPositionOf('left top', 120, 120)).toEqual([0, 0]);
    expect(objectPositionOf('center', 120, 120)).toEqual([0.5, 0.5]);
    expect(objectPositionOf('left', 120, 120)).toEqual([0, 0.5]); // 单值 left → 垂直仍居中
    expect(objectPositionOf('30px', 120, 120)).toEqual([0.25, 0.5]);
    expect(objectPositionOf('30px 60px', 120, 120)).toEqual([0.25, 0.5]);
    expect(objectPositionOf(undefined, 120, 120)).toEqual([0.5, 0.5]);
  });
});

describe('矢量 PDF：元素旋转的 cm 矩阵', () => {
  // CSS rotate(θ) 视觉顺时针为正；PDF y 向上，顺时针需取负角。
  // 验证：点绕中心转 90°（顺时针视觉）后，右侧点应到正下方。
  const apply = (m: { a: number; b: number; c: number; d: number; e: number; f: number }, x: number, y: number) => ({
    x: m.a * x + m.c * y + m.e,
    y: m.b * x + m.d * y + m.f,
  });

  it('绕 (100,100) 顺时针 90°：右侧 (110,100) → 下方 (100,90)', () => {
    const m = pdfRotateMatrix({ angleDeg: 90, cx: 100, cy: 100 });
    const p = apply(m, 110, 100);
    expect(p.x).toBeCloseTo(100, 2);
    expect(p.y).toBeCloseTo(90, 2);
  });

  it('旋转中心保持不动', () => {
    const m = pdfRotateMatrix({ angleDeg: 37, cx: 200, cy: 300 });
    const p = apply(m, 200, 300);
    expect(p.x).toBeCloseTo(200, 2);
    expect(p.y).toBeCloseTo(300, 2);
  });

  it('0° 是单位矩阵，cm 串保留平移量', () => {
    const m = pdfRotateMatrix({ angleDeg: 0, cx: 50, cy: 60 });
    expect(m.a).toBeCloseTo(1, 6);
    expect(m.b).toBeCloseTo(0, 6);
    expect(m.e).toBeCloseTo(0, 6);
    expect(m.f).toBeCloseTo(0, 6);
    expect(pdfMatrixCm(m)).toBe('1.0000 0 0 1.0000 0 0 cm');
  });

  it('反旋转是正旋转的逆：unrotateAround 抵消屏幕坐标的 rotate', () => {
    const cx = 133, cy = 26, angle = 15;
    const [rx, ry] = rotateInScreen(50 - cx, 40 - cy, angle);
    const forward = [cx + rx, cy + ry];
    const [bx, by] = unrotateAround(forward[0]!, forward[1]!, cx, cy, angle);
    expect(bx).toBeCloseTo(50, 4);
    expect(by).toBeCloseTo(40, 4);
  });
});

describe('矢量 PDF：水印颜色与宽度估算', () => {
  it('rgba 半透明红混白底：alpha 越小越接近白', () => {
    const strong = blendFillOnWhite('rgba(200,60,60)', 1)!.split(' ').map(Number);
    const faint = blendFillOnWhite('rgba(200,60,60)', 0.25)!.split(' ').map(Number);
    expect(strong[0]).toBeCloseTo(200 / 255, 2);
    expect(faint[0]!).toBeGreaterThan(strong[0]!);
    expect(faint[0]).toBeCloseTo(0.25 * (200 / 255) + 0.75, 2);
  });

  it('非 rgb 颜色返回 undefined，交给上层兜底', () => {
    expect(blendFillOnWhite('currentColor', 0.5)).toBeUndefined();
  });

  it('中文按全角、ASCII 按半角估宽', () => {
    expect(estimateTextWidth('中', 10)).toBeCloseTo(10, 2);
    expect(estimateTextWidth('A', 10)).toBeCloseTo(5.5, 2);
    expect(estimateTextWidth('中文AB', 10)).toBeCloseTo(31, 2);
  });
});
