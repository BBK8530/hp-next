/**
 * 表头网格模型（供设计器表格交互使用）。
 *
 * 模板里的 `options.columns` 有两种形态：
 *   - 单层：`[cell, cell, ...]`
 *   - 嵌套表头：`[[cell, ...], [cell, ...], ...]`，每行是一个数组
 * 单元格用 `colspan` / `rowspan` 表示合并。DOM 里看到的是**渲染后的槽位**，
 * 而数据里是「单元格 + 跨列跨行」，两者要来回换算，所以统一在这里做网格化。
 *
 * 约定：
 *   - 槽位（slot）按渲染后的列计数，隐藏列（`checked === false`）不占槽位；
 *   - 行仍然是数据数组的行，不做隐藏处理（表头行总要渲染）；
 *   - 所有操作都是纯函数，返回新的 rows，配合 SetColumnsCommand 一次撤销可还原。
 */

export type ColCell = Record<string, unknown>;
export type ColumnRows = ColCell[][];

/** 网格里的单元格信息：origin 指数据里真实存在的那个对象，covered 指被合并覆盖的槽位 */
export interface SlotInfo {
  /** 该单元格所在的数据行 / 数据列下标 */
  row: number;
  col: number;
  /** 渲染后的起始槽位 */
  slot: number;
  colspan: number;
  rowspan: number;
}

export interface HeaderGrid {
  rows: ColumnRows;
  /** 渲染后的列数 */
  width: number;
  /** slots[row][slot]：该槽位由哪个单元格占据（origin 或跨过来的单元格） */
  slots: (SlotInfo | undefined)[][];
  /** origins[row]：该行里真实存在的单元格，按数据顺序 */
  origins: SlotInfo[][];
  /** byPos[row][col]：数据坐标 → 单元格信息 */
  byPos: Map<string, SlotInfo>;
}

export interface CellRect {
  row0: number;
  row1: number;
  slot0: number;
  slot1: number;
}

const num = (v: unknown, fallback: number): number => {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : fallback;
};

/** columns 值 → 行数组（单层视为只有一行） */
export function toColumnRows(value: unknown): ColumnRows {
  if (!Array.isArray(value)) return [];
  const arr = value as unknown[];
  if (!arr.length) return [];
  if (Array.isArray(arr[0])) {
    return (arr as unknown[][]).map((row) => (Array.isArray(row) ? (row as ColCell[]) : []));
  }
  return [arr as ColCell[]];
}

/** 行数组 → 写回 options.columns 的形态（只有一层时保持单层数组） */
export function fromColumnRows(rows: ColumnRows, nested: boolean): unknown {
  return nested ? rows : (rows[0] ?? []);
}

/** 渲染时被跳过的隐藏列 */
const visibleCells = (row: ColCell[]): Array<{ cell: ColCell; col: number }> =>
  row.map((cell, col) => ({ cell, col })).filter(({ cell }) => cell.checked !== false);

/** 把数据行网格化：算出每个单元格的起始槽位、跨度和槽位占用表 */
export function buildHeaderGrid(rows: ColumnRows): HeaderGrid {
  const slots: (SlotInfo | undefined)[][] = rows.map(() => []);
  const origins: SlotInfo[][] = rows.map(() => []);
  const byPos = new Map<string, SlotInfo>();
  let width = 0;

  rows.forEach((row, r) => {
    let slot = 0;
    for (const { cell, col } of visibleCells(row)) {
      while (slots[r]![slot]) slot += 1;
      const colspan = Math.max(1, Math.round(num(cell.colspan, 1)));
      const rowspan = Math.max(1, Math.min(Math.round(num(cell.rowspan, 1)), rows.length - r));
      const info: SlotInfo = { row: r, col, slot, colspan, rowspan };
      origins[r]!.push(info);
      byPos.set(`${r}:${col}`, info);
      for (let rr = r; rr < r + rowspan; rr += 1) {
        for (let ss = slot; ss < slot + colspan; ss += 1) {
          slots[rr] = slots[rr] ?? [];
          slots[rr]![ss] = info;
        }
      }
      slot += colspan;
      width = Math.max(width, slot);
    }
  });

  return { rows, width, slots, origins, byPos };
}

/** 数据坐标 → 单元格信息；找不到时返回 null */
export function cellAt(grid: HeaderGrid, row: number, col: number): SlotInfo | null {
  return grid.byPos.get(`${row}:${col}`) ?? null;
}

