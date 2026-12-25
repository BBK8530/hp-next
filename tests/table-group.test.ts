import { describe, expect, it } from 'vitest';
import { codeExample, layoutTemplate, type Template } from '@hp/core';
import '@hp/elements';

const panel = (els: Template['panels'][0]['printElements'], footer = 780) =>
  ({ panels: [{ index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: footer, printElements: els }] }) as Template;

const tableEl = (options: Record<string, unknown>) => ({
  options: { left: 20, top: 20, width: 500, field: 'rows', fontSize: 8, ...options },
  printElementType: { type: 'table' },
});

const COLS = [
  { title: '序号', width: 40, checked: true, tableTextType: 'sequence' },
  { title: '组', field: 'g', width: 100, checked: true },
  { title: '值', field: 'v', width: 100, checked: true },
];

/** 只取 tbody 的行，避免把表头 thead 也算进去 */
const tdsOf = (html: string) => {
  const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(html)?.[1] ?? '';
  return [...body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) =>
    [...m[1]!.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => c[1]!.replace(/<[^>]+>/g, '').trim()),
  );
};

describe('表格分组（对齐旧引擎 groupFields / groupFormatter）', () => {
  const rows = [
    { g: 'A', v: 1 },
    { g: 'A', v: 2 },
    { g: 'B', v: 3 },
    { g: 'B', v: 4 },
  ];

  it('groupFields 按字段分组，组头出现在每组第一行之前', async () => {
    const res = await layoutTemplate(
      panel([
        tableEl({
          columns: [COLS],
          groupFields: ['g'],
          groupFormatter: 'function(colTotal, tableData, printData, groupData){ return "组：" + groupData.g + "（" + groupData.rows.length + "行）" }',
        }),
      ]),
      { rows },
    );
    const html = res.pages[0]!.elements[0]!.html;
    const rowsHtml = tdsOf(html);
    // 第一行是分组头 A，第二行是数据行（序号 1）
    expect(rowsHtml[0]![0]).toBe('组：A（2行）');
    expect(rowsHtml[1]![0]).toBe('1');
    expect(rowsHtml[1]![1]).toBe('A');
    // 组头只有一个 td，不主动加 colspan（要跨列由 groupFormatter 自己写）
    expect(rowsHtml[0]).toHaveLength(1);
    const groupTr = /<tr[^>]*>((?:(?!<\/tr>)[\s\S])*?组：A（2行）(?:(?!<\/tr>)[\s\S])*?)<\/tr>/.exec(html)?.[1] ?? '';
    expect(groupTr).not.toContain('colspan');
    expect(html).toContain('组：B（2行）');
  });

  it('分组时序号在组内重排；groupSequenceContinue 时全局连续', async () => {
    const grouped = await layoutTemplate(
      panel([tableEl({ columns: [COLS], groupFields: ['g'] })]),
      { rows },
    );
    const seqs = tdsOf(grouped.pages[0]!.elements[0]!.html)
      .filter((r) => r[0] !== '组')
      .map((r) => r[0]);
    expect(seqs).toEqual(['1', '2', '1', '2']);

    const continued = await layoutTemplate(
      panel([tableEl({ columns: [COLS], groupFields: ['g'], groupSequenceContinue: true })]),
      { rows },
    );
    const seqs2 = tdsOf(continued.pages[0]!.elements[0]!.html)
      .filter((r) => r[0] !== '组')
      .map((r) => r[0]);
    expect(seqs2).toEqual(['1', '2', '3', '4']);
  });

  it('groupFooterFormatter 出组尾行', async () => {
    const res = await layoutTemplate(
      panel([
        tableEl({
          columns: [COLS],
          groupFields: ['g'],
          groupFooterFormatter: 'function(colTotal, tableData, printData, groupData){ return "小计：" + groupData.rows.length }',
        }),
      ]),
      { rows },
    );
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('小计：2');
  });

  it('groupFormatter 返回 <tr> 时按整行原样输出', async () => {
    const res = await layoutTemplate(
      panel([
        tableEl({
          columns: [COLS],
          groupFields: ['g'],
          groupFormatter: 'function(){ return "<tr class=\\"grp\\"><td colspan=\\"3\\">整行</td></tr>" }',
        }),
      ]),
      { rows },
    );
    expect(res.pages[0]!.elements[0]!.html).toContain('<tr class="grp">');
  });

  it('groupFormatter 返回 <td colspan="3"> 时包一层 tr，保留用户写的跨列', async () => {
    const res = await layoutTemplate(
      panel([
        tableEl({
          columns: [COLS],
          groupFields: ['g'],
          groupFormatter: 'function(){ return "<td colspan=\\"3\\">整行</td>" }',
        }),
      ]),
      { rows },
    );
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('<tr style="border:0.5pt solid #000000"><td colspan="3" style="padding:0pt 4pt;box-sizing:border-box;vertical-align:middle;height:18pt;word-wrap:break-word;word-break:break-all;border-left:0.5pt solid #000000;border-right:0.5pt solid #000000">整行</td></tr>');
    expect((html.match(/<td colspan="3"[^>]*>整行<\/td>/g) ?? []).length).toBe(2);
  });

  it('分组头单元格画左右竖线，竖线关闭时不画', async () => {
    const withLine = await layoutTemplate(
      panel([tableEl({ columns: [COLS], groupFields: ['g'], groupFormatter: 'function(){ return "组头" }' })]),
      { rows },
    );
    const groupRow = /<tr[^>]*>((?:(?!<\/tr>)[\s\S])*?组头(?:(?!<\/tr>)[\s\S])*?)<\/tr>/.exec(
      withLine.pages[0]!.elements[0]!.html,
    )?.[1] ?? '';
    expect(groupRow).toContain('border-left:0.5pt solid #000000;border-right:0.5pt solid #000000');

    const noLine = await layoutTemplate(
      panel([tableEl({ columns: [COLS], groupFields: ['g'], groupFormatter: 'function(){ return "组头" }', tableBodyCellBorder: 'noBorder' })]),
      { rows },
    );
    const groupRow2 = /<tr[^>]*>((?:(?!<\/tr>)[\s\S])*?组头(?:(?!<\/tr>)[\s\S])*?)<\/tr>/.exec(
      noLine.pages[0]!.elements[0]!.html,
    )?.[1] ?? '';
    expect(groupRow2).not.toContain('border-left:0.5pt');
  });

  it('groupFieldsFormatter 动态决定分组字段', async () => {
    const res = await layoutTemplate(
      panel([
        tableEl({
          columns: [COLS],
          groupFieldsFormatter: 'function(rows, options, printData){ return ["g"] }',
          groupFormatter: 'function(c, all, d, groupData){ return "G-" + groupData.g }',
        }),
      ]),
      { rows },
    );
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('G-A');
    expect(html).toContain('G-B');
  });

  it('分组后 rowsColumnsMerge 的 rowIndex 是组内下标、tableData 是组内行', async () => {
    const res = await layoutTemplate(
      panel([
        tableEl({
          columns: [COLS],
          groupFields: ['g'],
          // 每组第一行把「组」列合并到 2 行
          rowsColumnsMerge: 'function(row, col, colIndex, rowIndex, tableData){ return colIndex === 1 && rowIndex === 0 ? [2, 1] : [1, 1] }',
        }),
      ]),
      { rows },
    );
    const html = res.pages[0]!.elements[0]!.html;
    // 两个组各有一个 rowspan=2，说明每组都从 rowIndex=0 重新开始
    expect((html.match(/rowspan="2"/g) ?? []).length).toBe(2);
  });

  it('分组头不会孤零零留在页底（与下一行绑定）', async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ g: `G${Math.floor(i / 4)}`, v: i }));
    const res = await layoutTemplate(
      panel(
        [
          tableEl({
            columns: [COLS],
            groupFields: ['g'],
            groupFormatter: 'function(c, a, d, groupData){ return "组 " + groupData.g }',
          }),
        ],
        160,
      ),
      { rows: many },
    );
    expect(res.pages.length).toBeGreaterThan(2);
    for (const p of res.pages) {
      const html = p.elements[0]!.html;
      const trs = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[1]!);
      const last = trs[trs.length - 1] ?? '';
      expect(last).not.toContain('组 G');
    }
  });
});

