import { describe, expect, it } from 'vitest';
import {
  ApproxMeasurer,
  distributeHeights,
  layoutTemplate,
  paginateLines,
  wrapLines,
  type LegacyTemplate,
} from '@hp/core';
import '@hp/elements';

const measurer = new ApproxMeasurer();

const panel = (els: LegacyTemplate['panels'][0]['printElements'], extra: Record<string, unknown> = {}) =>
  ({
    panels: [{ index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: els, ...extra }],
  }) as LegacyTemplate;

describe('分页数学（纯函数）', () => {
  it('空数组返回一页空内容', () => {
    expect(distributeHeights([], 100)).toEqual([[]]);
  });

  it('刚好装下时只有一页', () => {
    expect(distributeHeights([20, 30, 50], 100)).toEqual([[0, 1, 2]]);
  });

  it('超出一行就换页，不拆行', () => {
    expect(distributeHeights([20, 30, 60], 100)).toEqual([[0, 1], [2]]);
  });

  it('单行高于整页时仍独占一页，不会死循环', () => {
    expect(distributeHeights([200, 10], 100)).toEqual([[0], [1]]);
  });

  it('每页行数 = floor(可用高度 / 行高)，且总行数守恒', () => {
    const lines = Array.from({ length: 130 }, (_, i) => `L${i}`);
    const pages = paginateLines(lines, 13, 780); // 780 / 13 = 60 行/页
    expect(pages).toHaveLength(3);
    expect(pages[0]).toHaveLength(60);
    expect(pages[1]).toHaveLength(60);
    expect(pages[2]).toHaveLength(10);
    expect(pages.flat()).toHaveLength(130);
  });
});

describe('文本测量与折行', () => {
  it('CJK 逐字断行，行宽不超过限制', () => {
    const style = { fontSize: 10 };
    const lines = wrapLines('一二三四五六七八九十', style, 50, measurer);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(measurer.width(l, style)).toBeLessThanOrEqual(50.0001);
  });

  it('保留显式换行', () => {
    const lines = wrapLines('第一行\n第二行', { fontSize: 10 }, 500, measurer);
    expect(lines).toEqual(['第一行', '第二行']);
  });

  it('超长英文单词硬切，不溢出', () => {
    const style = { fontSize: 10 };
    const lines = wrapLines('AAAAAAAAAAAAAAAAAAAAAAAA', style, 40, measurer);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(measurer.width(l, style)).toBeLessThanOrEqual(40.0001);
  });
});

describe('行高 / 字间距的单位是 pt', () => {
  /**
   * 旧引擎的控件就是 `t.css("line-height", e + "pt")` / `"letter-spacing"`，
   * 下拉框取值 6pt…36pt。早期版本把 lineHeight 当倍数用，
   * `lineHeight: 18`（template4 的真实取值）会变成 18 倍行高，多行文本直接炸开。
   */
  const one = async (options: Record<string, unknown>) => {
    const res = await layoutTemplate(
      {
        panels: [
          {
            index: 0,
            width: 210,
            height: 297,
            paperHeader: 0,
            paperFooter: 780,
            printElements: [
              { options: { left: 20, top: 20, width: 200, height: 40, field: 'v', ...options }, printElementType: { type: 'text' } },
            ],
          },
        ],
      } as LegacyTemplate,
      { v: '甲乙丙' },
    );
    return res.pages[0]!.elements[0]!.html;
  };

  it('lineHeight 输出 pt 单位，不是倍数', async () => {
    expect(await one({ lineHeight: 18 })).toContain('line-height:18pt');
  });

  it('未设 lineHeight 时不写这一行（交给浏览器 normal）', async () => {
    expect(await one({})).not.toContain('line-height');
  });

  it('letterSpacing 输出 pt 单位', async () => {
    expect(await one({ letterSpacing: 1.5 })).toContain('letter-spacing:1.5pt');
  });

  it('longText 也把字间距写进样式（否则算得宽、排得窄）', async () => {
    const res = await layoutTemplate(
      {
        panels: [
          {
            index: 0,
            width: 210,
            height: 297,
            paperHeader: 0,
            paperFooter: 780,
            printElements: [
              {
                options: { left: 20, top: 20, width: 200, height: 60, field: 'v', letterSpacing: 2 },
                printElementType: { type: 'longText' },
              },
            ],
          },
        ],
      } as LegacyTemplate,
      { v: '一二三四五六七八九十' },
    );
    expect(res.pages[0]!.elements[0]!.html).toContain('letter-spacing:2pt');
  });
});

describe('长文本跨页', () => {
  it('长文本产生多页，且总行数守恒', async () => {
    const text = Array.from({ length: 200 }, (_, i) => `第${i}行内容`).join('\n');
    const t = panel([
      {
        options: { left: 30, top: 100, width: 400, field: 'txt', fontSize: 9, lineHeight: 13 },
        printElementType: { type: 'longText' },
      },
    ]);
    const res = await layoutTemplate(t, { txt: text });
    expect(res.pages.length).toBeGreaterThan(1);
    // 每个渲染行是 <div style="height:13pt;line-height:13pt">，据此统计总行数
    const rendered = res.pages.reduce(
      (n, p) => n + (p.elements[0]!.html.match(/<div style="height:[\d.]+pt;line-height:[\d.]+pt">/g) ?? []).length,
      0,
    );
    expect(rendered).toBeGreaterThanOrEqual(200);
  });
});

