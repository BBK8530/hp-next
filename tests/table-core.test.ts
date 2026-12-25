import { describe, expect, it } from 'vitest';
import { collectCodeSources, layoutTemplate, type Template } from '@hp/core';
import '@hp/elements';

const panel = (els: Template['panels'][0]['printElements'], footer = 780) =>
  ({ panels: [{ index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: footer, printElements: els }] }) as Template;

const tableEl = (options: Record<string, unknown>) => ({
  options: { left: 20, top: 20, width: 500, field: 'rows', fontSize: 8, ...options },
  printElementType: { type: 'table' },
});

describe('元素内部代码通道', () => {
  it('collectCodeSources 递归找到列级 renderFormatter', () => {
    const src = collectCodeSources({
      columns: [[{ title: 'A', field: 'a', renderFormatter: 'function(v){return v}' }]],
      rowsColumnsMerge: 'function(){return [1,1]}',
      formatter: 'function(){}',
    });
    expect(src.size).toBe(3);
  });

  it('renderFormatter 被执行，输出原样进单元格', async () => {
    const t = panel([
      tableEl({
        columns: [
          [
            { title: '名称', field: 'name', width: 300, checked: true },
            {
              title: '金额',
              field: 'amount',
              width: 200,
              checked: true,
              renderFormatter: 'function(value, row, index, options){ return "<b>" + value + "|" + row.name + "|" + index + "</b>" }',
            },
          ],
        ],
      }),
    ]);
    const res = await layoutTemplate(t, { rows: [{ name: '甲', amount: 10 }, { name: '乙', amount: 20 }] });
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('<b>10|甲|0</b>');
    expect(html).toContain('<b>20|乙|1</b>');
  });

  it('renderFormatter 抛错时改成纯文本，不中断整张表', async () => {
    const t = panel([
      tableEl({
        columns: [[{ title: '值', field: 'v', width: 200, checked: true, renderFormatter: 'function(){ throw new Error("x") }' }]],
      }),
    ]);
    const res = await layoutTemplate(t, { rows: [{ v: 'fallback' }] });
    expect(res.pages[0]!.elements[0]!.html).toContain('fallback');
  });
});

describe('rowsColumnsMerge（0 = 被合并）', () => {
  const merge3 = `function(row, col, colIndex, rowIndex){
    if (colIndex !== 0) return [1, 1];
    if (rowIndex % 3 === 0) return [3, 1];
    return [0, 1];
  }`;

  const mkTable = (extra: Record<string, unknown> = {}, rows = 6, footer = 780) => {
    const tpl = panel([
      tableEl({
        columns: [
          [
            { title: '组', field: 'g', width: 200, checked: true },
            { title: '值', field: 'v', width: 300, checked: true },
          ],
        ],
        rowsColumnsMerge: merge3,
        ...extra,
      }),
    ], footer);
    const data = { rows: Array.from({ length: rows }, (_, i) => ({ g: `G${Math.floor(i / 3)}`, v: i })) };
    return { tpl, data };
  };

  it('被合并掉的单元格不再输出 td，起点的 rowspan 正确', async () => {
    const { tpl, data } = mkTable();
    const res = await layoutTemplate(tpl, data);
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('rowspan="3"');
    // 6 行 × 2 列 = 12 个 td；第 0 列每 3 行合并 → 只剩 2 个起点 td，共 2 + 6 = 8
    const tds = (html.match(/<td/g) ?? []).length;
    expect(tds).toBe(8);
  });

  it('合并块装得下时保持完整（rowspan 不被截断）', async () => {
    const { tpl, data } = mkTable({}, 6, 780);
    const res = await layoutTemplate(tpl, data, {});
    expect(res.pages).toHaveLength(1);
    const html = res.pages[0]!.elements[0]!.html;
    const spans = [...html.matchAll(/rowspan="(\d+)"/g)].map((m) => Number(m[1]));
    expect(spans).toEqual([3, 3]);
  });

  it('合并块比整页还高时改成按行切：rowspan 截断到页边界，但一行都不丢', async () => {
    // 页高 60pt、元素 top=20、表头 20pt → 首页只剩 20pt，续页 40pt；
    // 3 行 × 15.6pt = 46.8pt 的合并块任何一页都装不下，必须拆开处理。
    const { tpl, data } = mkTable({}, 6, 60);
    const res = await layoutTemplate(tpl, data, {});
    expect(res.pages.length).toBeGreaterThan(1);

    let totalRows = 0;
    for (const p of res.pages) {
      const html = p.elements[0]!.html;
      const rows = (html.match(/<tr[ >]/g) ?? []).length - 1; // 减表头
      totalRows += rows;
      const spans = [...html.matchAll(/rowspan="(\d+)"/g)].map((m) => Number(m[1]));
      // 截断只能在页边界发生：任何 rowspan 都不能超过本页行数
      for (const span of spans) expect(span).toBeLessThanOrEqual(rows);
    }
    expect(totalRows).toBe(6); // 6 行数据一行不少
  });
});