/** 某行某槽位被谁占据 */
export function slotAt(grid: HeaderGrid, row: number, slot: number): SlotInfo | null {
  return grid.slots[row]?.[slot] ?? null;
}

/** 单元格覆盖的矩形范围（数据行 + 槽位） */
export function rectOf(grid: HeaderGrid, info: SlotInfo): CellRect {
  return {
    row0: info.row,
    row1: info.row + info.rowspan - 1,
    slot0: info.slot,
    slot1: info.slot + info.colspan - 1,
  };
}

/** 两个矩形之间的矩形（用于拖拽框选表头） */
export function rectBetween(a: CellRect, b: CellRect): CellRect {
  return {
    row0: Math.min(a.row0, b.row0),
    row1: Math.max(a.row1, b.row1),
    slot0: Math.min(a.slot0, b.slot0),
    slot1: Math.max(a.slot1, b.slot1),
  };
}

/** 把矩形扩展到完整覆盖所有相交单元格（合并时不能只取半个单元格） */
export function expandRect(grid: HeaderGrid, rect: CellRect): CellRect {
  let { row0, row1, slot0, slot1 } = rect;
  let changed = true;
  while (changed) {
    changed = false;
    for (let r = row0; r <= row1; r += 1) {
      for (let s = slot0; s <= slot1; s += 1) {
        const info = grid.slots[r]?.[s];
        if (!info) continue;
        const cell = rectOf(grid, info);
        if (cell.row0 < row0) { row0 = cell.row0; changed = true; }
        if (cell.row1 > row1) { row1 = cell.row1; changed = true; }
        if (cell.slot0 < slot0) { slot0 = cell.slot0; changed = true; }
        if (cell.slot1 > slot1) { slot1 = cell.slot1; changed = true; }
      }
    }
  }
  return { row0, row1, slot0, slot1 };
}

/** 矩形内所有 origin 单元格 */
export function cellsInRect(grid: HeaderGrid, rect: CellRect): SlotInfo[] {
  const out: SlotInfo[] = [];
  for (let r = rect.row0; r <= rect.row1; r += 1) {
    for (const info of grid.origins[r] ?? []) {
      if (info.slot >= rect.slot0 && info.slot <= rect.slot1) out.push(info);
    }
  }
  return out;
}

/** 该行第一个起始槽位 >= slot 的数据列下标；没有则返回 null */
function insertIndexAt(grid: HeaderGrid, row: number, slot: number): number | null {
  for (const info of grid.origins[row] ?? []) {
    if (info.slot >= slot) return info.col;
  }
  return null;
}

/** 拷贝一份 rows（浅拷贝每一行数组，单元格对象按需再拷） */
const cloneRows = (rows: ColumnRows): ColumnRows => rows.map((row) => row.slice());

/**
 * 改单元格必须**换对象**，不能在原对象上原地改：
 * rows 是浅拷贝，直接 `cell.colspan = n` 会改到模板里那个单元格，
 * 连续两次操作就会互相污染（撤销也拿不回原值）。
 */
function patchCell(rows: ColumnRows, row: number, col: number, patch: ColCell): void {
  rows[row]![col] = { ...rows[row]![col]!, ...patch };
}

/** 在指定槽位前插入一列（各表头行同步），返回新的 rows */
export function insertColumn(rows: ColumnRows, beforeSlot: number, cell: ColCell = { title: '' }): ColumnRows {
  const grid = buildHeaderGrid(rows);
  const next = cloneRows(rows);
  const handled = new Set<SlotInfo>();

  for (let r = 0; r < next.length; r += 1) {
    const info = grid.slots[r]?.[beforeSlot];
    if (!info) {
      // 该行没有覆盖到这个槽位：直接补在行尾
      next[r]!.push({ ...cell });
      continue;
    }
    if (handled.has(info)) continue;
    handled.add(info);
    if (info.slot < beforeSlot) {
      // 槽位落在某个跨列单元格内部：扩展它的 colspan
      patchCell(next, info.row, info.col, { colspan: Math.max(1, num(next[info.row]![info.col]!.colspan, 1)) + 1 });
      continue;
    }
    next[r]!.splice(info.col, 0, { ...cell });
  }
  return next;
}

