import { renderCodeView } from './code-view.js';
import { applyUpperCase } from './uppercase.js';
import {
  fontSizeOptions,
  gridColumnsOptions,
  lineHeightOptions,
  tableBorderOptions,
  tableCellBorderOptions,
  tableHeaderFontWeightOptions,
  tableHeaderFontSizeOptions,
  textAlignOptions,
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

/** styler 系列返回 CSS 对象，这里转成内联样式串 */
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

/**
 * 条码列的 `tableColumnHeight` 换算成 pt。
 *
 * 缺省 30pt；带 `pt` 后缀时按 pt 取，无单位值（如 `"30"`）按 px 换算成 22.5pt。
 * 注意二维码列不走这里：二维码列的无单位值直接按 pt 处理。
 */
const barcodeHeightPt = (v: unknown, defaultPt: number) => {
  if (v === undefined || v === null || v === '') return defaultPt;
  const s = String(v).trim();
  const x = parseFloat(s);
  if (!Number.isFinite(x)) return defaultPt;
  return /pt$/i.test(s) ? x : x * 0.75;
};

/**
 * 单元格/表头的水平对齐样式。justify 时还要补
 * text-align-last 与 text-justify：只写 text-align:justify 时最后一行
 * （短文本就是唯一一行）不会被拉开，视觉上仍贴左，等于没生效。
 */
const alignCss = (align: string): string =>
  align === 'justify'
    ? 'text-align:justify;text-align-last:justify;text-justify:distribute-all-lines'
    : `text-align:${align}`;

/** 单元格边框（pt）。测量与 CSS 必须共用同一常量。 */
const CELL_BORDER = 0.5;
/** 亚像素余量（pt/行）：浏览器按设备像素舍入，实测每行比计算值高约 0.24pt。 */
const SUBPIXEL_GUARD = 0.3;
/**
 * 每行最小高度（pt）：18pt。
 *
 * 它决定「表格行高」：字号 9pt、行高 9.75pt 只能撑到 9.75pt，
 * 这条 `height` 把行撑到 18pt。
 */
const ROW_MIN = 18;
/**
 * 表格外框的盒子高度（pt）：等于各行高度之和。
 * 只画单元格边框，table 本身没有外框，因此不加边框占用的 0.75pt。
 */
const TABLE_FRAME = 0.75;

interface ColDef {
  title?: string;
  field?: string;
  width?: number;
  checked?: boolean;
  align?: string;
  /** 表头水平对齐，优先于 align（`t.halign || t.align`） */
  halign?: string;
  /** 垂直对齐，表头与正文都生效 */
  vAlign?: string;
  /** 列级左右内边距（pt），覆盖全局 cellPadding */
  paddingLeft?: number;
  paddingRight?: number;
  colspan?: number;
  rowspan?: number;
  renderFormatter?: string;
  /** 列内容类型：text | sequence（行号）| barcode | qrcode | image */
  tableTextType?: string;
  /** 单元格取值格式化（column.formatter2） */
  formatter2?: string;
  /** 单元格样式（column.styler2） */
  styler2?: string;
  /** 表头单元格样式（column.stylerHeader） */
  stylerHeader?: string;
  barcodeType?: string;
  qrcodeType?: string;
  scale?: number;
  /** 条码列格式（column.tableBarcodeMode，默认 CODE128A） */
  tableBarcodeMode?: string;
  /** 二维码列容错率（column.tableQRCodeLevel） */
  tableQRCodeLevel?: number;
  /** 码列是否在图形下方显示码值（column.showCodeTitle） */
  showCodeTitle?: boolean;
  /** 条码颜色（column.barColor） */
  barColor?: string;
  /** 条码条宽（column.barWidth） */
  barWidth?: number;
  /** 列高，条码列用它撑高 */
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
  /** 列级数字转中文大写/金额，0-7 档；作用于表尾聚合数值 */
  upperCase?: string;
}

/** 展开 colspan 之后的一个「数据列」 */
interface Slot {
  def?: ColDef;
  field?: string;
  width: number;
  align: string;
  /** 表头水平对齐（halign ?? align ?? left） */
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
   * 把它当 CSS 强写在 td 上（`td:not([rowspan]) { height: Npt }`），
   * 内容再高也不撑开 —— 详见 `metricsOf` 里的说明。
   */
  bodyRowFixed: number | null;
  /**
   * 表尾（tfoot 汇总行）的高度：`max(18, 一行文字)`。
   * 表尾不吃 `tableBodyRowHeight`，固定按 18pt 算。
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
   * lineHeight 是显式声明的行高（单位 pt），未声明时按 9.75pt / 9pt 比例计算。
   */
  const declaredLine = num(opt?.lineHeight, 0);
  const lineHeight = declaredLine > 0 ? declaredLine : Math.max(1, fontSize * LINE_RATIO);
  const cellExtra = padY * 2 + CELL_BORDER + SUBPIXEL_GUARD;
  /**
   * 表头行高：显式声明（headerHeight / tableHeaderRowHeight）时直接用声明值，
   * CSS `height` 小于内容最小高度时浏览器会自然撑开（6pt 实测 14px）。
   * 未声明时才按 18pt 算。
   */
  const explicitHeader = Math.max(num(declaredHeader, 0), num(opt?.headerRowHeight, 0));
  const perRow = explicitHeader > 0 ? explicitHeader : Math.max(ROW_MIN, lineHeight + cellExtra);
  const declaredBody = num(opt?.bodyRowHeight, 0);
  return {
    lineHeight,
    cellExtra,
    headerHeight: perRow * Math.max(1, headerRowCount),
    /**
     * 表体行高。
     *
     * `bodyRowFixed` 非空表示模板显式声明了 `tableBodyRowHeight`。
     * 此时在所有单元格填好之后把声明高度写到每个 td 上，条码/图片撑出多少都不改变它：
     * 声明值就是最终行高，与内容无关（小于内容最小高度时浏览器自然撑开）。
     *
     * 没声明时才由内容决定：条码列的 30pt + 上下 margin 5×2 = 40pt。
     */
    bodyRowFixed: declaredBody > 0 ? declaredBody : null,
    bodyRowMin: declaredBody > 0 ? declaredBody : ROW_MIN,
    footerRow: Math.max(ROW_MIN, lineHeight + cellExtra),
  };
}

function headerRowsOf(raw: unknown): ColDef[][] {
  if (!Array.isArray(raw) || !raw.length) return [];
  return Array.isArray((raw as unknown[])[0]) ? (raw as ColDef[][]) : [raw as ColDef[]];
}

/**
 * 把二维表头重建成一维列清单。
 *
 * 三步处理：colspan 展开为等宽的副本；rowspan 展开时把副本按原位插到下层；
 * 最下层没有 field 的列继承上层同位置的 field。
 *
 * 数据列取展开后的结果，「数量 / 单价 / 金额」这类 `rowspan: 2` 的列
 * 会保留下来，挂在列上的 `tableSummary` 也能取到值。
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

  // ② rowspan 展开。逐层往下插副本，索引与上层对齐（按 columnIdx splice）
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
    // 列 align 优先；未设时用表格级 textAlign 补上
    align: String(c.align ?? defaultAlign),
    halign: String(c.halign || c.align || 'left'),
    vAlign: String(c.vAlign ?? 'middle'),
    ...(c.paddingLeft !== undefined ? { padLeft: num(c.paddingLeft, 0) } : {}),
    ...(c.paddingRight !== undefined ? { padRight: num(c.paddingRight, 0) } : {}),
    renderFormatter: c.renderFormatter,
    // 序号列靠 tableTextType === 'sequence' 判定，不是「无 field」——
    // 「备注」列同样无 field，但它是 'text'，留空。
    textType: String(c.tableTextType ?? 'text'),
    formatter2: c.formatter2,
    styler2: c.styler2,
    stylerHeader: c.stylerHeader,
  }));

  /**
   * 列宽归一化。
   *
   * 宽为 0/未设的列先平分宽度，再整体按比例缩放到表格宽度。
   * 这一步必须先补宽度：合并表头里 `rowspan` 的独立列常常没写 width，
   * 若直接按 0 参与归一化，该列 colgroup 会是 0pt——表头宽度 0，
   * 设计器里点不到（命中落在元素外），打印出来也是一列空白。
   */
  const even = totalWidth / (slots.length || 1);
  for (const s of slots) if (!(s.width > 0)) s.width = even;
  const sum = slots.reduce((s, x) => s + (x.width || 0), 0);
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
  /**
   * 一行多组（gridColumns>1）时开启「浏览器自然折行」：不预插 <br>、给 td 加
   * word-break:break-all，让浏览器按实际列宽折行撑高，同行按最高格撑高，
   * 单元格不拥挤、有留白。若预插 <br>，测量层按 pt 预算会少折行，内容挤在一起。
   */
  naturalWrap = false,
): CellPaint {
  const rawValue = slot.field ? row[slot.field] : undefined;

  // 列级样式：styler2(value, row, index, options)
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
  // 列内容类型：sequence / barcode / qrcode / image
  if (slot.textType === 'sequence') {
    const text = String(rowIndex + 1);
    return { html: escapeHtml(text), height: m.lineHeight + m.cellExtra, lines: [text], splittable: true, style };
  }
  if (slot.textType === 'image') {
    const src = String(rawValue ?? '');
    /**
     * 图片列高度：图片按 `tableColumnHeight || 50pt` 定高，
     * 缺省 50pt；行高仍不小于文字行高。
     */
    const imgH = Math.max(m.lineHeight + m.cellExtra, num(slot.def?.tableColumnHeight, 50));
    return {
      html: src ? `<img src="${escapeHtml(src)}" style="max-width:100%;max-height:100%"/>` : '',
      height: imgH,
      lines: [],
      splittable: false,
      style,
    };
  }
  if (slot.textType === 'barcode' || slot.textType === 'qrcode') {
    const text = rawValue === undefined || rawValue === null ? '' : String(rawValue);
    /**
     * 设计态占位行（默认 testData 是 `[{}]`，码列值全空）：不渲染码尺寸。
     * 否则码列会用本体+留白+码值行的固定高度（如 49.75pt）把空行撑到 50pt，
     * 设计态用紧凑占位行。按普通文字空行占位，行高回落到正文最小高。
     * 设计态填了真实 testData 时 text 非空，仍走下面的正常码渲染。
     */
    if (ctx.design === true && text === '') {
      return { html: '', height: m.lineHeight + m.cellExtra, lines: [''], splittable: true, style };
    }
    const d = slot.def;
    const isQr = slot.textType === 'qrcode';
    const showPlain = !!d?.showCodeTitle;
    /**
     * 条码列：
     *   `height = tableColumnHeight || "30pt"`（写进 SVG height 属性，
     *   无单位值按 px 解析）、`margin: 5pt 10pt`、
     *   `width: calc(100% - 20pt)`（即左右各留 10pt）。
     * 所以**行高 = 本体高 + 5×2**，不是本体高本身；margin 计入行高。
     *
     * 二维码列：
     *   边长取 `min(tableColumnHeight || 20, 列宽 || 20)`，`margin: 2pt 0pt`，
     *   显示码值时文字在图形下方另占一行，不压缩二维码本身。
     *   所以行高 = 边长 + 2×2（有码值文字再加一行文字高）。
     */
    const codeH = isQr
      ? Math.max(1, Math.min(num(d?.tableColumnHeight, 20), slot.width))
      : Math.max(m.lineHeight + m.cellExtra, barcodeHeightPt(d?.tableColumnHeight, 30));
    // 留白放进元素框：条码左右各 10pt / 上下各 5pt，二维码上下各 2pt（左右靠居中）。
    const insetX = isQr ? 0 : 10;
    const insetY = isQr ? 2 : 5;
    // 码值文字行高按浏览器 normal（码值 div 没有显式 line-height），
    // normal（Chrome 下 ≈ 字号 × 0.975），不是表格的 lineHeight（9.75/9 倍，
    // 会把行高多算约 1pt）。用具名常量锁住这个实测比例，避免散落魔数。
    const CODE_TITLE_LINE_RATIO = 9.75 / 10;
    const codeTitleLine = fontSize * CODE_TITLE_LINE_RATIO;
    const titleLine = showPlain ? codeTitleLine : 0;
    // 容器高度 = 符号本体 + 上下留白 + 码值文字行；留白不计入符号本体高度。
    const boxH = codeH + insetY * 2 + titleLine;
    const view = renderCodeView({
      text,
      kind: isQr ? 'qrcode' : 'barcode',
      // 按字段类型分流：条码设置不能漏进二维码。切换字段类型时旧字段会残留在列上，
      // 若二维码列仍读 tableBarcodeMode/barcodeType，就会拿条码 bcid 生成、渲染成扁长条码。
      symbology: isQr
        ? String(d?.qrcodeType ?? 'qrcode')
        : String(
            d?.tableBarcodeMode ??
              d?.barcodeType ??
              // 表格条码列的默认码制是 CODE128A（不是 CODE128）
              'code128a',
          ),
      scale: num(d?.barWidth, 1),
      barcolor: d?.barColor === undefined ? undefined : String(d.barColor),
      level: d?.tableQRCodeLevel,
      // 表格列的码没有 hideTitle，是否显示码值只由 showCodeTitle 决定
      hideTitle: !showPlain,
      autoWidth: false,
      // 条码左右留白走 padding，宽度必须跟着减，不然图案被拉伸；
      // 二维码列用块级 div 铺满单元格、SVG width=100% 横向拉伸（高度仍按边长），
      // 所以要给满单元格宽度，不能按边长给成正方形（那是对独立二维码元素的行为）。
      width: isQr
        ? Math.max(1, slot.width - padX * 2)
        : Math.max(1, slot.width - padX * 2 - insetX * 2),
      height: boxH,
      insetX,
      insetY,
      // 码值文字行高按 ≈字号，覆盖 renderCodeView 的 lineHeight/fontSize*1.5；
      // 符号本体仍按净高渲染，不再被多扣一行。
      lineHeight: m.lineHeight,
      titleLineOverride: codeTitleLine,
      qrStretch: isQr,
      fontSize,
      textAlign: 'center',
    });
    return {
      html: view.html,
      height: boxH,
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
        // 改成纯文本
      }
    }
  }

  const text = value === undefined || value === null ? '' : String(value);
  const wrapped = wrapLines(text, { fontSize }, Math.max(1, slot.width - padX * 2), ctx.measurer);
  const lines = wrapped.length ? wrapped : [''];
  if (naturalWrap) {
    // 文本原样交给浏览器，配 break-all 按实际列宽折行；行高交给
    // measureRows 量最终 HTML（td height 是最小值，浏览器取 max(声明, 内容)）回填。
    // lines 仍保留预估值供分页拆行使用，因此这里只改 html 与 style。
    const breakAll = 'word-break:break-all;word-wrap:break-word';
    return {
      html: escapeHtml(text),
      height: lines.length * m.lineHeight + m.cellExtra,
      lines,
      splittable: true,
      style: [style, breakAll].filter(Boolean).join(';'),
    };
  }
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
  /** row = 用户给了整个 <tr>；cell = 用户给了 <td>；content = 只是单元格里的内容 */
  shape: 'row' | 'cell' | 'content';
  /** 第一个 <td> 上写的 colspan，没写按 1 算；量文字折行宽度时用 */
  colspan: number;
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
   * 注意不是源数据下标 —— 分组会把交错的源行按组重排（groupBy 规则），
   * 所以内部顺序与源顺序不同，两者必须分开记（踩过：按源下标取，行内容串组）。
   */
  offset: number;
  /** 组内每行对应的源数据下标 */
  srcIndexes: number[];
  headerHtml?: GroupHtml;
  footerHtml?: GroupHtml;
}

