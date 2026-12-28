import { describe, expect, it, vi } from 'vitest';
import {
  ApproxMeasurer,
  distributeHeights,
  layoutTemplate,
  paginateLines,
  stripStyleTag,
  TextHtmlMeasurer,
  wrapLines,
  type Template,
} from '@hp/core';
import '@hp/elements';
import { BASE_CSS, renderTemplate } from '@hp/render-html';

const measurer = new ApproxMeasurer();

const panel = (els: Template['panels'][0]['printElements'], extra: Record<string, unknown> = {}) =>
  ({
    panels: [{ index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: els, ...extra }],
  }) as Template;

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
      } as Template,
      { v: '甲乙丙' },
    );
    return res.pages[0]!.elements[0]!.html;
  };

  it('lineHeight 输出 pt 单位，不是倍数', async () => {
    expect(await one({ lineHeight: 18 })).toContain('line-height:18pt');
  });

  /**
   * 旧行为是「不写 line-height，交给浏览器 normal」。改掉了：normal 对 9pt 量出 12.8pt，
   * 而旧引擎在 print 下是显式的 `line-height: 9.75pt`（print-lock.css），两者差 3pt，
   * 居中/底部对齐的文字会整体偏移。现在未设置时按 9.75/9 的比例算出默认值。
   */
  it('未设 lineHeight 时按 print-lock.css 的 9.75pt 默认值', async () => {
    expect(await one({})).toContain('line-height:9.75pt');
  });

  it('letterSpacing 输出 pt 单位', async () => {
    expect(await one({ letterSpacing: 1.5 })).toContain('letter-spacing:1.5pt');
  });

  it('longText 未设 lineHeight 时固定 9.75pt，不随 fontSize 缩放', async () => {
    const render = async (options: Record<string, unknown>) => {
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
                { options: { left: 20, top: 20, width: 200, height: 60, field: 'v', ...options }, printElementType: { type: 'longText' } },
              ],
            },
          ],
        } as Template,
        { v: '甲乙丙' },
      );
      return res.pages[0]!.elements[0]!.html;
    };
    expect(await render({ fontSize: 6 })).toContain('font-size:6pt;');
    expect(await render({ fontSize: 6 })).toContain('line-height:9.75pt;');
    expect(await render({ fontSize: 14.25 })).toContain('line-height:9.75pt;');
    expect(await render({ fontSize: 6, lineHeight: 13 })).toContain('line-height:13pt;');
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
      } as Template,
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
    // 参照结构：内容是「原文 + <br> 分段」，段内交给浏览器折行，不再预分行。
    // 用「纯文本里的行号是否齐全」核对不丢行：所有 200 行都出现在某一段里。
    const allText = res.pages.map((p) => p.elements[0]!.html.replace(/<[^>]+>/g, '')).join('');
    for (let i = 0; i < 200; i++) expect(allText).toContain(`第${i}行内容`);
  });
});

describe('正文元素按视觉位置排序处理', () => {
  it('数组末尾后加、视觉位置在中间的文本：按 top 排序后再参与分页', async () => {
    const col = (title: string, field: string, width: number) => ({ title, field, width, checked: true });
    // 数组顺序：0 入库标题 1 入库表 2 出库标题 3 出库表 4 文本(top197,pageBreak)
    // 文本后加排末尾，但视觉上在入库表(top56)与出库标题(top300)之间。
    const t = panel([
      { options: { left: 20, top: 24, width: 555, height: 24, title: '入库明细' }, printElementType: { type: 'text' } },
      { options: { left: 20, top: 56, width: 555, height: 97, field: 'inbound',
        columns: [[col('序号', 'seq', 45), col('名称', 'name', 160)]] }, printElementType: { type: 'table' } },
      { options: { left: 20, top: 300, width: 555, height: 24, title: '出库明细' }, printElementType: { type: 'text' } },
      { options: { left: 20, top: 332, width: 555, height: 93, field: 'outbound',
        columns: [[col('序号', 'seq', 45), col('名称', 'name', 160)]] }, printElementType: { type: 'table' } },
      { options: { left: 183.5, top: 197, width: 160, height: 20, title: '文本', pageBreak: true }, printElementType: { type: 'text' } },
    ]);
    const res = await layoutTemplate(t, { inbound: [], outbound: [] } as any);
    // 文本应在第 2 页正文顶部，出库标题/表格被它带到同一后续页；
    // 而不是文本甩到末页、出库内容留在第 1 页（按数组顺序排版的错误）。
    const pageOf = (key: string) => res.pages.findIndex((p) => p.elements.some((e) => e.key === key));
    expect(pageOf('0:4')).toBe(1); // 文本在第 2 页
    expect(pageOf('0:2')).toBe(1); // 出库标题也在第 2 页（跟在分页之后）
    expect(pageOf('0:3')).toBe(1); // 出库表同样在第 2 页
    expect(pageOf('0:1')).toBe(0); // 入库表留在第 1 页
    const text = res.pages[1]!.elements.find((e) => e.key === '0:4')!;
    expect(text.y).toBeCloseTo(0, 0);
  });
});

