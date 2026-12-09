import { renderCodeView } from './code-view.js';
import {
  fontSizeOptions,
  lineHeightOptions,
  tableBorderOptions,
  tableCellBorderOptions,
  tableHeaderFontSizeOptions,
} from './legacy-controls.js';
import {
  defineElement,
  escapeHtml,
  wrapLines,
  pt,
  getField,
  LINE_RATIO,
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
/**
 * 每行最小高度（pt）—— print-lock.css 里 `.hiprint-printElement-tableTarget td { height: 18pt }`。
 *
 * 它才是「表格行高」的真正来源：字号只有 9pt、行高 9.75pt，单行内容撑到 9.75pt 就够，
 * 是这条 `height` 把行撑到 18pt。不复刻它，行高会矮 8pt 一行，一页能多装十几行。
 */
const ROW_MIN = 18;
/**
 * 表格外框的盒子高度（pt）。
 *
 * 旧引擎的 table 默认带 1px 实线外框（`print-lock.css` 的 `-border-all`），
 * 在 `border-collapse: collapse` 下这 1px 上下各分一半，整个表格盒子比
 * 「各行高度之和」高 1px = 0.75pt。我们只画单元格边框、table 本身没有边框，
 * 盒子就矮这 0.75pt —— 单页表格后面的元素整体上移 0.74pt
 * （biz-delivery-note 1 张表 0.74pt、biz-edge-dirty 2 张表累计 1.43pt）。
 */
const TABLE_FRAME = 0.75;

interface ColDef {
  title?: string;
  field?: string;
  width?: number;
  checked?: boolean;
  align?: string;
  /** 表头水平对齐，优先于 align（旧引擎 `t.halign || t.align`） */
  halign?: string;
  /** 垂直对齐，表头与正文都生效（旧引擎 `t.vAlign && css("vertical-align")`） */
  vAlign?: string;
  /** 列级左右内边距（pt），覆盖全局 cellPadding */
  paddingLeft?: number;
  paddingRight?: number;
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
  /** 条码列格式（旧引擎 column.tableBarcodeMode，默认 CODE128A） */
  tableBarcodeMode?: string;
  /** 二维码列容错率（旧引擎 column.tableQRCodeLevel） */
  tableQRCodeLevel?: number;
  /** 码列是否在图形下方显示码值（旧引擎 column.showCodeTitle） */
  showCodeTitle?: boolean;
  /** 条码颜色（旧引擎 column.barColor） */
  barColor?: string;
  /** 条码条宽（旧引擎 column.barWidth） */
  barWidth?: number;
  /** 旧引擎的列高，条码列用它撑高 */
  tableColumnHeight?: number;
  /** 汇总方式：count / sum / avg / min / max / text */
  tableSummary?: string;
  /** 汇总标题；undefined/true 用默认（计数:/合计:），字符串按自定义，false 隐藏 */
  tableSummaryTitle?: string | boolean;
  tableSummaryAlign?: string;
  tableSummaryColspan?: number;
  /** 小数位，默认 2 */
  tableSummaryNumFormat?: number;
  /** 自定义汇总单元格（返回 HTML） */
  tableSummaryFormatter?: string;
  tableSummaryText?: string;
}

/** 展开 colspan 之后的一个「数据列」 */
interface Slot {
  def?: ColDef;
  field?: string;
  width: number;
  align: string;
  /** 表头水平对齐（halign ?? align ?? center） */
  halign: string;
  /** 垂直对齐，默认 middle */
  vAlign: string;
  /** 列级左右内边距，未设时回落全局 cellPadding */
  padLeft?: number;
  padRight?: number;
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
  /**
   * 显式声明了 `tableBodyRowHeight` 时的**固定**行高（null = 没声明，按内容算）。
   *
   * 旧引擎把它当 CSS 强写在 td 上（`td:not([rowspan]) { height: Npt }`），
   * 内容再高也不撑开 —— 详见 `metricsOf` 里的说明。
   */
  bodyRowFixed: number | null;
  /**
   * 表尾（tfoot 汇总行）的高度。
   *
   * 旧引擎的 tfoot `<td>` 不写 height，靠 print-lock.css 的 `td { height: 18pt }` 兜底 ——
   * 所以它**不吃** `tableBodyRowHeight`，恒为 `max(18, 一行文字)`。
   * 我们按 `lineHeight + cellExtra`（9pt 字号下 = 10.55pt）预留，整张表就矮 7.45pt，
   * 跨页表格后面的元素整体上移（biz-delivery-note 实测 8.19pt）。
   */
  footerRow: number;
}

function metricsOf(
  fontSize: number,
  padY: number,
  declaredHeader: unknown,
  headerRowCount: number,
  opt?: { bodyRowHeight?: unknown; headerRowHeight?: unknown; lineHeight?: unknown },
): Metrics {
  /**
   * lineHeight 是显式声明的行高（旧引擎 lineHeight css，单位 pt）。
   *
   * 未声明时按 print-lock.css 的 9.75pt / 9pt 比例走。**不要改成「量自然行高」**：
   * 自然行高量的是 `line-height: normal` 的结果（9pt → 12.8pt），而旧引擎在 print 下
   * 显式写了 9.75pt，两者差 3pt/行，一页就差好几行。
   */
  const declaredLine = num(opt?.lineHeight, 0);
  const lineHeight = declaredLine > 0 ? declaredLine : Math.max(1, fontSize * LINE_RATIO);
  const cellExtra = padY * 2 + CELL_BORDER + SUBPIXEL_GUARD;
  /**
   * 表头同样吃 `td { height: 18pt }`（旧引擎的表头就是 td），所以也要 18pt 打底。
   * 旧引擎表头没有显式高度，实际就是这条 CSS 撑出来的 18pt。
   */
  const perRow = Math.max(
    num(declaredHeader, 0),
    num(opt?.headerRowHeight, 0),
    ROW_MIN,
    lineHeight + cellExtra,
  );
  return {
    lineHeight,
    cellExtra,
    headerHeight: perRow * Math.max(1, headerRowCount),
    /**
     * 表体行高。
     *
     * `bodyRowFixed` 非空表示模板**显式**声明了 `tableBodyRowHeight` —— 此时行高就是它，
     * 与单元格内容无关。这不是我们发明的口径，旧引擎一行代码：
     *
     * ```js
     * // hiprint.bundle.js:2067
     * if (tableElement.options.tableBodyRowHeight) {
     *   n.find('td:not([rowspan])').css('height', tableElement.options.tableBodyRowHeight + 'pt');
     * }
     * ```
     *
     * 它是在所有单元格都填好之后**强写** td 高度，条码/图片撑出来多少都不管
     * （CHANGELOG 里「表格字段为图片，单元格高度无效」说的就是这件事）。
     * 我们原来是 `max(声明值, 单元格高度)`，于是 biz-waybill 的条码列
     * （tableColumnHeight 40 + 上下 margin 5×2 = 50pt）把每行顶到 50pt，
     * 44pt 的声明值形同虚设 —— 一页少放一行（旧 5 行 / 新 4 行），
     * 页数没变所以分页那一层看不出来，只有「第几行落在哪一页」错位。
     *
     * 没声明时才是内容驱动：template2 的条码列没有 tableBodyRowHeight，
     * 两边都是 40pt（30 + 10 margin），所以那条路径不能一起改。
     */
    bodyRowFixed: num(opt?.bodyRowHeight, 0) > 0 ? Math.max(ROW_MIN, num(opt?.bodyRowHeight, 0)) : null,
    bodyRowMin: Math.max(ROW_MIN, num(opt?.bodyRowHeight, 0)),
    footerRow: Math.max(ROW_MIN, lineHeight + cellExtra),
  };
}

function headerRowsOf(raw: unknown): ColDef[][] {
  if (!Array.isArray(raw) || !raw.length) return [];
  return Array.isArray((raw as unknown[])[0]) ? (raw as ColDef[][]) : [raw as ColDef[]];
}

/**
 * 把二维表头**重建成一维列清单**，对齐旧引擎的 `TableExcelHelper.getOrderdColumns`。
 *
 * 旧引擎那套三步（`hiprint.bundle.js` 里可以逐行对照）：
 *
 * ```js
 * // ① colspan 展开：一列横跨 N 格就复制成 N 个 colspan:1 的副本
 * newColumns[i].push(...new Array(column.colspan).fill({ ...column, colspan: 1 }));
 * // ② rowspan 展开：第 i 层跨 n 行的列，往 i+1 … i+n-1 层**原位插入**副本
 * newColumns[i + n].splice(columnIdx, 0, { ...column, rowspan: 1 });
 * // ③ field 继承：最下层空 field 的列，继承上层同位置列的 field
 * if (!column.field) column.field = lastColumns[columnIdx];
 * ```
 *
 * 之前我们只取**最后一行**的列当数据列，于是「数量 / 单价 / 金额」这类
 * `rowspan: 2` 的列（真实单据几乎都是这么排的）**整列消失** ——
 * 表体少几格、和表头对不上，挂在那些列上的 `tableSummary` 也一并失效
 * （biz-delivery-note 实测：表体只有 3 列、tfoot 不出、整表矮 18.74pt 导致后续元素差 18.74pt）。
 *
 * 17 份历史样本里 colspan/rowspan 出现 **0 次**，所以这个洞一直没被 golden 抓到。
 */
function slotsOf(headerRows: ColDef[][], totalWidth: number, defaultAlign = 'left'): Slot[] {
  const layers = headerRows.length;
  if (!layers) return [];

  // ① colspan 展开。宽度按跨数均分，否则归一化时整块会被放大 span 倍。
  const grid: ColDef[][] = headerRows.map((row) =>
    (row ?? []).filter(Boolean).flatMap((c) => {
      const span = Math.max(1, Math.round(num(c.colspan, 1)));
      const w = num(c.width, 0) / span;
      return Array.from({ length: span }, () => ({ ...c, colspan: 1, width: w }));
    }),
  );

  // ② rowspan 展开。逐层往下插副本，索引与上层对齐（旧引擎就是按 columnIdx splice 的）
  for (let i = 0; i < layers; i++) {
    const row = grid[i]!;
    for (let k = 0; k < row.length; k++) {
      const c = row[k]!;
      const span = Math.max(1, Math.round(num(c.rowspan, 1)));
      for (let n = 1; n < span; n++) {
        const target = grid[i + n];
        if (target) target.splice(k, 0, { ...c, rowspan: 1 });
      }
    }
  }

  // ③ field 继承：上层有 field、下层同位置留空的，把上层的带下来
  const carried: Array<string | undefined> = [];
  for (let i = 0; i < layers; i++) {
    const row = grid[i]!;
    if (i >= layers - 1) {
      grid[i] = row.map((c, idx) => (c.field ? c : { ...c, field: carried[idx] }));
    } else if (i === 0) {
      row.forEach((c) => carried.push(c.field));
    } else {
      row.forEach((c, idx) => {
        if (c.field) carried[idx] = c.field;
      });
    }
  }

  const last = (grid[layers - 1] ?? []).filter((c) => c.checked !== false);
  const slots: Slot[] = last.map((c) => ({
    def: c,
    field: c.field,
    width: num(c.width, 0),
    // 列 align 优先；未设时用表格级 textAlign（旧引擎 textAlign css 兜底）
    align: String(c.align ?? defaultAlign),
    halign: String(c.halign ?? c.align ?? 'center'),
    vAlign: String(c.vAlign ?? 'middle'),
    ...(c.paddingLeft !== undefined ? { padLeft: num(c.paddingLeft, 0) } : {}),
    ...(c.paddingRight !== undefined ? { padRight: num(c.paddingRight, 0) } : {}),
    renderFormatter: c.renderFormatter,
    // 旧引擎的序号列靠 tableTextType === 'sequence' 判定，不是「无 field」——
    // template3 的「备注」列同样无 field，但它是 'text'，旧引擎留空。
    textType: String(c.tableTextType ?? 'text'),
    formatter2: c.formatter2,
    styler2: c.styler2,
    stylerHeader: c.stylerHeader,
  }));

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
  padX: number,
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
    const d = slot.def;
    /**
     * 条码列的尺寸完全由旧引擎的 `.hibarcode_imgcode` 决定：
     *   `height = tableColumnHeight`（默认 30）、`margin: 5pt 10pt`、
     *   `width: calc(100% - 20pt)`（即左右各留 10pt）。
     *
     * 也就是说**行高 = 30 + 5×2 = 40pt**，不是 30pt。少了这 10pt，每行矮 10pt，
     * template2 的 20 行就整体上移 200pt —— 像素比对里表现为「两栏文字完全错开」。
     */
    const codeH = Math.max(m.lineHeight + m.cellExtra, num(d?.tableColumnHeight, 30));
    const view = renderCodeView({
      text,
      kind: slot.textType === 'qrcode' ? 'qrcode' : 'barcode',
      symbology: String(
        d?.tableBarcodeMode ??
          d?.barcodeType ??
          d?.qrcodeType ??
          // 旧引擎表格条码列的默认码制是 CODE128A（不是 CODE128）
          (slot.textType === 'qrcode' ? 'qrcode' : 'code128a'),
      ),
      scale: num(d?.barWidth, 1),
      barcolor: d?.barColor === undefined ? undefined : String(d.barColor),
      level: d?.tableQRCodeLevel,
      // 表格列的码没有 hideTitle，是否显示码值只由 showCodeTitle 决定
      hideTitle: !d?.showCodeTitle,
      autoWidth: false,
      // 左右各 10pt 是旧引擎的 margin，宽度必须跟着减，不然图案被拉伸
      width: Math.max(1, slot.width - padX * 2 - 20),
      height: codeH,
      fontSize,
      textAlign: 'center',
    });
    return {
      html: view.html,
      height: codeH + 10,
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
          // 量到的是「内容区」高度，还要加上单元格内边距与边框才是行高
          const measured = ctx.measureHtml?.(html, Math.max(1, slot.width - padX * 2), fontSize);
          const cellH = measured !== undefined ? measured + m.cellExtra : m.lineHeight + m.cellExtra;
          return { html, height: cellH, lines: [], splittable: false, style };
        }
      } catch {
        // 降级为纯文本
      }
    }
  }

  const text = value === undefined || value === null ? '' : String(value);
  const wrapped = wrapLines(text, { fontSize }, Math.max(1, slot.width - padX * 2), ctx.measurer);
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
interface GroupHtml {
  html: string;
  /** true = 整行 HTML（<tr>…</tr>），直接输出；false = 单元格内容，需要包一层 td */
  raw: boolean;
}