describe('多行表头', () => {
  it('二维 columns 渲染出多行 thead，并按最后一行取数据列', async () => {
    const t = panel([
      tableEl({
        columns: [
          [
            { title: '信息', colspan: 2, checked: true },
            { title: '数量', checked: true },
          ],
          [
            { title: '名称', field: 'name', width: 150, checked: true },
            { title: '规格', field: 'spec', width: 150, checked: true },
            { title: '件数', field: 'qty', width: 100, checked: true },
          ],
        ],
      }),
    ]);
    const res = await layoutTemplate(t, { rows: [{ name: 'A', spec: 'S', qty: 3 }] });
    const html = res.pages[0]!.elements[0]!.html;
    expect((html.match(/<tr[ >]/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('colspan="2"');
    expect(html).toContain('>S<');
    expect(html).toContain('>3<');
  });
});

describe('超高行的处理方式', () => {
  const mkRows = (footer: number, extra: Record<string, unknown> = {}) =>
    panel(
      [
        tableEl({
          columns: [
            [
              { title: '序号', width: 50, checked: true },
              { title: '内容', field: 'v', width: 450, checked: true },
            ],
          ],
          ...extra,
        }),
      ],
      footer,
    );

  /**
   * 造一段长文本，便于验证「一个字都没少」。
   *
   * 不用 `块000` 这类多字符标记：`word-break: break-all` 允许在任意字符处折行，
   * 标记会被切成「块 / 000」，`split(tag)` 就数不到它了 —— 那和「有没有丢内容」
   * 无关，只和折行位置有关（字号一改就变，测试会跟着字号漂）。
   * 改成「每个字各出现 n 次」：折行切开任何位置都不影响单字计数。
   */
  const longText = (n: number) => '甲乙丙丁戊'.repeat(n);

  it('默认 avoid：超高行超过整页时按行拆到多页，内容不丢、不告警', async () => {
    const text = longText(400);
    const rows = [{ v: '短' }, { v: text }, { v: '短2' }];
    const res = await layoutTemplate(mkRows(200), { rows });

    expect(res.pages.length).toBeGreaterThan(2);
    // 每一页都不得溢出可用高度
    for (const [i, p] of res.pages.entries()) {
      const el = p.elements[0]!;
      // 首页可用 = footer(200) − top(20) = 180；续页从 paperHeader(0) 开始，可用 = 200
      const cap = i === 0 ? 180 : 200;
      expect(el.h as number).toBeLessThanOrEqual(cap + 0.01);
    }
    // 2000 个字一个不多一个不少
    const all = res.pages.map((p) => p.elements[0]!.html).join('');
    for (const ch of '甲乙丙丁戊') {
      expect(all.split(ch).length - 1).toBe(400);
    }
    expect(res.warnings).toHaveLength(0);
  });

  it('超高行：首页用剩余空间先放前半段，续页直接续接不加标记', async () => {
    const res = await layoutTemplate(mkRows(200), { rows: [{ v: '短' }, { v: longText(400) }, { v: '短2' }] });
    const p1Body = /<tbody>([\s\S]*?)<\/tbody>/.exec(res.pages[0]!.elements[0]!.html)![1]!;
    // 第一页不再空等整段：短行后面紧跟着超高行的第一段
    expect((p1Body.match(/<tr[ >]/g) ?? []).length).toBe(2);
    expect(p1Body).toContain('甲乙丙丁戊');
    // 续页续接内容，但不加「（续）」之类的标记
    expect(res.pages[1]!.elements[0]!.html).toContain('甲乙丙丁戊');
    const allHtml = res.pages.map((p) => p.elements[0]!.html).join('');
    expect(allHtml).not.toContain('（续）');
  });

  it('超高行：没显示完的页不出合计，显示完后的页尾出一次合计（不重复计）', async () => {
    const cols = [[
      { title: '名称', field: 'name', width: 120, checked: true },
      { title: '规格', field: 'spec', width: 320, checked: true },
      { title: '金额', field: 'amount', width: 60, checked: true, tableSummary: 'sum', tableSummaryTitle: true },
    ]];
    const res = await layoutTemplate(
      panel([tableEl({ columns: cols })], 400),
      {
        rows: [
          { name: '甲', spec: 'S1', amount: 118 },
          { name: '乙', spec: '这是很长的规格说明用来撑高这一行的高度。'.repeat(80), amount: 35 },
          { name: '丙', spec: 'S3', amount: 50 },
        ],
      },
    );
    expect(res.pages.length).toBeGreaterThan(1);
    const footPages = res.pages.filter((p) => p.elements[0]!.html.includes('<tfoot>'));
    expect(footPages).toHaveLength(1);
    expect(footPages[0]).toBe(res.pages[res.pages.length - 1]);
    const lastHtml = footPages[0]!.elements[0]!.html;
    expect(lastHtml).toContain('合计:203.00');
    // 合计在表尾（tbody 之后）
    expect(lastHtml.indexOf('<tfoot>')).toBeGreaterThan(lastHtml.lastIndexOf('<tbody>'));
    for (const [i, p] of res.pages.entries()) {
      expect(p.elements[0]!.h as number).toBeLessThanOrEqual((i === 0 ? 380 : 400) + 0.01);
    }
  });

  it('avoid：行高于剩余空间但装得下一页 → 整行换页，不拆行', async () => {
    // 1000 字 ≈ 20 行 × 9.75pt = 195pt：比首页剩余空间（180pt）高、但比整页（200pt）矮
    const rows = [{ v: '短' }, { v: '中等'.repeat(500) }, { v: '短2' }];
    const res = await layoutTemplate(mkRows(200), { rows });
    expect(res.pages.length).toBe(3);

    // 三行数据一行不拆、一行不丢：每页正好一行数据
    const perPage = res.pages.map((p) => (p.elements[0]!.html.match(/<tr[ >]/g) ?? []).length - 1);
    expect(perPage).toEqual([1, 1, 1]);
    const p1 = res.pages[0]!.elements[0]!.html;
    const p2 = res.pages[1]!.elements[0]!.html;
    const p3 = res.pages[2]!.elements[0]!.html;
    expect(p1).toContain('短');
    expect(p1).not.toContain('中');
    // 第二行整行落在第二页（首页留白），不跨页
    expect(p2).toContain('中等');
    expect(p2.split('中').length - 1).toBe(500);
    expect(p2.split('等').length - 1).toBe(500);
    expect(p3).toContain('短2');
    expect(p3).not.toContain('中等');
    // 每一页都不超出可用高度（首页 180，续页 200）
    for (const [i, p] of res.pages.entries()) {
      expect(p.elements[0]!.h as number).toBeLessThanOrEqual((i === 0 ? 180 : 200) + 0.01);
    }
    expect(res.warnings).toHaveLength(0);
  });

  it('auto：当前页放不下就拆，首页填满，内容不丢、不告警', async () => {
    const rows = [{ v: '短' }, { v: '中等'.repeat(500) }, { v: '短2' }];
    const res = await layoutTemplate(mkRows(200, { rowOverflow: 'auto' }), { rows });
    expect(res.pages.length).toBe(2);

    const p1Body = /<tbody>([\s\S]*?)<\/tbody>/.exec(res.pages[0]!.elements[0]!.html)![1]!;
    // 第一页：短行 + 第二行拆出的前半段（不再整行换页留白）
    expect((p1Body.match(/<tr[ >]/g) ?? []).length).toBe(2);
    expect(p1Body).toContain('短');
    expect(p1Body).toContain('中等');
    // 第二页：第二行余下部分 + 第三行
    const p2Body = /<tbody>([\s\S]*?)<\/tbody>/.exec(res.pages[1]!.elements[0]!.html)![1]!;
    expect((p2Body.match(/<tr[ >]/g) ?? []).length).toBe(2);
    expect(p2Body).toContain('短2');

    // 内容一个不多一个不少
    const all = res.pages.map((p) => p.elements[0]!.html).join('');
    expect(all.split('中').length - 1).toBe(500);
    expect(all.split('等').length - 1).toBe(500);

    // 首页基本填满（剩余不足一行），各页都不超出可用高度
    expect(res.pages[0]!.elements[0]!.h as number).toBeGreaterThan(170);
    for (const [i, p] of res.pages.entries()) {
      expect(p.elements[0]!.h as number).toBeLessThanOrEqual((i === 0 ? 180 : 200) + 0.01);
    }
    const allHtml = res.pages.map((p) => p.elements[0]!.html).join('');
    expect(allHtml).not.toContain('（续）');
    expect(res.warnings).toHaveLength(0);
  });

  it('auto：超高行（高于整页）同样按页剩余动态拆段，内容不丢、不告警', async () => {
    const text = longText(400);
    const rows = [{ v: '短' }, { v: text }, { v: '短2' }];
    const res = await layoutTemplate(mkRows(200, { rowOverflow: 'auto' }), { rows });
    expect(res.pages.length).toBeGreaterThan(2);
    for (const [i, p] of res.pages.entries()) {
      const el = p.elements[0]!;
      const cap = i === 0 ? 180 : 200;
      expect(el.h as number).toBeLessThanOrEqual(cap + 0.01);
    }
    const all = res.pages.map((p) => p.elements[0]!.html).join('');
    for (const ch of '甲乙丙丁戊') {
      expect(all.split(ch).length - 1).toBe(400);
    }
    const p1Body = /<tbody>([\s\S]*?)<\/tbody>/.exec(res.pages[0]!.elements[0]!.html)![1]!;
    expect((p1Body.match(/<tr[ >]/g) ?? []).length).toBe(2);
    expect(res.warnings).toHaveLength(0);
  });

  it('auto：当前页放得下整行时仍整行放当前页', async () => {
    // 短行能放进首页剩余，不触发拆
    const res = await layoutTemplate(mkRows(200, { rowOverflow: 'auto' }), { rows: [{ v: '短' }, { v: '短2' }] });
    expect(res.pages.length).toBe(1);
    const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(res.pages[0]!.elements[0]!.html)![1]!;
    expect((body.match(/<tr[ >]/g) ?? []).length).toBe(2);
  });

  it('auto：行被拆后合计延后到显示完的页尾出一次；avoid 则整行换页', async () => {
    const cols = [[
      { title: '名称', field: 'name', width: 120, checked: true },
      { title: '规格', field: 'spec', width: 320, checked: true },
      { title: '金额', field: 'amount', width: 60, checked: true, tableSummary: 'sum', tableSummaryTitle: true },
    ]];
    const data = {
      rows: [
        { name: '甲', spec: 'S1', amount: 118 },
        { name: '乙', spec: '这是很长的规格说明用来撑高这一行的高度。'.repeat(74), amount: 35 },
        { name: '丙', spec: 'S3', amount: 50 },
      ],
    };
    // avoid：第二行 384.9pt 能放进整页（400pt）但放不进首页剩余 → 整行换页
    const avoidRes = await layoutTemplate(
      panel([tableEl({ columns: cols, rowOverflow: 'avoid' })], 400),
      data,
    );
    const avoidBodies = avoidRes.pages.map((p) => /<tbody>([\s\S]*?)<\/tbody>/.exec(p.elements[0]!.html)?.[1] ?? '');
    // 首页只有第一行，不含第二行内容；第二行完整地出现在第二页
    expect(avoidBodies[0]).not.toContain('乙');
    expect(avoidBodies[1]).toContain('乙');

    // auto：第二行在首页立即拆开，首页不出合计；第二页续完、第三行排完后出一次合计
    const autoRes = await layoutTemplate(
      panel([tableEl({ columns: cols, rowOverflow: 'auto' })], 400),
      data,
    );
    expect(autoRes.pages.length).toBe(2);
    const p1Html = autoRes.pages[0]!.elements[0]!.html;
    const p2Html = autoRes.pages[1]!.elements[0]!.html;
    expect(p1Html).toContain('乙');
    expect(p1Html).not.toContain('<tfoot>');
    expect(p2Html).toContain('<tfoot>');
    expect(p2Html).toContain('合计:203.00');
    const footPages = autoRes.pages.filter((p) => p.elements[0]!.html.includes('<tfoot>'));
    expect(footPages).toHaveLength(1);
    expect(footPages[0]).toBe(autoRes.pages[autoRes.pages.length - 1]);
    // 合计里只统计一次乙
    expect(p2Html.match(/合计:203\.00/g)).toHaveLength(1);
  });

  it('avoid 与 auto 对能放进整页的行都只拆不丢：汇总合计相同', async () => {
    const cols = [[
      { title: '名称', field: 'name', width: 120, checked: true },
      { title: '规格', field: 'spec', width: 320, checked: true },
      { title: '金额', field: 'amount', width: 60, checked: true, tableSummary: 'sum', tableSummaryTitle: true },
    ]];
    const data = {
      rows: [
        { name: '甲', spec: 'S1', amount: 118 },
        { name: '乙', spec: '这是很长的规格说明用来撑高这一行的高度。'.repeat(80), amount: 35 },
        { name: '丙', spec: 'S3', amount: 50 },
      ],
    };
    const footTotals: string[] = [];
    for (const rowOverflow of ['avoid', 'auto']) {
      const res = await layoutTemplate(panel([tableEl({ columns: cols, rowOverflow })], 400), data);
      expect(res.warnings).toHaveLength(0);
      const footPages = res.pages.filter((p) => p.elements[0]!.html.includes('<tfoot>'));
      expect(footPages).toHaveLength(1);
      expect(footPages[0]).toBe(res.pages[res.pages.length - 1]);
      const html = footPages[0]!.elements[0]!.html;
      expect(html.indexOf('<tfoot>')).toBeGreaterThan(html.lastIndexOf('<tbody>'));
      expect(html).toContain('合计:203.00');
      footTotals.push('203.00');
      for (const [i, p] of res.pages.entries()) {
        expect(p.elements[0]!.h as number).toBeLessThanOrEqual((i === 0 ? 380 : 400) + 0.01);
      }
    }
    expect(footTotals).toEqual(['203.00', '203.00']);
  });

  it('含 renderFormatter 的超高行无法拆，给出易懂的溢出提示', async () => {
    const res = await layoutTemplate(
      panel(
        [
          {
            options: {
              left: 20,
              top: 20,
              width: 500,
              field: 'rows',
              fontSize: 8,
              columns: [
                [
                  { title: '序号', width: 50, checked: true },
                  {
                    title: 'HTML',
                    field: 'v',
                    width: 450,
                    checked: true,
                    renderFormatter: 'function(v){ return "<div>" + v + "</div>" }',
                  },
                ],
              ],
            },
            printElementType: { type: 'table' },
          },
        ],
        200,
      ),
      { rows: [{ v: '短' }, { v: longText(600) }, { v: '短2' }] },
      {
        // Node 里没有 DOM，用「按文字量估算高度」的假量测器模拟浏览器行为
        htmlMeasurer: {
          kind: 'test',
          height: (html: string, width: number, fontSize = 8) => {
            const chars = html.replace(/<[^>]+>/g, '').length;
            const perLine = Math.max(1, Math.floor(width / fontSize));
            return Math.ceil(chars / perLine) * fontSize * 1.35;
          },
        },
      },
    );
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain('第 2 行');
    expect(res.warnings[0]).toContain('不能自动拆分');
    expect(res.warnings[0]).toContain('只能整行放在单独一页');
    expect(res.warnings[0]).toContain('不分页');
    // 面向非技术用户：不出现内部术语与 pt 单位
    expect(res.warnings[0]).not.toMatch(/renderFormatter|pt|溢出/);
    expect(res.warnings[0]).toMatch(/厘米|毫米/);
    // 用元素标题来指代元素（类型中文名 + 字段名），不暴露 panel[0] / 0:5 这类内部 key
    expect(res.warnings[0]).toMatch(/^表格（rows）：/);
    expect(res.warnings[0]).not.toContain('panel[');
    expect(res.warnings[0]).not.toContain('0:3');
  });

  it('含 renderFormatter 的超高行：auto 档同样不拆并给出不分页建议', async () => {
    const res = await layoutTemplate(
      panel(
        [
          {
            options: {
              left: 20,
              top: 20,
              width: 500,
              field: 'rows',
              fontSize: 8,
              rowOverflow: 'auto',
              columns: [
                [
                  { title: '序号', width: 50, checked: true },
                  {
                    title: 'HTML',
                    field: 'v',
                    width: 450,
                    checked: true,
                    renderFormatter: 'function(v){ return "<div>" + v + "</div>" }',
                  },
                ],
              ],
            },
            printElementType: { type: 'table' },
          },
        ],
        200,
      ),
      { rows: [{ v: '短' }, { v: longText(600) }, { v: '短2' }] },
      {
        htmlMeasurer: {
          kind: 'test',
          height: (html: string, width: number, fontSize = 8) => {
            const chars = html.replace(/<[^>]+>/g, '').length;
            const perLine = Math.max(1, Math.floor(width / fontSize));
            return Math.ceil(chars / perLine) * fontSize * 1.35;
          },
        },
      },
    );
    expect(res.warnings.some((w) => /不能自动拆分/.test(w) && /不分页/.test(w))).toBe(true);
    expect(res.warnings[0]).not.toMatch(/renderFormatter|pt/);
    // 这一行无法拆，整行保留在单独一页
    expect(res.pages.length).toBeGreaterThan(1);
  });
});

describe('列级代码属性与 textType（对齐旧引擎 column API）', () => {
  const mk = (columns: unknown[], extra: Record<string, unknown> = {}, rows = 3) =>
    layoutTemplate(
      panel(
        [
          tableEl({
            columns: [columns],
            ...extra,
          }),
        ],
        780,
      ),
      { rows: Array.from({ length: rows }, (_, i) => ({ a: `A${i}`, b: `B${i}`, c: i * 10 })) },
    );

  it('tableTextType: sequence 出行号；text 且无 field 留空', async () => {
    const res = await mk([
      { title: '序号', width: 50, checked: true, tableTextType: 'sequence' },
      { title: '空列', width: 50, checked: true, tableTextType: 'text' },
      { title: '值', field: 'a', width: 100, checked: true },
    ]);
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('>1<');
    expect(html).toContain('>2<');
    expect(html).toContain('>A0<');
    // 「空列」不应出现行号（这是之前按「第一列无 field」判断时的错误行为）
    expect(html.match(/>3</g)?.length).toBe(1);
  });

  it('formatter2 只改值：值变了，但仍按文本折行', async () => {
    const res = await mk([
      { title: '金额', field: 'c', width: 200, checked: true, formatter2: 'function(v){ return "¥" + v }' },
    ]);
    expect(res.pages[0]!.elements[0]!.html).toContain('¥0');
    expect(res.pages[0]!.elements[0]!.html).toContain('¥20');
  });

  it('styler2 生效到单元格', async () => {
    const res = await mk([
      { title: '名', field: 'a', width: 200, checked: true, styler2: 'function(){ return { color: "#c00", fontWeight: "bold" } }' },
    ]);
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('color:#c00');
  });

  it('stylerHeader 生效到表头', async () => {
    const res = await mk([
      { title: '名', field: 'a', width: 200, checked: true, stylerHeader: 'function(){ return { background: "#eee" } }' },
    ]);
    const html = res.pages[0]!.elements[0]!.html;
    const thead = html.slice(html.indexOf('<thead>'), html.indexOf('</thead>'));
    expect(thead).toContain('background:#eee');
  });

  /**
   * J-08：参照每列独立调用 getHeaderStyler，没写 stylerHeader 的列保持默认。
   * 我们曾把 lastHeaderStyle 声明在循环外，导致它串到后面所有未配置的列。
   */
  it('stylerHeader 只作用于配置列，不串到后续列', async () => {
    const res = await mk([
      { title: 'A', field: 'a', width: 160, checked: true, stylerHeader: 'function(){ return { background: "#123456" } }' },
      { title: 'B', field: 'b', width: 160, checked: true },
      { title: 'C', field: 'c', width: 160, checked: true },
    ]);
    const html = res.pages[0]!.elements[0]!.html;
    const thead = html.slice(html.indexOf('<thead>'), html.indexOf('</thead>'));
    const ths = [...thead.matchAll(/<th[^>]*style="([^"]*)"/g)].map((m) => m[1]!);
    expect(ths).toHaveLength(3);
    expect(ths[0]).toContain('background:#123456');
    // 未配置的两列用默认表头背景，不继承前一列的 #123456
    expect(ths[1]).not.toContain('#123456');
    expect(ths[2]).not.toContain('#123456');
    expect(ths[1]).toContain('background:#e8e8e8');
    expect(ths[2]).toContain('background:#e8e8e8');
  });

  it('stylerHeader 报错时该列保持默认，不外溢到其他列', async () => {
    const res = await mk([
      { title: 'A', field: 'a', width: 160, checked: true, stylerHeader: 'function(){ throw new Error("x") }' },
      { title: 'B', field: 'b', width: 160, checked: true },
    ]);
    const html = res.pages[0]!.elements[0]!.html;
    const thead = html.slice(html.indexOf('<thead>'), html.indexOf('</thead>'));
    expect(thead).not.toContain('undefined');
    const ths = [...thead.matchAll(/<th[^>]*style="([^"]*)"/g)].map((m) => m[1]!);
    expect(ths).toHaveLength(2);
    expect(ths[0]).toContain('background:#e8e8e8');
    expect(ths[1]).toContain('background:#e8e8e8');
  });

  /**
   * 旧引擎的签名是 `rowStyler(rowData, options)` —— 第二个参数是**表格 options**，
   * 不是行下标（`hiprint.bundle.js` 的 `createRowTarget` 里写的是 `r(e, n)`）。
   * 我们曾经传的是行下标，旧模板里 `rowStyler(r, o){ return o.xxx ? ... }` 两边结果完全不同。
   * 行下标作为第三个参数给出（旧引擎没有，属兼容超集）。
   */
  it('rowStyler 第二参是 options，第三参才是行下标', async () => {
    const res = await mk(
      [{ title: '名', field: 'a', width: 200, checked: true }],
      { rowStyler: 'function(row, opt, i){ return i === 1 ? { background: "#fafafa" } : {} }' },
    );
    expect(res.pages[0]!.elements[0]!.html).toContain('background:#fafafa');

    // 第二个参数必须是 options：拿 options 上的字段做判断，应当生效
    const res2 = await mk(
      [{ title: '名', field: 'a', width: 200, checked: true }],
      {
        fontSize: 9,
        rowStyler: 'function(row, opt){ return opt && opt.fontSize === 9 ? { background: "#f0f0f0" } : {} }',
      },
    );
    expect(res2.pages[0]!.elements[0]!.html).toContain('background:#f0f0f0');
  });

  it('barcode 列输出矢量 SVG，且不再退回文本', async () => {
    const res = await mk([
      { title: '码', field: 'a', width: 200, checked: true, tableTextType: 'barcode', barcodeType: 'code128' },
    ]);
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('<svg');
    expect(res.warnings).toHaveLength(0);
  });

  it('qrcode 列输出矢量 SVG', async () => {
    const res = await mk([
      { title: '码', field: 'b', width: 200, checked: true, tableTextType: 'qrcode' },
    ]);
    expect(res.pages[0]!.elements[0]!.html).toContain('<svg');
  });

  it('qrcode 列：div 铺满单元格但 SVG 等比居中，不被拉成扁条（保留左右留白）', async () => {
    const res = await mk([
      { title: '码', field: 'b', width: 200, checked: true, tableTextType: 'qrcode' },
    ]);
    const html = res.pages[0]!.elements[0]!.html;
    // 外层 div 铺满整列宽；内层符号 div 高度按边长（20pt），宽度铺满——
    // 关键是 SVG 用 xMidYMid meet 等比居中，方形本体才不会被拉扁、左右才有留白。
    expect(html).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(html).not.toContain('preserveAspectRatio="none"');
    expect(html).toContain('align-items:center');
  });

  it('qrcode 列即使残留条码字段也输出二维码（evenodd），不被渲染成条码', async () => {
    const res = await mk([
      {
        title: '码', field: 'b', width: 200, checked: true, tableTextType: 'qrcode',
        tableBarcodeMode: 'CODE128A', barcodeType: 'code128',
      },
    ]);
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('<svg');
    // 二维码 SVG 的 path 用 evenodd 填充；条码是无 fill-rule 的竖条 path
    expect(html).toContain('fill-rule="evenodd"');
  });

  it('条码列四周留白：左右 10pt / 上下 5pt，码值文字不压缩本体高度', async () => {
    const noTitle = await mk([
      { title: '码', field: 'a', width: 200, checked: true, tableTextType: 'barcode', barcodeType: 'code128' },
    ]);
    const plain = noTitle.pages[0]!.elements[0]!.html;
    // 留白走 padding，box-sizing:border-box 保证留白计入元素框而非撑破单元格
    expect(plain).toContain('padding:5.00pt 10.00pt;box-sizing:border-box');
    // 本体高度 30pt（默认 tableColumnHeight），不因留白被压缩
    expect(plain).toContain('height:40.00pt');

    const withTitle = await mk([
      {
        title: '码', field: 'a', width: 200, checked: true, tableTextType: 'barcode',
        barcodeType: 'code128', showCodeTitle: true,
      },
    ]);
    const titled = withTitle.pages[0]!.elements[0]!.html;
    // 码值文字另占一行，容器高度 = 30 + 5×2 + 文字行高（约 10.83pt）
    expect(titled).toContain('padding:5.00pt 10.00pt;box-sizing:border-box');
    expect(titled).toContain('class="hp-code-text"');
    const boxH = Number(titled.match(/height:([\d.]+)pt;padding:5\.00pt/)?.[1] ?? 0);
    expect(boxH).toBeGreaterThan(40);
  });

  it('条码列 tableColumnHeight 无单位值按 px 换算（参照写进 SVG height 属性的换算规则）', async () => {
    // 参照 `.attr("height", t.tableColumnHeight || "30pt")`：无单位 "30" 被浏览器
    // 当成 30px = 22.5pt；带 pt 后缀才是 22.5pt 的 4/3。此前一律按 pt 处理，
    // 导致 biz-payslip 这类显式写 "30" 的模板条码行高偏高 7.5pt。
    const bare = await mk([
      {
        title: '码', field: 'a', width: 200, checked: true, tableTextType: 'barcode',
        barcodeType: 'code128', tableColumnHeight: '30' as never,
      },
    ]);
    // 本体 22.5pt + 上下各 5pt = 32.5pt
    expect(bare.pages[0]!.elements[0]!.html).toContain('height:32.50pt;padding:5.00pt 10.00pt');

    const withUnit = await mk([
      {
        title: '码', field: 'a', width: 200, checked: true, tableTextType: 'barcode',
        barcodeType: 'code128', tableColumnHeight: '30pt' as never,
      },
    ]);
    expect(withUnit.pages[0]!.elements[0]!.html).toContain('height:40.00pt;padding:5.00pt 10.00pt');
  });
});

describe('条码 / 二维码元素', () => {
  it('barcode 元素输出 SVG（矢量，可进 PDF）', async () => {
    const res = await layoutTemplate(
      panel([
        {
          options: { left: 20, top: 20, width: 160, height: 40, field: 'code', barcodeType: 'code128' },
          printElementType: { type: 'barcode' },
        },
      ]),
      { code: 'HP-2026-0001' },
    );
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('<svg');
    expect(html).toContain('viewBox');
  });

  it('text 元素通过 textType 画二维码（template1 的写法）', async () => {
    const res = await layoutTemplate(
      panel([
        {
          options: { left: 20, top: 20, width: 60, height: 60, field: 'url', textType: 'qrcode' },
          printElementType: { type: 'text' },
        },
      ]),
      { url: 'https://example.com/print' },
    );
    expect(res.pages[0]!.elements[0]!.html).toContain('<svg');
  });

  /**
   * 空码值 → 空白容器，不是红框警告。
   *
   * 旧引擎 `updateTargetText()` 对空值就是 `a.html("")`（条码控件走 bwip 抛错才报红）。
   * 印刷场景里数据缺失很常见，红框/提示文字会被真的印到纸上，所以这里选择留白。
   * 真正的编码错误（如 CODE39 遇到不支持的字符）仍然输出「此格式不支持该文本」。
   */
  it('空值输出空白容器，不把警告印到纸上', async () => {
    const res = await layoutTemplate(
      panel([
        {
          options: { left: 20, top: 20, width: 100, height: 40, field: 'code' },
          printElementType: { type: 'barcode' },
        },
      ]),
      { code: '' },
    );
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).not.toContain('<svg');
    expect(html).not.toContain('此格式不支持该文本');
  });

  it('编码失败时才给红色提示（CODE39 不支持的字符）', async () => {
    const res = await layoutTemplate(
      panel([
        {
          options: { left: 20, top: 20, width: 160, height: 40, field: 'code', barcodeType: 'code39' },
          printElementType: { type: 'barcode' },
        },
      ]),
      { code: '中文不支持的字符' },
    );
    expect(res.pages[0]!.elements[0]!.html).toContain('此格式不支持该文本');
  });
});

describe('表格汇总行（tfoot）', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ name: `N${i}`, num: (i + 1) * 10, empty: '' }));
  const mk = (columns: unknown[], extra: Record<string, unknown> = {}, footer = 780) =>
    layoutTemplate(
      panel([tableEl({ columns: [columns], ...extra })], footer),
      { rows },
    );

  it('count 数非空值、sum/avg/min/max 先数值化再算，默认两位小数', async () => {
    const res = await mk([
      { title: '名', field: 'name', width: 100, checked: true, tableSummary: 'count' },
      { title: '值', field: 'num', width: 100, checked: true, tableSummary: 'sum' },
      { title: '均值', field: 'num', width: 100, checked: true, tableSummary: 'avg' },
      { title: '最小', field: 'num', width: 100, checked: true, tableSummary: 'min' },
      { title: '最大', field: 'num', width: 100, checked: true, tableSummary: 'max' },
    ]);
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('<tfoot>');
    expect(html).toContain('计数:10');
    expect(html).toContain('合计:550.00'); // 10+20+...+100
    expect(html).toContain('平均值:55.00');
    expect(html).toContain('最小值:10.00');
    expect(html).toContain('最大值:100.00');
  });

  it('列 upperCase：作用于表尾聚合数值，标题不加转换（参照 0-7 档）', async () => {
    // num 单条 10.8，sum 格式化为 10.80 后转人民币大写
    const one = [{ name: 'N', num: 10.8, empty: '' }];
    const res = await layoutTemplate(
      panel([tableEl({
        columns: [[
          { title: '值', field: 'num', width: 200, checked: true, tableSummary: 'sum', upperCase: '5' },
        ]],
      })]),
      { rows: one },
    );
    const tfoot = /<tfoot>[\s\S]*?<\/tfoot>/.exec(res.pages[0]!.elements[0]!.html)?.[0] ?? '';
    expect(tfoot).toContain('合计:');
    expect(tfoot).toContain('人民币壹拾元捌角');
    expect(tfoot).not.toContain('10.80');
  });

  it('列 upperCase 非法档位（参照旧值 upperCaseRMB）不转换，数值原样', async () => {
    const res = await mk([
      { title: '值', field: 'num', width: 100, checked: true, tableSummary: 'sum', upperCase: 'upperCaseRMB' },
    ]);
    expect(res.pages[0]!.elements[0]!.html).toContain('合计:550.00');
  });

  it('底部聚合合并列数跨列时不超出表格列数，被覆盖的列不再单独输出单元格', async () => {
    const res = await mk([
      { title: '名', field: 'name', width: 100, checked: true },
      { title: '空', field: 'empty', width: 100, checked: true },
      { title: '值', field: 'num', width: 100, checked: true, tableSummary: 'sum', tableSummaryColspan: 2 },
      { title: '末', field: 'num', width: 100, checked: true, tableSummary: 'sum' },
    ]);
    const html = res.pages[0]!.elements[0]!.html;
    expect((html.match(/<col style=/g) ?? []).length).toBe(4);
    const tfoot = /<tfoot>[\s\S]*?<\/tfoot>/.exec(html)![0];
    const spans = [...tfoot.matchAll(/<td colspan="(\d+)"/g)].map((m) => Number(m[1]));
    expect(spans).toEqual([1, 1, 2]);
    expect(spans.reduce((a, b) => a + b, 0)).toBe(4);
  });

  it('末列底部聚合合并列数超出时按剩余列数封顶', async () => {
    const res = await mk([
      { title: '名', field: 'name', width: 100, checked: true },
      { title: '末', field: 'num', width: 100, checked: true, tableSummary: 'sum', tableSummaryColspan: 2 },
    ]);
    const tfoot = /<tfoot>[\s\S]*?<\/tfoot>/.exec(res.pages[0]!.elements[0]!.html)![0];
    expect([...tfoot.matchAll(/<td colspan="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([1, 1]);
  });

  it('两行合并表头下倒数第二列聚合跨 3 列时按剩余 2 列封顶（送货单金额列）', async () => {
    const cols = [
      [
        { title: '商品信息', field: '', width: 240, checked: true, rowspan: 1, colspan: 3 },
        { title: '数量', field: 'qty', width: 70, checked: true, rowspan: 2, colspan: 1 },
        { title: '单价', field: 'price', width: 80, checked: true, rowspan: 2, colspan: 1 },
        {
          title: '金额', field: 'amount', width: 95, checked: true, rowspan: 2, colspan: 1,
          tableSummary: 'sum', tableSummaryNumFormat: '2', tableSummaryAlign: 'right', tableSummaryColspan: 3,
        },
        { title: '备注', field: '', width: 70, checked: true, rowspan: 2, colspan: 1 },
      ],
      [
        { title: '商品名称', field: 'name', width: 277.5, checked: true, rowspan: 1, colspan: 1 },
        { title: '规格型号', field: 'spec', width: 161.875, checked: true, rowspan: 1, colspan: 1 },
        { title: '单位', field: 'unit', width: 115.625, checked: true, rowspan: 1, colspan: 1 },
      ],
    ];
    const r = await layoutTemplate(
      panel([tableEl({ columns: cols })]),
      { rows: [{ name: 'A', spec: 'S1', unit: '个', qty: 2, price: 10, amount: 20 }, { name: 'B', spec: 'S2', unit: '件', qty: 1, price: 30, amount: 30 }] },
    );
    const html = r.pages[0]!.elements[0]!.html;
    expect((html.match(/<col style=/g) ?? []).length).toBe(7);
    const tfoot = /<tfoot>[\s\S]*?<\/tfoot>/.exec(html)![0];
    const spans = [...tfoot.matchAll(/<td colspan="(\d+)"/g)].map((m) => Number(m[1]));
    expect(spans).toEqual([1, 1, 1, 1, 1, 2]);
    expect(spans.reduce((a, b) => a + b, 0)).toBe(7);
    expect(tfoot).toContain('合计:50.00');
  });

  it('tableSummaryTitle: false 隐藏标题', async () => {
    const res = await mk([
      { title: '值', field: 'num', width: 100, checked: true, tableSummary: 'sum', tableSummaryTitle: false },
    ]);
    const tfoot = /<tfoot>[\s\S]*?<\/tfoot>/.exec(res.pages[0]!.elements[0]!.html)?.[0] ?? '';
    expect(tfoot).toContain('550.00');
    expect(tfoot).not.toContain('合计');
  });

  it('tableSummaryFormatter 整格接管', async () => {
    const res = await mk([
      {
        title: '值',
        field: 'num',
        width: 100,
        checked: true,
        tableSummary: 'sum',
        tableSummaryFormatter: 'function(col, values){ return "共" + values.length + "条" }',
      },
    ]);
    expect(res.pages[0]!.elements[0]!.html).toContain('共10条');
  });

  it('scope=page：每页各出一行小计，各页之和等于总量', async () => {
    const big = Array.from({ length: 120 }, (_, i) => ({ name: `N${i}`, num: 1 }));
    const res = await layoutTemplate(
      panel([
        tableEl({
          columns: [[
            { title: '名', field: 'name', width: 200, checked: true },
            { title: '值', field: 'num', width: 200, checked: true, tableSummary: 'sum' },
          ]],
        }),
      ], 200),
      { rows: big },
    );
    expect(res.pages.length).toBeGreaterThan(1);
    const sums = res.pages.map((p) => Number(/合计:([\d.]+)/.exec(p.elements[0]!.html)?.[1] ?? 0));
    expect(sums.reduce((a, b) => a + b, 0)).toBe(120);
    // 每页都带 tfoot
    for (const p of res.pages) expect(p.elements[0]!.html).toContain('<tfoot>');
  });

  it('scope=all：只有末页一行总计', async () => {
    const big = Array.from({ length: 120 }, (_, i) => ({ name: `N${i}`, num: 1 }));
    const res = await layoutTemplate(
      panel([
        tableEl({
          columns: [[
            { title: '名', field: 'name', width: 200, checked: true },
            { title: '值', field: 'num', width: 200, checked: true, tableSummary: 'sum' },
          ]],
          tableSummaryScope: 'all',
        }),
      ], 200),
      { rows: big },
    );
    const withFooter = res.pages.filter((p) => p.elements[0]!.html.includes('<tfoot>'));
    expect(withFooter).toHaveLength(1);
    expect(withFooter[0]).toBe(res.pages[res.pages.length - 1]);
    expect(/合计:120\.00/.test(withFooter[0]!.elements[0]!.html)).toBe(true);
  });
});

describe('表格细分边框与表头样式（旧引擎的 10 个属性）', () => {
  const rows = Array.from({ length: 3 }, (_, i) => ({ a: `A${i}` }));
  const mk = (extra: Record<string, unknown> = {}) =>
    layoutTemplate(
      panel([
        tableEl({
          columns: [[{ title: '列', field: 'a', width: 200, checked: true, tableSummary: 'count' }]],
          ...extra,
        }),
      ]),
      { rows },
    );
  const html = async (extra: Record<string, unknown> = {}) => (await mk(extra)).pages[0]!.elements[0]!.html;
  /** 只取 tbody，避免匹配到 thead/tfoot 的 tr */
  const tbodyOf = (h: string) => /<tbody>([\s\S]*?)<\/tbody>/.exec(h)?.[1] ?? '';

  it('默认：竖线在 td、横线在 tr（collapse 后是完整网格）', async () => {
    const h = await html();
    const th = /<th[^>]*style="([^"]*)"/.exec(h)![1]!;
    const td = /<td[^>]*style="([^"]*)"/.exec(h)![1]!;
    expect(th).toContain('border-left');
    expect(th).toContain('border-right');
    expect(td).toContain('border-left');
    expect(td).toContain('border-right');
    // 横线在行上
    expect(h).toMatch(/<tr style="[^"]*border:/);
  });

  it('tableBodyCellBorder: noBorder 去掉竖线，横线仍在', async () => {
    const h = await html({ tableBodyCellBorder: 'noBorder' });
    const td = /<td[^>]*style="([^"]*)"/.exec(h)![1]!;
    expect(td).not.toContain('border-left');
    expect(h).toMatch(/<tr style="[^"]*border:/);
  });

  it('tableBodyRowBorder: noBorder 去掉横线，竖线仍在', async () => {
    const h = await html({ tableBodyRowBorder: 'noBorder' });
    const body = tbodyOf(h);
    expect(/<td[^>]*style="([^"]*)"/.exec(body)![1]!).toContain('border-left');
    expect(body).not.toMatch(/<tr style="[^"]*border:/);
  });

  it('tableBodyRowBorder: bottomBorder 只留下边框', async () => {
    const h = await html({ tableBodyRowBorder: 'bottomBorder' });
    const tr = /<tr style="([^"]*)"/.exec(tbodyOf(h))![1]!;
    expect(tr).toContain('border-bottom');
    expect(tr).not.toContain('border-top');
  });

  it('tableHeaderBorder: topBorder 只给表头上边框', async () => {
    const h = await html({ tableHeaderBorder: 'topBorder' });
    const thead = h.slice(h.indexOf('<thead>'), h.indexOf('</thead>'));
    const tr = /<tr style="([^"]*)"/.exec(thead)![1]!;
    expect(tr).toContain('border-top');
    expect(tr).not.toContain('border-bottom');
  });

  it('表头背景 / 字号 / 字重', async () => {
    const h = await html({ tableHeaderBackground: '#eef', tableHeaderFontSize: 6, tableHeaderFontWeight: 'lighter' });
    const th = /<th[^>]*style="([^"]*)"/.exec(h)![1]!;
    expect(th).toContain('background:#eef');
    expect(th).toContain('font-size:6pt');
    expect(th).toContain('font-weight:lighter');
  });

  it('表尾边框独立控制', async () => {
    const h = await html({ tableFooterBorder: 'noBorder', tableFooterCellBorder: 'noBorder' });
    const tfoot = h.slice(h.indexOf('<tfoot>'), h.indexOf('</tfoot>'));
    expect(tfoot).not.toMatch(/<tr style="[^"]*border:/);
    expect(tfoot).not.toContain('border-left');
  });

  /**
   * 表头背景的默认值取旧引擎**纸上实际渲染的颜色** `#e8e8e8`。
   *
   * `tableHeaderBackground` 这个 option 在旧引擎里没有默认值（config 只有声明），
   * 不设时生效的是 print-lock.css 的 `thead { background: #e8e8e8 }`。
   * 我们早期写 `#f5f5f5` 是凭手感编的，整条表头比旧引擎浅一档。
   *
   * 字重按真实预览量测：参照表格只有 tableTarget 类，`.hiprint-printElement-table
   * thead { font-weight:700 }` 不命中，实际是 tableTarget td 的 normal(400)。
   */
  it('不设置时保持旧版默认（表头 #e8e8e8 + 400 普通字重）', async () => {
    const h = await html();
    const th = /<th[^>]*style="([^"]*)"/.exec(h)![1]!;
    expect(th).toContain('background:#e8e8e8');
    expect(th).toContain('font-weight:400');
    // 表尾按同样规则（参照 tableTarget td 同样是 400）
    expect(h).toContain('font-weight:400');
  });
});

