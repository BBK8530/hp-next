import { codeSvg } from './codes.js';
import {
  defineElement,
  escapeHtml,
  wrapLines,
  pt,
  getField,
  type RenderContext,
  type ElementSegment,
} from '@hp/core';

const UNITLESS = new Set(['font-weight', 'opacity', 'line-height', 'letter-spacing']);

/** 旧引擎的 styler 系列返回 CSS 对象，这里转成内联样式串 */
function cssToInline(css: unknown): string {
  if (!css || typeof css !== 'object') return '';
  return Object.entries(css as Record<string, unknown>)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => {
      const prop = k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
      const val = typeof v === 'number' && !UNITLESS.has(prop) ? `${v}pt` : String(v);
      return `${prop}:${val}`;
    })
    .join(';');
}

const num = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

/** 单元格边框（pt）。测量与 CSS 必须共用同一常量。 */
const CELL_BORDER = 0.5;
/** 亚像素余量（pt/行）：浏览器按设备像素舍入，实测每行比计算值高约 0.24pt。 */
const SUBPIXEL_GUARD = 0.3;

interface ColDef {
  title?: string;
  field?: string;
  width?: number;
  checked?: boolean;
  align?: string;
  colspan?: number;
  rowspan?: number;
  renderFormatter?: string;
  /** 列内容类型：text | sequence（行号）| barcode | qrcode | image */
  tableTextType?: string;
  /** 单元格取值格式化（旧引擎 column.formatter2） */
  formatter2?: string;
  /** 单元格样式（旧引擎 column.styler2） */
  styler2?: string;
  /** 表头单元格样式（旧引擎 column.stylerHeader） */
  stylerHeader?: string;
  barcodeType?: string;
  qrcodeType?: string;
  scale?: number;
  /** 旧引擎的列高，条码列用它撑高 */
  tableColumnHeight?: number;
}

/** 展开 colspan 之后的一个「数据列」 */
interface Slot {
  def?: ColDef;
  field?: string;
  width: number;
  align: string;
  renderFormatter?: string;
  textType: string;
  formatter2?: string;
  styler2?: string;
  stylerHeader?: string;
}

interface Span {
  rowSpan: number;
  colSpan: number;
  hidden: boolean;
  /** 被合并掉的格子指向它的起点（虚拟行下标），跨页时用于补续接单元格 */
  origin?: { r: number; c: number };
}

interface Metrics {
  lineHeight: number;
  cellExtra: number;
  headerHeight: number;
  /** 正文最小行高（来自 tableBodyRowHeight） */
  bodyRowMin: number;
}

function metricsOf(
  fontSize: number,
  pad: number,
  declaredHeader: unknown,
  headerRowCount: number,
  opt?: { bodyRowHeight?: unknown; headerRowHeight?: unknown },
): Metrics {
  const lineHeight = Math.max(1, fontSize * 1.35);
  const cellExtra = pad * 2 + CELL_BORDER + SUBPIXEL_GUARD;
  const perRow = Math.max(num(declaredHeader, 20), num(opt?.headerRowHeight, 0), lineHeight + cellExtra);
  return {
    lineHeight,
    cellExtra,
    headerHeight: perRow * Math.max(1, headerRowCount),
    bodyRowMin: num(opt?.bodyRowHeight, 0),
  };
}

function headerRowsOf(raw: unknown): ColDef[][] {
  if (!Array.isArray(raw) || !raw.length) return [];
  return Array.isArray((raw as unknown[])[0]) ? (raw as ColDef[][]) : [raw as ColDef[]];
}

