import { describe, expect, it } from 'vitest';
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
   * 居中/底部对齐的文字会整体偏移。现在未设置时按 9.75/9 的比例兜底。
   */
  it('未设 lineHeight 时按 print-lock.css 的 9.75pt 兜底', async () => {
    expect(await one({})).toContain('line-height:9.75pt');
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

describe('HTML 高度估算（Node 侧兜底）', () => {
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

  it('layout 默认就带上估算器（不传 htmlMeasurer 也不退化成单行）', async () => {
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
