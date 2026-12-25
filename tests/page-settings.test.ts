import { describe, expect, it } from 'vitest';
import { layoutTemplate, type Template } from '@hp/core';
import { printPageSizeCss, renderTemplate } from '@hp/render-html';
import '@hp/elements';

const textEls = (n: number, each = 20) =>
  Array.from({ length: n }, (_, i) => ({
    options: { left: 10, top: 60 + i * each, width: 200, height: each - 2, title: `T${i}` },
    printElementType: { type: 'text' },
  }));

const twoPageEls = [
  { options: { left: 10, top: 60, width: 200, height: 20, title: 'A' }, printElementType: { type: 'text' } },
  { options: { left: 10, top: 90, width: 200, height: 20, title: 'B', pageBreak: true }, printElementType: { type: 'text' } },
];

const make = (extra: Record<string, unknown>, els: unknown[] = textEls(4)) =>
  ({
    panels: [{ index: 0, width: 210, height: 297, paperHeader: 40, paperFooter: 800, printElements: els, ...extra }],
  }) as unknown as Template;

describe('页面设置：分页规则与打印规则', () => {
  it('panelPaperRule：odd 补空白页到奇数页，even 补到偶数页', async () => {
    const base = await layoutTemplate(make({}, twoPageEls), {});
    expect(base.pages).toHaveLength(2);

    const odd = await layoutTemplate(make({ panelPaperRule: 'odd' }, twoPageEls), {});
    expect(odd.pages).toHaveLength(3);
    // 补出来的空白页没有正文元素，但自动页码照常输出
    const ids = odd.pages[2]!.elements.map((e) => e.key);
    expect(ids.filter((k) => !k.startsWith('paperNumber'))).toHaveLength(0);
    expect(ids.some((k) => k.startsWith('paperNumber'))).toBe(true);

    const even = await layoutTemplate(make({ panelPaperRule: 'even' }, twoPageEls), {});
    expect(even.pages).toHaveLength(2);

    // 1 页时 even 补到 2 页
    const one = await layoutTemplate(make({ panelPaperRule: 'even' }), {});
    expect(one.pages).toHaveLength(2);
  });

  it('panelPaperRule 可被打印参数覆盖', async () => {
    const res = await layoutTemplate(make({ panelPaperRule: 'even' }, twoPageEls), {}, { panelPaperRule: 'odd' });
    expect(res.pages).toHaveLength(3);
  });

  it('lastPaperFooter：末页内容底边超过阈值时补一页', async () => {
    const small = await layoutTemplate(make({ lastPaperFooter: 200 }), {});
    expect(small.pages).toHaveLength(1);
    const bigger = await layoutTemplate(make({ lastPaperFooter: 50 }), {});
    expect(bigger.pages).toHaveLength(2);
    const viaOpt = await layoutTemplate(make({}), {}, { lastPaperFooter: 50 });
    expect(viaOpt.pages).toHaveLength(2);
  });

  it('panelPageRule=none：不分页，pageBreak 也不换页，面板高度随内容增长', async () => {
    const normal = await layoutTemplate(make({}, twoPageEls), {});
    expect(normal.pages).toHaveLength(2);
    const none = await layoutTemplate(make({ panelPageRule: 'none' }, twoPageEls), {});
    expect(none.pages).toHaveLength(1);

    // 长表格在默认模式跨页，不分页模式收缩到单页并拉高页面
    const tableEls = [
      {
        options: {
          left: 30, top: 60, width: 200, height: 700, field: 'rows',
          columns: [[{ title: '列', field: 'v', width: 100 }]],
        },
        printElementType: { type: 'table' },
      },
    ];
    const data = { rows: Array.from({ length: 60 }, (_, i) => ({ v: `行${i + 1}` })) };
    const tableNormal = await layoutTemplate(make({}, tableEls), data);
    expect(tableNormal.pages.length).toBeGreaterThan(1);
    const tableNone = await layoutTemplate(make({ panelPageRule: 'none' }, tableEls), data);
    expect(tableNone.pages).toHaveLength(1);
    expect(tableNone.pages[0]!.height).toBeGreaterThan(842);
    // 全部行都在这一页里
    expect(tableNone.pages[0]!.elements[0]!.html).toContain('行60');
  });
});