function slotsOf(headerRows: ColDef[][], totalWidth: number): Slot[] {
  const last = (headerRows[headerRows.length - 1] ?? []).filter((c) => c && c.checked !== false);
  const slots: Slot[] = [];
  for (const c of last) {
    const span = Math.max(1, Math.round(num(c.colspan, 1)));
    for (let k = 0; k < span; k++) {
      slots.push({
        def: k === 0 ? c : undefined,
        field: k === 0 ? c.field : undefined,
        width: num(c.width, 0),
        align: String(c.align ?? 'left'),
        renderFormatter: k === 0 ? c.renderFormatter : undefined,
        // 旧引擎的序号列靠 tableTextType === 'sequence' 判定，不是「无 field」——
        // template3 的「备注」列同样无 field，但它是 'text'，旧引擎留空。
        textType: String(c.tableTextType ?? 'text'),
        formatter2: k === 0 ? c.formatter2 : undefined,
        styler2: k === 0 ? c.styler2 : undefined,
        stylerHeader: k === 0 ? c.stylerHeader : undefined,
      });
    }
  }
  const sum = slots.reduce((s, x) => s + (x.width || 0), 0);
  const even = totalWidth / (slots.length || 1);
  for (const s of slots) s.width = sum > 0 ? ((s.width || 0) / sum) * totalWidth : even;
  return slots;
}

function computeSpans(
  rows: Record<string, unknown>[],
  slots: Slot[],
  mergeFn: ((...args: unknown[]) => unknown) | undefined,
  data: Record<string, unknown>,
): Span[][] {
  const R = rows.length;
  const C = slots.length;
  const grid: Span[][] = Array.from({ length: R }, () =>
    Array.from({ length: C }, () => ({ rowSpan: 1, colSpan: 1, hidden: false })),
  );
  if (!mergeFn) return grid;

  for (let i = 0; i < R; i++) {
    for (let j = 0; j < C; j++) {
      if (grid[i]![j]!.hidden) continue;
      let out: unknown;
      try {
        out = mergeFn(rows[i], slots[j]!.def ?? { field: slots[j]!.field }, j, i, rows, data);
      } catch {
        out = [1, 1];
      }
      const arr = Array.isArray(out) ? out : [1, 1];
      const rs = Math.trunc(num(arr[0], 1));
      const cs = Math.trunc(num(arr[1], 1));
      if (rs === 0 || cs === 0) {
        grid[i]![j] = { rowSpan: 0, colSpan: 0, hidden: true };
        continue;
      }
      const rowSpan = Math.max(1, Math.min(rs, R - i));
      const colSpan = Math.max(1, Math.min(cs, C - j));
      grid[i]![j] = { rowSpan, colSpan, hidden: false };
      for (let r = i; r < i + rowSpan; r++) {
        for (let c = j; c < j + colSpan; c++) {
          if (r === i && c === j) continue;
          grid[r]![c] = { rowSpan: 0, colSpan: 0, hidden: true, origin: { r: i, c: j } };
        }
      }
    }
  }
  return grid;
}

interface CellPaint {
  html: string;
  height: number;
  /** 该格折行后的文本行；非文本格（renderFormatter）为空 */
  lines: string[];
  /** 能否按行切分（决定这一行能否跨页拆） */
  splittable: boolean;
  /** styler2 + rowStyler 合并后的内联样式 */
  style: string;
}