describe('自动补全与每页最大行数', () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({ a: `A${i}` }));
  const mk = (extra: Record<string, unknown> = {}, footer = 400) =>
    layoutTemplate(
      panel(
        [
          tableEl({
            columns: [[{ title: '列', field: 'a', width: 200, checked: true }]],
            ...extra,
          }),
        ],
        footer,
      ),
      { rows },
    );
  const tbodyRows = (html: string) => {
    const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(html)?.[1] ?? '';
    return (body.match(/<tr[ >]/g) ?? []).length;
  };

  it('autoCompletion 补空行撑满可用高度', async () => {
    const plain = await mk();
    const filled = await mk({ autoCompletion: true });
    const a = tbodyRows(plain.pages[0]!.elements[0]!.html);
    const b = tbodyRows(filled.pages[0]!.elements[0]!.html);
    expect(a).toBe(5);
    expect(b).toBeGreaterThan(a);
    // 补完之后不应超出可用高度
    const el = filled.pages[0]!.elements[0]!;
    expect(el.h as number).toBeLessThanOrEqual(400 - 20 + 0.01);
  });

  it('maxRows 限制每页行数，超出则换页', async () => {
    const res = await mk({ maxRows: 2 });
    expect(res.pages.length).toBeGreaterThan(1);
    for (const p of res.pages) {
      expect(tbodyRows(p.elements[0]!.html)).toBeLessThanOrEqual(2);
    }
    // 5 行数据一行不丢
    const total = res.pages.reduce((n, p) => n + tbodyRows(p.elements[0]!.html), 0);
    expect(total).toBe(5);
  });

  it('maxRows 同时限制补行数（不会补到超过上限）', async () => {
    const res = await mk({ autoCompletion: true, maxRows: 6 });
    expect(tbodyRows(res.pages[0]!.elements[0]!.html)).toBeLessThanOrEqual(6);
  });

  it('未设置 autoCompletion 时不补行（默认行为不变）', async () => {
    const res = await mk();
    expect(tbodyRows(res.pages[0]!.elements[0]!.html)).toBe(5);
  });

  it('无数据（空数组 / 不填 field）打印态不渲染表体空行', async () => {
    const cols = [[{ title: '列', field: 'a', width: 200, checked: true }]];
    for (const [field, data] of [['rows', { rows: [] }], [undefined, {}], ['', {}]] as const) {
      const res = await layoutTemplate(
        panel([tableEl({ columns: cols, field })]),
        data,
      );
      expect(tbodyRows(res.pages[0]!.elements[0]!.html), `field=${field}`).toBe(0);
    }
  });
});

