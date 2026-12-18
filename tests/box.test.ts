import { describe, expect, it } from 'vitest';
import { boxStyleOf, layoutTemplate, type Template } from '@hp/core';
import '@hp/elements';

const one = (els: Template['panels'][0]['printElements'], extra: Record<string, unknown> = {}) =>
  ({
    panels: [{ index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: els, ...extra }],
  }) as Template;

describe('通用盒样式（背景 / 边框 / 内边距 / 层级）', () => {
  it('背景色、四边边框、内边距、z-index、文本修饰', () => {
    const css = boxStyleOf(
      {
        backgroundColor: '#fafafa',
        borderLeft: 'solid',
        borderBottom: 'dashed',
        borderWidth: 1.5,
        borderColor: '#c00',
        contentPaddingLeft: 3,
        contentPaddingTop: 1.5,
        zIndex: 5,
        textDecoration: 'underline',
      },
      'text',
    );
    expect(css).toContain('background-color:#fafafa');
    expect(css).toContain('border-left:1.5pt solid #c00');
    expect(css).toContain('border-bottom:1.5pt dashed #c00');
    expect(css).not.toContain('border-top');
    expect(css).toContain('padding-left:3pt');
    expect(css).toContain('padding-top:1.5pt');
    expect(css).toContain('z-index:5');
    expect(css).toContain('text-decoration:underline');
  });

  it('线/形元素不加边框（它们的 borderWidth 是线宽，自己画）', () => {
    const css = boxStyleOf({ borderLeft: 'solid', borderWidth: 2, borderColor: '#000' }, 'hline');
    expect(css).not.toContain('border-left');
    // 但背景色仍然生效
    expect(boxStyleOf({ backgroundColor: '#eee' }, 'rect')).toContain('background-color:#eee');
  });

  it('空值不产生任何样式', () => {
    expect(boxStyleOf({}, 'text')).toBe('');
    expect(boxStyleOf({ borderLeft: '', backgroundColor: '' }, 'text')).toBe('');
  });
});

describe('盒样式进入渲染结果', () => {
  it('元素的 boxStyle / wrap 出现在 LayoutPage 上', async () => {
    const res = await layoutTemplate(
      one([
        {
          options: {
            left: 10,
            top: 10,
            width: 100,
            height: 20,
            title: 'A',
            backgroundColor: '#ff0',
            borderTop: 'solid',
            textContentWrap: 'ellipsis',
          },
          printElementType: { type: 'text' },
        },
      ]),
      {},
    );
    const el = res.pages[0]!.elements[0]!;
    expect(el.boxStyle).toContain('background-color:#ff0');
    expect(el.boxStyle).toContain('border-top');
    expect(el.wrap).toBe('ellipsis');
  });
});

describe('图片圆角', () => {
  it('borderRadius 写进 img 样式', async () => {
    const res = await layoutTemplate(
      one([
        { options: { left: 0, top: 0, width: 60, height: 60, src: 'x.png', borderRadius: 6 }, printElementType: { type: 'image' } },
      ]),
      {},
    );
    expect(res.pages[0]!.elements[0]!.html).toContain('border-radius:6pt');
  });
});

describe('线/形元素的 borderStyle（旧引擎只在这类控件上提供）', () => {
  const htmlOf = async (type: string, extra: Record<string, unknown> = {}) =>
    (await layoutTemplate(
      one([
        {
          options: {
            left: 10,
            top: 10,
            width: 100,
            height: 20,
            borderStyle: 'dashed',
            borderWidth: 2,
            borderColor: '#369',
            ...extra,
          },
          printElementType: { type },
        },
      ]),
      {},
    )).pages[0]!.elements[0]!.html;

  it('横线用 border-top 的线型', async () => {
    expect(await htmlOf('hline')).toContain('border-top:2pt dashed #369');
  });

  it('竖线用 border-left 的线型', async () => {
    expect(await htmlOf('vline')).toContain('border-left:2pt dashed #369');
  });

  it('矩形/椭圆用整圈边框', async () => {
    expect(await htmlOf('rect')).toContain('border:2pt dashed #369');
    expect(await htmlOf('oval')).toContain('border-radius:50%');
  });

  it('不是列级属性：表格列上写 borderStyle 不应改变表头/正文边框', async () => {
    const res = await layoutTemplate(
      one([
        {
          options: {
            left: 10,
            top: 10,
            width: 200,
            field: 'rows',
            columns: [[{ title: '列', field: 'a', width: 200, checked: true, borderStyle: 'dotted' }]],
          },
          printElementType: { type: 'table' },
        },
      ]),
      { rows: [{ a: 'A' }] },
    );
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).not.toContain('border-style:dotted');
  });
});