function paintCell(
  row: Record<string, unknown>,
  slot: Slot,
  rowIndex: number,
  ctx: RenderContext,
  m: Metrics,
  pad: number,
  fontSize: number,
  rows: Record<string, unknown>[],
): CellPaint {
  const rawValue = slot.field ? row[slot.field] : undefined;

  // 列级样式：styler2(value, row, index, options)，旧引擎签名一致
  const styles: string[] = [];
  if (slot.styler2) {
    const fn = ctx.compile?.(slot.styler2);
    if (fn) {
      try {
        const css = cssToInline(fn(rawValue, row, rowIndex, ctx.options));
        if (css) styles.push(css);
      } catch {
        /* 样式失败不影响内容 */
      }
    }
  }
  const style = styles.join(';');
  // 列内容类型：旧引擎支持 sequence / barcode / qrcode / image
  if (slot.textType === 'sequence') {
    const text = String(rowIndex + 1);
    return { html: escapeHtml(text), height: m.lineHeight + m.cellExtra, lines: [text], splittable: true, style };
  }
  if (slot.textType === 'image') {
    const src = String(rawValue ?? '');
    return {
      html: src ? `<img src="${escapeHtml(src)}" style="max-width:100%;max-height:100%"/>` : '',
      height: m.lineHeight + m.cellExtra,
      lines: [],
      splittable: false,
      style,
    };
  }
  if (slot.textType === 'barcode' || slot.textType === 'qrcode') {
    const text = rawValue === undefined || rawValue === null ? '' : String(rawValue);
    const svg = codeSvg(text, {
      symbology: String(
        slot.def?.barcodeType ?? slot.def?.qrcodeType ?? (slot.textType === 'qrcode' ? 'qrcode' : 'code128'),
      ),
      scale: num(slot.def?.scale, 2),
    });
    return {
      html: svg ?? escapeHtml(text),
      // 旧引擎用 tableColumnHeight 撑高条码行，默认 30pt
      height: Math.max(m.lineHeight + m.cellExtra, num(slot.def?.tableColumnHeight, 30)),
      lines: [],
      splittable: false,
      style,
    };
  }

  // formatter2(value, row, index, options)：只改值，不改渲染方式
  let value = rawValue;
  if (slot.formatter2) {
    const fn = ctx.compile?.(slot.formatter2);
    if (fn) {
      try {
        value = fn(rawValue, row, rowIndex, ctx.options);
      } catch {
        /* 保持原值 */
      }
    }
  }

  if (slot.renderFormatter) {
    const fn = ctx.compile?.(slot.renderFormatter);
    if (fn) {
      try {
        const out = fn(value, row, rowIndex, ctx.options, rows, ctx.data);
        if (out !== undefined && out !== null && out !== '') {
          const html =
            typeof out === 'object'
              ? String((out as { outerHTML?: string }).outerHTML ?? out)
              : String(out);
          const measured = ctx.measureHtml?.(html, Math.max(1, slot.width - pad * 2), fontSize);
          return { html, height: measured ?? m.lineHeight + m.cellExtra, lines: [], splittable: false, style };
        }
      } catch {
        // 降级为纯文本
      }
    }
  }

  const text = value === undefined || value === null ? '' : String(value);
  const wrapped = wrapLines(text, { fontSize }, Math.max(1, slot.width - pad * 2), ctx.measurer);
  const lines = wrapped.length ? wrapped : [''];
  return {
    html: lines.map((l) => escapeHtml(l)).join('<br/>'),
    height: lines.length * m.lineHeight + m.cellExtra,
    lines,
    splittable: true,
    style,
  };
}

/**
 * 渲染行（虚拟行）。
 *
 * 为什么需要这一层：一个数据行可能因为内容超高被拆到多页，
 * 拆完以后「页」和「行」不再是 1:1。把「可渲染的最小单元」显式建出来，
 * 分页与 HTML 生成都只认这个单位，逻辑就不会互相打结。
 */
interface VRow {
  /** 来源数据行下标 */
  src: number;
  spans: Span[];
  cells: CellPaint[];
  height: number;
  /** 被拆成了第几段（1-based），用于排查；不影响渲染 */
  chunk?: { index: number; total: number };
  /** 超高且无法拆（如含 renderFormatter 的格）→ 独占一页并告警 */
  oversized?: boolean;
}