describe('一行多组（gridColumns）', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ a: `A${i}` }));
  const mk = (extra: Record<string, unknown> = {}, n = rows.length) =>
    layoutTemplate(
      panel(
        [
          tableEl({
            columns: [[{ title: '列', field: 'a', width: 120, checked: true }]],
            ...extra,
          }),
        ],
        780,
      ),
      { rows: rows.slice(0, n) },
    );
  /** 取出每个小表里的数据单元格文本 */
  const cellsOf = (html: string) =>
    [...html.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, '').trim());

  it('gridColumns: 3 输出 3 个并排小表，每个 33.33% 宽', async () => {
    const res = await mk({ gridColumns: 3 });
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('display:flex');
    expect((html.match(/width:33\.333/g) ?? []).length).toBe(3);
    // 三个表头
    expect((html.match(/<thead>/g) ?? []).length).toBe(3);
  });

  /**
   * 一行多组按参照的「浏览器自然折行」模型渲染：文本原样输出、td 带 break-all，
   * 由浏览器按实际列宽折行并撑高行高（参照 print-lock.css 的 td 规则）。
   * 不能预插 <br>——测量层按 pt 预算会少折行，导致窄列下内容挤在一起、
   * 行高比参照小很多（grid2 里 28px vs 参照 40px）。
   */
  it('一行多组：文本单元格不预插 <br>，带 word-break:break-all', async () => {
    const multi = await layoutTemplate(
      panel([
        tableEl({
          columns: [[{ title: '列', field: 'a', width: 40, checked: true }]],
          gridColumns: 2,
        }),
      ]),
      { rows: [{ a: '内径25 外径52' }] },
    );
    const html = multi.pages[0]!.elements[0]!.html;
    expect(html).toContain('word-break:break-all');
    expect(html).toContain('内径25 外径52');
    expect(html).not.toContain('内径25 外<br/>径52');

    // 非一行多组保持原有预折行，不受影响
    const single = await layoutTemplate(
      panel([tableEl({ columns: [[{ title: '列', field: 'a', width: 40, checked: true }]] })]),
      { rows: [{ a: '内径25 外径52' }] },
    );
    const singleHtml = single.pages[0]!.elements[0]!.html;
    expect(singleHtml).not.toContain('word-break:break-all');
  });

  /**
   * 填充方向（旧引擎 `gridColumnsDirection`）：
   *   默认（`''`，顺序填充）→ 先填满第一列，再填第二列
   *   `'horizontal'`       → 第 k 行进第 k % n 组，从左上往右读
   *
   * 实测证据：grid-demo 样本 12 行、3 组、未声明高度，旧引擎把 12 行全塞进第 1 组，
   * 第 2/3 组只有表头 —— 这就是「顺序填充」。
   */
  it('默认顺序填充：先填满第一列再换列', async () => {
    const res = await mk({ gridColumns: 3 });
    const cells = cellsOf(res.pages[0]!.elements[0]!.html);
    expect(cells).toHaveLength(12);
    // 12 行 / 3 列 = 每列 4 行，连续分配
    expect(cells.slice(0, 4)).toEqual(['A0', 'A1', 'A2', 'A3']);
    expect(cells.slice(4, 8)).toEqual(['A4', 'A5', 'A6', 'A7']);
    expect(cells.slice(8)).toEqual(['A8', 'A9', 'A10', 'A11']);
  });

  it('horizontal：按行轮询分配，从左上往右读', async () => {
    const res = await mk({ gridColumns: 3, gridColumnsDirection: 'horizontal' });
    const cells = cellsOf(res.pages[0]!.elements[0]!.html);
    expect(cells).toHaveLength(12);
    expect(cells.slice(0, 4)).toEqual(['A0', 'A3', 'A6', 'A9']);
    expect(cells.slice(4, 8)).toEqual(['A1', 'A4', 'A7', 'A10']);
    expect(cells.slice(8)).toEqual(['A2', 'A5', 'A8', 'A11']);
  });

  it('gridColumnsGutter：每组左右留白，外层负 margin 抵消', async () => {
    const res = await mk({ gridColumns: 3, gridColumnsGutter: 3 });
    const html = res.pages[0]!.elements[0]!.html;
    // 组间 2×gutter，最外侧对齐元素边界
    expect(html).toContain('padding-left:3pt');
    expect(html).toContain('padding-right:3pt');
    expect(html).toContain('margin-left:-3pt');
    expect(html).toContain('margin-right:-3pt');
  });

  it('不设 gutter 时不写 padding / 负 margin（不污染默认输出）', async () => {
    const res = await mk({ gridColumns: 3 });
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).not.toContain('padding-left:0pt');
    expect(html).not.toContain('margin-left:-0pt');
  });

  it('与合并单元格冲突时改成单组并告警', async () => {
    const res = await mk({
      gridColumns: 3,
      rowsColumnsMerge: 'function(row, col, colIndex, rowIndex){ return colIndex === 0 && rowIndex === 0 ? [2, 1] : [1, 1] }',
    });
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).not.toContain('display:flex');
    expect(res.warnings.some((w) => /一行多组/.test(w) && /合并单元格/.test(w) && /普通单组表格/.test(w))).toBe(true);
    expect(res.warnings[0]).not.toMatch(/gridColumns/);
  });

  it('未设置时是单组（默认行为不变）', async () => {
    const res = await mk();
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).not.toContain('display:flex');
    expect((html.match(/<thead>/g) ?? []).length).toBe(1);
  });
});