/** 删除某槽位所在列（各表头行同步），返回新的 rows；只剩一列时返回 null */
export function deleteColumn(rows: ColumnRows, slot: number): ColumnRows | null {
  const grid = buildHeaderGrid(rows);
  if (grid.width <= 1) return null;
  const next = cloneRows(rows);
  const handled = new Set<SlotInfo>();

  for (let r = 0; r < next.length; r += 1) {
    const info = grid.slots[r]?.[slot];
    if (!info || handled.has(info)) continue;
    handled.add(info);
    if (info.colspan > 1) {
      patchCell(next, info.row, info.col, { colspan: info.colspan - 1 });
    } else {
      next[info.row]!.splice(info.col, 1);
    }
  }
  return next;
}

/**
 * 在指定数据行上方/下方插入一行表头。
 * `rowspan` 传被操作单元格的跨行数：向下插入要落在它覆盖的最后一行之后，
 * 否则插进 rowspan 中间会多出一格（参照同样按选中单元格的 rowspan 计算）。
 */
export function insertRow(
  rows: ColumnRows,
  row: number,
  side: 'above' | 'below',
  cell: ColCell = { title: '' },
  rowspan = 1,
): ColumnRows {
  const grid = buildHeaderGrid(rows);
  const at = side === 'above' ? row : row + Math.max(1, Math.round(rowspan));
  const next = cloneRows(rows);
  const width = Math.max(grid.width, 1);
  const created: ColCell[] = [];

  for (let slot = 0; slot < width; slot += 1) {
    // 有单元格从上方跨过这条插入线 → 只把它的 rowspan 加一，不新建
    let spanning: SlotInfo | undefined;
    for (let r = 0; r < at; r += 1) {
      const info = grid.slots[r]?.[slot];
      if (info && info.row < at && info.row + info.rowspan > at) { spanning = info; break; }
    }
    if (spanning) {
      patchCell(next, spanning.row, spanning.col, { rowspan: num(next[spanning.row]![spanning.col]!.rowspan, 1) + 1 });
      continue;
    }
    const src = grid.slots[Math.min(at, rows.length - 1)]?.[slot];
    const span = src ? Math.max(1, Math.round(num(next[src.row]![src.col]!.colspan, 1))) : 1;
    const partWidth = src ? num(next[src.row]![src.col]!.width, 0) / span : 0;
    const fresh: ColCell = { ...cell };
    if (partWidth > 0) fresh.width = Math.round(partWidth * 2) / 2;
    created.push(fresh);
  }

  next.splice(at, 0, created);
  return next;
}

/** 删除一行表头；跨行单元格会把剩余跨度下移，返回新的 rows */
export function deleteRow(rows: ColumnRows, row: number): ColumnRows | null {
  if (rows.length <= 1) return null;
  const grid = buildHeaderGrid(rows);
  const next = cloneRows(rows);

  // 1) 从上方跨过被删行的单元格：跨度减一
  for (let r = 0; r < row; r += 1) {
    for (const info of grid.origins[r] ?? []) {
      if (info.row + info.rowspan > row) {
        patchCell(next, r, info.col, { rowspan: Math.max(1, info.rowspan - 1) });
      }
    }
  }

  // 2) 被删行 origin 且跨到下面：剩余部分搬到下一行
  const moved: Array<{ slot: number; cell: ColCell }> = [];
  for (const info of grid.origins[row] ?? []) {
    if (info.rowspan > 1) {
      moved.push({ slot: info.slot, cell: { ...next[row]![info.col]!, rowspan: info.rowspan - 1 } });
    }
  }

  next.splice(row, 1);

  for (const item of moved.sort((a, b) => a.slot - b.slot)) {
    const g = buildHeaderGrid(next);
    const targetRow = Math.min(row, next.length - 1);
    const at = insertIndexAt(g, targetRow, item.slot);
    next[targetRow]!.splice(at ?? next[targetRow]!.length, 0, item.cell);
  }

  return next;
}