interface VRow {
  /** 来源数据行下标；分组头/组尾行为 -1 */
  src: number;
  /**
   * 该虚拟行对应的**内部行下标**（`rowHeights` 的下标）。
   * 分组后内部顺序与源顺序不同，`src` 不能当 `rowHeights` 的键用；
   * DOM 量完行高要回填到 `rowHeights` 时靠这个字段定位。分组行没有它。
   */
  rowIndex?: number;
  /** 分组头 / 分组尾（整行跨所有列） */
  kind?: 'groupHeader' | 'groupFooter';
  groupHtml?: GroupHtml;
  /** 与下一行绑在一起（分组头不能孤零零留在页底） */
  keepWithNext?: boolean;
  spans: Span[];
  cells: CellPaint[];
  height: number;
  /** 被拆成了第几段（1-based），用于排查；不影响渲染 */
  chunk?: { index: number; total: number };
  /** 超高且无法拆（如含 renderFormatter 的格）→ 独占一页并告警 */
  oversized?: boolean;
}

interface GroupPlan {
  key: Record<string, unknown>;
  rows: Record<string, unknown>[];
  /**
   * 该组在「重排后的内部行数组」里的起始下标。
   * 注意不是源数据下标 —— 分组会把交错的源行按组重排（groupBy 语义），
   * 所以内部顺序与源顺序不同，两者必须分开记（踩过：按源下标取，行内容串组）。
   */
  offset: number;
  /** 组内每行对应的源数据下标 */
  srcIndexes: number[];
  headerHtml?: GroupHtml;
  footerHtml?: GroupHtml;
}

/** 分组函数返回的可能是整行 <tr>，也可能只是单元格内容 */
function toGroupHtml(out: unknown, colTotal: number): GroupHtml | undefined {
  if (out === undefined || out === null || out === '') return undefined;
  const html = String(out);
  if (/^\s*<tr[\s>]/i.test(html)) return { html, raw: true };
  return { html, raw: false };
}

/**
 * 分组计划（旧引擎 createTableRow 的 groupFields 分支）。
 *
 *   groupFields / groupFieldsFormatter(rows, options, printData) → ['field', ...]
 *   groupFormatter(colTotal, tableData, printData, groupData, options) → HTML
 *   groupFooterFormatter(同上) → HTML
 *
 * groupData = { ...分组字段值, rows: 组内行 }，与旧引擎一致。
 */
function planGroups(
  rows: Record<string, unknown>[],
  oRaw: Record<string, unknown>,
  ctx: RenderContext,
  colTotal: number,
): GroupPlan[] | null {
  /**
   * 分组配置在旧模板里挂在 `printElementType` 上，不在 `options` 上。
   *
   * 面板侧（`TYPE_OPTION_KEYS`）按同一规则把 groupFields / groupFormatter /
   * groupFooterFormatter / groupFieldsFormatter 写进 printElementType —— 这里只读
   * `options` 就等于读了个不存在的位置：用户设了分组函数，表格毫无反应。
   * 两处都认（options 优先，兼容老的自定义调用），但主路径是 typeOptions。
   */
  const to = (ctx.typeOptions ?? {}) as Record<string, unknown>;
  const o: Record<string, unknown> = { ...oRaw };
  for (const k of ['groupFields', 'groupFieldsFormatter', 'groupFormatter', 'groupFooterFormatter']) {
    if (to[k] !== undefined && o[k] === undefined) o[k] = to[k];
  }

  let fields: string[] = [];
  const fieldsFn = typeof o.groupFieldsFormatter === 'string' ? ctx.compile?.(o.groupFieldsFormatter) : undefined;
  if (fieldsFn) {
    try {
      const out = fieldsFn(rows, o, ctx.data);
      if (Array.isArray(out)) fields = out.map(String);
    } catch {
      /* 取字段失败就当不分组 */
    }
  } else if (Array.isArray(o.groupFields)) {
    fields = (o.groupFields as unknown[]).map(String);
  } else if (typeof o.groupFields === 'string' && o.groupFields.trim()) {
    try {
      const parsed = JSON.parse(o.groupFields) as unknown;
      if (Array.isArray(parsed)) fields = parsed.map(String);
    } catch {
      /* 非法 JSON 忽略 */
    }
  }
  if (!fields.length) return null;

  const byKey = new Map<string, GroupPlan>();
  const plans: GroupPlan[] = [];
  rows.forEach((row, ri) => {
    const key: Record<string, unknown> = {};
    for (const f of fields) key[f] = row[f];
    const k = JSON.stringify(key);
    let g = byKey.get(k);
    if (!g) {
      g = { key, rows: [], offset: 0, srcIndexes: [] };
      byKey.set(k, g);
      plans.push(g);
    }
    g.rows.push(row);
    g.srcIndexes.push(ri);
  });

  let cursor = 0;
  for (const g of plans) {
    g.offset = cursor;
    cursor += g.rows.length;
  }

  const groupFn = typeof o.groupFormatter === 'string' ? ctx.compile?.(o.groupFormatter) : undefined;
  const groupFooterFn = typeof o.groupFooterFormatter === 'string' ? ctx.compile?.(o.groupFooterFormatter) : undefined;
  for (const g of plans) {
    const groupData = { ...g.key, rows: g.rows };
    if (groupFn) {
      try {
        g.headerHtml = toGroupHtml(groupFn(colTotal, rows, ctx.data, groupData, o), colTotal);
      } catch {
        /* 格式化失败只是没有分组头 */
      }
    }
    if (groupFooterFn) {
      try {
        g.footerHtml = toGroupHtml(groupFooterFn(colTotal, rows, ctx.data, groupData, o), colTotal);
      } catch {
        /* 同上 */
      }
    }
  }
  return plans;
}