function buildVRows(
  src: {
    rows: Record<string, unknown>[];
    slots: Slot[];
    grid: Span[][];
    paints: CellPaint[][];
    rowHeights: number[];
    m: Metrics;
  },
  usable: number | undefined,
): VRow[] {
  const { rows, slots, grid, paints, rowHeights, m } = src;
  const vrows: VRow[] = [];
  const srcToV: number[] = [];

  for (let ri = 0; ri < rows.length; ri++) {
    const spans = grid[ri]!;
    const cells = paints[ri]!;
    const height = rowHeights[ri]!;
    srcToV[ri] = vrows.length;

    const hasMerge = spans.some((s) => s.hidden || s.rowSpan > 1);
    const allSplittable = spans.every((s, ci) => s.hidden || cells[ci]!.splittable);
    const needSplit = usable !== undefined && height > usable + 1e-6;

    if (needSplit && !hasMerge && allSplittable) {
      // 按「每格最多能放几行」切段，段高必然 ≤ 可用高度
      const maxLines = Math.max(1, Math.floor((usable - m.cellExtra) / m.lineHeight));
      const perCell = slots.map((_, ci) => (spans[ci]!.hidden ? [''] : cells[ci]!.lines));
      const chunkCount = Math.max(1, ...perCell.map((l) => Math.ceil(l.length / maxLines)));
      for (let k = 0; k < chunkCount; k++) {
        const chunkCells: CellPaint[] = perCell.map((lines, ci) => {
          const slice = lines.slice(k * maxLines, (k + 1) * maxLines);
          return {
            html: slice.map((l) => escapeHtml(l)).join('<br/>'),
            height: slice.length * m.lineHeight + m.cellExtra,
            lines: slice,
            splittable: true,
            style: cells[ci]!.style,
          };
        });
        vrows.push({
          src: ri,
          spans: slots.map(() => ({ rowSpan: 1, colSpan: 1, hidden: false })),
          cells: chunkCells,
          height: Math.max(m.lineHeight + m.cellExtra, ...chunkCells.map((c) => c.height)),
          chunk: { index: k + 1, total: chunkCount },
        });
      }
      continue;
    }

    vrows.push({
      src: ri,
      spans,
      cells,
      height,
      ...(needSplit ? { oversized: true } : {}),
    });
  }

  // 合并格的 origin 是原始行下标，翻译成虚拟行下标
  for (const vr of vrows) {
    for (const s of vr.spans) {
      if (s.hidden && s.origin) s.origin = { r: srcToV[s.origin.r] ?? s.origin.r, c: s.origin.c };
    }
  }
  return vrows;
}