describe('表尾模式（tableFooterRepeat 三态）', () => {
  const big = Array.from({ length: 120 }, (_, i) => ({ g: 'A', v: 1 }));

  it("默认（''）：每页小计", async () => {
    const res = await layoutTemplate(
      panel([tableEl({ columns: [[{ title: '值', field: 'v', width: 200, checked: true, tableSummary: 'sum' }]] })], 200),
      { rows: big },
    );
    const withFoot = res.pages.filter((p) => p.elements[0]!.html.includes('<tfoot>'));
    expect(withFoot.length).toBe(res.pages.length);
  });

  it("'last'：只在末页出，且统计全量", async () => {
    const res = await layoutTemplate(
      panel(
        [
          tableEl({
            columns: [[{ title: '值', field: 'v', width: 200, checked: true, tableSummary: 'sum' }]],
            tableFooterRepeat: 'last',
          }),
        ],
        200,
      ),
      { rows: big },
    );
    const withFoot = res.pages.filter((p) => p.elements[0]!.html.includes('<tfoot>'));
    expect(withFoot).toHaveLength(1);
    expect(withFoot[0]).toBe(res.pages[res.pages.length - 1]);
    expect(withFoot[0]!.elements[0]!.html).toContain('合计:120.00');
  });

  it("'no'：不出表尾", async () => {
    const res = await layoutTemplate(
      panel(
        [
          tableEl({
            columns: [[{ title: '值', field: 'v', width: 200, checked: true, tableSummary: 'sum' }]],
            tableFooterRepeat: 'no',
          }),
        ],
        200,
      ),
      { rows: big },
    );
    for (const p of res.pages) expect(p.elements[0]!.html).not.toContain('<tfoot>');
  });

  it('count 数的是行数（旧引擎 tSumData.filter(i=>i).length）', async () => {
    const sparse = [{ v: 1 }, { v: '' }, { v: 2 }];
    const res = await layoutTemplate(
      panel([tableEl({ columns: [[{ title: '值', field: 'v', width: 200, checked: true, tableSummary: 'count' }]] })]),
      { rows: sparse },
    );
    expect(res.pages[0]!.elements[0]!.html).toContain('计数:3');
  });

  it('tableSummaryFormatter 透明示例：填入后与不填函数的汇总完全一致', async () => {
    const mk = (extra: Record<string, unknown>) =>
      panel([tableEl({ columns: [[{ title: '值', field: 'v', width: 200, checked: true, tableSummary: 'sum', ...extra }]] })], 200);
    const plain = await layoutTemplate(mk({}), { rows: big });
    const withExample = await layoutTemplate(
      mk({ tableSummaryFormatter: codeExample('tableSummaryFormatter') }),
      { rows: big },
    );
    expect(withExample.pages.map((p) => p.elements[0]!.html)).toEqual(
      plain.pages.map((p) => p.elements[0]!.html),
    );
    expect(plain.pages[0]!.elements[0]!.html).toContain('合计:');
  });

  it('footerFormatter 追加自定义表尾行', async () => {
    const res = await layoutTemplate(
      panel([
        tableEl({
          columns: [COLS],
          footerFormatter: 'function(options, rows, data, pageData, pageIndex){ return "<tr><td colspan=\\"3\\">本页 " + pageData.length + " 行 / 共 " + rows.length + " 行</td></tr>" }',
        }),
      ]),
      { rows: [{ g: 'A', v: 1 }, { g: 'B', v: 2 }] },
    );
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('本页 2 行 / 共 2 行');
  });
});