/**
 * 分组函数可以返回整行 <tr>、单元格 <td>，或只是单元格里的内容。
 * 不主动补 colspan：要跨几列由用户自己写。
 */
function toGroupHtml(out: unknown): GroupHtml | undefined {
  if (out === undefined || out === null || out === '') return undefined;
  const html = String(out);
  const shape = /^\s*<tr[\s>]/i.test(html) ? 'row' : /^\s*<td[\s>]/i.test(html) ? 'cell' : 'content';
  const span = html.match(/<td\b[^>]*\bcolspan\s*=\s*["']?(\d+)/i);
  const colspan = Math.max(1, Math.min(64, Number(span?.[1]) || 1));
  return { html, shape, colspan };
}

/** 量高只要单元格里的内容，不要 <tr>/<td> 外壳 */
function groupMeasureHtml(gh: GroupHtml): string {
  if (gh.shape === 'content') return gh.html;
  const cell = gh.html.match(/<td\b[^>]*>([\s\S]*?)<\/td>/i);
  return cell ? cell[1]! : gh.html;
}

/** 用户自己返回的 td/tr 补上表格单元格默认样式，已显式写的属性不覆盖 */
function withGroupCellDefaults(html: string, cellBorder: string): string {
  const defaults = [
    ['padding', '0pt 4pt'],
    ['box-sizing', 'border-box'],
    ['vertical-align', 'middle'],
    ['height', `${ROW_MIN}pt`],
    ['word-wrap', 'break-word'],
    ['word-break', 'break-all'],
  ] as const;
  return html.replace(/<td\b([^>]*)>/gi, (_, attrs: string) => {
    const style = attrs.match(/(\sstyle\s*=\s*)(["'])([\s\S]*?)\2/i);
    const existing = style?.[3] ?? '';
    const add = defaults
      .filter(([prop]) => !new RegExp(`\\b${prop}\\s*:`, 'i').test(existing))
      .map(([prop, val]) => `${prop}:${val}`);
    if (cellBorder && !/\bborder(-left|-right)?\s*:/i.test(existing)) add.push(cellBorder);
    if (!add.length) return `<td${attrs}>`;
    const merged = add.join(';');
    if (style) {
      const end = (style.index ?? 0) + style[0].length;
      const body = existing.trim() ? `${existing.trim().replace(/;$/, '')};${merged}` : merged;
      return `<td${attrs.slice(0, end - 1)}${body}"${attrs.slice(end)}>`;
    }
    return `<td${attrs} style="${merged}">`;
  });
}

/**
 * 分组计划（createTableRow 的 groupFields 分支）。
 *
 *   groupFields / groupFieldsFormatter(rows, options, printData) → ['field', ...]
 *   groupFormatter(colTotal, tableData, printData, groupData, options) → HTML
 *   groupFooterFormatter(同上) → HTML
 *
 * groupData = { ...分组字段值, rows: 组内行 }。
 */
function planGroups(
  rows: Record<string, unknown>[],
  oRaw: Record<string, unknown>,
  ctx: RenderContext,
  colTotal: number,
): GroupPlan[] | null {
  /**
   * 分组配置挂在 `printElementType` 上，不在 `options` 上。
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
        g.headerHtml = toGroupHtml(groupFn(colTotal, rows, ctx.data, groupData, o));
      } catch {
        /* 格式化失败只是没有分组头 */
      }
    }
    if (groupFooterFn) {
      try {
        g.footerHtml = toGroupHtml(groupFooterFn(colTotal, rows, ctx.data, groupData, o));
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

  /** 分组头/组尾：默认只有第一列有 td，高度按该列宽度量（内容由用户函数返回） */
  const pushGroupRow = (gh: GroupHtml, kind: 'groupHeader' | 'groupFooter', keepWithNext: boolean) => {
    const measureW =
      slots.slice(0, gh.colspan).reduce((sum, sl) => sum + sl.width, 0) || src.width;
    const measured = src.measureHtml
      ? src.measureHtml(groupMeasureHtml(gh), measureW, src.fontSize)
      : undefined;
    // 分组行至少占一行标准高度（18pt）：表格单元格最小高度就是 18pt，
    // 只按一行文字算会矮一截，后面的行位置会逐行错开。
    vrows.push({
      src: -1,
      kind,
      groupHtml: gh,
      height: Math.max(m.lineHeight + m.cellExtra, ROW_MIN, measured ?? 0),
      keepWithNext,
      spans: slots.map((_, ci) =>
        ci === 0 ? { rowSpan: 1, colSpan: 1, hidden: false } : { rowSpan: 0, colSpan: 0, hidden: true },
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
 * 行/表级边框：8 种取值（见 tableHeaderBorder 等控件），
 * 实现方式是按取值给 `<tr>` 挂不同 class（`tableTarget-border-all/left/tb/...`）。
 * 实现上直接生成内联样式，含义一一对应。
 *
 * 关键分工：**横线归行（tr 的上下边）、竖线归单元格（td 的左右边）**，
 * 交叉点交给 `border-collapse: collapse` 合并，因此可以表达
 * 「只要横线」「只要竖线」这类组合。
 */
/** 一行多组（gridColumns）：每组是一个独立小表，横向并排 */
function gridColumnsOf(o: Record<string, unknown>): number {
  return Math.max(1, Math.min(4, Math.trunc(num(o.gridColumns, 1)) || 1));
}

/**
 * 把 n 个小表横向拼起来。
 *
 * `gutter` 是「一行多组间隔」（pt）：每列左右各留 gutter，外层再用负 margin 抵消，
 * 效果是相邻两组之间间隔 2×gutter，最外侧仍对齐元素边界。
 */
function gridWrapHtml(n: number, parts: string[], gutter = 0): string {
  const width = 100 / n;
  const pad = gutter > 0 ? `padding-left:${gutter}pt;padding-right:${gutter}pt;` : '';
  // 外层宽度扩 2×gutter 再用负 margin 抵消：子项 1/N 才等于 (W+2g)/N，
  // 扣掉左右 padding 后表格宽 (W-2g(N-1))/N，相邻组间隔 2×gutter、总宽仍为 W。
  const outer = gutter > 0
    ? `width:calc(100% + ${2 * gutter}pt);margin-left:-${gutter}pt;margin-right:-${gutter}pt;`
    : '';
  // 不要给列容器加 overflow:hidden：小表的 table 是 100% 宽 + 自身 border，
  // 右边缘会超出容器 1px，hidden 会把右侧竖线裁掉（这一列不设 overflow）。
  // 表格自己有 table-layout:fixed 约束宽度，不会溢出到相邻组。
  const cols = parts
    .map((html) => `<div style="width:${width}%;box-sizing:border-box;${pad}">${html}</div>`)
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

/** 单元格边框只有「有 / 无」两种（border-td-all / border-td-none），管竖线 */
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
 * 统计规则：count 数「非空值」的个数、sum/avg/min/max 先数值化再算、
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
  const totalColumns = slots.length;
  // 已被前一个聚合单元格跨列覆盖到的位置（不含），对应列不再单独输出单元格，
  // 与表体的 colspan 规则一致；否则跨列会让表尾总列数超出表格列数，后面的单元格溢到表格外。
  let coveredUntil = 0;
  for (let si = 0; si < totalColumns; si++) {
    if (si < coveredUntil) continue;
    const slot = slots[si]!;
    const def = slot.def;
    if (!def) {
      cells.push({ html: '', colspan: 1, align: 'center' });
      continue;
    }
    /**
     * 取数：先取该字段非空的行，再把字段值转成数字（非数字记 0）。
     * count 数的是这些行的条数，统计只认非空的字段值。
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

    // 默认聚合：自定义函数缺席或返回空时都走这里，保证「透明示例函数」等同于没配函数
    // upperCase 只作用于数值部分，标题与 text 分支不加转换
    const upper = (v: string | number) => applyUpperCase(def.upperCase, v);
    const defaultSummary = () => {
      const total = fieldData.reduce((a, b) => a + b, 0);
      switch (def.tableSummary) {
        case 'count':
          return `${titleOf('计数:')}${upper(rows.filter((r) => r).length)}`;
        case 'sum':
          return `${titleOf('合计:')}${upper(fmt(total))}`;
        case 'avg':
          return `${titleOf('平均值:')}${upper(fmt(total / (fieldData.length || 1)))}`;
        case 'min':
          return `${titleOf('最小值:')}${upper(fmt(fieldData.length ? Math.min(...fieldData) : 0))}`;
        case 'max':
          return `${titleOf('最大值:')}${upper(fmt(fieldData.length ? Math.max(...fieldData) : 0))}`;
        case 'text':
          return escapeHtml(def.tableSummaryText ?? '');
        default:
          return '';
      }
    };

    let html = '';
    const custom = def.tableSummaryFormatter ? ctx.compile?.(def.tableSummaryFormatter) : undefined;
    if (custom) {
      try {
        const out = custom(def, fieldData, rows, 0);
        // 空返回视为「不自定义」：回退默认聚合（示例函数即靠此保持透明）
        html = out === undefined || out === null || out === '' ? defaultSummary() : String(out);
      } catch {
        html = defaultSummary();
      }
    } else {
      html = defaultSummary();
    }

    // 合并列数不超过剩余列数：末列跨列超出表格列数时按剩余列数封顶
    const span = Math.min(
      Math.max(1, Math.round(num(def.tableSummaryColspan, 1))),
      totalColumns - si,
    );
    cells.push({
      html,
      colspan: span,
      align: String(def.tableSummaryAlign ?? 'center'),
    });
    coveredUntil = si + span;
  }

  return { cells, height: m.lineHeight + m.cellExtra };
}

/**
 * 调一次 footerFormatter。pageIndex 的含义：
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
    // 参数顺序：footerFormatter(options, rows, data, pageData, pageIndex)
    const out = b.footerFn(ctx.options, b.rows, ctx.data, pageData, pageIndex);
    return out === undefined || out === null ? '' : String(out);
  } catch {
    return '';
  }
}

/**
 * 多组脚函数。签名（getGridColumnsFooterFormatter 的调用点）：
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

/** 网格页脚容器：text-align:left; clear:both */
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
   * 表尾单元格高度显式写 18pt（`ROW_MIN`）。
   * 表尾不吃 `tableBodyRowHeight`，因此不用 `bodyRowMin`。
   */
  const base =
    `padding:${padY}pt ${padX}pt;font-size:${fontSize}pt;line-height:${m.lineHeight}pt;height:${ROW_MIN}pt;` +
    // 表尾字重 400（不是 700）
    `box-sizing:border-box;font-weight:400;` +
    cellBorderCss(borderOpts.cellBorder, border);
  const tds = (summary?.cells ?? [])
    .map((c) => `<td colspan="${c.colspan}" style="${base};${alignCss(c.align)}">${c.html}</td>`)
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
    /**
     * 表头是否作为设计器交互入口：默认 true 输出 `<th data-col>`。
     * 一行多组时只有第一组可交互（只认第一组表头），
     * 其余组传 false，输出等价样式的 `<td>`（不带 data-col），
     * 设计器所有表头入口都只认 `th`，这样其余组天然不可选列/拖列宽/右键菜单/双击编辑。
     */
    interactive?: boolean;
    /**
     * 「表格头显示=不显示」的设计态标记：design 且 tableHeaderRepeat='none' 时
     * 保留 thead 并把 thead / thead tr 背景设为 firebrick、th 透明透出红色，
     * 提醒用户这段表头打印时不会出现。打印态走 remove(thead)，不带此标记。
     */
    hiddenMark?: boolean;
    /** 列未设 halign/align 时的默认对齐（取表格级 textAlign） */
    defaultAlign?: string;
  } = {},
): string {
  if (!headerRows.length) return '';
  const interactive = opts.interactive !== false;
  const hfs = opts.headerFontSize && opts.headerFontSize > 0 ? opts.headerFontSize : fontSize;
  /**
   * 表头字重默认 400（普通），模板可用 tableHeaderFontWeight 显式覆盖。
   */
  const hfw = opts.headerFontWeight ?? '400';
  /**
   * 表头背景默认值：`#e8e8e8`。
   * `tableHeaderBackground` 未设置时取该值。
   */
  const bg = opts.background ?? '#e8e8e8';
  /**
   * 表头单元格样式。
   * 水平对齐取 halign，没有时取 align，都没有则左对齐（按 halign || align）；
   * 垂直对齐用同一个 `vAlign`。
   * 列级 padding 覆盖全局 cellPadding（简写顺序 top/right/bottom/left）。
   * `height` 显式给 18pt：`th` 不匹配 `td { height: 18pt }` 那条规则。
   * hiddenMark 设计态下 th 背景透明，透出 tr 的 firebrick。
   */
  const perRow = m.headerHeight / Math.max(1, headerRows.length);
  const thBaseOf = (c: ColDef) => {
    const pl = c.paddingLeft !== undefined ? num(c.paddingLeft, padX) : padX;
    const pr = c.paddingRight !== undefined ? num(c.paddingRight, padX) : padX;
    const align = String(c.halign || c.align || opts.defaultAlign || 'left');
    const va = String(c.vAlign ?? 'middle');
    return (
      `padding:${padY}pt ${pr}pt ${padY}pt ${pl}pt;font-size:${hfs}pt;line-height:${m.lineHeight}pt;` +
      `height:${perRow}pt;box-sizing:border-box;font-weight:${hfw};${alignCss(align)};vertical-align:${va};` +
      `background:${opts.hiddenMark ? 'transparent' : bg};${cellBorderCss(opts.cellBorder, border)}`
    );
  };
  const rowBorder = rowBorderCss(opts.rowBorder, border);
  const trStyle = opts.hiddenMark ? `background:firebrick${rowBorder ? `;${rowBorder}` : ''}` : rowBorder;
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
          // data-col：设计器点表头选列用。
          // 只有叶子行（最后一行表头）的下标才对应列属性面板的列下标。
          // 非交互组（一行多组的第 2..N 组）不输出 data-col，且改用 td 标签，
          // 让设计器表头入口（都认 th）完全不命中；样式仍走 thBaseOf，视觉一致。
          const colAttr = interactive && rowIdx === lastRowIdx ? ` data-col="${rawIdx}"` : '';
          const attrs = `${cs > 1 ? ` colspan="${cs}"` : ''}${rs > 1 ? ` rowspan="${rs}"` : ''}${colAttr}`;
          const title = escapeHtml(c.title ?? '').replace(/&lt;br\s*\/?&gt;/gi, '<br/>');
          const extra = headerStyles[colCursor] ?? '';
          colCursor += cs;
          const tag = interactive ? 'th' : 'td';
          return `<${tag}${attrs} style="${thBaseOf(c)}${extra ? `;${extra}` : ''}">${title}</${tag}>`;
        })
        .join('');
      return `<tr${trStyle ? ` style="${trStyle}"` : ''}>${cells}</tr>`;
    })
    .join('');
  return `<thead>${rows}</thead>`;
}

/**
 * 表尾模式（设计态与打印态共用，避免两处判断漂移）：
 *   'no'   → 不出表尾
 *   'last' → 只在最后一页出，统计全量数据（总计）
 *   其它    → 每页都出，统计当页数据（小计）—— 默认
 * `tableSummaryScope:'all'` 是 'last' 的等价写法。
 */
function footerModeOf(options: Record<string, unknown>): 'no' | 'page' | 'last' {
  const repeat = String(options.tableFooterRepeat ?? '');
  const scope = String(options.tableSummaryScope ?? '');
  return repeat === 'no' ? 'no' : repeat === 'last' || scope === 'all' ? 'last' : 'page';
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
    /** 跨页续接的合并单元格是否清空文字（rowsColumnsMergeClean） */
    mergeClean?: boolean;
    /** 表头是否作为设计器交互入口（一行多组时只有第一组为 true） */
    interactiveHeader?: boolean;
    /** 「表格头显示=不显示」的设计态标记（tr 砖红、th 透明），仅设计态传 true */
    hiddenMark?: boolean;
    /** 表头单元格默认对齐（表格级 textAlign） */
    defaultAlign?: string;
  },
): string {
  const { fontSize, padX, padY, border, m } = opts;
  // 竖线归单元格、横线归行（见 rowBorderCss 的说明）
  const cellBorder = cellBorderCss(opts.borderOpts?.body.cellBorder, border);
  const rowBorder = rowBorderCss(opts.borderOpts?.body.rowBorder, border);
  /** 正文单元格样式。`slot` 不传时用表格级左右内边距和垂直居中；列级 padding / vAlign 只在有 slot 时生效。 */
  const tdStyle = (align: string, slot?: Slot) => {
    const pl = slot?.padLeft !== undefined ? slot.padLeft : padX;
    const pr = slot?.padRight !== undefined ? slot.padRight : padX;
    const va = slot?.vAlign ?? 'middle';
    return (
      `padding:${padY}pt ${pr}pt ${padY}pt ${pl}pt;font-size:${fontSize}pt;line-height:${m.lineHeight}pt;` +
      `${cellBorder};box-sizing:border-box;${alignCss(align)};vertical-align:${va}`
    );
  };

  const colgroup = `<colgroup>${slots.map((s) => `<col style="width:${s.width}pt">`).join('')}</colgroup>`;
  const pageStart = rowIndexes[0] ?? 0;
  const pageEnd = rowIndexes[rowIndexes.length - 1] ?? 0;

  const body = rowIndexes
    .map((vi) => {
      const vr = vrows[vi]!;
      // 分组头/组尾：整个 <tr> 原样输出；<td> 包一层 <tr>；普通内容包 <tr><td>，都不补 colspan。
      // 每个 td 按普通单元格画左右竖线，横线由 tr 负责。
      if (vr.groupHtml) {
        const gh = vr.groupHtml;
        if (gh.shape === 'row') return withGroupCellDefaults(gh.html, cellBorder);
        const tr = `<tr${rowBorder ? ` style="${rowBorder}"` : ''}>`;
        if (gh.shape === 'cell') return `${tr}${withGroupCellDefaults(gh.html, cellBorder)}</tr>`;
        return `${tr}<td style="${tdStyle('left', undefined)};height:${vr.height}pt">${gh.html}</td></tr>`;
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
         * 续接单元格默认**重复原格文字**（`fixMergeSpan` 只在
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

  // 自动补全：在正文末尾补空行撑满可用高度（autoCompletion）
  const padCount = Math.max(0, Math.round(opts.padRows ?? 0));
  const padHtml = padCount
    ? Array.from({ length: padCount }, () => {
        /**
         * 补出来的空行高度用 `bodyRowMin`（即 `tableBodyRowHeight`），
         * 不用 `lineHeight + cellExtra`：空行是 `<tr><td>&nbsp;</td></tr>`，
         * 行高由 td height 决定，与文字行高无关。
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
      ? theadHtml(headerRows, m, fontSize, padX, padY, border, opts.headerStyles, {
          ...(opts.borderOpts?.header ?? {}),
          interactive: opts.interactiveHeader,
          hiddenMark: opts.hiddenMark,
          defaultAlign: opts.defaultAlign,
        })
      : ''
  }<tbody>${body}${padHtml}</tbody>${
    opts.showFooter
      ? tfootHtml(opts.summary, m, fontSize, padX, padY, border, opts.footerExtra, opts.borderOpts?.footer ?? {})
      : ''
  }</table>`;
}

/** 一次把「列 / 合并 / 行高 / 折行」算出来，render 与 paginate 复用 */
function build(ctx: RenderContext) {
  // 分组配置挂在 printElementType 上，options 优先
  const o = { ...(ctx.typeOptions ?? {}), ...ctx.options };
  /**
   * 默认值：字号 9pt、行高 9.75pt、左右 4pt、行高 18pt。
   * `cellPadding` 若被显式声明，则四周统一用它；
   * 没声明时才回到「上下 0 / 左右 4pt」这套默认。
   */
  const declaredPad = o.cellPadding === undefined || o.cellPadding === null || o.cellPadding === ''
    ? null
    : num(o.cellPadding, 0);
  const padX = declaredPad ?? 4;
  const padY = declaredPad ?? 0;
  const fontSize = num(o.fontSize, 9);
  // 表格级默认对齐：列没设 align 时按表格默认
  const textAlign = typeof o.textAlign === 'string' && o.textAlign ? o.textAlign : 'left';
  // 表格数据源只接受数组；字符串/数字/对象等非数组当空数组处理。
  const fieldValue = getField(ctx.data, o.field as string);
  const rows = Array.isArray(fieldValue) ? fieldValue as Record<string, unknown>[] : [];
  const headerRows = headerRowsOf(o.columns);
  let slots = slotsOf(headerRows, ctx.width as number, textAlign);
  /**
   * 行高：显式声明优先；没声明时按 9.75 / 9 的比例计算。
   */
  const declaredLine = num(o.lineHeight, 0);
  const m = metricsOf(fontSize, padY, o.headerHeight, headerRows.length, {
    bodyRowHeight: o.tableBodyRowHeight,
    headerRowHeight: o.tableHeaderRowHeight,
    lineHeight: declaredLine > 0 ? declaredLine : undefined,
  });

  const mergeFn = typeof o.rowsColumnsMerge === 'string' ? ctx.compile?.(o.rowsColumnsMerge) : undefined;

  /**
   * 一行多组（gridColumns）：每组是一个独立小表，只占元素宽度的 1/N。
   * 所以**列宽必须按 1/N 算**，否则 colgroup 会按整宽分配、后几列被挤出可视区
   * （踩过：表头只剩第一列）。
   *
   * 合并单元格跨组会破坏 rowspan 跨行结构，所以先探一次合并情况；有合并就改成单组。
   * 探测只在设置了 gridColumns 时发生，不影响默认路径。
   */
  let gridN = 1;
  const wantGrid = gridColumnsOf(o);
  if (wantGrid > 1) {
    const probe = computeSpans(rows, slots, mergeFn, ctx.data);
    if (!probe.some((row) => row.some((sp) => sp.rowSpan > 1 || sp.hidden))) {
      gridN = wantGrid;
      /**
       * 一组多列之间的间隔（gridColumnsGutter）由 gridWrapHtml 用左右 padding 实现：
       * 外层宽扩 2×gutter 并用负 margin 抵消，每组容器宽 (W+2g)/N，扣掉左右 padding 后
       * 表格实际可用宽 = (W - 2g(N-1))/N。列宽必须按这个可用宽算，否则
       * `table-layout:fixed` + colgroup 会把小表撑到 W/N，吃掉全部组间间隔。
       */
      const gutter = Math.max(0, num(o.gridColumnsGutter, 0));
      const groupWidth = ((ctx.width as number) - 2 * gutter * (gridN - 1)) / gridN;
      slots = slotsOf(headerRows, groupWidth, textAlign);
    }
  }

  /**
   * 分组计划。分组时**每一组单独算合并与序号** —— createRowTarget 拿到的是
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
          : paintCell(slice[li]!, slot, idx, ctx, m, padX, fontSize, slice, gridN > 1),
      );
      /**
       * rowStyler 依次接收行数据、表格 options、行下标，返回 CSS 对象，
       * 作为行级样式折进该行每个单元格。
       * 行下标是第三个参数。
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
      // 固定行高时不再让单元格内容顶高（td height 是强写上去的）
      if (m.bodyRowFixed === null) {
        for (let ci = 0; ci < slots.length; ci++) {
          const span = g[li]![ci]!;
          if (span.hidden || span.rowSpan > 1) continue;
          h = Math.max(h, paints[gi]![ci]!.height);
        }
      }
      rowHeights[gi] = h;
    }
    // 组内合并行的加高（只在组内累加，跨组不串）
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
  // 每列独立调用 getHeaderStyler：只有写了函数的列拿到样式，
  // 未配置或函数报错的列保持默认（空样式）。不能让上一列的结果串下来。
  const headerStyles: string[] = [];
  for (const slot of slots) {
    let style = '';
    if (slot.stylerHeader) {
      const fn = ctx.compile?.(slot.stylerHeader);
      if (fn) {
        try {
          style = cssToInline(fn(slot.def ?? { field: slot.field }));
        } catch {
          /* 该列报错时保持默认，不外溢到其他列 */
        }
      }
    }
    headerStyles.push(style);
  }

  const warnings: string[] = [];
  const summaryFor = (subset: Record<string, unknown>[]) => buildSummary(subset, slots, ctx, m);

  /**
   * 表格脚函数（footerFormatter）：
   *   footerFormatter(options, rows, data, pageData, pageIndex) -> '<tr>…</tr>'
   * 与汇总行不同，它返回任意 HTML，高度只能量。Node 下没有 DOM，改成一行。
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

  /** 表格 lHeight：末页的 printLine 不小于它 */
  const lHeight =
    o.lHeight === undefined || o.lHeight === null ? undefined : Math.max(0, num(o.lHeight, 0));

  /**
   * 细分边框与表头样式（10 个属性）。
   * 默认值：全都有边框、表头 #e8e8e8 + 700，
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
  /** 外框占的盒子高度；'noBorder' 时不画框，自然为 0 */
  const frameTb = String(o.tableBorder ?? '');
  const frameH = frameTb === 'noBorder' || frameTb === 'no-border' ? 0 : TABLE_FRAME;

  /**
   * 用浏览器 DOM 量一遍行高，覆盖估算值。
   *
   * 估算是 `行数 × lineHeight + cellExtra`，遇到 renderFormatter 这类「内容自己带高度」
   * 的格子会严重低估（template2 估 20pt，实际 56pt），一页就被塞进 40 行，整张表溢出到页外。
   *
   * **量的是最终要输出的那版 HTML**（td 上带 `height`），不给一个剥掉高度的版本：
   * td 的 height 在表格布局里是**最小值**，浏览器返回的 `tr` 高度就是
   * `max(声明高度, 内容高度)`，与浏览器排版一致。剥掉高度会让
   * `height:100%` 一类的内容塌成一行，量到错误的值。
   *
   * 没有 DOM（Node / 打印服务端）时保持估算。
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
        // 量行高必须和最终输出同构：设计态始终有 thead（供选列），打印 'none' 时没有，
        // 多量一行会让下标整体错位
        showHeader: ctx.design === true || String(o.tableHeaderRepeat ?? 'true') !== 'none',
        fontSize,
        padX,
        padY,
        border: borderColor,
        m,
        headerStyles,
        borderOpts,
        defaultAlign: textAlign,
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
    // 设计态 render 与打印态 paginate 共用同一份「能否拆多组」判定（含合并单元格退回单组），
    // 避免两处各算一遍 gridN 出现漂移。
    gridN,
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
    defaultAlign: textAlign,
    width: ctx.width as number,
    measureHtml: ctx.measureHtml,
    groups,
  };
}

/**
 * 表格：两阶段分页（先测量、再切分）。
 *
 * 超高行（`rowOverflow`）：
 *   - `avoid`（默认）：整行优先。当前页放不下、但一整页放得下时整行换页；只有整行
 *     高于一整页可用高度才按单元格文本行拆到多页，拆时首页剩余空间尽量填上。
 *   - `auto`：放不下就拆。当前页剩余空间放不下时立即按剩余高度拆开接着排，尽量
 *     填满当前页，余下内容到下一页继续。
 * 两种模式拆段都不加标记、内容不丢；表尾合计等拆开的行显示完再出。
 * 含 `renderFormatter`、合并单元格或图片/条码等非文字格的行无法按行拆，只能整行保留。
 */
export const tableElement = defineElement({
  type: 'table',
  name: '表格',
  group: '基础',
  defaultOptions: {
    /**
     * 9pt：表格字号的默认值。
     * 不写 `cellPadding`：默认值是「上下 0 / 左右 4pt」，
     * 这里落了值 build() 就不会再走那套默认。
     */
    fontSize: 9,
    borderColor: '#000000',
    // 新增表格不写 tableHeaderRepeat（渲染侧 ?? 'true' 默认每页显示），
    // 写 'true' 会落在档位之外导致面板显示「true（自定义）」
    // 超高行默认整行优先（对应 CSS break-inside: avoid），只有超过一整页才拆
    rowOverflow: 'avoid',
    // 新增表格自带 3 个示例列，否则列面板一片空白没法编辑
    columns: [
      { title: '列1', field: 'col1', width: 120, checked: true },
      { title: '列2', field: 'col2', width: 120, checked: true },
      { title: '列3', field: 'col3', width: 120, checked: true },
    ],
  },
  schema: [
    // 4 Tab 结构：基础 / 样式 / 列 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'field', label: '字段名', control: { type: 'field-picker' } },
            {
              kind: 'field', key: 'testData', label: '测试数据',
              control: { type: 'textarea' },
            },
            // 表头是**四态**（每页 / 首页 / 不显示），不是开关：
            // 渲染侧按 'page' / 'first' / 'none' 分流，开关只能给出 true/false，
            // 「不显示」这一档根本无法表达，因此也用下拉。
            {
              kind: 'field', key: 'tableHeaderRepeat', label: '表格头显示',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '每页显示', value: 'page' },
                  { label: '首页显示', value: 'first' },
                  { label: '不显示', value: 'none' },
                ],
              },
            },
            {
              kind: 'field', key: 'tableFooterRepeat', label: '表格脚显示',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '不显示', value: 'no' },
                  { label: '每页显示', value: 'page' },
                  { label: '最后显示', value: 'last' },
                ],
              },
            },
            {
              kind: 'field', key: 'autoCompletion', label: '自动补全',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '是', value: 'true' },
                  { label: '否', value: 'false' },
                ],
              },
            },
            { kind: 'field', key: 'maxRows', label: '每页最大行数', control: { type: 'number', min: 0, max: 200, step: 1 } },
            {
              kind: 'field', key: 'fixed', label: '位置固定',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '否', value: 'false' },
                  { label: '是', value: 'true' },
                ],
              },
            },
            {
              kind: 'field', key: 'columns', label: '列', control: { type: 'columns-editor' },
              // 列列表只在「表格可编辑且表头单层」时出现。
              // editable 取 printElementType.editable（缺省 true）；表头单层指 columns 只有一行数组
              // （兼容单层一维写法），多行/合并表头无法用扁平列列表表达，改由点击表头在「列」Tab 编辑。
              when: (o) => {
                if (o.editable !== undefined && !o.editable) return false;
                const cols = o.columns;
                if (!Array.isArray(cols) || cols.length === 0) return false;
                return Array.isArray(cols[0]) ? cols.length === 1 : true;
              },
            },
          ],
        },
        {
          title: '样式',
          children: [
            { kind: 'field', key: 'fontFamily', label: '字体', control: { type: 'font' } },
            { kind: 'field', key: 'fontSize', label: '字体大小', control: { type: 'select', options: fontSizeOptions } },
            { kind: 'field', key: 'lineHeight', label: '字体行高', control: { type: 'select', options: lineHeightOptions } },
            {
              kind: 'field', key: 'textAlign', label: '左右对齐',
              control: { type: 'select', options: textAlignOptions },
            },
            {
              kind: 'field', key: 'rowOverflow', label: '超高行',
              control: {
                type: 'select',
                options: [
                  { label: '整页优先', value: 'avoid' },
                  { label: '填满页面', value: 'auto' },
                ],
              },
            },
            {
              kind: 'field', key: 'gridColumns', label: '一行多组',
              control: {
                type: 'select',
                options: gridColumnsOptions,
              },
            },
            {
              kind: 'field', key: 'gridColumnsDirection', label: '一行多组排列',
              control: {
                type: 'select',
                options: [
                  { label: '顺序填充', value: '' },
                  { label: '横排填充', value: 'horizontal' },
                ],
              },
              when: (o) => Number(o.gridColumns ?? 1) > 1,
            },
            {
              kind: 'field', key: 'gridColumnsGutter', label: '一行多组间隔',
              control: { type: 'number', suffix: 'pt', min: 0, max: 20, step: 0.75 },
              when: (o) => Number(o.gridColumns ?? 1) > 1,
            },
            {
              kind: 'field', key: 'tableBorder', label: '表格边框',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '有边框', value: 'border' },
                  { label: '无边框', value: 'noBorder' },
                ],
              },
            },
            { kind: 'field', key: 'tableHeaderBorder', label: '表头边框', control: { type: 'select', options: tableBorderOptions } },
            { kind: 'field', key: 'tableHeaderCellBorder', label: '表头单元格边框', control: { type: 'select', options: tableCellBorderOptions } },
            { kind: 'field', key: 'tableHeaderRowHeight', label: '表头行高', control: { type: 'select', options: lineHeightOptions } },
            { kind: 'field', key: 'tableHeaderBackground', label: '表头背景', control: { type: 'color' } },
            { kind: 'field', key: 'tableHeaderFontSize', label: '表头字体大小', control: { type: 'select', options: tableHeaderFontSizeOptions } },
            { kind: 'field', key: 'tableHeaderFontWeight', label: '表头字体粗细', control: { type: 'select', options: tableHeaderFontWeightOptions } },
            { kind: 'field', key: 'tableBodyRowHeight', label: '表体行高', control: { type: 'select', options: lineHeightOptions } },
            { kind: 'field', key: 'tableBodyRowBorder', label: '表体行边框', control: { type: 'select', options: tableBorderOptions } },
            { kind: 'field', key: 'tableBodyCellBorder', label: '表体单元格边框', control: { type: 'select', options: tableCellBorderOptions } },
            { kind: 'field', key: 'tableFooterBorder', label: '表尾边框', control: { type: 'select', options: tableBorderOptions } },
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
              kind: 'field', key: 'rowsColumnsMerge', label: '行/列合并函数',
              control: {
                type: 'code', lang: 'js',
                signature: '(row, col, colIndex, rowIndex, tableData, printData) => [rowSpan, colSpan]',
              },
            },
            {
              kind: 'field', key: 'rowsColumnsMergeClean', label: '跨页合并是否清除',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '是', value: 'true' },
                  { label: '否', value: 'false' },
                ],
              },
            },
            {
              kind: 'field', key: 'groupSequenceContinue', label: '分组序号续编',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '是', value: 'true' },
                  { label: '否', value: 'false' },
                ],
              },
            },
            {
              kind: 'field', key: 'groupFields', label: '分组字段（多选）',
              control: { type: 'field-multi-select', source: 'columns', labelMode: 'both', placeholder: '选择分组字段' },
              hint: '下拉多选，显示「列标题（字段名）」；与「分组字段函数」互斥，选了字段会清空函数',
              when: (o) => !o.groupFieldsFormatter,
            },
            {
              kind: 'field', key: 'groupFieldsFormatter', label: '分组字段函数',
              control: { type: 'code', lang: 'js', signature: '(rows, options, printData) => string[]' },
              hint: (o) => {
                // 从当前表格列取真实字段名做示例（嵌套表头取最后一行叶子列）
                const cols = o.columns;
                const rows = Array.isArray(cols)
                  ? (Array.isArray(cols[0]) ? (cols as unknown[][]) : [cols as unknown[]])
                  : [];
                const leaves = (rows[rows.length - 1] ?? []) as Array<Record<string, unknown>>;
                const fields = leaves
                  .map((c) => c?.field)
                  .filter((f): f is string => typeof f === 'string' && !!f)
                  .filter((f, i, arr) => arr.indexOf(f) === i);
                const sample = fields.length ? fields.slice(0, 2).map((f) => `"${f}"`).join(',') : '"dept","team"';
                return `function(rows, options, printData){ return [字段名, ...] }：动态返回按哪些字段分组，返回字段名数组（如 [${sample}]）；与「分组字段（多选）」互斥，写了函数会隐藏多选。`;
              },
            },
            {
              kind: 'field', key: 'groupFormatter', label: '分组头格式化函数',
              control: { type: 'code', lang: 'js', signature: '(colTotal, tableData, printData, groupData, options) => HTML' },
            },
            {
              kind: 'field', key: 'groupFooterFormatter', label: '分组脚格式化函数',
              control: { type: 'code', lang: 'js', signature: '(colTotal, tableData, printData, groupData, options) => HTML' },
            },
            {
              kind: 'field', key: 'footerFormatter', label: '表格脚函数',
              control: { type: 'code', lang: 'js', signature: '(options, rows, data, pageRows, pageIndex) => HTML' },
            },
            {
              kind: 'field', key: 'gridColumnsFooterFormatter', label: '多组表格脚函数',
              control: { type: 'code', lang: 'js', signature: '(options, rows, printData, pageRows) => HTML' },
            },
            {
              kind: 'field', key: 'styler', label: '样式函数',
              control: { type: 'code', lang: 'js', signature: '(value, options, index, data) => CSS' },
            },
            {
              kind: 'field', key: 'rowStyler', label: '行样式函数',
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
    const gridN = b.gridN;
    const gutter = Math.max(0, num(ctx.options.gridColumnsGutter, 0));
    // 与打印态同一套规则：默认（''）顺序填充先塞满第一组，'horizontal' 按行号轮流。
    const sequential = String(ctx.options.gridColumnsDirection ?? '') !== 'horizontal';
    const tableOpts = {
      // 'none' = 打印有数据时不出表头（见 paginate 里的三态说明）；
      // 设计态仍出表头，否则隐藏表头的表格没法点选列 / 右键列菜单 / 拖列宽
      showHeader: ctx.design === true || String(ctx.options.tableHeaderRepeat ?? 'true') !== 'none',
      // 设计态 + 'none' 时把表头标成 firebrick，提示打印时这段表头不出现
      hiddenMark: ctx.design === true && String(ctx.options.tableHeaderRepeat ?? 'true') === 'none',
      fontSize: b.fontSize,
      padX: b.padX,
      padY: b.padY,
      border: b.border,
      m: b.m,
      headerStyles: b.headerStyles,
      borderOpts: b.borderOpts,
      defaultAlign: b.defaultAlign,
      summary: b.hasSummary ? b.summaryFor(b.rows) : null,
      // 设计态也要尊重 tableFooterRepeat:'no'（不区分设计/打印，
      // 'no' 时连 tfoot 都不插）。只有 hasSummary/footerFn 而漏判模式，会让设计态
      // 错误地多出一条汇总行，与打印态不一致。
      showFooter: footerModeOf(ctx.options) !== 'no' && (b.hasSummary || !!b.footerFn),
      footerExtra: footerHtmlOf(b, ctx, b.rows, 0),
    };

    let table: string;
    let bodyH: number;
    if (gridN > 1) {
      // 设计态也拆多组（不区分设计/打印，都走 createGridColumnsStructure）。
      // 把行分到 N 组：默认顺序填充全塞第一组（其余组只剩表头），横排时按行号轮流。
      const parts: number[][] = Array.from({ length: gridN }, () => []);
      vrows.forEach((_, i) => parts[sequential ? 0 : i % gridN]!.push(i));
      table = gridWrapHtml(
        gridN,
        parts.map((idx, gi) =>
          tableHtml(b.slots, vrows, idx, b.headerRows, {
            ...tableOpts,
            // 只有第一组表头作为设计器交互入口（只认第一组表头）：
            // 其余组输出 <td>，不带 data-col，设计器选列/拖列宽/右键/双击编辑都不命中。
            interactiveHeader: gi === 0,
          }),
        ),
        gutter,
      );
      // 多组时一页高度取最高的那一组，不是所有组之和（与 paginate 的 bodyHPerGroup 同一算法）
      bodyH = Math.max(...parts.map((g) => g.reduce((s, vi) => s + vrows[vi]!.height, 0)));
    } else {
      /**
       * 一行数据都没有时补一行空白占位（不填 field 时也给一行空 td）。
       * 用 tableHtml 的 padRows 生成 `<td>&nbsp;</td>`，与打印态空数据分支同款。
       */
      const blankPad = vrows.length === 0 ? 1 : 0;
      table = tableHtml(b.slots, vrows, vrows.map((_, i) => i), b.headerRows, {
        ...tableOpts,
        ...(blankPad ? { padRows: blankPad } : {}),
      });
      bodyH = vrows.reduce((s, v) => s + v.height, 0) + blankPad * b.m.bodyRowMin;
    }

    const gridFooter = gridFooterHtmlOf(b.gridFooterFn, b.options, b.rows, ctx.data, b.rows);
    const baseH =
      bodyH +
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
     * 表头三态（`getHtml` / `getTableHtml`）：
     *   'first' → 只在第一页显示（`o > 0` 时 remove('thead')）
     *   'none'  → **完全不显示**（只要有数据就 remove('thead')；只有设计态才保留并标红）
     *   其它    → 每页都显示（默认）
     *
     * 'false' 是设计器开关使用的取值，按 'first' 处理。
     */
    const headerMode = String(ctx.options.tableHeaderRepeat ?? 'true');
    const repeatHeader = headerMode !== 'first' && headerMode !== 'false';
    const showHeaderAtAll = headerMode !== 'none';
    const contH = (continuationHeight as number | undefined) ?? (usableHeight as number);

    const footerMode = footerModeOf(ctx.options);
    const hasFooter = footerMode !== 'no' && (b.hasSummary || !!b.footerFn);
    const footerEveryPage = hasFooter && footerMode === 'page';
    /**
     * 每页都要放表尾时，容量必须把它扣掉，否则整张表会超出页脚（实测超出 8.6pt）。
     * 多组脚函数同样每页都出，也要预留（按 append 后的 outerHeight 计算）。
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
      // 表格外框（border-collapse 下的 0.75pt/1px）也算进真实盒子高度，
      // 否则容量刚好卡在整行倍数上时会多挤进一行、越过页脚线
      return Math.max(0, total - (withHeader ? b.m.headerHeight : 0) - footReserve - b.frameH);
    };
    const splitCap = Math.max(0, contH - (showHeaderAtAll ? b.m.headerHeight : 0) - footReserve - b.frameH);
    /** 超高行处理方式：`avoid` 整行优先（默认）；`auto` 当前页放不下就拆 */
    const rowOverflow = String(ctx.options.rowOverflow ?? 'avoid') === 'auto' ? 'auto' : 'avoid';
    /** 每页最大行数（maxRows）：既是分页上限，也是自动补行的上限 */
    const maxRows = Math.max(0, Math.trunc(num(ctx.options.maxRows, 0)));
    /** 自动补全（autoCompletion）：补空行撑满可用高度 */
    const autoCompletion = ctx.options.autoCompletion === true || String(ctx.options.autoCompletion) === 'true';

    /**
     * 一行多组（gridColumns）。合并单元格跨组会破坏 rowspan 跨行结构，
     * 所以有合并时改成单组并告警 —— 宁可排成普通表格，也不排出错位的表格。
     */
    let gridN = gridColumnsOf(ctx.options);
    // 注意别叫 warnings：下面每页的告警也叫 warnings，会遮蔽掉这一条（踩过）
    const gridWarnings: string[] = [];
    const baseVRows = buildVRows(b, undefined, b.groups);
    if (gridN > 1 && baseVRows.some((v) => v.spans.some((sp) => sp.rowSpan > 1 || sp.hidden))) {
      gridWarnings.push('表格设置了「一行多组」，但同时含有合并单元格，两者不能一起使用，已按普通单组表格显示');
      gridN = 1;
    }

    /**
     * 超高行拆分（单组）：不按「续页整页容量」预先切好固定段（那样首页放不下
     * 一整段时会被整段推到下一页，首页留下大片空白），而是在分页循环里按当前页
     * 剩余高度动态切段：首页先尽量填满，余下的行在续页继续。多组仍走旧的预切逻辑。
     */
    const dynamicSplit = gridN <= 1;
    const vrows = dynamicSplit ? baseVRows : buildVRows(b, splitCap, b.groups);

    if (!vrows.length) {
      /**
       * 没有数据行时表体正常不渲染空行。
       * 只有显式开启 autoCompletion 才按声明高度补空行——那是另一回事。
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
            defaultAlign: b.defaultAlign,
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

    /** 这一行能否按文字行拆分：不含跨行/跨列合并、且每个单元格都是可折行的文字 */
    const canSplitRow = (vi: number): boolean => {
      const vr = vrows[vi];
      if (!vr || vr.groupHtml) return false;
      if (vr.spans.some((sp) => sp.hidden || sp.rowSpan > 1 || sp.colSpan > 1)) return false;
      return vr.cells.length > 0 && vr.cells.every((c) => c.splittable && Array.isArray(c.lines));
    };
    const linesHtml = (lines: string[]): string => lines.map((l) => escapeHtml(l)).join('<br/>');
    /** 取超高行的一段：从每个单元格的第 cursor 行起取 take 行 */
    const makeRowChunk = (
      vr: VRow,
      cursor: number,
      take: number,
    ): VRow => {
      let maxLinesN = 1;
      const cells: CellPaint[] = vr.cells.map((cell) => {
        const outLines = cell.lines.slice(cursor, cursor + take);
        maxLinesN = Math.max(maxLinesN, outLines.length);
        return {
          html: linesHtml(outLines),
          height: outLines.length * b.m.lineHeight + b.m.cellExtra,
          lines: outLines,
          splittable: true,
          style: cell.style,
        };
      });
      return {
        src: vr.src,
        rowIndex: vr.rowIndex,
        spans: b.slots.map(() => ({ rowSpan: 1, colSpan: 1, hidden: false })),
        cells,
        height: Math.max(b.m.lineHeight + b.m.cellExtra, maxLinesN * b.m.lineHeight + b.m.cellExtra),
        chunk: { index: 1, total: 1 },
      };
    };

    /**
     * 一行多组的填充方向（`gridColumnsDirection`）：
     *
     *   `''`（默认，顺序填充）→ **先填满第一列**，再填第二列。实测证据：grid-demo
     *       12 行数据、3 组、未声明高度，会把 12 行全塞进第 1 组，第 2/3 组只有表头。
     *   `'horizontal'`（横排填充）→ 第 k 行进第 `k % n` 组，视觉上从左上往右读。
     *
     * 注意两者**每页容量不同**：横排时 n 列共享一份 `cap`（各列约 cap/n 高），
     * 竖排时每列各自能撑到 `cap`，一页最多 n×cap。
     */
    /** 跨页续接的合并单元格是否清空文字（rowsColumnsMergeClean） */
    const mergeClean =
      ctx.options.rowsColumnsMergeClean === true || String(ctx.options.rowsColumnsMergeClean) === 'true';
    const sequential = String(ctx.options.gridColumnsDirection ?? '') !== 'horizontal';
    const multi = gridN > 1;
    /** 一组多列之间的间隔（gridColumnsGutter，pt），与 build() 同源 */
    const gutter = Math.max(0, num(ctx.options.gridColumnsGutter ?? ctx.typeOptions?.gridColumnsGutter, 0));

    /**
     * 合并块整块不拆页；块比一页还高时改成按行切，由 tableHtml 在页边界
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
      if (dynamicSplit && block.length === 1 && canSplitRow(block[0]!)) {
        const vi = block[0]!;
        const vr = vrows[vi]!;
        if (maxRows && cur.length >= maxRows) flush();
        const fitsHere = colUsed[0]! + vr.height <= capAt(pageIdx) + 1e-6;
        if (fitsHere) {
          put([vi], vr.height);
          continue;
        }
        // 整行优先（avoid）：当前页放不下、但整行能放进下一张空白页 → 整行换页，不拆。
        // 放不下就拆（auto）：不走这条捷径，直接按当前页剩余高度切段。
        if (rowOverflow === 'avoid' && cur.length && vr.height <= capAt(pageIdx + 1) + 1e-6) {
          flush();
          put([vi], vr.height);
          continue;
        }
        // 整行比一页还高（或 auto 下当前页剩余放不下）：按当前页剩余高度动态切段
        const maxLinesAll = Math.max(1, ...vr.cells.map((c) => c.lines.length));
        const chunks: VRow[] = [];
        let cursor = 0;
        let guard = 0;
        while (cursor < maxLinesAll && guard++ < 5000) {
          if (maxRows && cur.length >= maxRows) flush();
          const minRowH = b.m.lineHeight + b.m.cellExtra;
          let avail = capAt(pageIdx) - colUsed[0]!;
          if (avail < minRowH - 1e-6) {
            if (cur.length) {
              flush();
              continue;
            }
            avail = minRowH;
          }
          let take = Math.max(
            1,
            Math.min(maxLinesAll - cursor, Math.floor((avail - b.m.cellExtra) / b.m.lineHeight + 1e-9)),
          );
          let chunk = makeRowChunk(vr, cursor, take);
          while (chunk.height > avail + 1e-6 && take > 1) {
            take--;
            chunk = makeRowChunk(vr, cursor, take);
          }
          if (chunk.height > avail + 1e-6 && cur.length) {
            flush();
            continue;
          }
          const newVi = vrows.length;
          vrows.push(chunk);
          chunks.push(chunk);
          put([newVi], chunk.height);
          cursor += take;
          if (cursor < maxLinesAll) {
            // 本段已填满当前页，余下内容从下一页继续
            flush();
          }
        }
        const total = Math.max(1, chunks.length);
        chunks.forEach((c, i) => {
          c.chunk = { index: i + 1, total };
        });
        continue;
      }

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
        // 整块比一页还高：改成逐行放置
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

    let pendingSummaryRows: Record<string, unknown>[] = [];
    const rendered: ElementSegment[] = [];
    for (let gi = 0; gi < groups.length; gi++) {
      const rowIndexes = groups[gi]!;
      const bodyH = rowIndexes.reduce((s, vi) => s + vrows[vi]!.height, 0);
      const withHeader = showHeaderAtAll && (gi === 0 || repeatHeader);
      const isLast = gi === groups.length - 1;
      // 本页是否还有没显示完的超高行续段：有则「合计」要等超高行显示完再出
      const hasUnfinished = rowIndexes.some((vi) => {
        const ch = vrows[vi]?.chunk;
        return !!ch && ch.index < ch.total;
      });
      const withFooter = hasFooter && (footerEveryPage || isLast) && !hasUnfinished;
      // 本页出现的源数据行（同一行被拆成多段时只计一次；分组头/组尾行的 src 是 -1）
      const srcRows = [...new Set(rowIndexes.map((vi) => vrows[vi]!.src))]
        .filter((ri) => ri >= 0)
        .map((ri) => b.rows[ri]!);
      // 超高行只在「首段」计入所属页，续段不重复计；默认每页小计且本页有未显示完的
      // 超高行时不出合计，累积到超高行显示完的那一页再一次性结算。
      const startedRows = [
        ...new Set(
          rowIndexes
            .filter((vi) => {
              const v = vrows[vi];
              if (!v || v.src < 0) return false;
              return !v.chunk || v.chunk.index === 1;
            })
            .map((vi) => vrows[vi]!.src),
        ),
      ].map((ri) => b.rows[ri]!);
      let sumRows: Record<string, unknown>[];
      if (footerMode === 'last') {
        sumRows = withFooter ? b.rows : srcRows;
      } else if (footerEveryPage) {
        if (withFooter) {
          sumRows = [...pendingSummaryRows, ...startedRows];
          pendingSummaryRows = [];
        } else {
          pendingSummaryRows.push(...startedRows);
          sumRows = [];
        }
      } else {
        sumRows = withFooter ? srcRows : [];
      }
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
        const overflow = tallest - cap;
        const overflowText =
          overflow >= 28.35
            ? `${(overflow / 28.3465).toFixed(1)} 厘米`
            : `${Math.max(1, Math.round(overflow * 0.3528))} 毫米`;
        const hasMerged = vr.spans.some((sp) => sp.hidden || sp.rowSpan > 1 || sp.colSpan > 1);
        const hasUnsplitCell = vr.cells.some((c) => !c.splittable);
        const reason =
          hasMerged && hasUnsplitCell
            ? '这一行含有合并单元格或不能自动拆分的内容'
            : hasMerged
              ? '这一行有合并单元格'
              : hasUnsplitCell
                ? '这一行里的图片、条码或自定义显示内容不能自动拆分'
                : '';
        warnings.push(
          `${where}超过一整页${reason ? `，${reason}` : ''}，只能整行放在单独一页，底部约 ${overflowText}的内容会被纸张裁掉。` +
            '可以精简这一行的内容，或把页面「分页规则」改为「不分页」，让纸张随内容变长。',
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
          defaultAlign: b.defaultAlign,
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
       * `styler` 编译出的 CSS 由 core 放进 `ctx.style`，这里拼在表格自己的根节点上。
       * 只在非空时包一层容器，避免给所有表格都加一层 DOM。
       */
      const inner = withGridFooter(mainHtml, gridFooter);
      const html = ctx.style
        ? `<div style="width:100%;height:100%;${ctx.style}">${inner}</div>`
        : inner;

      rendered.push({
        html,
        height: pt(height),
        warnings: [...(gi === 0 ? b.warnings : []), ...(gi === 0 ? gridWarnings : []), ...warnings],
      });
    }
    return rendered;
  },
});