describe('一行多组的分页容量', () => {
  /**
   * 两种方向的每页容量不同：
   *   顺序填充 → 每列各自能撑到 cap，一页最多 n×cap
   *   横排     → n 列共享一份 cap（各列约 cap/n）
   * 早期版本按横排规则分页，所以「顺序填充」下数据永远只进第一列。
   */
  // 单列一页约 40 行（可用高 ~740pt / 每行 ~18.5pt）：
  // 顺序填充 3 列 → 一页 120 行；横排 3 列 → 一页 40 行
  const rows = Array.from({ length: 200 }, (_, i) => ({ a: `R${i}` }));
  const mk = async (extra: Record<string, unknown>) =>
    layoutTemplate(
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
                  width: 500,
                  field: 'rows',
                  fontSize: 12,
                  columns: [[{ title: '列', field: 'a', width: 120, checked: true }]],
                  ...extra,
                },
                printElementType: { type: 'table' },
              },
            ],
          },
        ],
      } as Template,
      { rows },
    );

  /**
   * 两种方向的**容量相同**：每列各自能撑到 cap，一页最多 n×cap。
   * 差别只在「哪些行进哪一列」，不在能装多少行。
   * （旧实现用「总高 ≤ cap」做容量检查，那等于把 n 列当成一列，横排会白白多出 n 倍页数。）
   */
  it('两种方向页数相同（每列各撑一页高度，一页 n×cap）', async () => {
    const seq = await mk({ gridColumns: 3 });
    const hor = await mk({ gridColumns: 3, gridColumnsDirection: 'horizontal' });
    expect(seq.pages.length).toBe(hor.pages.length);
    // 200 行、每列约 40 行、3 列 → 一页 120 行 → 2 页
    expect(seq.pages.length).toBe(2);
  });

  it('第一列的内容顺序不同：顺序填充连续，横排隔 n 取一', async () => {
    const firstCol = async (extra: Record<string, unknown>) => {
      const res = await mk(extra);
      const html = res.pages[0]!.elements[0]!.html;
      // 第一个小表 = 第一列，取它的数据单元格
      const firstTable = html.split('<table')[1] ?? '';
      return [...firstTable.matchAll(/>R(\d+)</g)].map((m) => Number(m[1]));
    };
    const seq = await firstCol({ gridColumns: 3 });
    const hor = await firstCol({ gridColumns: 3, gridColumnsDirection: 'horizontal' });
    expect(seq.slice(0, 4)).toEqual([0, 1, 2, 3]);
    expect(hor.slice(0, 4)).toEqual([0, 3, 6, 9]);
  });

  it('两种方向都不丢行', async () => {
    for (const extra of [{ gridColumns: 3 }, { gridColumns: 3, gridColumnsDirection: 'horizontal' }]) {
      const res = await mk(extra);
      const all = res.pages.flatMap((p) => [...p.elements[0]!.html.matchAll(/>R(\d+)</g)].map((m) => Number(m[1])));
      expect(new Set(all).size).toBe(200);
    }
  });
});