function buildVRows(
  src: {
    rows: Record<string, unknown>[];
    slots: Slot[];
    grid: Span[][];
    paints: CellPaint[][];
    rowHeights: number[];
    m: Metrics;
    width: number;
    fontSize: number;
    measureHtml?: (html: string, width: number, fontSize?: number) => number | undefined;
  },
  usable: number | undefined,
  groups?: GroupPlan[] | null,
): VRow[] {
  const { rows, slots, grid, paints, rowHeights, m } = src;
  const vrows: VRow[] = [];
  const srcToV: number[] = [];

  /** 分组头/组尾：整行跨所有列，高度只能量（内容由用户函数返回） */
  const pushGroupRow = (gh: GroupHtml, kind: 'groupHeader' | 'groupFooter', keepWithNext: boolean) => {
    const measured = src.measureHtml ? src.measureHtml(gh.html, src.width, src.fontSize) : undefined;
    vrows.push({
      src: -1,
      kind,
      groupHtml: gh,
      height: Math.max(m.lineHeight + m.cellExtra, measured ?? 0),
      keepWithNext,
      spans: slots.map((_, ci) =>
        ci === 0 ? { rowSpan: 1, colSpan: slots.length, hidden: false } : { rowSpan: 0, colSpan: 0, hidden: true },
      ),
      cells: slots.map(() => ({ html: '', height: 0, lines: [], splittable: true, style: '' })),
    });
  };

  /** @param vi 内部行下标（分组后已重排） @param srcIdx 源数据下标 */
  const pushDataRow = (vi: number, srcIdx: number) => {
    const spans = grid[vi]!;
    const cells = paints[vi]!;
    const height = rowHeights[vi]!;
    srcToV[vi] = vrows.length;

    const hasMerge = spans.some((sp) => sp.hidden || sp.rowSpan > 1);
    const allSplittable = spans.every((sp, ci) => sp.hidden || cells[ci]!.splittable);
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
          src: srcIdx,
          rowIndex: vi,
          spans: slots.map(() => ({ rowSpan: 1, colSpan: 1, hidden: false })),
          cells: chunkCells,
          height: Math.max(m.lineHeight + m.cellExtra, ...chunkCells.map((c) => c.height)),
          chunk: { index: k + 1, total: chunkCount },
        });
      }
      return;
    }

    vrows.push({
      src: srcIdx,
      rowIndex: vi,
      spans,
      cells,
      height,
      ...(needSplit ? { oversized: true } : {}),
    });
  };

  if (groups?.length) {
    for (const g of groups) {
      if (g.headerHtml) pushGroupRow(g.headerHtml, 'groupHeader', true);
      for (let k = 0; k < g.rows.length; k++) pushDataRow(g.offset + k, g.srcIndexes[k]!);
      if (g.footerHtml) pushGroupRow(g.footerHtml, 'groupFooter', false);
    }
  } else {
    for (let ri = 0; ri < rows.length; ri++) pushDataRow(ri, ri);
  }

  // 合并格的 origin 是原始行下标，翻译成虚拟行下标
  for (const vr of vrows) {
    for (const sp of vr.spans) {
      if (sp.hidden && sp.origin) sp.origin = { r: srcToV[sp.origin.r] ?? sp.origin.r, c: sp.origin.c };
    }
  }
  return vrows;
}

