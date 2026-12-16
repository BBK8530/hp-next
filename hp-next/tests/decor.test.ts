import { describe, expect, it } from 'vitest';
import { DEFAULT_PAGE_NUMBER_FORMAT, formatPageNumber, layoutTemplate, pageNumberBox, pageNumberTextWidth, timeFormat, watermarkHtml, type Template } from '@hp/core';
import '@hp/elements';

/** 只解码 data URI 里的 SVG，别把样式里的 `100%` 一起解码（会 URI malformed） */
const svgOf = (html: string) => {
  const m = /data:image\/svg\+xml;charset=utf-8,([^']+)'/.exec(html);
  return m ? decodeURIComponent(m[1]!) : '';
};

const onePanel = (els: Template['panels'][0]['printElements'], extra: Record<string, unknown> = {}) =>
  ({
    panels: [{ index: 0, width: 210, height: 297, paperHeader: 49.5, paperFooter: 780, printElements: els, ...extra }],
  }) as Template;

describe('页码格式（旧引擎是 eval 模板字符串）', () => {
  it('默认是 ${paperNo}-${paperCount}', () => {
    expect(DEFAULT_PAGE_NUMBER_FORMAT).toBe('${paperNo}-${paperCount}');
    expect(formatPageNumber(undefined, 2, 5)).toBe('2-5');
    expect(formatPageNumber('', 1, 1)).toBe('1-1');
  });

  it('支持 ${} 写法与裸写两种', () => {
    expect(formatPageNumber('第 ${paperNo} 页 / 共 ${paperCount} 页', 3, 7)).toBe('第 3 页 / 共 7 页');
    expect(formatPageNumber('paperNo of paperCount', 1, 4)).toBe('1 of 4');
  });

  it('不再执行任何代码：把表达式原样保留', () => {
    // 旧引擎会 eval 成 4；我们只做字符串替换，所以原样输出（更安全，且不改变正常模板的结果）
    expect(formatPageNumber('${paperNo*2}', 2, 3)).toBe('${2*2}');
  });

  it('timeFormat 支持水印时间戳的记号', () => {
    const d = new Date(2026, 11, 7, 9, 5, 3);
    expect(timeFormat(d, 'YYYY-MM-DD HH:mm:ss')).toBe('2026-12-07 09:05:03');
    expect(timeFormat(d, 'YYYY-MMMM')).toBe('2026-12月');
  });
});

describe('水印', () => {
  it('空内容不生成图层', () => {
    expect(watermarkHtml(undefined)).toBeUndefined();
    expect(watermarkHtml({ content: '   ' })).toBeUndefined();
  });

  it('生成 SVG 平铺背景，尺寸与角度写进样式', () => {
    const html = watermarkHtml({ content: '内部资料', width: 220, height: 160, rotate: 30 })!;
    expect(html).toContain('data:image/svg+xml');
    expect(html).toContain('background-size:220px 160px');
    expect(html).toContain('background-repeat:repeat');
    expect(html).toContain('print-color-adjust:exact');
    // 旋转角度取反（canvas 里是 rotate(-R)）
    expect(svgOf(html)).toContain('rotate(-30)');
  });

  it('rgba 拆成 fill + fill-opacity，时间戳多一行', () => {
    const html = watermarkHtml(
      { content: 'A', fillStyle: 'rgba(200, 60, 60, 0.25)', timestamp: true, format: 'YYYY-MM-DD' },
      new Date(2026, 0, 2),
    )!;
    const svg = svgOf(html);
    expect(svg).toContain('fill="rgb(200,60,60)"');
    expect(svg).toContain('fill-opacity="0.25"');
    expect(svg).toContain('2026-01-02');
    expect((svg.match(/<text/g) ?? []).length).toBe(2);
  });
});

describe('面板级自动页码', () => {
  const els = [{ options: { left: 10, top: 10, width: 100, height: 20, title: 'A' }, printElementType: { type: 'text' } }];

  it('默认位置在右下角，格式取 paperNumberFormat', async () => {
    const res = await layoutTemplate(
      onePanel(els, { paperNumberFormat: '第 ${paperNo} 页 / 共 ${paperCount} 页' }),
      {},
    );
    const pn = res.pages[0]!.elements.find((e) => e.key.startsWith('paperNumber'))!;
    // 右边缘锚定：右边缘距纸右 30pt，宽度贴合文本，长格式向左延伸不溢出
    expect((pn.x as number) + (pn.w as number)).toBeCloseTo(595.28 - 30, 0);
    expect(pn.y).toBeCloseTo(841.89 - 22, 1);
    expect(pn.html).toContain('第 1 页 / 共 1 页');
  });

  it('自动页码宽度随格式文本变长，右边缘始终距右 30pt', async () => {
    const shortFmt = '1-1';
    const longFmt = '合同编号第 ${paperNo} 页，共 ${paperCount} 页（归档专用）';
    const get = async (fmt: string) => {
      const res = await layoutTemplate(onePanel(els, { paperNumberFormat: fmt }), {});
      return res.pages[0]!.elements.find((e) => e.key.startsWith('paperNumber'))!;
    };
    const a = await get(shortFmt);
    const b = await get(longFmt);
    expect(b.w).toBeGreaterThan(a.w as number);
    expect((a.x as number) + (a.w as number)).toBeCloseTo(595.28 - 30, 0);
    expect((b.x as number) + (b.w as number)).toBeCloseTo(595.28 - 30, 0);
    expect(b.x).toBeLessThan(a.x as number);
  });

  it('长格式 + 显式 X：打印输出也不越出纸张', async () => {
    const res = await layoutTemplate(onePanel(els, {
      paperNumberFormat: '合同编号第 ${paperNo} 页 / 共 ${paperCount} 页（归档专用）',
      paperNumberLeft: 500,
    }), {});
    const pn = res.pages[0]!.elements.find((e) => e.key.startsWith('paperNumber'))!;
    expect((pn.x as number)).toBeGreaterThanOrEqual(-0.1);
    expect((pn.x as number) + (pn.w as number)).toBeLessThanOrEqual(595.28 + 0.1);
  });

  it('pageNumberBox：显式坐标仍作左上角，0 视为未设置', () => {
    const box0 = pageNumberBox({ paperNumberLeft: 0, paperNumberTop: 0 }, '1-1', 595, 842);
    expect(box0.left).toBeCloseTo(595 - 30 - pageNumberTextWidth('1-1'), 1);
    expect(box0.top).toBeCloseTo(842 - 22, 1);
    const explicit = pageNumberBox({ paperNumberLeft: 100, paperNumberTop: 700 }, '1-1', 595, 842);
    expect(explicit.left).toBe(100);
    expect(explicit.top).toBe(700);
  });

  it('pageNumberBox：长格式不越出纸张左右边界', () => {
    const long = '合同编号第 1 页，共 1 页（归档专用）';
    const right = pageNumberBox({ paperNumberLeft: 500, paperNumberTop: 100 }, long, 595, 842);
    expect(right.left + right.width).toBeLessThanOrEqual(595.1);

    const huge = '超长前缀ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-后置说明文字很长很长';
    const left = pageNumberBox({}, huge, 200, 842);
    expect(left.left).toBeGreaterThanOrEqual(-0.1);
  });

  it('paperNumberDisabled 时不输出', async () => {
    const res = await layoutTemplate(onePanel(els, { paperNumberDisabled: true }), {});
    expect(res.pages[0]!.elements.some((e) => e.key.startsWith('paperNumber'))).toBe(false);
  });

  it('paperNumberContinue: false 时每个面板从 1 重新编号', async () => {
    const two = {
      panels: [
        { index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: els, paperNumberContinue: false },
        { index: 1, width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: els, paperNumberContinue: false },
      ],
    } as Template;
    const res = await layoutTemplate(two, {});
    const nums = res.pages.map((p) => p.elements.find((e) => e.key.startsWith('paperNumber'))!.html);
    expect(nums[0]).toContain('>1-1<');
    expect(nums[1]).toContain('>1-1<');
  });

  it('默认（continue=true）跨面板连续编号', async () => {
    const two = {
      panels: [
        { index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: els },
        { index: 1, width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: els },
      ],
    } as Template;
    const res = await layoutTemplate(two, {});
    expect(res.pages).toHaveLength(2);
    const nums = res.pages.map((p) => p.elements.find((e) => e.key.startsWith('paperNumber'))!.html);
    expect(nums[0]).toContain('>1-2<');
    expect(nums[1]).toContain('>2-2<');
  });
});

describe('纸张旋转（对齐原版 rotatePaper）', () => {
  it('只交换页宽高，元素坐标与打印 HTML 都不额外旋转', async () => {
    const res = await layoutTemplate(
      onePanel([
        { options: { left: 10, top: 20, width: 100, height: 30, title: 'A' }, printElementType: { type: 'text' } },
      ], { width: 297, height: 210, rotate: true }),
      {},
    );
    const page = res.pages[0]!;
    expect(page.width).toBeCloseTo(841.89, 1);
    expect(page.height).toBeCloseTo(595.28, 1);
    expect(page.elements.find((e) => e.type === 'text')!.x).toBeCloseTo(10, 3);
    expect(page.elements.find((e) => e.type === 'text')!.y).toBeCloseTo(20, 3);
  });
});

describe('元素旋转', () => {
  it('options.transform 变成 rotate 字段，且不影响坐标与尺寸', async () => {
    const res = await layoutTemplate(
      onePanel([
        { options: { left: 40, top: 100, width: 120, height: 30, title: 'R', transform: 15 }, printElementType: { type: 'text' } },
      ]),
      {},
    );
    const el = res.pages[0]!.elements.find((e) => e.type === 'text')!;
    expect(el.rotate).toBe(15);
    expect(el.x).toBeCloseTo(40, 3);
    expect(el.y).toBeCloseTo(100, 3);
  });

  it('横线/竖线只认 rotate：残留的 transform 不参与绘制', async () => {
    const res = await layoutTemplate(
      onePanel([
        { options: { left: 40, top: 100, width: 120, height: 4, transform: 45, rotate: 10 }, printElementType: { type: 'hline' } },
        { options: { left: 200, top: 100, width: 4, height: 120, transform: 45 }, printElementType: { type: 'vline' } },
      ]),
      {},
    );
    const line = res.pages[0]!.elements.find((e) => e.type === 'hline')!;
    const vline = res.pages[0]!.elements.find((e) => e.type === 'vline')!;
    // 横线：transform 45 被忽略，取 rotate 10
    expect(line.rotate).toBe(10);
    // 竖线：只有 transform 45、没有 rotate → 视为不旋转，而不是按 transform 转
    expect(vline.rotate).toBeUndefined();
  });

  it('普通元素 rotate 优先、transform 兜底（面板唯一入口 rotate）', async () => {
    const res = await layoutTemplate(
      onePanel([
        { options: { left: 40, top: 100, width: 120, height: 40, rotate: 30, transform: 15 }, printElementType: { type: 'rect' } },
        { options: { left: 200, top: 100, width: 120, height: 40, transform: 25 }, printElementType: { type: 'rect' } },
        { options: { left: 40, top: 200, width: 120, height: 40, rotate: 0, transform: 25 }, printElementType: { type: 'rect' } },
      ]),
      {},
    );
    const rects = res.pages[0]!.elements.filter((e) => e.type === 'rect');
    // 同时存在时面板写入的 rotate 胜出；只有旧 transform 时仍兜底，旧数据不丢旋转。
    expect(rects[0]!.rotate).toBe(30);
    expect(rects[1]!.rotate).toBe(25);
    // 显式 rotate=0 也算有效值：覆盖旧 transform，面板把旋转改回 0 后不会弹回旧角度。
    expect(rects[2]!.rotate).toBeUndefined();
  });

  it('印章只认 rotate：旧 rotation 字段不参与绘制（印章为新增元素，无旧模板兼容）', async () => {
    const res = await layoutTemplate(
      onePanel([
        { options: { left: 40, top: 100, width: 100, height: 100, rotate: 30, rotation: 25, text: '章' }, printElementType: { type: 'seal' } },
        { options: { left: 200, top: 100, width: 100, height: 100, rotation: 25, text: '章' }, printElementType: { type: 'seal' } },
      ]),
      {},
    );
    const seals = res.pages[0]!.elements.filter((e) => e.type === 'seal');
    // 外壳旋转取面板写入的 rotate；只有旧 rotation 的印章视为不旋转
    expect(seals[0]!.rotate).toBe(30);
    expect(seals[1]!.rotate).toBeUndefined();
    // 章面内层不再带旋转 transform，避免与外壳 rotate 叠加
    for (const s of seals) expect(s.html).not.toMatch(/rotate\(/);
  });

  it('表格不旋转：残留的 transform / rotate 都不参与绘制', async () => {
    const tableOpts = {
      left: 40, top: 100, width: 240, height: 60,
      columns: [{ title: '列1', field: 'c1', width: 120 }],
      transform: 30,
      rotate: 15,
    };
    const res = await layoutTemplate(
      onePanel([{ options: tableOpts, printElementType: { type: 'table' } }]),
      {},
    );
    const table = res.pages[0]!.elements.find((e) => e.type === 'table')!;
    // 两个字段都被忽略：表格按正立绘制，画布与打印一致
    expect(table.rotate).toBeUndefined();
  });
});

describe('文本标题的两种角色（旧引擎实测）', () => {
  it('有值时标题是前缀，hideTitle 可关掉', async () => {
    const res = await layoutTemplate(
      onePanel([
        { options: { left: 10, top: 10, width: 200, height: 20, title: '企业名称', field: 'name', hideTitle: true }, printElementType: { type: 'text' } },
      ]),
      { name: 'XXXX有限公司' },
    );
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('XXXX有限公司');
    expect(html).not.toContain('企业名称');
  });

  it('无值时标题就是内容，hideTitle 不起作用', async () => {
    const res = await layoutTemplate(
      onePanel([
        { options: { left: 10, top: 10, width: 200, height: 20, title: '订单备注', hideTitle: true }, printElementType: { type: 'text' } },
      ]),
      {},
    );
    expect(res.pages[0]!.elements[0]!.html).toContain('订单备注');
  });
});