describe('强制分页', () => {
  it('前序元素实际高度小于声明高度、当前元素被推到正文区上方时仍要分页', async () => {
    const t = panel([
      {
        options: {
          left: 30, top: 80, width: 500, height: 700,
          columns: [[{ title: '列', field: 'v', width: 100 }]],
        },
        printElementType: { type: 'table' },
      },
      {
        options: { left: 30, top: 300, width: 200, height: 24, title: 'B', pageBreak: true },
        printElementType: { type: 'text' },
      },
    ]);
    const res = await layoutTemplate(t, {});
    expect(res.pages.length).toBe(2);
    expect(res.pages[1]!.elements.some((e) => e.key === '0:1')).toBe(true);
    const b = res.pages[1]!.elements.find((e) => e.key === '0:1')!;
    expect(b.y).toBeCloseTo(0, 0);
  });

  it('两个表格之间的文本设强制分页：空页与自然换页叠加，文本独占新页', async () => {
    const col = (title: string, field: string, width: number) => ({ title, field, width, checked: true });
    const table = (top: number, field: string) => ({
      options: { left: 20, top, width: 555, height: 200, field,
        columns: [[col('序号', 'seq', 60), col('名称', 'name', 200), col('数量', 'qty', 80)]] },
      printElementType: { type: 'table' },
    });
    const midText = (pageBreak?: boolean) => ({
      options: { left: 20, top: 300, width: 400, height: 24, title: '中间', pageBreak },
      printElementType: { type: 'text' },
    });
    const data = {
      t1: Array.from({ length: 40 }, (_, i) => ({ seq: String(i + 1), name: `物料${i + 1}`, qty: String(i) })),
      t2: Array.from({ length: 10 }, (_, i) => ({ seq: String(i + 1), name: `物料${i + 1}`, qty: String(i) })),
    };
    const build = (pageBreak?: boolean) => panel([
      table(24, 't1'), midText(pageBreak), table(340, 't2'),
    ]);

    const without = await layoutTemplate(build(), data as any);
    const withBreak = await layoutTemplate(build(true), data as any);
    // 不设时文本因前序表格溢出已被自然推到下一页；设了之后必须再多出一个空页
    expect(without.pages.length).toBe(2);
    expect(withBreak.pages.length).toBe(without.pages.length + 1);
    // 文本独占新的一页，且落在正文顶部，后续表格整体后移到再下一页
    const midPage = withBreak.pages.findIndex((p) => p.elements.some((e) => e.key === '0:1'));
    expect(midPage).toBe(2);
    const midEl = withBreak.pages[midPage]!.elements.find((e) => e.key === '0:1')!;
    expect(midEl.y).toBeCloseTo(0, 0);
    const t2 = withBreak.pages[midPage]!.elements.find((e) => e.key === '0:2');
    expect(t2).toBeDefined();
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

describe('自动页码续排', () => {
  it('每页都出自动页码，且数字连续到总页数', async () => {
    const text = Array.from({ length: 300 }, (_, i) => `第${i}行`).join('\n');
    const t = panel([
      {
        options: { left: 30, top: 50, width: 500, field: 'txt', fontSize: 9, lineHeight: 13 },
        printElementType: { type: 'longText' },
      },
    ]);
    // 页码元素已移除，统一用面板自动页码；默认格式是 ${paperNo}-${paperCount}
    t.panels[0]!.paperNumberFormat = '${paperNo}/${paperCount}';
    const res = await layoutTemplate(t, { txt: text });
    expect(res.pages.length).toBeGreaterThan(1);
    const nums = res.pages.map((p) => p.elements.find((e) => e.key.startsWith('paperNumber:'))!.html);
    nums.forEach((html, i) => {
      expect(html).toContain(`${i + 1}/${res.pages.length}`);
    });
  });

  it('旧模板残留的 pageNumber 元素被忽略，不会渲染或占位', async () => {
    const t = panel([
      { options: { left: 30, top: 50, width: 200, height: 20, text: '正常元素' }, printElementType: { type: 'text' } },
      { options: { left: 400, top: 790, width: 150, height: 18 }, printElementType: { type: 'pageNumber' } },
    ]);
    const res = await layoutTemplate(t, {});
    expect(res.pages[0]!.elements.some((e) => e.key === '0:1')).toBe(false);
    expect(res.warnings.some((w) => w.includes('未注册的元素类型 "pageNumber"'))).toBe(false);
    expect(res.pages[0]!.elements.some((e) => e.key.startsWith('paperNumber:'))).toBe(true);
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

describe('并排元素不随跨页兄弟推进页码', () => {
  const LONG = Array.from({ length: 160 }, (_, i) => `第${i}行内容`).join('\n');
  it('左侧 longText 跨页时，右侧 text(fixed=false) 仍在并排组起点页', async () => {
    const t = panel([
      {
        options: { left: 20, top: 20, width: 300, height: 760, field: 'veryLong', fontSize: 9 },
        printElementType: { type: 'longText' },
      },
      {
        options: { left: 360, top: 20, width: 160, height: 36, title: 'MARK', fixed: false },
        printElementType: { type: 'text' },
      },
    ]);
    const res = await layoutTemplate(t, { veryLong: LONG } as never);
    expect(res.pages.length).toBeGreaterThan(1);
    expect(res.pages[0]!.elements.some((e) => e.type === 'text')).toBe(true);
    for (let p = 1; p < res.pages.length; p++) {
      expect(res.pages[p]!.elements.some((e) => e.type === 'text')).toBe(false);
    }
  });

  it('左侧 longText 跨页时，右侧 longText(fixed=false) 同样留在起点页', async () => {
    const t = panel([
      {
        options: { left: 20, top: 20, width: 300, height: 760, field: 'veryLong', fontSize: 9 },
        printElementType: { type: 'longText' },
      },
      {
        options: { left: 360, top: 20, width: 160, height: 90, field: 'note', fixed: false, fontSize: 9 },
        printElementType: { type: 'longText' },
      },
    ]);
    const res = await layoutTemplate(t, { veryLong: LONG, note: '右侧短文本' } as never);
    expect(res.pages.length).toBeGreaterThan(1);
    const sideOn = (p: number) => res.pages[p]!.elements.some((e) => e.key === '0:1');
    expect(sideOn(0)).toBe(true);
    for (let p = 1; p < res.pages.length; p++) expect(sideOn(p)).toBe(false);
  });
});

describe('自动加高（旧引擎实测行为）', () => {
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

  it('fixed 元素不参与加高，后续元素保持声明坐标', async () => {
    const res = await layoutTemplate(mk(true), { txt: '短文本' });
    const tx = res.pages[0]!.elements.find((e) => e.type === 'text')!;
    expect(tx.y).toBeCloseTo(300, 1);
  });

  it('按顺序累加高度，多个上游元素叠加', async () => {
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

  it('并排元素的高度差不传播：同排两项顶部对齐，后续元素只减去排前高度差', async () => {
    // 复现 biz-work-order：左侧 longText(声明90/实际13) 与右侧 text 同为 top=380 并排，
    // 上游表格声明 260/实际 180 → 排前减去 80；并排组的高度差不该再往下传。
    const t = panel([
      {
        options: { left: 10, top: 0, width: 300, height: 260, field: 'tbl', rows: [] },
        printElementType: { type: 'table' },
      },
      {
        options: { left: 10, top: 380, width: 200, height: 90, field: 'note', fontSize: 9, lineHeight: 13 },
        printElementType: { type: 'longText' },
      },
      { options: { left: 250, top: 380, width: 60, height: 20, title: '侧标' }, printElementType: { type: 'text' } },
      { options: { left: 10, top: 500, width: 200, height: 20, title: '后续' }, printElementType: { type: 'text' } },
    ]);
    const res = await layoutTemplate(t, { tbl: [], note: '短' });
    const [side, follow] = res.pages[0]!.elements.filter((e) => e.type === 'text') as Array<{ y: number; title?: string }>;
    const note = res.pages[0]!.elements.find((e) => e.type === 'longText')!;
    const tbl = res.pages[0]!.elements.find((e) => e.type === 'table')!;
    // 并排两项共享同一位移（只吃表格高度差），顶部对齐，不因 longText 矮而错开
    expect(note.y).toBeCloseTo(side.y, 1);
    expect(side.y).toBeCloseTo(380 + (tbl.h - 260), 1);
    // 后续元素与并排组的相对间距保持声明值 500-380，不被并排组的高度差带偏
    expect(follow.y - side.y).toBeCloseTo(500 - 380, 1);
  });
});

describe('字体：元素 → 面板 的两级继承', () => {
  /**
   * 旧引擎 `fontFamily.css()` 在元素没设字体时**刻意写 `font-family:inherit`**，
   * 源码注释是「从父元素继承字体, 否则模板字体无效」。
   * 也就是说面板字体不是"覆盖"，而是靠 inherit 流下去的 —— 页容器必须真的带上它。
   */
  const build = async (panelFont: string | undefined, elFont?: string) => {
    const res = await renderTemplate(
      {
        panels: [
          {
            index: 0,
            width: 210,
            height: 297,
            paperHeader: 0,
            paperFooter: 780,
            ...(panelFont ? { fontFamily: panelFont } : {}),
            printElements: [
              {
                options: { left: 20, top: 20, width: 200, height: 20, field: 'v', ...(elFont ? { fontFamily: elFont } : {}) },
                printElementType: { type: 'text' },
              },
            ],
          },
        ],
      } as Template,
      { v: '甲' },
    );
    return res.html;
  };

  it('面板字体落在页容器上', async () => {
    expect(await build('Microsoft YaHei')).toContain('font-family:Microsoft YaHei');
  });

  it('元素没设字体时写 inherit（才能继承面板）', async () => {
    const html = await build('Microsoft YaHei');
    // 按 data-hp-i 精确定位被测元素：模板元素带这个标记，自动页码等装饰元素不带。
    // 不能用 /class="hp-el.." style=/ —— 新插入的 data-hp-i 属性会让它误匹配到页码。
    const el = html.match(/data-hp-i="0"[^>]*style="([^"]*)"/)![1]!;
    expect(el).toContain('font-family:inherit');
  });

  it('元素自己设了就用元素值，面板不再影响它', async () => {
    const html = await build('Microsoft YaHei', 'SimSun');
    const el = html.match(/data-hp-i="0"[^>]*style="([^"]*)"/)![1]!;
    expect(el).toContain('font-family:SimSun');
    expect(el).not.toContain('inherit');
  });

  it('都没设时仍然写 inherit（不是写死某个字体）', async () => {
    const html = await build(undefined);
    expect(html).not.toContain('font-family:SimSun');
    expect(html).toContain('font-family:inherit');
  });

  it('longText 也遵守继承，不再写死 SimSun', async () => {
    const res = await renderTemplate(
      {
        panels: [
          {
            index: 0,
            width: 210,
            height: 297,
            paperHeader: 0,
            paperFooter: 780,
            fontFamily: 'Microsoft YaHei',
            printElements: [
              {
                options: { left: 20, top: 20, width: 200, height: 60, field: 'v' },
                printElementType: { type: 'longText' },
              },
            ],
          },
        ],
      } as Template,
      { v: '一二三' },
    );
    expect(res.html).toContain('font-family:inherit');
    expect(res.html).not.toContain('SimSun');
  });
});

describe('HTML 高度估算（Node 侧备用算法）', () => {
  /**
   * `renderFormatter` 返回任意 HTML，只有真实 DOM 能算准。
   * Node 里没有 DOM，早期版本一律按「一行」算，整张表分页全偏；
   * 现在剥出文本按宽度折行估算，纯文本流足够准。
   */
  const m = new TextHtmlMeasurer(new ApproxMeasurer());

  it('空 HTML 高度为 0', () => {
    expect(m.height('', 200, 10)).toBe(0);
    expect(m.height('<div></div>', 200, 10)).toBe(0);
  });

  it('块级标签算作换行', () => {
    const one = m.height('<div>甲</div>', 200, 10)!;
    const two = m.height('<div>甲</div><div>乙</div>', 200, 10)!;
    expect(two).toBeGreaterThan(one);
    expect(two).toBeCloseTo(one * 2, 1);
  });

  it('源码里的缩进和换行被折叠，不会当成几十个空行', () => {
    // 旧模板的 renderFormatter 常写多行模板字符串
    const tidy = m.height('<div>甲</div>', 200, 10)!;
    const messy = m.height(`
      <div>
        甲
      </div>
    `, 200, 10)!;
    expect(messy).toBeCloseTo(tidy, 1);
  });

  it('窄容器下长文本折行，高度变大', () => {
    const wide = m.height('<div>一二三四五六七八九十</div>', 500, 10)!;
    const narrow = m.height('<div>一二三四五六七八九十</div>', 30, 10)!;
    expect(narrow).toBeGreaterThan(wide);
  });

  it('layout 默认就带上估算器（不传 htmlMeasurer 也不改成单行）', async () => {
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
                options: {
                  left: 20,
                  top: 20,
                  width: 400,
                  field: 'rows',
                  fontSize: 12,
                  columns: [
                    [
                      {
                        title: '内容',
                        field: 'a',
                        width: 400,
                        checked: true,
                        renderFormatter: 'function(v){ return "<div>一</div><div>二</div><div>三</div><div>四</div>" }',
                      },
                    ],
                  ],
                },
                printElementType: { type: 'table' },
              },
            ],
          },
        ],
      } as Template,
      { rows: [{ a: 'x' }] },
    );
    // 4 行内容应该明显高于单行
    const h = res.pages[0]!.elements[0]!.h as number;
    expect(h).toBeGreaterThan(4 * 12 * 1.3);
  });
});

describe('显示规则（showInPage / unShowInPage）', () => {
  /**
   * 原版 hiprint 的两套规则：
   *   - fixed / 页眉 / 页脚：每页重复，支持 first / odd / even / last / none + 隐藏规则；
   *   - 正文流：只在自己的落点页出现一次，只有 `none` 生效（getHtml 之后不 append），
   *     first / odd / even / last 被忽略 —— 正文流没有「每页重复」的概念。
   */
  const BODY_TYPES = ['text', 'longText', 'image', 'barcode', 'qrcode', 'hline', 'vline', 'rect', 'oval', 'html'];
  const one = async (type: string, options: Record<string, unknown>) => {
    const t = panel([
      {
        options: { left: 20, top: 20, width: 200, height: 20, field: 'v', testData: 'MARK', ...options },
        printElementType: { type },
      },
    ]);
    return layoutTemplate(t, { v: 'MARK' });
  };
  const bodyEls = (res: Awaited<ReturnType<typeof layoutTemplate>>) =>
    res.pages.flatMap((p) => p.elements).filter((e) => e.type !== 'pageNumber');

  it.each(BODY_TYPES)('%s 正文流元素 showInPage=none 时不输出', async (type) => {
    const res = await one(type, { showInPage: 'none' });
    expect(bodyEls(res)).toHaveLength(0);
  });

  it.each(BODY_TYPES)('%s 正文流元素按原版规则忽略 first/odd/even/last', async (type) => {
    for (const show of ['first', 'odd', 'even', 'last']) {
      const res = await one(type, { showInPage: show });
      expect(bodyEls(res)).toHaveLength(1);
    }
  });

  it('正文流隐藏元素仍参与分页与后续元素定位', async () => {
    const txt = Array.from({ length: 120 }, (_, i) => `第${i}行`).join('\n');
    const make = (showInPage: string) =>
      panel([
        {
          options: { left: 20, top: 20, width: 200, height: 20, field: 'txt', fontSize: 9, lineHeight: 13, showInPage },
          printElementType: { type: 'longText' },
        },
        {
          options: { left: 20, top: 300, width: 200, height: 20, title: 'AFTER' },
          printElementType: { type: 'text' },
        },
      ]);
    const hidden = await layoutTemplate(make('none'), { txt });
    const shown = await layoutTemplate(make(''), { txt });
    expect(hidden.pages.length).toBe(shown.pages.length);
    const afterY = (res: Awaited<ReturnType<typeof layoutTemplate>>) =>
      res.pages.flatMap((p) => p.elements).filter((e) => e.html.includes('AFTER')).map((e) => e.y);
    expect(afterY(hidden)).toEqual(afterY(shown));
    expect(bodyEls(hidden).some((e) => e.html.includes('第0行'))).toBe(false);
  });

  it('fixed 元素 showInPage=odd 只出现在奇数页（0-based 偶数下标）', async () => {
    const txt = Array.from({ length: 200 }, (_, i) => `第${i}行`).join('\n');
    const t = panel([
      { options: { left: 20, top: 20, width: 100, height: 20, title: 'MARK', fixed: true, showInPage: 'odd' }, printElementType: { type: 'text' } },
      { options: { left: 20, top: 60, width: 400, field: 'txt', fontSize: 9, lineHeight: 13 }, printElementType: { type: 'longText' } },
    ]);
    const res = await layoutTemplate(t, { txt });
    expect(res.pages.length).toBeGreaterThan(2);
    res.pages.forEach((p, i) => {
      expect(p.elements.some((e) => e.html.includes('MARK'))).toBe(i % 2 === 0);
    });
  });

  it('fixed 元素 unShowInPage=first 排除首页', async () => {
    const txt = Array.from({ length: 200 }, (_, i) => `第${i}行`).join('\n');
    const t = panel([
      { options: { left: 20, top: 20, width: 100, height: 20, title: 'MARK', fixed: true, unShowInPage: 'first' }, printElementType: { type: 'text' } },
      { options: { left: 20, top: 60, width: 400, field: 'txt', fontSize: 9, lineHeight: 13 }, printElementType: { type: 'longText' } },
    ]);
    const res = await layoutTemplate(t, { txt });
    expect(res.pages.length).toBeGreaterThan(1);
    expect(res.pages[0]!.elements.some((e) => e.html.includes('MARK'))).toBe(false);
    expect(res.pages[1]!.elements.some((e) => e.html.includes('MARK'))).toBe(true);
  });
});

describe('模板自带 extendCss', () => {
  /**
   * 旧引擎**不在核心里处理** extendCss：demo 层把它挂到 `link[media=print]`，
   * 打印/导出时再通过 `styleHandler` 注入。结果是屏幕预览不带自定义样式、
   * 打印才带 —— 预览和输出不一致。
   * 我们收进 API：始终拼进输出 CSS，量测环境也注入。
   */
  const tpl = {
    panels: [
      {
        index: 0,
        width: 210,
        height: 297,
        paperHeader: 0,
        paperFooter: 780,
        printElements: [
          { options: { left: 20, top: 20, width: 100, height: 20, field: 'v' }, printElementType: { type: 'text' } },
        ],
      },
    ],
  } as Template;

  it('extendCss 拼进输出 CSS', async () => {
    const res = await renderTemplate(tpl, { v: 'x' }, { extendCss: '<style>.foo{color:red}</style>' });
    expect(res.css).toContain('.foo{color:red}');
  });

  it('外层 <style> 被剥掉（否则嵌套非法，整段失效）', async () => {
    const res = await renderTemplate(tpl, { v: 'x' }, { extendCss: '<style>.foo{color:red}</style>' });
    expect(res.css).not.toContain('<style>');
    expect(res.css).not.toContain('</style>');
  });

  it('不传时就是 BASE_CSS 本身', async () => {
    const res = await renderTemplate(tpl, { v: 'x' });
    expect(res.css).toBe(BASE_CSS);
  });

  it('stripStyleTag 只剥最外层', async () => {
    expect(stripStyleTag('<style media="print">.a{}</style>')).toBe('.a{}');
    expect(stripStyleTag('.a{}')).toBe('.a{}');
  });
});

describe('renderTemplate 把渲染告警输出到控制台（不画进页面）', () => {
  // 未注册的元素类型会稳定产生一条告警
  const warnTpl = {
    panels: [
      {
        index: 0,
        width: 210,
        height: 297,
        paperHeader: 0,
        paperFooter: 780,
        printElements: [
          { options: { left: 20, top: 40, width: 500, height: 20, field: 'v' }, printElementType: { type: 'text' } },
          { options: { left: 20, top: 80, width: 100, height: 20, field: 'v' }, printElementType: { type: 'bogus' } },
        ],
      },
    ],
  } as Template;

  const okTpl = {
    panels: [
      {
        index: 0,
        width: 210,
        height: 297,
        paperHeader: 0,
        paperFooter: 780,
        printElements: [
          { options: { left: 20, top: 40, width: 500, height: 20, field: 'v' }, printElementType: { type: 'text' } },
        ],
      },
    ],
  } as Template;

  it('有告警时：console.warn 输出条数和原文，返回的 warnings 仍保留', async () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await renderTemplate(warnTpl, { v: 'x' });
      expect(res.warnings.length).toBe(1);
      const logged = spy.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
      expect(logged).toContain(`渲染告警（${res.warnings.length} 条）`);
      expect(logged).toContain('未注册的元素类型');
      expect(logged).toContain(res.warnings[0]!);
      // 告警不画进 HTML
      expect(res.html).not.toContain('hp-warning');
      expect(res.html).not.toContain('渲染告警');
    } finally {
      spy.mockRestore();
    }
  });

  it('无告警时：不输出 console.warn', async () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await renderTemplate(okTpl, { v: 'x' });
      expect(res.warnings).toEqual([]);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});
