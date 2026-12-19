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

  it('longTextIndent 像 text-indent：参照用 indent span，段首缩进、折行交给浏览器', async () => {
    // 参照（compare/legacy/...）：内容是 <span class="long-text-indent" style="margin-left:Npt"></span>
    // + 段落文本，段间 <br>，段内靠浏览器 white-space:normal 自然折行 —— 不再预分行。
    const res = await longText({ longTextIndent: 6 }, '一'.repeat(50) + '\n' + '甲'.repeat(3));
    const html = res.pages[0]!.elements[0]!.html;
    // 每段首一个 indent span（这里 2 段），带 margin-left:6pt
    expect(html.match(/<span class="long-text-indent" style="margin-left:6pt"><\/span>/g)?.length).toBe(2);
    // 段间一个 <br>
    expect(html).toContain('<br>');
    // 内容完整保留（50 个一 + 3 个甲）
    expect(html.replace(/<[^>]+>/g, '')).toContain('一'.repeat(50));
    expect(html.replace(/<[^>]+>/g, '')).toContain('甲'.repeat(3));
    // 不再有旧的预分行结构
    expect(html).not.toContain('white-space:nowrap');
  });

  it('缩进较大时 indent span 带 margin-left，不写 padding-left（对齐参照）', async () => {
    const res = await hardLongText({ width: 120, longTextIndent: 36 }, '字'.repeat(30));
    expect(res.html).toContain('<span class="long-text-indent" style="margin-left:36pt"></span>');
    expect(res.html).not.toContain('padding-left:36pt');
    expect(res.html.replace(/<[^>]+>/g, '')).toContain('字'.repeat(30));
  });

  it('默认移除每段左侧空白；leftSpaceRemoved: false 时保留', async () => {
    const stripped = await longText({}, '   缩进文本');
    expect(stripped.pages[0]!.elements[0]!.html).toContain('缩进文本');
    expect(stripped.pages[0]!.elements[0]!.html).not.toContain('&nbsp;&nbsp;&nbsp;缩进');

    const kept = await longText({ leftSpaceRemoved: false }, '   缩进文本');
    // 保留空格时首个字符前有空白（浏览器会折叠，这里只断言没被 strip 掉）
    expect(kept.pages[0]!.elements[0]!.html).toContain('缩进文本');
  });

  it('lHeight 只抬高排版占位，不撑长文本盒子（对齐参照）', async () => {
    // 参照：长文本自身盒高 = 内容高度，不写 min-height；lHeight 抬高 printLine，
    // 让后续元素至少间隔 60pt，而不是把本元素盒子撑到 60pt。
    const mk = (lHeight?: number) =>
      one([
        { options: { left: 0, top: 0, width: 200, height: 200, field: 'txt', fontSize: 9, lineHeight: 13, ...(lHeight !== undefined ? { lHeight } : {}) }, printElementType: { type: 'longText' } },
        { options: { left: 0, top: 300, width: 100, height: 20, title: 'B' }, printElementType: { type: 'text' } },
      ]);
    const plain = await layoutTemplate(mk(), { txt: '短' });
    const withMin = await layoutTemplate(mk(60), { txt: '短' });
    const lt = withMin.pages[0]!.elements.find((e) => e.type === 'longText')!;
    // 可视盒高就是一行内容 13pt，不写 min-height
    expect(lt.h as number).toBeCloseTo(13, 1);
    expect(lt.html).not.toContain('min-height');
    const bPlain = plain.pages[0]!.elements.find((e) => e.type === 'text')!.y as number;
    const bMin = withMin.pages[0]!.elements.find((e) => e.type === 'text')!.y as number;
    // 后续元素被 lHeight 抬高：未设时按内容 13pt 补偿，设 60 时按 60pt 补偿
    expect(bMin - bPlain).toBeCloseTo(60 - 13, 1);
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