/** 合并矩形内的表头单元格，左上角单元格接管跨度；范围不合法时返回 null */
export function mergeCells(rows: ColumnRows, rect: CellRect): { rows: ColumnRows; cell: { row: number; col: number } } | null {
  const grid = buildHeaderGrid(rows);
  const area = expandRect(grid, rect);
  const top = grid.slots[area.row0]?.[area.slot0];
  if (!top || top.row !== area.row0 || top.slot !== area.slot0) return null;
  if (area.row1 === area.row0 && area.slot1 === area.slot0) return null;

  const victims = cellsInRect(grid, area).filter((info) => info !== top);
  if (!victims.length) return null;

  const next = cloneRows(rows);
  // 先算宽度：按首行各槽位对应的单元格宽度累加，合并后保持视觉宽度不变
  let mergedWidth = 0;
  for (let s = area.slot0; s <= area.slot1; s += 1) {
    const info = grid.slots[area.row0]?.[s];
    if (!info) continue;
    mergedWidth += num(next[info.row]![info.col]!.width, 0) / Math.max(1, Math.round(num(next[info.row]![info.col]!.colspan, 1)));
  }

  // 从后往前删，避免下标位移
  const byRow = new Map<number, SlotInfo[]>();
  for (const info of victims) {
    const arr = byRow.get(info.row) ?? [];
    arr.push(info);
    byRow.set(info.row, arr);
  }
  for (const [r, list] of byRow) {
    for (const info of [...list].sort((a, b) => b.col - a.col)) {
      next[r]!.splice(info.col, 1);
    }
  }

  const patch: ColCell = {
    colspan: area.slot1 - area.slot0 + 1,
    rowspan: area.row1 - area.row0 + 1,
  };
  if (mergedWidth > 0) patch.width = Math.round(mergedWidth * 2) / 2;
  patchCell(next, top.row, top.col, patch);
  return { rows: next, cell: { row: top.row, col: top.col } };
}

/** 解开某个单元格的合并，空出来的槽位补空单元格；无需解开时返回 null */
export function splitCell(rows: ColumnRows, row: number, col: number): ColumnRows | null {
  const grid = buildHeaderGrid(rows);
  const info = cellAt(grid, row, col);
  if (!info || (info.colspan === 1 && info.rowspan === 1)) return null;

  const next = cloneRows(rows);
  const width = Math.round(num(next[info.row]![info.col]!.width, 0) / info.colspan);
  for (let r = info.row; r < info.row + info.rowspan; r += 1) {
    for (let s = info.slot; s < info.slot + info.colspan; s += 1) {
      if (r === info.row && s === info.slot) continue;
      const freshness: ColCell = { rowspan: 1, colspan: 1 };
      if (width > 0) freshness.width = Math.round(width * 2) / 2;
      const g = buildHeaderGrid(next);
      const at = insertIndexAt(g, r, s);
      next[r]!.splice(at ?? next[r]!.length, 0, freshness);
    }
  }
  const patch: ColCell = { colspan: 1, rowspan: 1 };
  if (width > 0) patch.width = Math.round(width * 2) / 2;
  patchCell(next, info.row, info.col, patch);
  return next;
}

/** 对矩形内所有单元格写对齐（水平 align / 表头水平 halign / 垂直 vAlign；空串表示清除） */
export function applyAlign(
  rows: ColumnRows,
  rect: CellRect,
  key: 'align' | 'halign' | 'vAlign',
  value: string,
): ColumnRows {
  const grid = buildHeaderGrid(rows);
  const area = expandRect(grid, rect);
  const targets = cellsInRect(grid, area);
  if (!targets.length) return rows;
  const next = cloneRows(rows);
  for (const info of targets) {
    const cell = { ...next[info.row]![info.col]! };
    if (value) cell[key] = value;
    else delete cell[key];
    next[info.row]![info.col] = cell;
  }
  return next;
}

/** 两个相邻槽位对应的数据坐标（用于列宽拖拽）：返回能调整宽度的两个单元格 */
export function adjacentCells(
  rows: ColumnRows,
  slot: number,
): { left: { row: number; col: number }; right: { row: number; col: number } } | null {
  const grid = buildHeaderGrid(rows);
  const leafRow = rows.length - 1;
  const left = grid.slots[leafRow]?.[slot];
  const right = grid.slots[leafRow]?.[slot + 1];
  if (!left || !right) return null;
  // 只支持「表头叶子行里两个单槽位单元格之间」的边界；
  // 行跨单元格占用的槽位无法一对一映射回数据列，直接不给手柄。
  if (left.row !== leafRow || right.row !== leafRow) return null;
  if (left.colspan !== 1 || right.colspan !== 1) return null;
  if (left.slot !== slot || right.slot !== slot + 1) return null;
  return { left: { row: left.row, col: left.col }, right: { row: right.row, col: right.col } };
}