describe('跨页续接的合并单元格（rowsColumnsMergeClean）', () => {
  /**
   * 合并块跨页时，下一页首行要补一个「续接单元格」把 rowspan 接上。
   * 旧引擎 `fixMergeSpan` 默认**保留原文字**，只有 `rowsColumnsMergeClean` 为真才清空。
   * 默认保留是有道理的：跨页后合并格变空白，使用者会以为是漏行。
   */
  const mk = async (extra: Record<string, unknown>) =>
    layoutTemplate(
      {
        panels: [
          {
            index: 0,
            width: 210,
            height: 297,
            paperHeader: 0,
            paperFooter: 120, // 故意很小，逼出跨页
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
                      { title: '组', field: 'g', width: 200, checked: true },
                      { title: '值', field: 'v', width: 200, checked: true },
                    ],
                  ],
                  // 第 0 列整列合并成一个格子，必然跨页
                  rowsColumnsMerge: 'function(row, col, colIndex, rowIndex){ return colIndex === 0 && rowIndex === 0 ? [12, 1] : (colIndex === 0 ? [0, 0] : [1, 1]) }',
                  ...extra,
                },
                printElementType: { type: 'table' },
              },
            ],
          },
        ],
      } as Template,
      { rows: Array.from({ length: 12 }, (_, i) => ({ g: '合并组', v: `V${i}` })) },
    );

  it('默认在续页重复合并格的文字', async () => {
    const res = await mk({});
    expect(res.pages.length).toBeGreaterThan(1);
    const page2 = res.pages[1]!.elements[0]!.html;
    expect(page2).toContain('合并组');
  });

  it('rowsColumnsMergeClean 打开时续页的合并格留空', async () => {
    const res = await mk({ rowsColumnsMergeClean: true });
    expect(res.pages.length).toBeGreaterThan(1);
    const page2 = res.pages[1]!.elements[0]!.html;
    expect(page2).not.toContain('合并组');
    // 但格子本身还在（rowspan 续接不能丢）
    expect(page2).toContain('<td');
  });

  it('字符串 "true" 也认（旧引擎的 select 只产出字符串）', async () => {
    const res = await mk({ rowsColumnsMergeClean: 'true' });
    expect(res.pages[1]!.elements[0]!.html).not.toContain('合并组');
  });
});