describe('表格两阶段分页', () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ id: String(i), name: `姓名${i}`, count: String(i * 10) }));
  const tableTemplate = panel([
    {
      options: {
        left: 30,
        top: 100,
        width: 500,
        field: 'table',
        fontSize: 8,
        headerHeight: 20,
        columns: [
          [
            { title: 'id', field: 'id', width: 100, checked: true },
            { title: '姓名', field: 'name', width: 200, checked: true },
            { title: '数量', field: 'count', width: 200, checked: true },
          ],
        ],
      },
      printElementType: { type: 'table' },
    },
  ]);

  it('60 行分成多页，每页都有表头', async () => {
    const res = await layoutTemplate(tableTemplate, { table: rows });
    expect(res.pages.length).toBeGreaterThan(1);
    for (const p of res.pages) {
      expect(p.elements[0]!.html).toContain('<thead>');
    }
  });

  it('所有数据行都被渲染，没有丢行', async () => {
    const res = await layoutTemplate(tableTemplate, { table: rows });
    const body = res.pages.map((p) => p.elements[0]!.html).join('');
    for (const r of rows) expect(body).toContain(r.name);
  });

  it('关闭表头重复后只有第一页有 thead', async () => {
    const t = panel([
      {
        options: { ...tableTemplate.panels[0]!.printElements![0]!.options, tableHeaderRepeat: 'false' },
        printElementType: { type: 'table' },
      },
    ]);
    const res = await layoutTemplate(t, { table: rows });
    expect(res.pages[0]!.elements[0]!.html).toContain('<thead>');
    for (const p of res.pages.slice(1)) expect(p.elements[0]!.html).not.toContain('<thead>');
  });
});

describe('页码续排', () => {
  it('每页都出页码，且数字连续到总页数', async () => {
    const text = Array.from({ length: 300 }, (_, i) => `第${i}行`).join('\n');
    const t = panel([
      {
        options: { left: 30, top: 50, width: 500, field: 'txt', fontSize: 9, lineHeight: 13 },
        printElementType: { type: 'longText' },
      },
      {
        options: { left: 400, top: 790, width: 150, height: 18, format: '{{pageNumber}}/{{totalPages}}' },
        printElementType: { type: 'pageNumber' },
      },
    ]);
    const res = await layoutTemplate(t, { txt: text });
    expect(res.pages.length).toBeGreaterThan(1);
    const nums = res.pages.map((p) => p.elements.find((e) => e.type === 'pageNumber')!.html);
    nums.forEach((html, i) => {
      expect(html).toContain(`${i + 1}/${res.pages.length}`);
    });
  });
});

describe('固定定位与流式差异（已定位的旧引擎行为）', () => {
  it('fixed 元素严格使用声明坐标', async () => {
    const t = panel([
      { options: { left: 12.5, top: 34.5, width: 100, height: 20, fixed: true, title: 'A' }, printElementType: { type: 'text' } },
    ]);
    const res = await layoutTemplate(t, {});
    const el = res.pages[0]!.elements[0]!;
    expect(el.x).toBeCloseTo(12.5, 6);
    expect(el.y).toBeCloseTo(34.5, 6);
  });
});

describe('自动高度补偿（旧引擎实测行为）', () => {
  const mk = (fixed: boolean) =>
    panel([
      {
        options: { left: 10, top: 0, width: 300, height: 200, field: 'txt', fontSize: 9, lineHeight: 13, fixed },
        printElementType: { type: 'longText' },
      },
      { options: { left: 10, top: 300, width: 200, height: 20, title: 'B' }, printElementType: { type: 'text' } },
    ]);

  it('上游实际高度小于声明时，后续元素上移相同量', async () => {
    const res = await layoutTemplate(mk(false), { txt: '短文本' });
    const lt = res.pages[0]!.elements.find((e) => e.type === 'longText')!;
    const tx = res.pages[0]!.elements.find((e) => e.type === 'text')!;
    expect(lt.h).toBeCloseTo(13, 1);
    expect(tx.y).toBeCloseTo(300 + (13 - 200), 1); // 113
  });

  it('fixed 元素不参与补偿，后续元素保持声明坐标', async () => {
    const res = await layoutTemplate(mk(true), { txt: '短文本' });
    const tx = res.pages[0]!.elements.find((e) => e.type === 'text')!;
    expect(tx.y).toBeCloseTo(300, 1);
  });

  it('补偿按顺序累加，多个上游元素叠加', async () => {
    const t = panel([
      {
        options: { left: 10, top: 0, width: 300, height: 100, field: 'a', fontSize: 9, lineHeight: 13 },
        printElementType: { type: 'longText' },
      },
      {
        options: { left: 10, top: 200, width: 300, height: 100, field: 'b', fontSize: 9, lineHeight: 13 },
        printElementType: { type: 'longText' },
      },
      { options: { left: 10, top: 400, width: 200, height: 20, title: 'C' }, printElementType: { type: 'text' } },
    ]);
    const res = await layoutTemplate(t, { a: '一', b: '二' });
    const tx = res.pages[0]!.elements.find((e) => e.type === 'text')!;
    // 两个 longText 各 13pt，声明各 100 → 累计 -174
    expect(tx.y).toBeCloseTo(400 - 174, 1); // 226
  });
});