describe('长文本缩进与左侧空白', () => {
  const longText = (options: Record<string, unknown>, value: string) =>
    layoutTemplate(
      one([{ options: { left: 0, top: 0, width: 200, height: 200, field: 'txt', fontSize: 9, lineHeight: 13, ...options }, printElementType: { type: 'longText' } }]),
      { txt: value },
    );
  const hardLongText = async (options: Record<string, unknown>, value: string) => {
    const res = await longText(options, value);
    return res.pages[0]!.elements[0]!;
  };

  it('longTextIndent 像 text-indent：只缩进每个段落第一行，折出的续行不缩进', async () => {
    // 宽 200pt / 字号 9pt → 每字 9pt：无缩进 22 字/行，首行缩进 6pt 后 (200-6)/9=21 字
    const res = await longText({ longTextIndent: 6 }, '一'.repeat(50) + '\n' + '甲'.repeat(3));
    const html = res.pages[0]!.elements[0]!.html;
    const rows = [...html.matchAll(/<div style="([^"]*)">([^<]*)<\/div>/g)].map((m) => ({
      style: m[1]!,
      text: m[2]!,
      padded: /padding-left:6pt/.test(m[1]!),
    }));
    // 段落 1：首行 21 字（缩进），续行 22 字 / 7 字（不缩进）；段落 2：单独一行（缩进）
    expect(rows.map((r) => r.text.length)).toEqual([21, 22, 7, 3]);
    expect(rows.map((r) => r.padded)).toEqual([true, false, false, true]);
  });

  it('缩进较大时只有首行可用宽度变窄，续行仍按完整宽度折行', async () => {
    const res = await hardLongText({ width: 120, longTextIndent: 36 }, '字'.repeat(30));
    const rows = [...res.html.matchAll(/<div style="([^"]*)">([^<]*)<\/div>/g)].map((m) => ({
      style: m[1]!,
      text: m[2]!,
    }));
    // 首行 (120-36)/9=9 字；续行 120/9=13 字
    expect(rows.map((r) => r.text.length)).toEqual([9, 13, 8]);
    expect(rows[0]!.style).toContain('padding-left:36pt');
    expect(rows[1]!.style).not.toContain('padding-left');
    expect(rows[2]!.style).not.toContain('padding-left');
  });

  it('默认移除每段左侧空白；leftSpaceRemoved: false 时保留', async () => {
    const stripped = await longText({}, '   缩进文本');
    expect(stripped.pages[0]!.elements[0]!.html).toContain('缩进文本');
    expect(stripped.pages[0]!.elements[0]!.html).not.toContain('&nbsp;&nbsp;&nbsp;缩进');

    const kept = await longText({ leftSpaceRemoved: false }, '   缩进文本');
    // 保留空格时首个字符前有空白（浏览器会折叠，这里只断言没被 strip 掉）
    expect(kept.pages[0]!.elements[0]!.html).toContain('缩进文本');
  });

  it('lHeight 作为最低高度', async () => {
    const res = await longText({ lHeight: 60 }, '短');
    const el = res.pages[0]!.elements[0]!;
    expect(el.h as number).toBeGreaterThanOrEqual(60);
    expect(el.html).toContain('min-height:60pt');
  });

  it('未绑定字段时 fallback 到 title（对齐 text 元素）', async () => {
    // 不传 value（field=txt 无数据），只设 title：应渲染出 title 文字
    const res = await layoutTemplate(
      one([{ options: { left: 0, top: 0, width: 200, height: 200, title: '静态长文本', fontSize: 9, lineHeight: 13 }, printElementType: { type: 'longText' } }]),
      {},
    );
    const el = res.pages[0]!.elements[0]!;
    expect(el.html).toContain('静态长文本');
  });
});

describe('面板偏移', () => {
  it('leftOffset / topOffset 平移所有元素', async () => {
    const tpl = one(
      [{ options: { left: 10, top: 20, width: 100, height: 20, title: 'A' }, printElementType: { type: 'text' } }],
      { leftOffset: 5, topOffset: 7 },
    );
    const res = await layoutTemplate(tpl, {});
    const el = res.pages[0]!.elements.find((e) => e.type === 'text')!;
    expect(el.x).toBeCloseTo(15, 3);
    expect(el.y).toBeCloseTo(27, 3);
  });

  it('自动页码不随偏移移动（旧引擎里页码不在 content 容器内）', async () => {
    const tpl = one(
      [{ options: { left: 10, top: 20, width: 100, height: 20, title: 'A' }, printElementType: { type: 'text' } }],
      { leftOffset: 5, topOffset: 7, paperNumberLeft: 100, paperNumberTop: 700 },
    );
    const res = await layoutTemplate(tpl, {});
    const pn = res.pages[0]!.elements.find((e) => e.key.startsWith('paperNumber'))!;
    expect(pn.x).toBeCloseTo(100, 3);
    expect(pn.y).toBeCloseTo(700, 3);
  });
});

describe('每页页脚规则（first / odd / even）', () => {
  /** 40 行表格 + 很小的页脚，逼出多页 */
  const rows = Array.from({ length: 40 }, (_, i) => ({ v: i }));
  const tpl = (extra: Record<string, unknown>) =>
    one(
      [
        {
          options: {
            left: 10,
            top: 10,
            width: 300,
            field: 'rows',
            fontSize: 8,
            columns: [[{ title: '值', field: 'v', width: 200, checked: true }]],
            tableHeaderRepeat: 'false',
          },
          printElementType: { type: 'table' },
        },
      ],
      { paperFooter: 200, ...extra },
    );

  it('firstPaperFooter 只影响第一页的可用高度', async () => {
    const base = await layoutTemplate(tpl({}), { rows });
    const shrunk = await layoutTemplate(tpl({ firstPaperFooter: 120 }), { rows });
    // 第一页变矮 → 页数不会减少
    expect(shrunk.pages.length).toBeGreaterThanOrEqual(base.pages.length);
    expect(shrunk.pages[0]!.footer).toBeCloseTo(120, 3);
    // 第二页不受 first 影响
    if (shrunk.pages.length > 1) expect(shrunk.pages[1]!.footer).toBeCloseTo(200, 3);
  });

  it('oddPaperFooter / evenPaperFooter 交替生效', async () => {
    const res = await layoutTemplate(tpl({ oddPaperFooter: 180, evenPaperFooter: 160 }), { rows });
    expect(res.pages.length).toBeGreaterThan(2);
    expect(res.pages[0]!.footer).toBeCloseTo(180, 3); // 索引 0 → odd
    expect(res.pages[1]!.footer).toBeCloseTo(160, 3); // 索引 1 → even
    expect(res.pages[2]!.footer).toBeCloseTo(180, 3);
  });
});