describe('页面设置：页尾、偏移、字体、方向与面板排列', () => {
  it('first/even/oddPaperFooter 按全局页序生效', async () => {
    const res = await layoutTemplate(
      make({ firstPaperFooter: 700, oddPaperFooter: 720, evenPaperFooter: 740 }, twoPageEls),
      {},
    );
    expect(res.pages.map((p) => p.footer)).toEqual([700, 740]);
  });

  it('leftOffset / topOffset：面板字段生效，打印参数优先覆盖', async () => {
    const fromPanel = await layoutTemplate(make({ leftOffset: 10, topOffset: 5 }), {});
    const el = fromPanel.pages[0]!.elements[0]!;
    expect(el.x).toBeCloseTo(10 + 10, 1);
    expect(el.y).toBeCloseTo(60 + 5, 1);

    const fromOpts = await layoutTemplate(
      make({ leftOffset: 10, topOffset: 5 }),
      {},
      { leftOffset: 30, topOffset: 0 },
    );
    const el2 = fromOpts.pages[0]!.elements[0]!;
    expect(el2.x).toBeCloseTo(10 + 30, 1);
    expect(el2.y).toBeCloseTo(60, 1);
  });

  it('fontFamily：面板字段生效，打印参数优先覆盖', async () => {
    const fromPanel = await layoutTemplate(make({ fontFamily: 'SimSun' }), {});
    expect(fromPanel.pages[0]!.fontFamily).toBe('SimSun');
    const fromOpts = await layoutTemplate(make({ fontFamily: 'SimSun' }), {}, { fontFamily: 'Microsoft YaHei' });
    expect(fromOpts.pages[0]!.fontFamily).toBe('Microsoft YaHei');
  });

  it('orient：1 纵向 / 2 横向，并透传到渲染页', async () => {
    const portrait = await layoutTemplate(make({ orient: '1' }), {});
    expect(portrait.pages[0]!.orient).toBe('portrait');
    const landscape = await layoutTemplate(make({ orient: '2' }), {});
    expect(landscape.pages[0]!.orient).toBe('landscape');
    const html = renderTemplate ? (await renderTemplate(make({ orient: '2' }), {}, {})).html : '';
    expect(html).toContain('data-orient="landscape"');
  });

  it('panelLayoutOptions：返回布局信息，row 时渲染根容器带横向排列与间距', async () => {
    const tpl = make({ panelLayoutOptions: { layoutType: 'row', layoutRowGap: 4, layoutColumnGap: 8 } });
    const res = await renderTemplate(tpl, {}, {});
    expect(res.layoutOptions).toEqual({ layoutType: 'row', layoutRowGap: 4, layoutColumnGap: 8 });
    expect(res.html).toContain('data-layout-type="row"');
    expect(res.html).toContain('row-gap:4mm;column-gap:8mm');
  });
});

describe('打印 @page 尺寸：对齐参照（预设纸型忽略 orient，仅自定义纸质生效）', () => {
  it('预设纸型：方向由宽高决定，orient 不生效', () => {
    // 横向 A4（旋转纸张后 297×210），即便 orient=纵向 也仍按横向尺寸输出
    expect(printPageSizeCss({
      widthPt: 841.89, heightPt: 595.28, widthMm: 297, heightMm: 210, paperType: 'A4', orient: 'portrait',
    })).toBe('297mm 210mm');
    // 纵向 A4，orient=横向 被忽略
    expect(printPageSizeCss({
      widthPt: 595.28, heightPt: 841.89, widthMm: 210, heightMm: 297, paperType: 'A4', orient: 'landscape',
    })).toBe('210mm 297mm');
  });

  it('自定义纸质：orient 强制方向，未设按原宽高', () => {
    expect(printPageSizeCss({
      widthPt: 1, heightPt: 1, widthMm: 100, heightMm: 150, orient: 'landscape',
    })).toBe('150mm 100mm');
    expect(printPageSizeCss({
      widthPt: 1, heightPt: 1, widthMm: 150, heightMm: 100, orient: 'portrait',
    })).toBe('100mm 150mm');
    expect(printPageSizeCss({
      widthPt: 1, heightPt: 1, widthMm: 100, heightMm: 150,
    })).toBe('100mm 150mm');
  });

  it('未传 mm 宽高时回退 pt，同样仅自定义分支响应 orient', () => {
    expect(printPageSizeCss({ widthPt: 200, heightPt: 100, orient: 'portrait' })).toBe('100pt 200pt');
    expect(printPageSizeCss({ widthPt: 200, heightPt: 100, orient: 'landscape' })).toBe('200pt 100pt');
    expect(printPageSizeCss({ widthPt: 200, heightPt: 100 })).toBe('200pt 100pt');
  });
});

describe('页面设置：不分页时的页脚与页码', () => {
  it('正文越过页脚后，页脚带元素和页码跟着下移，不重叠', async () => {
    const els = [
      { options: { left: 10, top: 60, width: 200, height: 760, title: '正文' }, printElementType: { type: 'text' } },
      { options: { left: 10, top: 810, width: 200, height: 13, title: '页脚' }, printElementType: { type: 'text' } },
    ];
    const tpl = make({ panelPageRule: 'none', paperNumberTop: 819 }, els);
    const res = await layoutTemplate(tpl, {});
    expect(res.pages).toHaveLength(1);
    const page = res.pages[0]!;
    const body = page.elements.find((e) => e.key === '0:0')!;
    const footer = page.elements.find((e) => e.key === '0:1')!;
    const num = page.elements.find((e) => e.key.startsWith('paperNumber'))!;
    const bodyBottom = body.y + body.h;
    // 正文越过页脚 20pt（820 - 800），页脚与页码整体下移 20pt
    expect(bodyBottom).toBeCloseTo(820, 1);
    expect(footer.y).toBeCloseTo(810 + 20, 1);
    expect(num.y).toBeCloseTo(819 + 20, 1);
    expect(footer.y).toBeGreaterThanOrEqual(bodyBottom);
    expect(num.y).toBeGreaterThanOrEqual(bodyBottom);
    // 纸张高度同步增长，页码仍在纸张内
    expect(page.height).toBeCloseTo(841.89 + 20, 1);
    expect(num.y + num.h).toBeLessThanOrEqual(page.height);
  });
});
