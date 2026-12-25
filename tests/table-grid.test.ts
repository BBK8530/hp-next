import { describe, expect, it } from 'vitest';
import {
  adjacentCells,
  applyAlign,
  buildHeaderGrid,
  cellAt,
  columnWidthAt,
  deleteColumn,
  deleteRow,
  expandRect,
  fromColumnRows,
  insertColumn,
  insertRow,
  mergeCells,
  splitCell,
  toColumnRows,
  type ColCell,
  type ColumnRows,
} from '../packages/designer/src/table-grid.js';

const c = (title: string, extra: Partial<ColCell> = {}): ColCell => ({ title, width: 60, checked: true, ...extra });
const titles = (rows: ColumnRows) => rows.map((r) => r.map((x) => `${String(x.title ?? '')}${x.colspan && x.colspan > 1 ? `^${x.colspan}` : ''}${x.rowspan && x.rowspan > 1 ? `v${x.rowspan}` : ''}`));

describe('表头网格模型', () => {
  it('单层 columns 视为一行；嵌套保持多行', () => {
    expect(toColumnRows([c('A')])).toHaveLength(1);
    expect(toColumnRows([[c('A')], [c('B')]])).toHaveLength(2);
    expect(fromColumnRows([[c('A')]], false)).toHaveLength(1);
  });

  it('扁平 columns 插入行后写回升级为二维，新增行不再丢失', () => {
    // 新拖入的表格 columns 是扁平单层；插入行会变成两行，
    // 若仍按扁平写回只返回 rows[0]，新行整行丢失（表头右键「插入行」无效果）。
    const flat = [c('A'), c('B')];
    const rows = toColumnRows(flat); // 一行
    const withNewRow = insertRow(rows, 0, 'below'); // 两行
    const written = fromColumnRows(withNewRow, false) as ColCell[][];
    expect(Array.isArray(written[0])).toBe(true);
    expect(written).toHaveLength(2);
    expect(written[0]!.map((x) => x.title)).toEqual(['A', 'B']);
    // 再读回来仍是两行，保证下次插入/选列定位正确
    expect(toColumnRows(written)).toHaveLength(2);
  });

  it('网格按 colspan 展开槽位，rowspan 覆盖后续行', () => {
    const rows = [
      [c('基本信息', { colspan: 2 }), c('金额', { rowspan: 2 })],
      [c('姓名'), c('电话')],
    ];
    const g = buildHeaderGrid(rows);
    expect(g.width).toBe(3);
    expect(g.slots[0]!.map((s) => s?.row)).toEqual([0, 0, 0]);
    expect(g.slots[1]!.map((s) => s?.row)).toEqual([1, 1, 0]);
    expect(g.origins[1]!.map((o) => [o.col, o.slot])).toEqual([[0, 0], [1, 1]]);
  });

  it('隐藏列不占槽位', () => {
    const g = buildHeaderGrid([[c('A'), c('B', { checked: false }), c('C')]]);
    expect(g.width).toBe(2);
    expect(g.origins[0]!.map((o) => o.col)).toEqual([0, 2]);
  });

  it('矩形扩展会包住被切到的合并单元格', () => {
    const rows = [
      [c('组', { colspan: 3 })],
      [c('A'), c('B'), c('C')],
    ];
    const g = buildHeaderGrid(rows);
    const rect = expandRect(g, { row0: 0, row1: 0, slot0: 1, slot1: 1 });
    expect(rect).toEqual({ row0: 0, row1: 0, slot0: 0, slot1: 2 });
  });

  it('向左/右插入列：普通行插入新单元格，跨列单元格扩张', () => {
    const rows = [
      [c('组', { colspan: 2 }), c('金额')],
      [c('A'), c('B')],
    ];
    const left = insertColumn(rows, 1);
    expect(titles(left)).toEqual([
      ['组^3', '金额'],
      ['A', '', 'B'],
    ]);
    const right = insertColumn(rows, 2);
    expect(titles(right)).toEqual([
      ['组^2', '', '金额'],
      ['A', 'B', ''],
    ]);
  });

  it('删除列：跨列减一，普通列删除；只剩一列时拒绝', () => {
    const rows = [
      [c('组', { colspan: 2 }), c('金额')],
      [c('A'), c('B')],
    ];
    expect(titles(deleteColumn(rows, 1)!)).toEqual([
      ['组', '金额'],
      ['A'],
    ]);
    expect(titles(deleteColumn(rows, 0)!)).toEqual([
      ['组', '金额'],
      ['B'],
    ]);
    expect(deleteColumn([[c('唯一')]], 0)).toBeNull();
  });

  it('上方插入行：被 rowspan 覆盖的槽位只涨 rowspan，其余补单元格', () => {
    const rows = [
      [c('基本信息', { colspan: 2 }), c('金额', { rowspan: 2 })],
      [c('姓名'), c('电话')],
    ];
    const above = insertRow(rows, 1, 'above');
    expect(titles(above)).toEqual([
      ['基本信息^2', '金额v3'], // rowspan 从 2 变为 3（第二行上方插入）
      ['', ''],
      ['姓名', '电话'],
    ]);
  });

  it('下方插入行：落在跨行单元格覆盖的最后一行之后，按整行补齐单元格', () => {
    const rows = [
      [c('组', { colspan: 2 }), c('金额', { rowspan: 2 })],
      [c('A'), c('B')],
    ];
    const below = insertRow(rows, 0, 'below', {}, 2);
    expect(titles(below)).toEqual([
      ['组^2', '金额v2'],
      ['A', 'B'],
      ['', '', ''],
    ]);
    const grid = buildHeaderGrid(below);
    expect(grid.width).toBe(3);
  });

  it('删除行：跨行单元格跨度收窄，剩余部分搬到下一行', () => {
    const rows = [
      [c('组', { colspan: 2 }), c('金额', { rowspan: 2 })],
      [c('A'), c('B')],
    ];
    const next = deleteRow(rows, 0)!;
    expect(titles(next)).toEqual([['A', 'B', '金额']]);
    expect(deleteRow([[c('仅一行')]], 0)).toBeNull();
  });

  it('合并单元格：左上角接管跨度，宽度求和，其余单元格移除', () => {
    const rows = [
      [c('A'), c('B'), c('C')],
      [c('a1'), c('b1'), c('c1')],
    ];
    const merged = mergeCells(rows, { row0: 0, row1: 0, slot0: 0, slot1: 1 })!;
    expect(titles(merged.rows)).toEqual([
      ['A^2', 'C'],
      ['a1', 'b1', 'c1'],
    ]);
    expect(merged.rows[0]![0]!.width).toBe(120);
    expect(merged.cell).toEqual({ row: 0, col: 0 });

    const vertical = mergeCells(rows, { row0: 0, row1: 1, slot0: 2, slot1: 2 })!;
    expect(titles(vertical.rows)).toEqual([
      ['A', 'B', 'Cv2'],
      ['a1', 'b1'],
    ]);
  });

  it('只选中一个已合并的单元格时视为无需合并', () => {
    const rows = [
      [c('组', { colspan: 2 }), c('C')],
      [c('A'), c('B'), c('C1')],
    ];
    expect(mergeCells(rows, { row0: 0, row1: 0, slot0: 0, slot1: 0 })).toBeNull();
  });

  it('解开单元格：补齐空单元格，宽度均分', () => {
    const rows = [[{ title: '组', colspan: 3, width: 90, checked: true }]];
    const split = splitCell(rows, 0, 0)!;
    expect(titles(split)).toEqual([['组', '', '']]);
    const widths = split[0]!.map((x) => x.width);
    expect(widths).toEqual([30, 30, 30]);
    expect(splitCell([[c('A')]], 0, 0)).toBeNull();
  });

  it('对齐写入矩形内所有 origin 单元格，空串表示清除', () => {
    const rows = [
      [c('A'), c('B')],
      [c('a'), c('b')],
    ];
    const aligned = applyAlign(rows, { row0: 0, row1: 1, slot0: 0, slot1: 1 }, 'align', 'center');
    expect(aligned.flat().every((x) => x.align === 'center')).toBe(true);
    const cleared = applyAlign(aligned, { row0: 0, row1: 0, slot0: 0, slot1: 0 }, 'align', '');
    expect(cleared[0]![0]!.align).toBeUndefined();
    expect(cleared[0]![1]!.align).toBe('center');
  });

  it('列宽拖拽：跨列单元格拒绝，跨行（rowspan）允许', () => {
    const flat = [[c('A'), c('B')]];
    expect(adjacentCells(flat, 0)).toEqual({ left: { row: 0, col: 0 }, right: { row: 0, col: 1 } });
    // 第二行有三个格、第一行只有两个：边界都按叶子行取
    const spanned = [
      [c('组', { colspan: 2 }), c('C')],
      [c('A'), c('B'), c('D')],
    ];
    expect(adjacentCells(spanned, 0)).toEqual({ left: { row: 1, col: 0 }, right: { row: 1, col: 1 } });
    expect(adjacentCells(spanned, 1)).toEqual({ left: { row: 1, col: 1 }, right: { row: 1, col: 2 } });
    expect(adjacentCells(spanned, 2)).toBeNull(); // 表尾
    // 跨行单元格只出现在上层行，第二行对应槽位没有自己的格：
    // 它的 width 就是那一列的宽，所以左侧这条边界要能拖（origin 指回上层行）
    const rowspanned = [
      [c('组', { rowspan: 2, width: 60 }), c('C', { width: 70 })],
      [c('B', { width: 60 }), c('D', { width: 70 })],
    ];
    expect(adjacentCells(rowspanned, 0)).toEqual({ left: { row: 0, col: 0 }, right: { row: 1, col: 0 } });
    expect(adjacentCells(rowspanned, 1)).toEqual({ left: { row: 1, col: 0 }, right: { row: 1, col: 1 } });
    expect(adjacentCells(rowspanned, 2)).toBeNull();
  });

  it('biz-delivery-note 表头：rowspan 盖住的列边界都有坐标', () => {
    const rows: ColumnRows = [
      [
        c('商品信息', { colspan: 3, width: 240 }),
        c('数量', { rowspan: 2, width: 70 }),
        c('单价', { rowspan: 2, width: 80 }),
        c('金额', { rowspan: 2, width: 95 }),
        c('备注', { rowspan: 2, width: 70 }),
      ],
      [c('商品名称', { width: 277.5 }), c('规格型号', { width: 161.875 }), c('单位', { width: 115.625 })],
    ];
    // 槽位：商品信息 0-2 / 数量 3 / 单价 4 / 金额 5 / 备注 6
    // 叶子行：商品名称 0 / 规格型号 1 / 单位 2 / 数量 3(跨上) / 单价 4 / 金额 5 / 备注 6
    expect(adjacentCells(rows, 0)).toEqual({ left: { row: 1, col: 0 }, right: { row: 1, col: 1 } });
    expect(adjacentCells(rows, 1)).toEqual({ left: { row: 1, col: 1 }, right: { row: 1, col: 2 } });
    // 单位 | 数量：右侧 origin 在第一行（rowspan=2）
    expect(adjacentCells(rows, 2)).toEqual({ left: { row: 1, col: 2 }, right: { row: 0, col: 1 } });
    // 数量 | 单价 · 单价 | 金额 · 金额 | 备注：两侧 origin 都在第一行
    expect(adjacentCells(rows, 3)).toEqual({ left: { row: 0, col: 1 }, right: { row: 0, col: 2 } });
    expect(adjacentCells(rows, 4)).toEqual({ left: { row: 0, col: 2 }, right: { row: 0, col: 3 } });
    expect(adjacentCells(rows, 5)).toEqual({ left: { row: 0, col: 3 }, right: { row: 0, col: 4 } });
    expect(adjacentCells(rows, 6)).toBeNull(); // 表尾
    // 每一列的真实宽度都能取到（用于拖拽比例），不因 rowspan 漏算
    const g = buildHeaderGrid(rows);
    const sum = [0, 1, 2, 3, 4, 5, 6].reduce((s, i) => s + columnWidthAt(g, rows, i), 0);
    expect(sum).toBeCloseTo(277.5 + 161.875 + 115.625 + 70 + 80 + 95 + 70, 3);
  });

  // ── 回归：biz-delivery-note 这类「colspan 组 + rowspan 列」的表头 ──────────
  // 这组用例对应真实模板：第一行 商品信息(colspan 3) + 数量/单价/备注(rowspan 2)，
  // 第二行 商品名称/规格型号/单位。

  /** 每一行覆盖的槽位数必须刚好等于总列数——多一格就挤掉最后一列，少一格就错位 */
  const coverage = (rows: ColumnRows) => {
    const g = buildHeaderGrid(rows);
    return rows.map((_, r) => g.slots[r]!.slice(0, g.width).filter(Boolean).length);
  };

  const deliveryHeader = (): ColumnRows => [
    [
      c('商品信息', { colspan: 3, width: 240 }),
      c('数量', { rowspan: 2, width: 70 }),
      c('备注', { rowspan: 2, width: 70 }),
    ],
    [c('商品名称', { width: 277.5 }), c('规格型号', { width: 161.875 }), c('单位', { width: 115.625 })],
  ];

  it('向右插入列：跨列单元格下面那一行也必须补格', () => {
    const rows = deliveryHeader();
    const right = insertColumn(rows, 3); // 商品信息 覆盖 0..2
    expect(titles(right)).toEqual([
      ['商品信息^3', '', '数量v2', '备注v2'],
      ['商品名称', '规格型号', '单位', ''],
    ]);
    expect(buildHeaderGrid(right).width).toBe(6);
    expect(coverage(right)).toEqual([6, 6]);
  });

  it('向左插入列：插在 rowspan 列前，上下两行都要补格', () => {
    const rows = deliveryHeader();
    const left = insertColumn(rows, 3); // 数量 所在列
    expect(titles(left)).toEqual([
      ['商品信息^3', '', '数量v2', '备注v2'],
      ['商品名称', '规格型号', '单位', ''],
    ]);
    expect(coverage(left)).toEqual([6, 6]);
  });

  it('插入列到最右侧：每一行都补在行尾', () => {
    const rows = deliveryHeader();
    const right = insertColumn(rows, 5);
    expect(titles(right)).toEqual([
      ['商品信息^3', '数量v2', '备注v2', ''],
      ['商品名称', '规格型号', '单位', ''],
    ]);
    expect(coverage(right)).toEqual([6, 6]);
  });

  it('插入行：新行单元格宽度取真实列宽，不采信上层跨列单元格的旧 width', () => {
    const rows = deliveryHeader();
    const above = insertRow(rows, 0, 'above');
    expect(above[0]!.map((x) => x.width)).toEqual([277.5, 162, 115.5, 70, 70]);
    expect(coverage(above)).toEqual([5, 5, 5]);
  });

  it('删列把某行表头删空后，不留空行', () => {
    const rows: ColumnRows = [
      [c('组', { colspan: 2, width: 200 }), c('金额', { width: 70 })],
      [c('A', { width: 100 }), c('B', { width: 100 })],
    ];
    const step1 = deleteColumn(rows, 1)!;
    expect(titles(step1)).toEqual([['组', '金额'], ['A']]);
    const step2 = deleteColumn(step1, 0)!;
    expect(titles(step2)).toEqual([['金额']]);
  });

  it('合并/解开：宽度一律按真实列宽算', () => {
    const rows: ColumnRows = [
      [c('组', { colspan: 3, width: 240 })],
      [c('A', { width: 277.5 }), c('B', { width: 161.875 }), c('C', { width: 115.625 })],
    ];
    const merged = mergeCells(rows, { row0: 1, row1: 1, slot0: 0, slot1: 1 })!;
    expect(merged.rows[1]![0]!.width).toBe(439.5);

    const split = splitCell(rows, 0, 0)!;
    expect(split[0]!.map((x) => x.width)).toEqual([277.5, 162, 115.5]);
  });

  it('解开跨行单元格：空出来的格子落在同一列，不会被挤到行尾', () => {
    const rows: ColumnRows = [
      [c('组', { colspan: 2 }), c('金额', { rowspan: 2, width: 95 })],
      [c('A'), c('B')],
    ];
    const split = splitCell(rows, 0, 1)!;
    expect(titles(split)).toEqual([['组^2', '金额'], ['A', 'B', '']]);
    const g = buildHeaderGrid(split);
    expect(g.origins[1]!.find((o) => o.col === 2)!.slot).toBe(2);
  });

  it('biz-delivery-note：每个表头单元格的每种结构操作都保持「每行覆盖满宽」', () => {
    const base = deliveryHeader();
    const g0 = buildHeaderGrid(base);
    const variants: ColumnRows[] = [];
    for (let r = 0; r < base.length; r += 1) {
      for (let col = 0; col < base[r]!.length; col += 1) {
        const info = cellAt(g0, r, col)!;
        variants.push(
          insertRow(base, r, 'above'),
          insertRow(base, r, 'below', {}, info.rowspan),
          insertColumn(base, info.slot),
          insertColumn(base, info.slot + info.colspan),
          insertColumn(base, info.slot + info.colspan - 1),
        );
        const delRow = deleteRow(base, r);
        if (delRow) variants.push(delRow);
        const delCol = deleteColumn(base, info.slot);
        if (delCol) variants.push(delCol);
        const split = splitCell(base, r, col);
        if (split) variants.push(split);
      }
    }
    // 同行相邻两格合并
    for (let r = 0; r < base.length; r += 1) {
      for (let col = 0; col + 1 < base[r]!.length; col += 1) {
        const a = cellAt(g0, r, col)!;
        const b = cellAt(g0, r, col + 1)!;
        const merged = mergeCells(base, { row0: a.row, row1: a.row, slot0: a.slot, slot1: b.slot });
        if (merged) variants.push(merged.rows);
      }
    }
    expect(variants.length).toBeGreaterThan(20);
    for (const rows of variants) {
      const g = buildHeaderGrid(rows);
      expect(rows.length).toBeGreaterThan(0);
      for (let r = 0; r < rows.length; r += 1) {
        // 每行覆盖的槽位数必须正好等于总列数：少一格 = 错位，多一格 = 末列被挤成 0 宽
        expect(g.slots[r]!.slice(0, g.width).filter(Boolean).length, `${titles(rows)}`).toBe(g.width);
      }
      // 每行至少有一个单元格（空行会在渲染时留一条空 <tr>）
      expect(rows.every((row) => row.length > 0)).toBe(true);
    }
  });
});
