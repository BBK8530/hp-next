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

/**
 * 行数组 → 写回 options.columns 的形态。
 *
 * 只有一层时保持单层数组（新增表格默认就是扁平 columns）；但一旦操作把行数变成
 * 多行（表头右键「插入行」），扁平结构无法表达第二行，必须升级成二维嵌套，
 * 否则 `fromColumnRows(rows, false)` 只返回 rows[0]、新增行被整行丢弃。
 */
export function fromColumnRows(rows: ColumnRows, nested: boolean): unknown {
  if (nested || rows.length > 1) return rows;
  return rows[0] ?? [];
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

/** 宽度对齐到 0.5pt（设计器统一取整粒度），避免 161.875 这类小数越积越乱 */
const snapHalf = (v: number): number => Math.round(v * 2) / 2;

/**
 * 清掉没有任何单元格的表头行（至少保留一行）。
 *
 * 删列/合并把某一行表头删空后如果不收拾，数据里会留一个空数组：
 * 渲染时它是个空 `<tr>`，后续「插入行/列」又会把它当正常行补格，
 * 于是列数彻底对不上。
 */
function pruneEmptyRows(rows: ColumnRows): ColumnRows {
  const kept = rows.filter((row) => row.length > 0);
  if (!kept.length) return rows.slice(0, 1);
  // 行少了，跨行数要跟着收敛，否则数据里会出现「跨 3 行的单元格只剩 2 行」
  return kept.map((row) => row.map((cell) => {
    const rs = Math.max(1, Math.round(num(cell.rowspan, 1)));
    return rs > kept.length ? { ...cell, rowspan: kept.length } : cell;
  }));
}

/** 某槽位的「实际列宽」：取最下层（叶子行）里覆盖该槽位的单元格宽度。
 *
 * 上层跨列单元格上写的 width 经常是过期的（比如 `商品信息` 写着 240，
 * 而它盖住的三个叶子列是 277.5/161.875/115.625）。新行/新列要跟真实列宽对齐，
 * 所以宽度一律从叶子行取，取不到才退回 origin 自己的 width/colspan。
 */
export function columnWidthAt(grid: HeaderGrid, rows: ColumnRows, slot: number): number {
  for (let r = rows.length - 1; r >= 0; r -= 1) {
    const info = grid.slots[r]?.[slot];
    if (!info) continue;
    const w = num(rows[info.row]?.[info.col]?.width, 0);
    if (w > 0) return w / Math.max(1, info.colspan);
  }
  return 0;
}

/**
 * 在指定槽位前插入一列（各表头行同步），返回新的 rows。
 *
 * **每一行都必须落一个单元格**（或者因为插入线落在该行的跨列单元格内部而扩它的
 * colspan），否则各行的列数就不一样了：渲染时列组按叶子行生成，上层多出来的 td
 * 会挤到最后一列，表现为「插入一列后最后一列宽度变 0、表头两行错位」。
 *
 * 之前的写法用 `slots[r][beforeSlot]` 拿单元格并按下标去 `splice`，遇到 rowspan
 * 跨过来的单元格时拿到的是**上层行的对象**，只能整体跳过 —— 于是下层行没补格。
 */
export function insertColumn(rows: ColumnRows, beforeSlot: number, cell: ColCell = { title: '' }): ColumnRows {
  const grid = buildHeaderGrid(rows);
  const next = cloneRows(rows);
  const at = Math.max(0, Math.min(beforeSlot, grid.width));
  const grown = new Set<SlotInfo>();

  for (let r = 0; r < next.length; r += 1) {
    if (!next[r]!.length) continue; // 空表头行没有列结构，补格只会让它更错
    const covering = at < grid.width ? grid.slots[r]?.[at] : undefined;
    if (covering && covering.slot < at) {
      // 插入线落在这个跨列单元格内部：整块加宽一格（同一单元格只加一次）
      if (!grown.has(covering)) {
        grown.add(covering);
        patchCell(next, covering.row, covering.col, {
          colspan: Math.max(1, Math.round(num(next[covering.row]![covering.col]!.colspan, 1))) + 1,
        });
      }
      continue;
    }
    // 插在该行「第一个起始槽位 >= at」的单元格之前；没有就补到行尾
    const idx = insertIndexAt(grid, r, at);
    next[r]!.splice(idx ?? next[r]!.length, 0, { ...cell });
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
  return pruneEmptyRows(next);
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
    // 宽度按**真实列宽**给：上层跨列单元格上的 width 常常是过期的，
    // 直接 width/colspan 会让新行变成 80/80/80 这种跟下面列对不上的值。
    const partWidth = columnWidthAt(grid, rows, slot);
    const fresh: ColCell = { ...cell };
    if (partWidth > 0) fresh.width = snapHalf(partWidth);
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

  return pruneEmptyRows(next);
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
  // 先算宽度：按各槽位的**真实列宽**累加，合并后保持视觉宽度不变
  let mergedWidth = 0;
  for (let s = area.slot0; s <= area.slot1; s += 1) mergedWidth += columnWidthAt(grid, rows, s);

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
  if (mergedWidth > 0) patch.width = snapHalf(mergedWidth);
  patchCell(next, top.row, top.col, patch);
  return { rows: pruneEmptyRows(next), cell: { row: top.row, col: top.col } };
}

/** 解开某个单元格的合并，空出来的槽位补空单元格；无需解开时返回 null */
export function splitCell(rows: ColumnRows, row: number, col: number): ColumnRows | null {
  const grid = buildHeaderGrid(rows);
  const info = cellAt(grid, row, col);
  if (!info || (info.colspan === 1 && info.rowspan === 1)) return null;

  const next = cloneRows(rows);
  const fallback = num(next[info.row]![info.col]!.width, 0) / info.colspan;
  // 先把要拆出来的每一列的宽度量好（用拆之前的网格量，跨列单元格的 width 往往过期）
  const widths: number[] = [];
  for (let s = info.slot; s < info.slot + info.colspan; s += 1) {
    widths.push(snapHalf(columnWidthAt(grid, rows, s) || fallback));
  }

  // ① 先把自己缩回 1×1。顺序很关键：如果先补空格子再缩，
  //    网格里它仍然占着那几个槽位，补出来的格子会被挤到后面，列宽/顺序都会错。
  const patch: ColCell = { colspan: 1, rowspan: 1 };
  if (widths[0]! > 0) patch.width = widths[0]!;
  patchCell(next, info.row, info.col, patch);

  // ② 再逐槽位补空单元格（每补一个都重算网格，保证按槽位顺序落位）
  //    rowspan 也要补：下层的空格子跟本行同列，宽度也取同一列。
  for (let r = info.row; r < info.row + info.rowspan; r += 1) {
    for (let i = 0; i < info.colspan; i += 1) {
      if (r === info.row && i === 0) continue;
      const fresh: ColCell = { rowspan: 1, colspan: 1 };
      if (widths[i]! > 0) fresh.width = widths[i]!;
      const g = buildHeaderGrid(next);
      const at = insertIndexAt(g, r, info.slot + i);
      next[r]!.splice(at ?? next[r]!.length, 0, fresh);
    }
  }
  return pruneEmptyRows(next);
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
  // 只支持单槽位单元格之间的边界：
  // - 跨列单元格（colspan>1）的 width 是「几列之和」，拖它没法一对一落到列宽，拒绝；
  // - 跨行单元格（rowspan>1，origin 在上层行）的 width 就是这一列宽，**允许**——
  //   否则 rowspan 表头盖住的那些列边界上根本没有手柄。
  if (left.colspan !== 1 || right.colspan !== 1) return null;
  if (left.row === right.row && left.col === right.col) return null;
  return { left: { row: left.row, col: left.col }, right: { row: right.row, col: right.col } };
}