describe('列级对齐与内边距（halign / vAlign / paddingLeft / paddingRight）', () => {
  const htmlOf = async (columns: unknown[]) =>
    (await layoutTemplate(panel([tableEl({ columns: [columns], cellPadding: 2 })]), { rows: [{ a: 'A0' }] }))
      .pages[0]!.elements[0]!.html;
  const styleOf = (html: string, tag: 'th' | 'td') =>
    new RegExp(`<${tag}[^>]*style="([^"]*)"`).exec(html)?.[1] ?? '';

  it('halign 优先于 align，且只作用于表头', async () => {
    const html = await htmlOf([
      { title: '名', field: 'a', width: 200, checked: true, align: 'left', halign: 'right' },
    ]);
    expect(styleOf(html, 'th')).toContain('text-align:right');
    expect(styleOf(html, 'td')).toContain('text-align:left');
  });

  it('vAlign 同时作用于表头与正文', async () => {
    const html = await htmlOf([{ title: '名', field: 'a', width: 200, checked: true, vAlign: 'top' }]);
    expect(styleOf(html, 'th')).toContain('vertical-align:top');
    expect(styleOf(html, 'td')).toContain('vertical-align:top');
  });

  it('paddingLeft / paddingRight 覆盖全局 cellPadding，表头正文都生效', async () => {
    const html = await htmlOf([
      { title: '名', field: 'a', width: 200, checked: true, paddingLeft: 9, paddingRight: 5 },
    ]);
    // 简写顺序 top / right / bottom / left
    expect(styleOf(html, 'th')).toContain('padding:2pt 5pt 2pt 9pt');
    expect(styleOf(html, 'td')).toContain('padding:2pt 5pt 2pt 9pt');
  });

  it('未设置时与参照一致：表头左对齐、正文左对齐、垂直居中', async () => {
    const html = await htmlOf([{ title: '名', field: 'a', width: 200, checked: true }]);
    expect(styleOf(html, 'th')).toContain('text-align:left');
    expect(styleOf(html, 'th')).toContain('vertical-align:middle');
    expect(styleOf(html, 'td')).toContain('text-align:left');
    expect(styleOf(html, 'td')).toContain('vertical-align:middle');
  });

  it('表格级 textAlign 同时作用于表头与正文，列级 halign 仍优先于表头', async () => {
    const html = (
      await layoutTemplate(
        panel([
          tableEl({
            textAlign: 'right',
            columns: [
              [
                { title: '名', field: 'a', width: 100, checked: true },
                { title: '号', field: 'b', width: 100, checked: true, halign: 'center' },
              ],
            ],
          }),
        ]),
        { rows: [{ a: 'A0', b: 'B0' }] },
      )
    ).pages[0]!.elements[0]!.html;
    const ths = [...html.matchAll(/<th[^>]*style="([^"]*)"/g)].map((m) => m[1]!);
    expect(ths[0]).toContain('text-align:right');
    expect(ths[1]).toContain('text-align:center');
    expect(styleOf(html, 'td')).toContain('text-align:right');
  });
});

describe('gridColumnsFooterFormatter（多组脚函数）', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ a: `R${i}` }));
  const mk = (extra: Record<string, unknown> = {}) =>
    layoutTemplate(
      panel(
        [
          tableEl({
            columns: [[{ title: '列', field: 'a', width: 120, checked: true }]],
            gridColumns: 2,
            // 第 4 个参数是本页数据（旧引擎的 pageData）
            gridColumnsFooterFormatter:
              'function(o, allRows, data, pageRows){ return "<div>P" + pageRows.length + "/" + allRows.length + "</div>" }',
            ...extra,
          }),
        ],
        150,
      ),
      { rows },
    );

  it('每页输出一次页脚，第四参数是本页数据', async () => {
    const res = await mk();
    expect(res.pages.length).toBeGreaterThan(1);
    const all = res.pages.map((p) => p.elements[0]!.html).join('');
    expect(all).toContain('hiprint-gridColumnsFooter');
    expect(all).toContain('clear:both');
    // 各页本页行数之和 = 总行数
    const counts = [...all.matchAll(/P(\d+)\/20/g)].map((m) => Number(m[1]));
    expect(counts.length).toBe(res.pages.length);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(20);
  });

  it('单组也会输出（旧引擎 createGridColumnsStructure 无条件挂容器）', async () => {
    const res = await mk({ gridColumns: 1 });
    expect(res.pages[0]!.elements[0]!.html).toContain('hiprint-gridColumnsFooter');
  });
});