/** 合并块：被 rowspan 串起来的行必须整块出现在同一页 */
function rowBlocks(vrows: VRow[]): number[][] {
  const spansOf = vrows.map((v) => v.spans);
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
  // 分组头不能孤零零留在页底：与下一行绑成同一块
  for (let i = 0; i < R - 1; i++) {
    if (vrows[i]!.keepWithNext) union(i, i + 1);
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

/**
 * 行/表级边框：旧引擎有 8 种取值（见 tableHeaderBorder 等控件），
 * 实现方式是按取值给 `<tr>` 挂不同 class（`tableTarget-border-all/left/tb/...`）。
 * 我们直接生成内联样式，语义一一对应。
 *
 * 关键分工：**横线归行（tr 的上下边）、竖线归单元格（td 的左右边）**，
 * 交叉点交给 `border-collapse: collapse` 合并 —— 这样「只要横线」「只要竖线」
 * 这类组合才能表达出来。之前每个 td 都写四边框，等于横竖线绑死在一起。
 */
/** 一行多组（旧引擎 gridColumns）：每组是一个独立小表，横向并排 */
function gridColumnsOf(o: Record<string, unknown>): number {
  return Math.max(1, Math.min(4, Math.trunc(num(o.gridColumns, 1)) || 1));
}

/**
 * 把 n 个小表横向拼起来。
 *
 * `gutter` 是旧引擎的「一行多组间隔」（pt）：每列左右各留 gutter，外层再负同样
 * 距离抵消，效果就是**相邻两组之间 2×gutter、最外侧对齐元素边界**。
 * 旧引擎的做法一模一样：`.table-grid-row{margin-left/right:-v}` +
 * `.tableGridColumnsGutterRow{padding-left/right:v}`。
 */
function gridWrapHtml(n: number, parts: string[], gutter = 0): string {
  const width = 100 / n;
  const pad = gutter > 0 ? `padding-left:${gutter}pt;padding-right:${gutter}pt;` : '';
  const outer = gutter > 0 ? `margin-left:-${gutter}pt;margin-right:-${gutter}pt;` : '';
  const cols = parts
    .map((html) => `<div style="width:${width}%;box-sizing:border-box;overflow:hidden;${pad}">${html}</div>`)
    .join('');
  return `<div style="display:flex;width:100%;align-items:flex-start;${outer}">${cols}</div>`;
}

function rowBorderCss(v: unknown, color: string): string {
  const line = `${CELL_BORDER}pt solid ${color}`;
  switch (String(v ?? 'border')) {
    case 'noBorder':
      return '';
    case 'leftBorder':
      return `border-left:${line}`;
    case 'rightBorder':
      return `border-right:${line}`;
    case 'leftRightBorder':
      return `border-left:${line};border-right:${line}`;
    case 'topBorder':
      return `border-top:${line}`;
    case 'bottomBorder':
      return `border-bottom:${line}`;
    case 'topBottomBorder':
      return `border-top:${line};border-bottom:${line}`;
    default:
      return `border:${line}`;
  }
}

/** 单元格边框：旧引擎只有「有 / 无」两种（border-td-all / border-td-none），管竖线 */
function cellBorderCss(v: unknown, color: string): string {
  if (String(v ?? 'border') === 'noBorder') return '';
  const line = `${CELL_BORDER}pt solid ${color}`;
  return `border-left:${line};border-right:${line}`;
}

interface SummaryCell {
  html: string;
  colspan: number;
  align: string;
}

/**
 * 汇总行（tfoot）。
 *
 * 对齐旧引擎语义：count 数「非空值」的个数、sum/avg/min/max 先数值化再算、
 * 数字按 tableSummaryNumFormat（默认 2）位小数，默认标题「计数:」「合计:」等，
 * tableSummaryFormatter(column, values, rows, index) 可整格接管。
 */
function buildSummary(
  rows: Record<string, unknown>[],
  slots: Slot[],
  ctx: RenderContext,
  m: Metrics,
): { cells: SummaryCell[]; height: number } | null {
  const withSummary = slots.some((sl) => !!sl.def?.tableSummary || !!sl.def?.tableSummaryFormatter);
  if (!withSummary) return null;

  const cells: SummaryCell[] = [];
  for (const slot of slots) {
    const def = slot.def;
    if (!def) {
      cells.push({ html: '', colspan: 1, align: 'center' });
      continue;
    }
    /**
     * 取数与旧引擎一致（`createTableFooter`）：
     *   fieldRows = 该字段为真的行；fieldData = 这些行转数字（非数字记 0）。
     * 注意 count 数的是**行数**（`tSumData.filter(i => i).length`），不是字段值个数 ——
     * 之前按「非空字段值」统计，字段有空洞时就会与旧引擎对不上。
     */
    const fieldRows = rows.filter((r) => r && def.field && r[def.field]);
    const NUM_RE = /^-?(0|[1-9]\d*)(\.\d+)?/;
    const fieldData = fieldRows.map((r) => {
      const v = r[def.field!];
      return NUM_RE.test(String(v)) ? Number(v) : 0;
    });
    const digits = num(def.tableSummaryNumFormat, 2);
    const fmt = (n: number) => n.toFixed(digits);

    const titleOf = (fallback: string) => {
      if (def.tableSummaryTitle === false) return '';
      if (typeof def.tableSummaryTitle === 'string') return def.tableSummaryTitle;
      return fallback;
    };

    let html = '';
    const custom = def.tableSummaryFormatter ? ctx.compile?.(def.tableSummaryFormatter) : undefined;
    if (custom) {
      try {
        const out = custom(def, fieldData, rows, 0);
        html = out === undefined || out === null ? '' : String(out);
      } catch {
        html = '';
      }
    } else {
      const total = fieldData.reduce((a, b) => a + b, 0);
      switch (def.tableSummary) {
        case 'count':
          html = `${titleOf('计数:')}${rows.filter((r) => r).length}`;
          break;
        case 'sum':
          html = `${titleOf('合计:')}${fmt(total)}`;
          break;
        case 'avg':
          html = `${titleOf('平均值:')}${fmt(total / (fieldData.length || 1))}`;
          break;
        case 'min':
          html = `${titleOf('最小值:')}${fmt(fieldData.length ? Math.min(...fieldData) : 0)}`;
          break;
        case 'max':
          html = `${titleOf('最大值:')}${fmt(fieldData.length ? Math.max(...fieldData) : 0)}`;
          break;
        case 'text':
          html = escapeHtml(def.tableSummaryText ?? '');
          break;
        default:
          html = '';
      }
    }

    cells.push({
      html,
      colspan: Math.max(1, Math.round(num(def.tableSummaryColspan, 1))),
      align: String(def.tableSummaryAlign ?? 'center'),
    });
  }

  return { cells, height: m.lineHeight + m.cellExtra };
}

/**
 * 调一次 footerFormatter。旧引擎的 pageIndex 语义：
 *   - 表尾每页显示时，传当前页（0-based）；
 *   - 表尾只在末页显示（tableFooterRepeat='last'）时，中间页不回调（传 undefined）。
 */
function footerHtmlOf(
  b: { footerFn?: (...args: unknown[]) => unknown; rows: Record<string, unknown>[] },
  ctx: RenderContext,
  pageData: Record<string, unknown>[],
  pageIndex: number | undefined,
): string {
  if (!b.footerFn) return '';
  try {
    // 旧签名：footerFormatter(options, rows, data, pageData, pageIndex)
    const out = b.footerFn(ctx.options, b.rows, ctx.data, pageData, pageIndex);
    return out === undefined || out === null ? '' : String(out);
  } catch {
    return '';
  }
}

/**
 * 多组脚函数。旧引擎签名（getGridColumnsFooterFormatter 的调用点）：
 *   gridColumnsFooterFormatter(options, rows, printData, pageRows) -> HTML
 * 没有 pageIndex；每页调用一次，第 4 个参数是**本页实际放进去的数据行**。
 * 输出挂在一行多组容器的后面（`.hiprint-gridColumnsFooter`），不是 tfoot。
 */
function gridFooterHtmlOf(
  fn: ((...args: unknown[]) => unknown) | undefined,
  o: Record<string, unknown>,
  rows: Record<string, unknown>[],
  data: Record<string, unknown>,
  pageRows: Record<string, unknown>[],
): string {
  if (!fn) return '';
  try {
    const out = fn(o, rows, data, pageRows);
    return out === undefined || out === null ? '' : String(out);
  } catch {
    return '';
  }
}

/** 旧引擎 print-lock.css：text-align:left; clear:both */
function withGridFooter(main: string, footer: string): string {
  return footer
    ? `${main}<div class="hiprint-gridColumnsFooter" style="text-align:left;clear:both">${footer}</div>`
    : main;
}

function gridFooterHeightOf(
  html: string,
  ctx: RenderContext,
  m: Metrics,
  width: number,
  fontSize: number,
): number {
  if (!html) return 0;
  const measured = ctx.measureHtml?.(html, width, fontSize);
  return Math.max(m.lineHeight + m.cellExtra, measured !== undefined ? measured + m.cellExtra : 0);
}

function tfootHtml(
  summary: { cells: SummaryCell[] } | null | undefined,
  m: Metrics,
  fontSize: number,
  padX: number,
  padY: number,
  border: string,
  extraHtml = '',
  borderOpts: { rowBorder?: unknown; cellBorder?: unknown } = {},
): string {
  /**
   * 表尾单元格高度必须显式给 18pt。
   *
   * 旧引擎的 tfoot `<td style="text-align:center">` **不写 height**，靠 print-lock.css 的
   * `td { height: 18pt }` 兜底；我们的 td 是内联样式、没有那条 CSS，不给高度就只剩
   * 一行文字高（9.75 + 边框 = 10.5pt）—— 整个 tfoot 矮 7.5pt，跨页表格最后一行被顶上移。
   * 注意用的是 `ROW_MIN`（18pt），**不是** `bodyRowMin`：旧引擎 tfoot 不吃 `tableBodyRowHeight`。
   */
  const base =
    `padding:${padY}pt ${padX}pt;font-size:${fontSize}pt;line-height:${m.lineHeight}pt;height:${ROW_MIN}pt;` +
    `box-sizing:border-box;font-weight:700;` +
    cellBorderCss(borderOpts.cellBorder, border);
  const tds = (summary?.cells ?? [])
    .map((c) => `<td colspan="${c.colspan}" style="${base};text-align:${c.align}">${c.html}</td>`)
    .join('');
  const trStyle = rowBorderCss(borderOpts.rowBorder, border);
  const row = tds ? `<tr${trStyle ? ` style="${trStyle}"` : ''}>${tds}</tr>` : '';
  // footerFormatter 返回的原始 HTML（通常是 <tr>…</tr>）直接追加到 tfoot
  if (!row && !extraHtml) return '';
  return `<tfoot>${row}${extraHtml}</tfoot>`;
}

function theadHtml(
  headerRows: ColDef[][],
  m: Metrics,
  fontSize: number,
  padX: number,
  padY: number,
  border: string,
  headerStyles: string[] = [],
  opts: {
    rowBorder?: unknown;
    cellBorder?: unknown;
    background?: string;
    headerFontSize?: number;
    headerFontWeight?: string;
  } = {},
): string {
  if (!headerRows.length) return '';
  const hfs = opts.headerFontSize && opts.headerFontSize > 0 ? opts.headerFontSize : fontSize;
  const hfw = opts.headerFontWeight ?? '700';
  /**
   * 表头背景默认值取旧引擎**纸面上实际渲染出来的颜色**。
   *
   * `tableHeaderBackground` 这个 option 旧引擎没有默认值（config 里只有声明），
   * 不设时生效的是 print-lock.css 的 `thead { background: #e8e8e8 }`。
   * 我们之前写 `#f5f5f5` 是凭手感编的 —— 整条表头比旧引擎浅一档
   * （biz-inspection 实测：旧 thead rgb(232,232,232) / 新 td rgb(245,245,245)）。
   */
  const bg = opts.background ?? '#e8e8e8';
  /**
   * 表头单元格样式。
   *
   * 旧引擎表头是 `(c.align || c.halign) && css("text-align", c.halign || c.align)`
   * —— **halign 优先**，都没有时才回到默认的居中。垂直对齐用同一个 `vAlign`。
   * 列级 padding 覆盖全局 cellPadding（简写顺序 top/right/bottom/left）。
   *
   * `height` 必须显式给：旧引擎的表头也是 `td`，被 `td { height: 18pt }` 撑高；
   * 我们用的是 `th`，那条 CSS 不命中，不给就会塌成 9.75pt 一行。
   */
  const perRow = m.headerHeight / Math.max(1, headerRows.length);
  const thBaseOf = (c: ColDef) => {
    const pl = c.paddingLeft !== undefined ? num(c.paddingLeft, padX) : padX;
    const pr = c.paddingRight !== undefined ? num(c.paddingRight, padX) : padX;
    const align = String(c.halign ?? c.align ?? 'center');
    const va = String(c.vAlign ?? 'middle');
    return (
      `padding:${padY}pt ${pr}pt ${padY}pt ${pl}pt;font-size:${hfs}pt;line-height:${m.lineHeight}pt;` +
      `height:${perRow}pt;box-sizing:border-box;font-weight:${hfw};text-align:${align};vertical-align:${va};` +
      `background:${bg};${cellBorderCss(opts.cellBorder, border)}`
    );
  };
  const trStyle = rowBorderCss(opts.rowBorder, border);
  let colCursor = 0;
  const lastRowIdx = headerRows.length - 1;
  const rows = headerRows
    .map((row, rowIdx) => {
      colCursor = 0;
      const cells = row
        .map((c, rawIdx) => ({ c, rawIdx }))
        .filter(({ c }) => c && c.checked !== false)
        .map(({ c, rawIdx }) => {
          const cs = Math.max(1, Math.round(num(c.colspan, 1)));
          const rs = Math.max(1, Math.round(num(c.rowspan, 1)));
          // data-col：设计器点表头选列用（旧引擎是 column-id 属性）。
          // 只有叶子行（最后一行表头）的下标才对应列属性面板的列下标。
          const colAttr = rowIdx === lastRowIdx ? ` data-col="${rawIdx}"` : '';
          const attrs = `${cs > 1 ? ` colspan="${cs}"` : ''}${rs > 1 ? ` rowspan="${rs}"` : ''}${colAttr}`;
          const title = escapeHtml(c.title ?? '').replace(/&lt;br\s*\/?&gt;/gi, '<br/>');
          const extra = headerStyles[colCursor] ?? '';
          colCursor += cs;
          return `<th${attrs} style="${thBaseOf(c)}${extra ? `;${extra}` : ''}">${title}</th>`;
        })
        .join('');
      return `<tr${trStyle ? ` style="${trStyle}"` : ''}>${cells}</tr>`;
    })
    .join('');
  return `<thead>${rows}</thead>`;
}

function tableHtml(
  slots: Slot[],
  vrows: VRow[],
  rowIndexes: number[],
  headerRows: ColDef[][],
  opts: {
    showHeader: boolean;
    fontSize: number;
    padX: number;
    padY: number;
    border: string;
    m: Metrics;
    headerStyles?: string[];
    summary?: { cells: SummaryCell[] } | null | undefined;
    showFooter?: boolean;
    footerExtra?: string;
    borderOpts?: {
      header: { rowBorder?: unknown; cellBorder?: unknown; background?: string; headerFontSize?: number; headerFontWeight?: string };
      body: { rowBorder?: unknown; cellBorder?: unknown };
      footer: { rowBorder?: unknown; cellBorder?: unknown };
      tableBorder?: unknown;
    };
    /** 自动补全的空行数（autoCompletion） */
    padRows?: number;
    /** 跨页续接的合并单元格是否清空文字（旧引擎 rowsColumnsMergeClean） */
    mergeClean?: boolean;
  },
): string {
  const { fontSize, padX, padY, border, m } = opts;
  // 竖线归单元格、横线归行（见 rowBorderCss 的说明）
  const cellBorder = cellBorderCss(opts.borderOpts?.body.cellBorder, border);
  const rowBorder = rowBorderCss(opts.borderOpts?.body.rowBorder, border);
  /**
   * 正文单元格样式。
   *
   * `slot` 传 null 表示「跨全部列的整行」（分组头/组尾、补行），此时用全局
   * cellPadding 和 middle。列级 padding / vAlign 只在有 slot 时生效。
   */
  const tdStyle = (align: string, slot?: Slot) => {
    const pl = slot?.padLeft !== undefined ? slot.padLeft : padX;
    const pr = slot?.padRight !== undefined ? slot.padRight : padX;
    const va = slot?.vAlign ?? 'middle';
    return (
      `padding:${padY}pt ${pr}pt ${padY}pt ${pl}pt;font-size:${fontSize}pt;line-height:${m.lineHeight}pt;` +
      `${cellBorder};box-sizing:border-box;text-align:${align};vertical-align:${va}`
    );
  };

  const colgroup = `<colgroup>${slots.map((s) => `<col style="width:${s.width}pt">`).join('')}</colgroup>`;
  const pageStart = rowIndexes[0] ?? 0;
  const pageEnd = rowIndexes[rowIndexes.length - 1] ?? 0;

  const body = rowIndexes
    .map((vi) => {
      const vr = vrows[vi]!;
      // 分组头/组尾：用户函数返回的整行 HTML 直接输出；否则包一层跨全部列的 td
      if (vr.groupHtml) {
        if (vr.groupHtml.raw) return vr.groupHtml.html;
        return `<tr${rowBorder ? ` style="${rowBorder}"` : ''}><td colspan="${slots.length}" style="${tdStyle('left')};height:${vr.height}pt">${vr.groupHtml.html}</td></tr>`;
      }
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
            `<td${attrs} style="${tdStyle(slots[ci]!.align, slots[ci])};height:${vr.height}pt;${vr.cells[ci]!.style}">${vr.cells[ci]!.html}</td>`,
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
        /**
         * 续接单元格默认**重复原格文字**（旧引擎的 `fixMergeSpan` 只在
         * `rowsColumnsMergeClean` 为真时才 `text("")`）。跨页后不重复显示，
         * 使用者会以为是漏行，所以默认保持重复，需要干净的排版才显式打开。
         */
        const carryHtml = opts.mergeClean ? '' : originVr.cells[o.c]!.html;
        cells.push(`<td${attrs} style="${tdStyle(slots[o.c]!.align, slots[o.c])};${originVr.cells[o.c]!.style}">${carryHtml}</td>`);
        if (originSpan.colSpan > 1) skipUntil = ci + originSpan.colSpan - 1;
      }
      return `<tr${rowBorder ? ` style="${rowBorder}"` : ''}>${cells.join('')}</tr>`;
    })
    .join('');

  // 自动补全：在正文末尾补空行撑满可用高度（旧引擎 autoCompletion）
  const padCount = Math.max(0, Math.round(opts.padRows ?? 0));
  const padHtml = padCount
    ? Array.from({ length: padCount }, () => {
        /**
         * 补出来的空行高度必须用 `bodyRowMin`，不能写 `lineHeight + cellExtra`。
         *
         * 旧引擎的空行就是普通 `<tr><td>&nbsp;</td></tr>`，行高来自
         * `tableBodyRowHeight`（td height）—— 声明 20pt 时它也是 20pt。
         * 我们按「一行文字高」10.55pt 渲染，但**高度计算里算的是 20pt**，
         * 于是 DOM 和声明对不上：空表实际占 67.19px、布局按 104.97px 记账，
         * 后面元素整体偏 1.43pt（biz-edge-dirty）。
         */
        const tds = slots
          .map((sl) => `<td style="${tdStyle(sl.align, sl)};height:${m.bodyRowMin}pt">&nbsp;</td>`)
          .join('');
        return `<tr${rowBorder ? ` style="${rowBorder}"` : ''}>${tds}</tr>`;
      }).join('')
    : '';

  const frame = String(opts.borderOpts?.tableBorder ?? '');
  const frameCss = frame === 'noBorder' || frame === 'no-border' ? '' : `border:0.75pt solid ${border};`;
  return `<table style="width:100%;border-collapse:collapse;table-layout:fixed;font-family:inherit;${frameCss}">${colgroup}${
    opts.showHeader
      ? theadHtml(headerRows, m, fontSize, padX, padY, border, opts.headerStyles, opts.borderOpts?.header ?? {})
      : ''
  }<tbody>${body}${padHtml}</tbody>${
    opts.showFooter
      ? tfootHtml(opts.summary, m, fontSize, padX, padY, border, opts.footerExtra, opts.borderOpts?.footer ?? {})
      : ''
  }</table>`;
}

/** 一次把「列 / 合并 / 行高 / 折行」算出来，render 与 paginate 复用 */
function build(ctx: RenderContext) {
  // 旧模板把分组配置挂在 printElementType 上，options 优先
  const o = { ...(ctx.typeOptions ?? {}), ...ctx.options };
  /**
   * 默认值 = **print-lock.css 在 print 媒体下的计算值**，不是手感、也不是 screen 下的继承值。
   *
   * 旧引擎的样式表是 `<link media="print">`，screen 下一条都不生效：表格继承 body 的
   * 16px（=12pt）、td padding 1px、行高由字体（normal）决定。打印时整套才生效：
   *
   *     .hiprint-printElement-table        { font-size: 9pt; line-height: 9.75pt }
   *     ...-tableTarget, tr, td            { padding: 0 4pt }
   *     ...-tableTarget td                 { height: 18pt }
   *
   * 也就是说**用户拿到的纸面**是 9pt / 9.75pt / 左右 4pt / 行高 18pt；screen 下的 12pt
   * 只是「没套上样式」的草稿。判据既然是打印输出，默认值就该按纸面定 ——
   * 之前按 screen 的 12pt 定，等于把旧引擎的 bug 当基线：屏幕上对得上，纸面上每页少一行。
   *
   * `cellPadding` 若被显式声明，则四周统一用它（旧引擎没有这个属性，是我们的扩展）；
   * 没声明时才回到「上下 0 / 左右 4pt」这套旧引擎的真实默认。
   */
  const declaredPad = o.cellPadding === undefined || o.cellPadding === null || o.cellPadding === ''
    ? null
    : num(o.cellPadding, 0);
  const padX = declaredPad ?? 4;
  const padY = declaredPad ?? 0;
  const fontSize = num(o.fontSize, 9);
  // 表格级默认对齐（旧引擎 textAlign css）：列没设 align 时兜底
  const textAlign = typeof o.textAlign === 'string' && o.textAlign ? o.textAlign : 'left';
  const rows = (getField(ctx.data, o.field as string) as Record<string, unknown>[]) ?? [];
  const headerRows = headerRowsOf(o.columns);
  let slots = slotsOf(headerRows, ctx.width as number, textAlign);
  /**
   * 行高：显式声明优先；没声明时按 9.75 / 9 的比例，与 print-lock.css 的 9.75pt 对齐。
   *
   * 这里**刻意不量自然行高**：`line-height: normal` 对 9pt 量出 12.8pt，而旧引擎在 print 下
   * 显式写了 9.75pt，两者每行差 3pt，一页就差好几行。
   */
  const declaredLine = num(o.lineHeight, 0);
  const m = metricsOf(fontSize, padY, o.headerHeight, headerRows.length, {
    bodyRowHeight: o.tableBodyRowHeight,
    headerRowHeight: o.tableHeaderRowHeight,
    lineHeight: declaredLine > 0 ? declaredLine : undefined,
  });

  const mergeFn = typeof o.rowsColumnsMerge === 'string' ? ctx.compile?.(o.rowsColumnsMerge) : undefined;

  /**
   * 一行多组（旧引擎 gridColumns）：每组是一个独立小表，只占元素宽度的 1/N。
   * 所以**列宽必须按 1/N 算**，否则 colgroup 会按整宽分配、后几列被挤出可视区
   * （踩过：表头只剩第一列）。
   *
   * 合并单元格跨组会破坏 rowspan 语义，所以先探一次合并情况；有合并就退化为单组。
   * 探测只在设置了 gridColumns 时发生，不影响默认路径。
   */
  const gridWarnings: string[] = [];
  let gridN = 1;
  const wantGrid = gridColumnsOf(o);
  if (wantGrid > 1) {
    const probe = computeSpans(rows, slots, mergeFn, ctx.data);
    if (probe.some((row) => row.some((sp) => sp.rowSpan > 1 || sp.hidden))) {
      gridWarnings.push(`gridColumns=${wantGrid} 与合并单元格不能同时生效，已退化为单组`);
    } else {
      gridN = wantGrid;
      slots = slotsOf(headerRows, (ctx.width as number) / gridN, textAlign);
    }
  }

  /**
   * 分组计划。分组时**每一组单独算合并与序号** —— 旧引擎 createRowTarget 拿到的是
   * `groupData.rows` 和组内行号，所以 rowsColumnsMerge 的 tableData 是组内数据、
   * rowIndex 是组内下标（除非 groupSequenceContinue）。
   */
  const groups = planGroups(rows, o, ctx, slots.length);
  const continueSeq = o.groupSequenceContinue === true || String(o.groupSequenceContinue) === 'true';

  const grid: Span[][] = [];
  const paints: CellPaint[][] = [];
  const rowHeights: number[] = [];

  const fillRows = (
    slice: Record<string, unknown>[],
    offset: number,
    indexOf: (local: number) => number,
    stylerFn: ((...args: unknown[]) => unknown) | undefined,
  ) => {
    const g = computeSpans(slice, slots, mergeFn, ctx.data);
    // 合并格的 origin 先平移到全局行下标
    for (const row of g) {
      for (const sp of row) if (sp.hidden && sp.origin) sp.origin = { r: sp.origin.r + offset, c: sp.origin.c };
    }
    for (let li = 0; li < slice.length; li++) {
      const gi = offset + li;
      grid[gi] = g[li]!;
      const idx = indexOf(li);
      paints[gi] = slots.map((slot, ci) =>
        g[li]![ci]!.hidden
          ? { html: '', height: 0, lines: [], splittable: true, style: '' }
          : paintCell(slice[li]!, slot, idx, ctx, m, padX, fontSize, slice),
      );
      /**
       * rowStyler(rowData, options) -> CSS 对象：旧引擎是行级样式，这里折进该行每个单元格。
       *
       * **第二个参数是 options，不是行下标**。旧引擎源码
       * （`hiprint.bundle.js` 的 `createRowTarget`）写的是 `r = rowStyler(e, n)`，
       * `e` 是行数据、`n` 是表格 options。我们原来传的是行下标，于是旧模板里
       * `rowStyler(r, o){ return o.xxx ? {...} : {} }` 这类写法在两边算出完全不同的结果
       * （实测旧引擎无样式、我们有样式，整张表背景差 19% 像素）。
       * 行下标仍以第三个参数给出（旧引擎没有，加了不影响旧模板）。
       */
      if (stylerFn) {
        let css = '';
        try {
          css = cssToInline(stylerFn(slice[li], ctx.options, idx));
        } catch {
          /* 样式失败不影响内容 */
        }
        if (css) for (const c of paints[gi]!) c.style = [c.style, css].filter(Boolean).join(';');
      }
      let h = m.bodyRowFixed ?? Math.max(m.lineHeight + m.cellExtra, m.bodyRowMin);
      // 固定行高时不再让单元格内容顶高（旧引擎同款：td height 是强写上去的）
      if (m.bodyRowFixed === null) {
        for (let ci = 0; ci < slots.length; ci++) {
          const span = g[li]![ci]!;
          if (span.hidden || span.rowSpan > 1) continue;
          h = Math.max(h, paints[gi]![ci]!.height);
        }
      }
      rowHeights[gi] = h;
    }
    // 组内合并行的高度补偿（只在组内累加，跨组不串）
    for (let li = 0; li < slice.length; li++) {
      for (let ci = 0; ci < slots.length; ci++) {
        const span = g[li]![ci]!;
        if (span.hidden || span.rowSpan <= 1) continue;
        const end = Math.min(slice.length, li + span.rowSpan);
        let sum = 0;
        for (let r = li; r < end; r++) sum += rowHeights[offset + r]!;
        const need = paints[offset + li]![ci]!.height;
        if (sum < need) {
          const last = offset + end - 1;
          rowHeights[last] = rowHeights[last]! + (need - sum);
        }
      }
    }
  };

  const rowStylerFn = typeof o.rowStyler === 'string' ? ctx.compile?.(o.rowStyler) : undefined;

  if (groups?.length) {
    // 分组后行按组重排，内部下标用 g.offset；序号默认组内重排
    for (const g of groups) {
      fillRows(g.rows, g.offset, (li) => (continueSeq ? g.offset + li : li), rowStylerFn);
    }
  } else {
    fillRows(rows, 0, (li) => li, rowStylerFn);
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
  const summaryFor = (subset: Record<string, unknown>[]) => buildSummary(subset, slots, ctx, m);

  /**
   * 表格脚函数（旧引擎 footerFormatter）：
   *   footerFormatter(options, rows, data, pageData, pageIndex) -> '<tr>…</tr>'
   * 与汇总行不同，它返回任意 HTML，高度只能量。Node 下没有 DOM，退化为一行。
   */
  const footerFn = typeof o.footerFormatter === 'string' ? ctx.compile?.(o.footerFormatter) : undefined;
  let footerExtraH = 0;
  if (footerFn) {
    try {
      const html = String(footerFn(o, rows, ctx.data, rows, 0) ?? '');
      const measured = ctx.measureHtml ? ctx.measureHtml(html, ctx.width as number, fontSize) : undefined;
      footerExtraH = Math.max(m.lineHeight + m.cellExtra, measured !== undefined ? measured + m.cellExtra : 0);
    } catch {
      footerExtraH = m.lineHeight + m.cellExtra;
    }
  }

  /** 多组脚函数（含单组）：先按全量数据量一次，用作分页容量预留 */
  const gridFooterFn =
    typeof o.gridColumnsFooterFormatter === 'string' ? ctx.compile?.(o.gridColumnsFooterFormatter) : undefined;
  let gridFooterExtraH = 0;
  if (gridFooterFn) {
    try {
      const html = String(gridFooterFn(o, rows, ctx.data, rows) ?? '');
      gridFooterExtraH = gridFooterHeightOf(html, ctx, m, ctx.width as number, fontSize);
    } catch {
      gridFooterExtraH = m.lineHeight + m.cellExtra;
    }
  }

  /** 表格 lHeight：末页的 printLine 不小于它（旧引擎 getPaperHtmlResult） */
  const lHeight =
    o.lHeight === undefined || o.lHeight === null ? undefined : Math.max(0, num(o.lHeight, 0));

  /**
   * 细分边框与表头样式（旧引擎的 10 个属性）。
   * 默认值刻意保持与旧版一致：全都有边框、表头 #e8e8e8 + 700，
   * 这样没设置这些属性的模板输出不变。
   */
  const borderColor = String(o.borderColor ?? '#000');
  const borderOpts = {
    header: {
      rowBorder: o.tableHeaderBorder,
      cellBorder: o.tableHeaderCellBorder,
      background: typeof o.tableHeaderBackground === 'string' ? o.tableHeaderBackground : undefined,
      headerFontSize: num(o.tableHeaderFontSize, 0) || undefined,
      headerFontWeight:
        typeof o.tableHeaderFontWeight === 'string' && o.tableHeaderFontWeight
          ? o.tableHeaderFontWeight
          : undefined,
    },
    body: { rowBorder: o.tableBodyRowBorder, cellBorder: o.tableBodyCellBorder },
    footer: { rowBorder: o.tableFooterBorder, cellBorder: o.tableFooterCellBorder },
    /** 表格整体外框（tableBorder）：'noBorder' 时不画 */
    tableBorder: o.tableBorder,
  };
  /** 外框占的盒子高度；'noBorder' 时旧引擎也不画框，自然为 0 */
  const frameTb = String(o.tableBorder ?? '');
  const frameH = frameTb === 'noBorder' || frameTb === 'no-border' ? 0 : TABLE_FRAME;

  /**
   * 用真实 DOM 量一遍行高，覆盖估算值。
   *
   * 估算是 `行数 × lineHeight + cellExtra`，遇到 renderFormatter 这类「内容自己带高度」
   * 的格子会严重低估（template2 估 20pt，实际 56pt），一页就被塞进 40 行，整张表溢出到页外。
   *
   * **量的是最终要输出的那版 HTML**（td 上带 `height`），不给一个剥掉高度的版本：
   * td 的 height 在表格布局里是**最小值**，浏览器返回的 `tr` 高度就是
   * `max(声明高度, 内容高度)` —— 与真实排版完全一致。剥掉高度反而会让
   * `height:100%` 一类的内容塌成一行，量出个假值（踩过）。
   *
   * 没有 DOM（Node / 打印服务端）时保持估算，行为与改动前完全一致。
   */
  if (ctx.measureRows && rows.length) {
    const probeRows = buildVRows(
      {
        rows,
        slots,
        m,
        grid,
        paints,
        rowHeights,
        width: ctx.width as number,
        fontSize,
        measureHtml: ctx.measureHtml,
      },
      undefined,
      groups,
    );
    const measured = ctx.measureRows(
      tableHtml(slots, probeRows, probeRows.map((_, i) => i), headerRows, {
        // 量行高必须和最终输出同构：'none' 时没有 thead，多量一行会让下标整体错位
        showHeader: String(o.tableHeaderRepeat ?? 'true') !== 'none',
        fontSize,
        padX,
        padY,
        border: borderColor,
        m,
        headerStyles,
        borderOpts,
      }),
      ctx.width as number,
      fontSize,
    );
    // 行数对不上说明结构被改过（例如分组行 HTML 自带 <tr>），宁可用估算也不硬套
    if (measured && measured.length === probeRows.length) {
      for (let i = 0; i < probeRows.length; i++) {
        const vi = probeRows[i]!.rowIndex;
        const h = measured[i]!;
        if (vi !== undefined && h > 0) rowHeights[vi] = h;
      }
    }
  }

  return {
    rows,
    headerRows,
    slots,
    m,
    grid,
    paints,
    rowHeights,
    padX,
    padY,
    fontSize,
    border: borderColor,
    borderOpts,
    headerStyles,
    warnings,
    summaryFor,
    hasSummary: slots.some((sl) => !!sl.def?.tableSummary || !!sl.def?.tableSummaryFormatter),
    footerFn,
    footerExtraH,
    gridFooterFn,
    gridFooterExtraH,
    lHeight,
    /** 表格外框占高度（见 TABLE_FRAME） */
    frameH,
    /** build 合并了 typeOptions，脚函数要拿到同样的 options */
    options: o,
    width: ctx.width as number,
    measureHtml: ctx.measureHtml,
    groups,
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
    /**
     * 9pt = print-lock.css 在 print 媒体下给 `...-table` 的字号，也就是纸上真实的字。
     * 不写 `cellPadding`：它的默认值是「上下 0 / 左右 4pt」（旧引擎的真实默认），
     * 而这里一旦落一个值，build() 就再也走不到那套默认了。
     */
    fontSize: 9,
    borderColor: '#000000',
    tableHeaderRepeat: 'true',
    rowOverflow: 'split',
    // 新增表格自带 3 个示例列（旧引擎新增表格也有默认列），否则列面板一片空白没法编辑
    columns: [
      { title: '列1', field: 'col1', width: 120, checked: true },
      { title: '列2', field: 'col2', width: 120, checked: true },
      { title: '列3', field: 'col3', width: 120, checked: true },
    ],
  },
  schema: [
    // 对齐旧设计器的 4 Tab 结构：基础 / 样式 / 列 / 高级（hiprint.config.js table.tabs）
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'field', label: '数据字段', control: { type: 'field-picker' } },
            {
              kind: 'field', key: 'testData', label: '测试数据',
              control: { type: 'textarea' },
            },
            { kind: 'field', key: 'tableHeaderRepeat', label: '重复表头', control: { type: 'switch' } },
            {
              kind: 'field', key: 'tableFooterRepeat', label: '表尾重复',
              control: {
                type: 'select', options: [
                  { label: '仅末页', value: '' },
                  { label: '每页', value: 'page' },
                  { label: '末页', value: 'last' },
                ],
              },
            },
            { kind: 'field', key: 'autoCompletion', label: '自动补行', control: { type: 'switch' } },
            { kind: 'field', key: 'maxRows', label: '每页最大行', control: { type: 'number', min: 0, max: 200, step: 1 } },
            { kind: 'field', key: 'columns', label: '列', control: { type: 'columns-editor' } },
          ],
        },
        {
          title: '样式',
          children: [
            { kind: 'field', key: 'fontFamily', label: '字体', control: { type: 'font' } },
            { kind: 'field', key: 'fontSize', label: '字号', control: { type: 'select', options: fontSizeOptions } },
            {
              kind: 'field', key: 'lineHeight', label: '行高',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  ...[6, 6.75, 7.5, 8.25, 9, 9.75, 10.5, 11.25, 12, 12.75, 13.5, 14.25, 15, 15.75, 16.5, 17.25, 18, 18.75, 19.5, 20.25, 21, 22.5, 24].map((v) => ({ label: `${v}pt`, value: v })),
                ],
              },
            },
            {
              kind: 'field', key: 'textAlign', label: '左右对齐',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '居左', value: 'left' },
                  { label: '居中', value: 'center' },
                  { label: '居右', value: 'right' },
                  { label: '两端对齐', value: 'justify' },
                ],
              },
            },
            {
              kind: 'field', key: 'rowOverflow', label: '超高行',
              control: {
                type: 'select',
                options: [
                  { label: '拆到多页（不丢内容）', value: 'split' },
                  { label: '整行保留并告警', value: 'warn' },
                ],
              },
            },
            {
              kind: 'field', key: 'gridColumns', label: '一行多组',
              control: {
                type: 'select',
                options: [
                  { label: '1 组', value: 1 },
                  { label: '2 组', value: 2 },
                  { label: '3 组', value: 3 },
                  { label: '4 组', value: 4 },
                ],
              },
            },
            {
              kind: 'field', key: 'gridColumnsDirection', label: '多组排列',
              control: {
                type: 'select',
                options: [
                  { label: '顺序填充（先填满一列）', value: '' },
                  { label: '横排填充（从左上往右）', value: 'horizontal' },
                ],
              },
              when: (o) => Number(o.gridColumns ?? 1) > 1,
            },
            {
              kind: 'field', key: 'gridColumnsGutter', label: '组间隔',
              control: { type: 'number', suffix: 'pt', min: 0, max: 20, step: 0.75 },
              when: (o) => Number(o.gridColumns ?? 1) > 1,
            },
            {
              kind: 'field', key: 'tableBorder', label: '表格边框',
              control: {
                type: 'select', options: [
                  { label: '默认(全边框)', value: '' },
                  { label: '全边框', value: 'border' },
                  { label: '无边框', value: 'no-border' },
                  { label: '仅横向', value: 'hborder' },
                ],
              },
            },
            { kind: 'field', key: 'tableHeaderBorder', label: '表头行边框', control: { type: 'select', options: tableBorderOptions } },
            { kind: 'field', key: 'tableHeaderCellBorder', label: '表头单元格边框', control: { type: 'select', options: tableCellBorderOptions } },
            { kind: 'field', key: 'tableHeaderRowHeight', label: '表头行高', control: { type: 'select', options: lineHeightOptions } },
            { kind: 'field', key: 'tableHeaderBackground', label: '表头背景', control: { type: 'color' } },
            { kind: 'field', key: 'tableHeaderFontSize', label: '表头字号', control: { type: 'select', options: tableHeaderFontSizeOptions } },
            {
              kind: 'field', key: 'tableHeaderFontWeight', label: '表头字重',
              control: {
                type: 'select', options: [
                  { label: '默认(粗)', value: '' },
                  { label: '常规', value: 'normal' },
                  { label: '粗体', value: 'bold' },
                ],
              },
            },
            { kind: 'field', key: 'tableBodyRowHeight', label: '正文行高', control: { type: 'select', options: lineHeightOptions } },
            { kind: 'field', key: 'tableBodyRowBorder', label: '正文行边框', control: { type: 'select', options: tableBorderOptions } },
            { kind: 'field', key: 'tableBodyCellBorder', label: '正文单元格边框', control: { type: 'select', options: tableCellBorderOptions } },
            { kind: 'field', key: 'tableFooterBorder', label: '表尾行边框', control: { type: 'select', options: tableBorderOptions } },
            { kind: 'field', key: 'tableFooterCellBorder', label: '表尾单元格边框', control: { type: 'select', options: tableCellBorderOptions } },
            { kind: 'field', key: 'lHeight', label: '最低高度', control: { type: 'number', suffix: 'pt', min: 0, max: 2000, step: 1 } },
          ],
        },
        {
          title: '列',
          children: [
            { kind: 'field', key: '__columnProps', label: '', control: { type: 'column-props' } },
          ],
        },
        {
          title: '高级',
          children: [
            {
              kind: 'field', key: 'rowsColumnsMerge', label: '合并函数',
              control: {
                type: 'code', lang: 'js',
                signature: '(row, col, colIndex, rowIndex, tableData, printData) => [rowSpan, colSpan]',
              },
            },
            { kind: 'field', key: 'rowsColumnsMergeClean', label: '合并后清空', control: { type: 'switch' } },
            { kind: 'field', key: 'groupSequenceContinue', label: '跨页序号续接', control: { type: 'switch' } },
            {
              kind: 'field', key: 'groupFieldsFormatter', label: '分组字段函数',
              control: { type: 'code', lang: 'js', signature: '(options, data) => string[]' },
            },
            {
              kind: 'field', key: 'groupFormatter', label: '组头函数',
              control: { type: 'code', lang: 'js', signature: '(options, groupRows, data) => HTML' },
            },
            {
              kind: 'field', key: 'groupFooterFormatter', label: '组尾函数',
              control: { type: 'code', lang: 'js', signature: '(options, groupRows, data) => HTML' },
            },
            {
              kind: 'field', key: 'footerFormatter', label: '表尾函数',
              control: { type: 'code', lang: 'js', signature: '(options, rows, data, pageRows, pageIndex) => HTML' },
            },
            {
              kind: 'field', key: 'gridColumnsFooterFormatter', label: '多组表尾函数',
              control: { type: 'code', lang: 'js', signature: '(options, rows, printData, pageRows) => HTML' },
            },
            {
              kind: 'field', key: 'styler', label: '行样式函数',
              control: { type: 'code', lang: 'js', signature: '(value, options, index, data) => CSS' },
            },
            {
              kind: 'field', key: 'rowStyler', label: '行样式函数(行)',
              control: { type: 'code', lang: 'js', signature: '(row, index, options) => CSS' },
            },
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const b = build(ctx);
    const vrows = buildVRows(b, undefined, b.groups); // 单页渲染不切分
    const table = tableHtml(b.slots, vrows, vrows.map((_, i) => i), b.headerRows, {
      // 'none' = 有数据就完全不出表头（旧引擎语义，见 paginate 里的三态说明）
      showHeader: String(ctx.options.tableHeaderRepeat ?? 'true') !== 'none',
      fontSize: b.fontSize,
      padX: b.padX,
      padY: b.padY,
      border: b.border,
      m: b.m,
      headerStyles: b.headerStyles,
      borderOpts: b.borderOpts,
      summary: b.hasSummary ? b.summaryFor(b.rows) : null,
      showFooter: b.hasSummary || !!b.footerFn,
      footerExtra: footerHtmlOf(b, ctx, b.rows, 0),
    });
    const gridFooter = gridFooterHtmlOf(b.gridFooterFn, b.options, b.rows, ctx.data, b.rows);
    const baseH =
      vrows.reduce((s, v) => s + v.height, 0) +
      b.m.headerHeight +
      (b.hasSummary ? b.m.footerRow : 0) +
      b.footerExtraH +
      (gridFooter ? b.gridFooterExtraH : 0) +
      b.frameH;
    return {
      html: withGridFooter(table, gridFooter),
      // 只在显式设了 lHeight 时覆盖高度，保持默认输出不变
      ...(b.lHeight !== undefined ? { height: pt(Math.max(baseH, b.lHeight)) } : {}),
      breakable: true,
    };
  },
  paginate(ctx: RenderContext, { usableHeight, continuationHeight, continuationHeightAt }): ElementSegment[] {
    const b = build(ctx);
    /**
     * 表头三态 —— 对齐旧引擎 `getHtml` / `getTableHtml` 的判定：
     *   'first' → 只在第一页显示（`o > 0` 时 remove('thead')）
     *   'none'  → **完全不显示**（只要有数据就 remove('thead')；只有设计态才保留并标红）
     *   其它    → 每页都显示（默认）
     *
     * 之前只认 'false'，把 'none' 当成了默认值 —— template4 的 product_info 就设了 'none'，
     * 于是我们多渲染一行 18pt 表头，字变小后正好把表格顶过一页边界。
     *
     * 'false' 是我们自己早期的写法（设计器开关），保留为 'first' 的等价别名。
     */
    const headerMode = String(ctx.options.tableHeaderRepeat ?? 'true');
    const repeatHeader = headerMode !== 'first' && headerMode !== 'false';
    const showHeaderAtAll = headerMode !== 'none';
    const contH = (continuationHeight as number | undefined) ?? (usableHeight as number);

    /**
     * 表尾模式 —— 对齐旧引擎 `tableFooterRepeat` 的三态（见 createTableFooter）：
     *   'no'   → 不出表尾
     *   'last' → 只在最后一页出，且统计**全量数据**（总计）
     *   其它    → 每页都出，统计当页数据（小计）—— 旧引擎默认
     * 我们自己的 `tableSummaryScope: 'all'` 作为 'last' 的等价写法保留。
     *
     * 证据（旧输出）：template1「9300.00」+「6760.00」= 16060 恰为全量合计，
     * 说明默认是**按页小计**而不是总计。
     */
    const footerRepeat = String(ctx.options.tableFooterRepeat ?? '');
    const scopeOpt = String(ctx.options.tableSummaryScope ?? '');
    const footerMode: 'no' | 'page' | 'last' =
      footerRepeat === 'no' ? 'no' : footerRepeat === 'last' || scopeOpt === 'all' ? 'last' : 'page';
    const hasFooter = footerMode !== 'no' && (b.hasSummary || !!b.footerFn);
    const footerEveryPage = hasFooter && footerMode === 'page';
    /**
     * 每页都要放表尾时，容量必须把它扣掉，否则整张表会超出页脚（实测超出 8.6pt）。
     * 多组脚函数同样每页都出，也要预留（旧引擎量的是 append 后的 outerHeight）。
     */
    const footReserve =
      (footerEveryPage ? (b.hasSummary ? b.m.footerRow : 0) + b.footerExtraH : 0) +
      b.gridFooterExtraH;

    /**
     * 首页与续页容量分开算：续页从 paperHeader 开始，比首页（从元素 top 开始）高得多。
     * 超高行的拆分按「续页容量」做，这样每一页都装得下（否则按首页拆出来的段
     * 到下一页会留一大片空白）。
     */
    const capAt = (i: number) => {
      // 续页容量可能逐页不同（面板配了 first/odd/evenPaperFooter）
      const total =
        i === 0
          ? (usableHeight as number)
          : continuationHeightAt
            ? (continuationHeightAt(i - 1) as number)
            : contH;
      const withHeader = showHeaderAtAll && (i === 0 || repeatHeader);
      return Math.max(0, total - (withHeader ? b.m.headerHeight : 0) - footReserve);
    };
    const splitCap = Math.max(0, contH - (showHeaderAtAll ? b.m.headerHeight : 0) - footReserve);
    const policy = String(ctx.options.rowOverflow ?? 'split');
    /** 每页最大行数（旧引擎 maxRows）：既是分页上限，也是自动补行的上限 */
    const maxRows = Math.max(0, Math.trunc(num(ctx.options.maxRows, 0)));
    /** 自动补全（旧引擎 autoCompletion）：补空行撑满可用高度 */
    const autoCompletion = ctx.options.autoCompletion === true || String(ctx.options.autoCompletion) === 'true';
    const vrows = buildVRows(b, policy === 'warn' ? undefined : splitCap, b.groups);

    /**
     * 一行多组（旧引擎 gridColumns）。合并单元格跨组会破坏 rowspan 语义，
     * 所以有合并时退化为单组并告警 —— 宁可排成普通表格，也不排出错位的表格。
     */
    let gridN = gridColumnsOf(ctx.options);
    // 注意别叫 warnings：下面每页的告警也叫 warnings，会遮蔽掉这一条（踩过）
    const gridWarnings: string[] = [];
    if (gridN > 1 && vrows.some((v) => v.spans.some((sp) => sp.rowSpan > 1 || sp.hidden))) {
      gridWarnings.push(`gridColumns=${gridN} 与合并单元格不能同时生效，已退化为单组`);
      gridN = 1;
    }

    if (!vrows.length) {
      /**
       * 一行数据都没有：**仍然要按 autoCompletion 补空行**。
       *
       * 原来这里直接返回「只有表头」，理由是「没数据就没什么可排的」。但旧引擎不是这样：
       * 空表 + `autoCompletion` 会补出整页空行（CHANGELOG 里「空白表格 卡死」修的就是
       * 这条路径上的死循环，说明它确实走到了补行逻辑）。
       * 差 60pt 的后果不是「少几行空行」—— 表格声明高度 110pt、实际只占 18pt，
       * 整块高度差 −92pt 传给后面所有元素，下面的内容整体上移，视觉上等于错版
       * （biz-edge-dirty 实测后续元素偏 60.73pt）。
       */
      const rowUnit = Math.max(b.m.footerRow, b.m.bodyRowMin);
      let padRows = 0;
      if (autoCompletion && rowUnit > 0) {
        const cap = capAt(0);
        padRows = Math.max(0, Math.floor((cap - b.m.headerHeight) / rowUnit + 1e-6));
        if (maxRows) padRows = Math.min(padRows, maxRows);
      }
      const withFooter = footerMode !== 'no' && (b.hasSummary || !!b.footerFn);
      const pageSummary = withFooter && b.hasSummary ? b.summaryFor([]) : null;
      const footerExtra = withFooter ? footerHtmlOf(b, ctx, [], 0) : '';
      return [
        {
          html: tableHtml(b.slots, vrows, [], b.headerRows, {
            showHeader: showHeaderAtAll,
            fontSize: b.fontSize,
            padX: b.padX,
            padY: b.padY,
            border: b.border,
            m: b.m,
            headerStyles: b.headerStyles,
            borderOpts: b.borderOpts,
            summary: pageSummary,
            showFooter: withFooter,
            footerExtra,
            padRows,
          }),
          height: pt(
            b.m.headerHeight +
              padRows * rowUnit +
              (withFooter ? (pageSummary ? b.m.footerRow : 0) + (footerExtra ? b.footerExtraH : 0) : 0) +
              b.frameH,
          ),
        },
      ];
    }

    const blocks = rowBlocks(vrows);

    /**
     * 一行多组的填充方向（旧引擎 `gridColumnsDirection`）：
     *
     *   `''`（默认，顺序填充）→ **先填满第一列**，再填第二列。实测证据：grid-demo
     *       12 行数据、3 组、未声明高度，旧引擎把 12 行全塞进第 1 组，第 2/3 组只有表头。
     *   `'horizontal'`（横排填充）→ 第 k 行进第 `k % n` 组，视觉上从左上往右读。
     *
     * 注意两者**每页容量不同**：横排时 n 列共享一份 `cap`（各列约 cap/n 高），
     * 竖排时每列各自能撑到 `cap`，一页最多 n×cap。早期版本按横排语义分页、
     * 却把默认当成横排，导致「顺序填充」永远只有一列有数据。
     */
    /** 跨页续接的合并单元格是否清空文字（旧引擎 rowsColumnsMergeClean） */
    const mergeClean =
      ctx.options.rowsColumnsMergeClean === true || String(ctx.options.rowsColumnsMergeClean) === 'true';
    const sequential = String(ctx.options.gridColumnsDirection ?? '') !== 'horizontal';
    const multi = gridN > 1;
    /** 一组多列之间的间隔（旧引擎 gridColumnsGutter，pt） */
    const gutter = Math.max(0, num(ctx.options.gridColumnsGutter, 0));

    /**
     * 合并块整块不拆页；块比一页还高时退化为按行切，由 tableHtml 在页边界
     * 截断 rowspan 并补续接单元格。
     */
    const pages: number[][] = [];
    /** 与 pages 平行：每行落在第几列（单组时恒为 0） */
    const colsOf: number[][] = [];
    let cur: number[] = [];
    let curCols: number[] = [];
    /** 当前页各列已用高度 */
    let colUsed: number[] = Array.from({ length: gridN }, () => 0);
    /** 顺序填充时的当前列 */
    let seqCol = 0;
    /** 横排填充时页内已排行数（决定下一行进哪列） */
    let rowInPage = 0;
    let pageIdx = 0;

    const flush = () => {
      if (!cur.length) return;
      pages.push(cur);
      colsOf.push(curCols);
      cur = [];
      curCols = [];
      colUsed = Array.from({ length: gridN }, () => 0);
      seqCol = 0;
      rowInPage = 0;
      pageIdx = pages.length;
    };

    /** 当前页该行会落到哪一列 */
    const nextCol = (): number => (multi ? (sequential ? seqCol : rowInPage % gridN) : 0);

    /** 这一块放得下吗（按目标列的已用高度算） */
    const fits = (blockH: number): boolean => colUsed[nextCol()]! + blockH <= capAt(pageIdx) + 1e-6;

    const put = (block: number[], blockH: number) => {
      const c = nextCol();
      for (const vi of block) {
        cur.push(vi);
        curCols.push(c);
      }
      colUsed[c] = colUsed[c]! + blockH;
      rowInPage += block.length;
    };

    for (const block of blocks) {
      const blockH = block.reduce((sum, vi) => sum + vrows[vi]!.height, 0);
      const tooTall = blockH > capAt(pageIdx) + 1e-6;

      if (!tooTall) {
        // 放不下时：顺序填充先换下一列，最后一列也满了才换页
        if (cur.length && !fits(blockH)) {
          if (sequential && multi && seqCol < gridN - 1) {
            seqCol++;
            colUsed[seqCol] = 0;
          } else {
            flush();
          }
        }
        if (maxRows && cur.length + block.length > maxRows) flush();
        put(block, blockH);
      } else {
        // 整块比一页还高：退化为逐行放置
        for (const vi of block) {
          const rh = vrows[vi]!.height;
          if (cur.length && colUsed[nextCol()]! + rh > capAt(pageIdx) + 1e-6) {
            if (sequential && multi && seqCol < gridN - 1) {
              seqCol++;
              colUsed[seqCol] = 0;
            } else {
              flush();
            }
          }
          if (maxRows && cur.length >= maxRows) flush();
          put([vi], rh);
        }
      }
    }
    // 先把最后一批行落页，再判断「末页还装不装得下汇总行」——
    // 顺序反了会把倒数第二页当成末页判断，凭空多出一页（已踩过）。
    flush();

    if (b.hasSummary && !footerEveryPage) {
      const lastBody = (pages[pages.length - 1] ?? []).reduce((sum, vi) => sum + vrows[vi]!.height, 0);
      if (lastBody + b.m.footerRow > capAt(pages.length - 1) + 1e-6) {
        pages.push([]);
        colsOf.push([]);
      }
    }

    const groups = pages.length ? pages : [[]];

    return groups.map((rowIndexes, gi) => {
      const bodyH = rowIndexes.reduce((s, vi) => s + vrows[vi]!.height, 0);
      const withHeader = showHeaderAtAll && (gi === 0 || repeatHeader);
      const isLast = gi === groups.length - 1;
      const withFooter = hasFooter && (footerEveryPage || isLast);
      // 本页出现的源数据行（同一行被拆成多段时只计一次；分组头/组尾行的 src 是 -1）
      const srcRows = [...new Set(rowIndexes.map((vi) => vrows[vi]!.src))]
        .filter((ri) => ri >= 0)
        .map((ri) => b.rows[ri]!);
      const sumRows = footerMode === 'last' ? b.rows : srcRows;
      const pageSummary = withFooter && b.hasSummary ? b.summaryFor(sumRows) : null;
      const footerExtra = withFooter ? footerHtmlOf(b, ctx, sumRows, footerMode === 'last' && !isLast ? undefined : gi) : '';
      const withFooterH = withFooter
        ? (pageSummary ? b.m.footerRow : 0) + (footerExtra ? b.footerExtraH : 0)
        : 0;

      /**
       * 多组：按分页阶段记下的列号分组（不能再用 `i % n` 重新推 ——
       * 「顺序填充」下同一列的行是连续的，重新推会把内容串组）。
       */
      const parts: number[][] =
        gridN > 1
          ? (() => {
              const out: number[][] = Array.from({ length: gridN }, () => []);
              const cols = colsOf[gi] ?? [];
              rowIndexes.forEach((vi, i) => out[cols[i] ?? 0]!.push(vi));
              return out;
            })()
          : [rowIndexes];
      const bodyHPerGroup =
        gridN > 1 ? Math.max(...parts.map((g) => g.reduce((sum, vi) => sum + vrows[vi]!.height, 0))) : bodyH;

      const warnings: string[] = [];
      const cap = capAt(gi);
      // 多组时一页的「高度」是各列里最高的那一列，不是所有列之和
      const tallest = bodyHPerGroup;
      if (tallest > cap + 1e-6) {
        const worst = rowIndexes.reduce((a, b2) => (vrows[b2]!.height > vrows[a]!.height ? b2 : a), rowIndexes[0]!);
        const vr = vrows[worst]!;
        const where = vr.src >= 0 ? `第 ${vr.src + 1} 行` : vr.kind === 'groupHeader' ? '分组头' : '分组尾';
        warnings.push(
          `${where}高 ${vr.height.toFixed(1)}pt 超过整页可用高度 ${cap.toFixed(1)}pt，` +
            `已独占一页并溢出 ${(tallest - cap).toFixed(1)}pt` +
            (vr.cells.some((c) => !c.splittable) ? '（含 renderFormatter 单元格，无法按行拆分）' : ''),
        );
      }

      /**
       * 补行数（autoCompletion）：按「本页剩余高度 / 标准行高」，受 maxRows 约束。
       * 多组时剩余高度按**最高那一列**算，补出来的空行每列各铺一份。
       */
      const rowUnit = Math.max(b.m.footerRow, b.m.bodyRowMin);
      let padRows = 0;
      if (autoCompletion && rowUnit > 0) {
        const remain = cap - tallest;
        if (remain > 0) {
          padRows = Math.floor(remain / rowUnit + 1e-6);
          if (maxRows) padRows = Math.min(padRows, maxRows - rowIndexes.length);
          padRows = Math.max(0, padRows);
        }
      }
      const renderGroup = (idx: number[]) =>
        tableHtml(b.slots, vrows, idx, b.headerRows, {
          showHeader: withHeader,
          fontSize: b.fontSize,
          padX: b.padX,
          padY: b.padY,
          border: b.border,
          m: b.m,
          headerStyles: b.headerStyles,
          borderOpts: b.borderOpts,
          summary: pageSummary,
          showFooter: withFooter,
          footerExtra,
          padRows,
          mergeClean,
        });

      /** 多组脚函数：每页一次，第 4 个参数是本页数据（不是全量） */
      const gridFooter = gridFooterHtmlOf(b.gridFooterFn, b.options, b.rows, ctx.data, srcRows);
      const gridFooterH = gridFooter ? gridFooterHeightOf(gridFooter, ctx, b.m, ctx.width as number, b.fontSize) : 0;
      const mainHtml = gridN > 1 ? gridWrapHtml(gridN, parts.map(renderGroup), gutter) : renderGroup(rowIndexes);
      const measuredH =
        bodyHPerGroup + padRows * rowUnit + (withHeader ? b.m.headerHeight : 0) + withFooterH + gridFooterH + b.frameH;
      const height = b.lHeight !== undefined && isLast ? Math.max(measuredH, b.lHeight) : measuredH;

      /**
       * 元素级 styler 的落点。
       *
       * `styler` 编译出的 CSS 由 core 放进 `ctx.style`，别的元素都把它拼在自己的根节点上；
       * 表格之前完全没用它，于是「样式函数」这个控件对表格是死的。
       * 只在非空时包一层容器，避免给所有表格加一层 DOM、影响既有输出。
       */
      const inner = withGridFooter(mainHtml, gridFooter);
      const html = ctx.style
        ? `<div style="width:100%;height:100%;${ctx.style}">${inner}</div>`
        : inner;

      return {
        html,
        height: pt(height),
        warnings: [...(gi === 0 ? b.warnings : []), ...gridWarnings, ...warnings],
      };
    });
  },
});
