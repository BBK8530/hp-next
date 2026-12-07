import { describe, expect, it } from 'vitest';
import { collectCodeSources, layoutTemplate, type LegacyTemplate } from '@hp/core';
import '@hp/elements';

const panel = (els: LegacyTemplate['panels'][0]['printElements'], footer = 780) =>
  ({ panels: [{ index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: footer, printElements: els }] }) as LegacyTemplate;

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

  it('renderFormatter 抛错时降级为纯文本，不中断整张表', async () => {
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

  it('合并块比整页还高时降级按行切：rowspan 截断到页边界，但一行都不丢', async () => {
    // 页高 60pt、元素 top=20、表头 20pt → 首页只剩 20pt，续页 40pt；
    // 3 行 × 15.6pt = 46.8pt 的合并块任何一页都装不下，必须降级。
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

describe('超高行的处理策略', () => {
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

  /** 造一段带唯一标记的长文本，便于验证「一个字都没少」 */
  const longText = (n: number) => Array.from({ length: n }, (_, i) => `块${String(i).padStart(3, '0')}`).join('');

  it('默认 split：超高行按行拆到多页，内容不丢、不告警', async () => {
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
    // 400 个标记必须全部出现且各出现一次
    const all = res.pages.map((p) => p.elements[0]!.html).join('');
    for (let i = 0; i < 400; i++) {
      const tag = `块${String(i).padStart(3, '0')}`;
      expect(all.split(tag).length - 1).toBe(1);
    }
    expect(res.warnings).toHaveLength(0);
  });

  it('rowOverflow: warn：整行保留、独占一页并告警', async () => {
    const res = await layoutTemplate(mkRows(200, { rowOverflow: 'warn' }), {
      rows: [{ v: '短' }, { v: longText(400) }, { v: '短2' }],
    });
    expect(res.pages.length).toBe(3);
    expect(res.warnings.some((w) => /超过整页可用高度/.test(w))).toBe(true);
  });

  it('行高于剩余空间但装得下一页：换页，不拆行', async () => {
    const rows = [{ v: '短' }, { v: '中等'.repeat(385) }, { v: '短2' }];
    const res = await layoutTemplate(mkRows(200), { rows });
    expect(res.pages.length).toBeGreaterThan(1);

    // 三行数据一行不拆、一行不丢：每页的行数之和 = 3，且每行内容都是完整的
    const perPage = res.pages.map((p) => (p.elements[0]!.html.match(/<tr[ >]/g) ?? []).length - 1);
    expect(perPage.reduce((a, b) => a + b, 0)).toBe(3);
    const all = res.pages.map((p) => p.elements[0]!.html).join('');
    expect(all).toContain('短');
    expect(all).toContain('中等');
    expect(res.warnings).toHaveLength(0);
  });

  it('含 renderFormatter 的超高行无法拆，自动退化为告警', async () => {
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
    expect(res.warnings.some((w) => /renderFormatter/.test(w))).toBe(true);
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

  it('rowStyler 按行生效', async () => {
    const res = await mk(
      [{ title: '名', field: 'a', width: 200, checked: true }],
      { rowStyler: 'function(row, i){ return i === 1 ? { background: "#fafafa" } : {} }' },
    );
    expect(res.pages[0]!.elements[0]!.html).toContain('background:#fafafa');
  });

  it('barcode 列输出矢量 SVG，且不再降级为文本', async () => {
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
   * 真正的编码错误（如 CODE39 遇到不支持的字符）仍然输出「码生成失败」。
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
    expect(html).not.toContain('码生成失败');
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
    expect(res.pages[0]!.elements[0]!.html).toContain('码生成失败');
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

  it('不设置时保持旧版默认（表头 #f5f5f5 + 700）', async () => {
    const h = await html();
    const th = /<th[^>]*style="([^"]*)"/.exec(h)![1]!;
    expect(th).toContain('background:#f5f5f5');
    expect(th).toContain('font-weight:700');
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

  it('数据按「行×组数+组号」分配，读起来是左上到右', async () => {
    const res = await mk({ gridColumns: 3 });
    const cells = cellsOf(res.pages[0]!.elements[0]!.html);
    // 12 条按 3 组轮询：组0=A0,A3,A6,A9 组1=A1,A4,A7,A10 组2=A2,A5,A8,A11
    expect(cells).toHaveLength(12);
    const group0 = cells.slice(0, 4);
    expect(group0).toEqual(['A0', 'A3', 'A6', 'A9']);
    expect(cells.slice(4, 8)).toEqual(['A1', 'A4', 'A7', 'A10']);
    expect(cells.slice(8)).toEqual(['A2', 'A5', 'A8', 'A11']);
  });

  it('与合并单元格冲突时退化为单组并告警', async () => {
    const res = await mk({
      gridColumns: 3,
      rowsColumnsMerge: 'function(row, col, colIndex, rowIndex){ return colIndex === 0 && rowIndex === 0 ? [2, 1] : [1, 1] }',
    });
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).not.toContain('display:flex');
    expect(res.warnings.some((w) => /gridColumns=3 与合并单元格/.test(w))).toBe(true);
  });

  it('未设置时是单组（默认行为不变）', async () => {
    const res = await mk();
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).not.toContain('display:flex');
    expect((html.match(/<thead>/g) ?? []).length).toBe(1);
  });
});