describe('表格 lHeight（末页最低高度）', () => {
  const columns = [[{ title: '列', field: 'a', width: 200, checked: true }]];
  const mk = (extra: Record<string, unknown> = {}, footer = 780, n = 1) =>
    layoutTemplate(
      panel([tableEl({ columns, ...extra })], footer),
      { rows: Array.from({ length: n }, (_, i) => ({ a: `A${i}` })) },
    );

  it('单行表格也撑到 lHeight', async () => {
    const base = await mk();
    const withMin = await mk({ lHeight: 120 });
    expect((base.pages[0]!.elements[0]!.h as number)).toBeLessThan(120);
    expect(withMin.pages[0]!.elements[0]!.h).toBeGreaterThanOrEqual(120);
  });

  it('多页时只作用于最后一页', async () => {
    const first = await mk({}, 120, 40);
    const withMin = await mk({ lHeight: 300 }, 120, 40);
    expect(withMin.pages.length).toBeGreaterThan(1);
    expect(withMin.pages[0]!.elements[0]!.h).toBeCloseTo(first.pages[0]!.elements[0]!.h as number, 3);
    expect(withMin.pages[withMin.pages.length - 1]!.elements[0]!.h).toBeGreaterThanOrEqual(300);
  });
});

// ============================================================================
// 多表格场景：同页多表、分页交错、独立配置、共享引用隔离
// ============================================================================

describe('多表格场景', () => {
  const cols = (field: string) => [
    [
      { title: `${field}-a`, field: 'a', width: 150, checked: true },
      { title: `${field}-b`, field: 'b', width: 150, checked: true },
    ],
  ];

  it('同页两张表各自取各自的 field，互不串数据', async () => {
    const tpl = panel([
      tableEl({ field: 'rowsA', columns: cols('A'), top: 20, height: 120 }),
      tableEl({ field: 'rowsB', columns: cols('B'), top: 150, height: 120 }),
    ]);
    const data = {
      rowsA: [{ a: 'A1', b: 'A2' }],
      rowsB: [{ a: 'B1', b: 'B2' }],
    };
    const res = await layoutTemplate(tpl, data);
    // 布局会自动附加自动页码（paperNumber:*），这里只看表格
    const htmls = res.pages[0]!.elements.filter((e) => e.type === 'table').map((e) => e.html);
    expect(htmls).toHaveLength(2);
    expect(htmls[0]).toContain('A1');
    expect(htmls[0]).not.toContain('B1');
    expect(htmls[1]).toContain('B1');
    expect(htmls[1]).not.toContain('A1');
  });

  it('同页两张表各自有表头，列名互不污染', async () => {
    const tpl = panel([
      tableEl({ field: 'rowsA', columns: cols('A'), top: 20, height: 120 }),
      tableEl({ field: 'rowsB', columns: cols('B'), top: 150, height: 120 }),
    ]);
    const res = await layoutTemplate(tpl, { rowsA: [{ a: 1, b: 2 }], rowsB: [{ a: 3, b: 4 }] });
    const [h1, h2] = res.pages[0]!.elements.filter((e) => e.type === 'table').map((e) => e.html);
    expect(h1).toContain('A-a');
    expect(h1).not.toContain('B-a');
    expect(h2).toContain('B-a');
    expect(h2).not.toContain('A-a');
  });

  it('两张表各自独立分页：第一张撑出多页，第二张跟着往后排', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ a: `R${i}`, b: i }));
    const tpl = panel([
      tableEl({ field: 'rowsA', columns: cols('A'), top: 20, height: 200 }),
      tableEl({ field: 'rowsB', columns: cols('B'), top: 230, height: 200 }),
    ]);
    const res = await layoutTemplate(tpl, { rowsA: rows, rowsB: rows });
    // 两张表都会分页；每页至少有一张表的元素
    expect(res.pages.length).toBeGreaterThan(1);
    for (const p of res.pages) {
      expect(p.elements.length).toBeGreaterThan(0);
    }
    // 第一张表的行号应出现在第 1 页，第二张表至少在后续页也有
    const all = res.pages.flatMap((p) => p.elements.filter((e) => e.type === 'table').map((e) => e.html)).join('');
    expect(all).toContain('R39');
  });

  it('一张表 gridColumns=2、另一张默认：互不影响', async () => {
    const rows = Array.from({ length: 4 }, (_, i) => ({ a: `R${i}`, b: i }));
    const tpl = panel([
      tableEl({ field: 'rowsA', columns: cols('A'), top: 20, height: 160, gridColumns: 2 }),
      tableEl({ field: 'rowsB', columns: cols('B'), top: 190, height: 160 }),
    ]);
    const res = await layoutTemplate(tpl, { rowsA: rows, rowsB: rows });
    const [h1, h2] = res.pages[0]!.elements.filter((e) => e.type === 'table').map((e) => e.html);
    // 多组会拆成多个独立小表
    expect(h1!.match(/<table/g)?.length).toBe(2);
    expect(h2!.match(/<table/g)?.length).toBe(1);
  });

  it('一张表带汇总、另一张不带：tfoot 只出现在有汇总的那张', async () => {
    const rows = [{ a: 1, b: 2 }, { a: 3, b: 4 }];
    const withSummary = [
      [
        { title: 'A', field: 'a', width: 150, checked: true, tableSummary: 'sum' },
        { title: 'B', field: 'b', width: 150, checked: true },
      ],
    ];
    const tpl = panel([
      tableEl({ field: 'rowsA', columns: withSummary, top: 20, height: 120 }),
      tableEl({ field: 'rowsB', columns: cols('B'), top: 150, height: 120 }),
    ]);
    const res = await layoutTemplate(tpl, { rowsA: rows, rowsB: rows });
    const [h1, h2] = res.pages[0]!.elements.filter((e) => e.type === 'table').map((e) => e.html);
    expect(h1).toContain('tfoot');
    expect(h2).not.toContain('tfoot');
  });

  it('两张表的列级代码（renderFormatter）各自隔离执行', async () => {
    const c1 = [[{ title: 'X', field: 'a', width: 150, checked: true, renderFormatter: 'function(v){return "T1:"+v}' }]];
    const c2 = [[{ title: 'X', field: 'a', width: 150, checked: true, renderFormatter: 'function(v){return "T2:"+v}' }]];
    const tpl = panel([
      tableEl({ field: 'rowsA', columns: c1, top: 20, height: 100 }),
      tableEl({ field: 'rowsB', columns: c2, top: 130, height: 100 }),
    ]);
    const res = await layoutTemplate(tpl, { rowsA: [{ a: 'x' }], rowsB: [{ a: 'y' }] });
    const [h1, h2] = res.pages[0]!.elements.filter((e) => e.type === 'table').map((e) => e.html);
    expect(h1).toContain('T1:x');
    expect(h1).not.toContain('T2:');
    expect(h2).toContain('T2:y');
    expect(h2).not.toContain('T1:');
  });

  it('两张表共享同一 columns 数组引用时，渲染也正确（不互相覆盖）', async () => {
    const shared = [[{ title: 'S', field: 'a', width: 150, checked: true }]];
    const tpl = panel([
      tableEl({ field: 'rowsA', columns: shared, top: 20, height: 100 }),
      tableEl({ field: 'rowsB', columns: shared, top: 130, height: 100 }),
    ]);
    const res = await layoutTemplate(tpl, { rowsA: [{ a: 'p' }], rowsB: [{ a: 'q' }] });
    const [h1, h2] = res.pages[0]!.elements.filter((e) => e.type === 'table').map((e) => e.html);
    expect(h1).toContain('p');
    expect(h2).toContain('q');
    expect(h1).toContain('S');
    expect(h2).toContain('S');
  });
});

describe('表格数据源只接受数组', () => {
  const COLS = [[{ title: '名称', field: 'name', width: 300, checked: true }]];
  const bodyCellCount = (html: string) => (html.match(/<td\b/g) ?? []).length;

  async function render(fieldValue: unknown): Promise<string> {
    const tpl = panel([tableEl({ field: 'rows', columns: COLS })]);
    const res = await layoutTemplate(tpl, { rows: fieldValue });
    return res.pages[0]!.elements[0]!.html;
  }

  it('数组数据源正常渲染表体行', async () => {
    const html = await render([{ name: 'A' }, { name: 'B' }]);
    expect(bodyCellCount(html)).toBe(2);
    expect(html).toContain('A');
    expect(html).toContain('B');
  });

  it('空数组不渲染表体空行（表头仍渲染）', async () => {
    const html = await render([]);
    expect(bodyCellCount(html)).toBe(0);
    expect(html).toContain('名称');
  });

  it.each([
    ['字符串', '张三'],
    ['数字', 123],
    ['对象', { name: 'A' }],
    ['布尔', true],
    ['null', null],
    ['undefined', undefined],
  ])('%s 数据源不渲染表体（按空数组处理）', async (_label, value) => {
    const html = await render(value);
    expect(bodyCellCount(html)).toBe(0);
    expect(html).toContain('名称'); // 表头仍渲染
  });

  it('带 length 的字符串不会被误当成多行', async () => {
    const html = await render('ab');
    expect(bodyCellCount(html)).toBe(0);
  });
});