/** 合并块：被 rowspan 串起来的行必须整块出现在同一页 */
function rowBlocks(spansOf: Span[][]): number[][] {
  const R = spansOf.length;
  const parent = Array.from({ length: R }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  for (let i = 0; i < R; i++) {
    for (const s of spansOf[i]!) {
      if (s.hidden || s.rowSpan <= 1) continue;
      for (let r = i; r < Math.min(R, i + s.rowSpan); r++) union(i, r);
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < R; i++) {
    const root = find(i);
    const list = groups.get(root) ?? [];
    list.push(i);
    groups.set(root, list);
  }
  return [...groups.values()].sort((a, b) => a[0]! - b[0]!);
}

function theadHtml(
  headerRows: ColDef[][],
  m: Metrics,
  fontSize: number,
  pad: number,
  border: string,
  headerStyles: string[] = [],
): string {
  if (!headerRows.length) return '';
  const base = `padding:${pad}pt;font-size:${fontSize}pt;line-height:${m.lineHeight}pt;border:${CELL_BORDER}pt solid ${border};box-sizing:border-box;font-weight:700;text-align:center;background:#f5f5f5`;
  let colCursor = 0;
  const rows = headerRows
    .map((row) => {
      colCursor = 0;
      const cells = row
        .filter((c) => c && c.checked !== false)
        .map((c) => {
          const cs = Math.max(1, Math.round(num(c.colspan, 1)));
          const rs = Math.max(1, Math.round(num(c.rowspan, 1)));
          const attrs = `${cs > 1 ? ` colspan="${cs}"` : ''}${rs > 1 ? ` rowspan="${rs}"` : ''}`;
          const title = escapeHtml(c.title ?? '').replace(/&lt;br\s*\/?&gt;/gi, '<br/>');
          const extra = headerStyles[colCursor] ?? '';
          colCursor += cs;
          return `<th${attrs} style="${base};${extra}">${title}</th>`;
        })
        .join('');
      return `<tr>${cells}</tr>`;
    })
    .join('');
  return `<thead>${rows}</thead>`;
}

function tableHtml(
  slots: Slot[],
  vrows: VRow[],
  rowIndexes: number[],
  headerRows: ColDef[][],
  opts: { showHeader: boolean; fontSize: number; pad: number; border: string; m: Metrics; headerStyles?: string[] },
): string {
  const { fontSize, pad, border, m } = opts;
  const tdStyle = (align: string) =>
    `padding:${pad}pt;font-size:${fontSize}pt;line-height:${m.lineHeight}pt;border:${CELL_BORDER}pt solid ${border};box-sizing:border-box;text-align:${align};vertical-align:middle`;

  const colgroup = `<colgroup>${slots.map((s) => `<col style="width:${s.width}pt">`).join('')}</colgroup>`;
  const pageStart = rowIndexes[0] ?? 0;
  const pageEnd = rowIndexes[rowIndexes.length - 1] ?? 0;

  const body = rowIndexes
    .map((vi) => {
      const vr = vrows[vi]!;
      const cells: string[] = [];
      let skipUntil = -1;
      for (let ci = 0; ci < vr.spans.length; ci++) {
        if (ci <= skipUntil) continue;
        const span = vr.spans[ci]!;

        if (!span.hidden) {
          // 跨页时把 rowspan 截断到本页末行，下一页补续接单元格
          const rowSpan = Math.min(vi + span.rowSpan - 1, pageEnd) - vi + 1;
          const attrs = `${span.colSpan > 1 ? ` colspan="${span.colSpan}"` : ''}${rowSpan > 1 ? ` rowspan="${rowSpan}"` : ''}`;
          cells.push(
            `<td${attrs} style="${tdStyle(slots[ci]!.align)};height:${vr.height}pt;${vr.cells[ci]!.style}">${vr.cells[ci]!.html}</td>`,
          );
          if (span.colSpan > 1) skipUntil = ci + span.colSpan - 1;
          continue;
        }

        const o = span.origin;
        if (!o || o.r >= pageStart || vi !== pageStart) continue;
        const originVr = vrows[o.r]!;
        const originSpan = originVr.spans[o.c]!;
        const rowSpan = Math.min(o.r + originSpan.rowSpan - 1, pageEnd) - vi + 1;
        const attrs = `${originSpan.colSpan > 1 ? ` colspan="${originSpan.colSpan}"` : ''}${rowSpan > 1 ? ` rowspan="${rowSpan}"` : ''}`;
        cells.push(`<td${attrs} style="${tdStyle(slots[o.c]!.align)};${originVr.cells[o.c]!.style}">${originVr.cells[o.c]!.html}</td>`);
        if (originSpan.colSpan > 1) skipUntil = ci + originSpan.colSpan - 1;
      }
      return `<tr>${cells.join('')}</tr>`;
    })
    .join('');

  return `<table style="width:100%;border-collapse:collapse;table-layout:fixed;font-family:inherit">${colgroup}${
    opts.showHeader ? theadHtml(headerRows, m, fontSize, pad, border, opts.headerStyles) : ''
  }<tbody>${body}</tbody></table>`;
}

/** 一次把「列 / 合并 / 行高 / 折行」算出来，render 与 paginate 复用 */
function build(ctx: RenderContext) {
  const o = ctx.options;
  const pad = num(o.cellPadding, 2);
  const fontSize = num(o.fontSize, 8);
  const rows = (getField(ctx.data, o.field as string) as Record<string, unknown>[]) ?? [];
  const headerRows = headerRowsOf(o.columns);
  const slots = slotsOf(headerRows, ctx.width as number);
  const m = metricsOf(fontSize, pad, o.headerHeight, headerRows.length, {
    bodyRowHeight: o.tableBodyRowHeight,
    headerRowHeight: o.tableHeaderRowHeight,
  });

  const mergeFn = typeof o.rowsColumnsMerge === 'string' ? ctx.compile?.(o.rowsColumnsMerge) : undefined;
  const grid = computeSpans(rows, slots, mergeFn, ctx.data);

  const paints: CellPaint[][] = rows.map((row, ri) =>
    slots.map((slot, ci) => {
      if (grid[ri]![ci]!.hidden) return { html: '', height: 0, lines: [], splittable: true, style: '' };
      return paintCell(row, slot, ri, ctx, m, pad, fontSize, rows);
    }),
  );

  const rowHeights = rows.map((_, ri) => {
    let h = Math.max(m.lineHeight + m.cellExtra, m.bodyRowMin);
    for (let ci = 0; ci < slots.length; ci++) {
      const span = grid[ri]![ci]!;
      if (span.hidden || span.rowSpan > 1) continue;
      h = Math.max(h, paints[ri]![ci]!.height);
    }
    return h;
  });
  for (let ri = 0; ri < rows.length; ri++) {
    for (let ci = 0; ci < slots.length; ci++) {
      const span = grid[ri]![ci]!;
      if (span.hidden || span.rowSpan <= 1) continue;
      const end = Math.min(rows.length, ri + span.rowSpan);
      let sum = 0;
      for (let r = ri; r < end; r++) sum += rowHeights[r]!;
      const need = paints[ri]![ci]!.height;
      if (sum < need) rowHeights[end - 1] = rowHeights[end - 1]! + (need - sum);
    }
  }

  // rowStyler(row, index) -> CSS：旧引擎是行级样式，这里折进该行每个单元格
  const rowStylerFn = typeof o.rowStyler === 'string' ? ctx.compile?.(o.rowStyler) : undefined;
  if (rowStylerFn) {
    rows.forEach((row, ri) => {
      let css = '';
      try {
        css = cssToInline(rowStylerFn(row, ri));
      } catch {
        /* 样式失败不影响内容 */
      }
      if (css) for (const c of paints[ri]!) c.style = [c.style, css].filter(Boolean).join(';');
    });
  }

  // stylerHeader(column) -> CSS
  const headerStyles: string[] = [];
  let lastHeaderStyle = '';
  for (const slot of slots) {
    if (slot.stylerHeader) {
      const fn = ctx.compile?.(slot.stylerHeader);
      if (fn) {
        try {
          lastHeaderStyle = cssToInline(fn(slot.def ?? { field: slot.field }));
        } catch {
          /* 忽略 */
        }
      }
    }
    headerStyles.push(lastHeaderStyle);
  }

  const warnings: string[] = [];

  return {
    rows,
    headerRows,
    slots,
    m,
    grid,
    paints,
    rowHeights,
    pad,
    fontSize,
    border: String(o.borderColor ?? '#000'),
    headerStyles,
    warnings,
  };
}

/**
 * 表格：两阶段分页（先测量、再切分）。
 *
 * 超高行的策略（`rowOverflow`）：
 *   - `split`（默认）：按单元格文本行拆到多页，内容一点不丢，不加续接标记。
 *   - `warn`：保持整行不拆，独占一页并溢出，同时告警。
 * 含 `renderFormatter` 的格无法按行切，自动退化为 `warn`。
 */
export const tableElement = defineElement({
  type: 'table',
  name: '表格',
  group: '基础',
  defaultOptions: {
    fontSize: 8,
    borderColor: '#000000',
    tableHeaderRepeat: 'true',
    cellPadding: 2,
    rowOverflow: 'split',
  },
  schema: [
    { kind: 'field', key: 'field', label: '数据字段', control: { type: 'field-picker' } },
    { kind: 'field', key: 'columns', label: '列定义', control: { type: 'columns-editor' } },
    { kind: 'field', key: 'fontSize', label: '字号', control: { type: 'number', suffix: 'pt', min: 4, max: 24, step: 0.5 } },
    {
      kind: 'field',
      key: 'rowOverflow',
      label: '超高行',
      control: {
        type: 'select',
        options: [
          { label: '拆到多页（不丢内容）', value: 'split' },
          { label: '整行保留并告警', value: 'warn' },
        ],
      },
    },
    {
      kind: 'field',
      key: 'rowsColumnsMerge',
      label: '合并函数',
      control: {
        type: 'code',
        lang: 'js',
        signature: '(row, col, colIndex, rowIndex, tableData, printData) => [rowSpan, colSpan]',
      },
    },
    { kind: 'field', key: 'tableHeaderRepeat', label: '每页重复表头', control: { type: 'switch' } },
  ],
  render(ctx: RenderContext) {
    const b = build(ctx);
    const vrows = buildVRows(b, undefined); // 单页渲染不切分
    return {
      html: tableHtml(b.slots, vrows, vrows.map((_, i) => i), b.headerRows, {
        showHeader: true,
        fontSize: b.fontSize,
        pad: b.pad,
        border: b.border,
        m: b.m,
        headerStyles: b.headerStyles,
      }),
      breakable: true,
    };
  },
  paginate(ctx: RenderContext, { usableHeight }): ElementSegment[] {
    const b = build(ctx);
    const repeatHeader = String(ctx.options.tableHeaderRepeat ?? 'true') !== 'false';
    const usable = Math.max(0, (usableHeight as number) - b.m.headerHeight);
    const policy = String(ctx.options.rowOverflow ?? 'split');
    const vrows = buildVRows(b, policy === 'warn' ? undefined : usable);

    if (!vrows.length) {
      return [
        {
          html: tableHtml(b.slots, vrows, [], b.headerRows, {
            showHeader: true,
            fontSize: b.fontSize,
            pad: b.pad,
            border: b.border,
            m: b.m,
            headerStyles: b.headerStyles,
          }),
          height: pt(b.m.headerHeight),
        },
      ];
    }

    const blocks = rowBlocks(vrows.map((v) => v.spans));

    /**
     * 合并块整块不拆页；块比一页还高时退化为按行切，由 tableHtml 在页边界
     * 截断 rowspan 并补续接单元格。
     */
    const pages: number[][] = [];
    let cur: number[] = [];
    let used = 0;
    const flush = () => {
      if (cur.length) {
        pages.push(cur);
        cur = [];
        used = 0;
      }
    };
    for (const block of blocks) {
      const blockH = block.reduce((sum, vi) => sum + vrows[vi]!.height, 0);
      if (blockH <= usable + 1e-6) {
        if (cur.length && used + blockH > usable + 1e-6) flush();
        cur.push(...block);
        used += blockH;
      } else {
        for (const vi of block) {
          const rh = vrows[vi]!.height;
          if (cur.length && used + rh > usable + 1e-6) flush();
          cur.push(vi);
          used += rh;
        }
      }
    }
    flush();
    const groups = pages.length ? pages : [[]];

    return groups.map((rowIndexes, gi) => {
      const bodyH = rowIndexes.reduce((s, vi) => s + vrows[vi]!.height, 0);
      const withHeader = gi === 0 || repeatHeader;

      const warnings: string[] = [];
      if (bodyH > usable + 1e-6) {
        const worst = rowIndexes.reduce((a, b2) => (vrows[b2]!.height > vrows[a]!.height ? b2 : a), rowIndexes[0]!);
        const vr = vrows[worst]!;
        warnings.push(
          `第 ${vr.src + 1} 行高 ${vr.height.toFixed(1)}pt 超过整页可用高度 ${usable.toFixed(1)}pt，` +
            `已独占一页并溢出 ${(bodyH - usable).toFixed(1)}pt` +
            (vr.cells.some((c) => !c.splittable) ? '（含 renderFormatter 单元格，无法按行拆分）' : ''),
        );
      }

      return {
        html: tableHtml(b.slots, vrows, rowIndexes, b.headerRows, {
          showHeader: withHeader,
          fontSize: b.fontSize,
          pad: b.pad,
          border: b.border,
          m: b.m,
          headerStyles: b.headerStyles,
        }),
        height: pt(bodyH + (withHeader ? b.m.headerHeight : 0)),
        warnings: [...(gi === 0 ? b.warnings : []), ...warnings],
      };
    });
  },
});
