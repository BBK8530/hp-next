/**
 * 共享场景数据：从 tools/props/matrix.mts 抽取，供「逐元素 UI 视觉测试」复用。
 *
 * 这里只放「测什么」——场景（让每个属性都有东西可作用）、扰动值（把默认值改成
 * 一个明显不同的合法值）、上下文（属性的 when 前提）、模板构造。渲染与判定在
 * _core.mts。matrix.mts 与本框架共用这一份，改场景只需改这里一处。
 */
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../../..');

export interface Scene {
  options: Record<string, unknown>;
  printData: Record<string, unknown>;
  typeOptions?: Record<string, unknown>;
  /** 模板（panel）层配置，如 paperHeader / paperFooter 页眉页脚线 */
  panel?: Record<string, unknown>;
  extra?: Array<{ type: string; options: Record<string, unknown> }>;
  after?: Array<{ type: string; options: Record<string, unknown> }>;
  /** 显式保留在 options 中的 key（不搬到 printElementType） */
  keepInOptions?: string[];
  byKey?: Record<string, {
    options?: Record<string, unknown>;
    printData?: Record<string, unknown>;
    typeOptions?: Record<string, unknown>;
    panel?: Record<string, unknown>;
    paperFooter?: number;
    keepInOptions?: string[];
    extra?: Array<{ type: string; options: Record<string, unknown> }>;
    after?: Array<{ type: string; options: Record<string, unknown> }>;
  }>;
  note?: string;
}

export const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** HTML 元素探针：高对比底 + 边框 + 大字，让几何/旋转/层级等扰动一眼可见 */
export const HTML_PROBE =
  '<div style="box-sizing:border-box;width:100%;height:100%;padding:8pt;background:#fff3cd;border:2pt solid #b91c1c;font:bold 16pt sans-serif;color:#1d4ed8">HTML 探针<br><span style="font-size:11pt;color:#15803d">ABC 123</span></div>';

/**
 * 3:2 高对比图案图（左红右蓝、中间黄椭圆、白色竖条）。
 * 用于 fit / borderRadius / rotate 等属性：1px 纯色图放进容器完全看不出差异，
 * 换成图案图后 contain/cover/fill/none、圆角裁切、旋转角度都一眼可见。
 */
export const PNG_PATTERN =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAABQCAIAAABd+SbeAAABVklEQVR4nO3bu23DMABFUU/iLVKk88ZZJwt4jIBugsAwJJqyJOaZOgQr4RbEgSp+TqWU07OhWd/ELWjU5je6fn5UZimlHvRvzpev+sxpQIMGndOEIIIGDToHEXRQE4IIGjToHETQQU0IImjQoHMQQQc1IYigQYPOQQT9D83P98QspUx+B724mXR8Cn0vDroWtCAuakBPEC9FbG9APyrvBD1nfSzo9YiNzaGht0JsbI4IvTliewMa9NbQ+yE2NoeA3huxsQENeoumD2J7Axo0aNCgQYMGDfrFpj9iYzMatD8aNGjQoEGDBg16QGj70aCHg3Zm2A/aKTjo4aDnuN1U2gXa3bt+0G6T9oN2P7of9B/3e23qvyu0NyxeZY0OPdeEIIIGDToHEXRQE4IIGjToHETQQU0IImjQoHMQQQc1IYigQYPOQQQd1IQggk6Frg/N+iZuQaM2N4dH2xZl3QKaAAAAAElFTkSuQmCC';

/** 与 PNG_PATTERN 尺寸相同、颜色不同的绿底图，作 src/formatter 的扰动值（与基线可区分） */
export const PNG_GREEN =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAABQCAIAAABd+SbeAAAAg0lEQVR42u3QQQ0AAAgEoEthKGta1BbOBxsJSE1zIApEi0a0aNEWRItGtGjRFkSLRrRo0YgWjWjRohEtGtGiRSNaNKJFi0a0aESLFo1o0YgWLRrRohEtWjSiRSNatGhEi0a0aNGIFo1o0aIRLRrRokUjWjSiRYtGtGhEixaNaNGI/mMB8gXyrH366dMAAAAASUVORK5CYII=';

const LONG =
  '这一段长文本用来观察换行、行高、缩进与左右对齐的实际效果。\n' +
  '    第二行带四个前导空格，用于验证 leftSpaceRemoved。\n' +
  '第三行继续拉长内容，确保窄框内一定会折行。';

export const DATA = {
  name: '张三',
  sn: '123456789012',
  url: 'https://example.com/probe',
  longUrl: 'https://example.com/probe/' + 'segment-'.repeat(14) + 'end',
  amount: 1234.5,
  longText: LONG,
  mediumLong: LONG.repeat(12),
  veryLong: LONG.repeat(24),
  img: PNG_1PX,
  html: '<b>HTML 探针</b>',
  /** 无空格等宽英文串：字间距/内边距/左右对齐在这上面一眼可见 */
  word: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  /** 带空格英文串：对齐与折行观察更直观 */
  words: 'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG 0123456789',
  table: Array.from({ length: 8 }, (_, i) => ({ name: '商品' + (i + 1), qty: String((i + 1) * 3), price: '12.50' })),
};

const COLS = [
  [
    { title: '名称', field: 'name', checked: true },
    { title: '数量', field: 'qty', checked: true },
    { title: '单价', field: 'price', checked: true },
  ],
];
const COLS_SUM = [
  [
    { title: '名称', field: 'name', checked: true },
    { title: '数量', field: 'qty', checked: true, tableSummary: 'sum' },
    { title: '单价', field: 'price', checked: true },
  ],
];
const MULTI = Array.from({ length: 60 }, (_, i) => ({
  name: '商品' + (i + 1), qty: String((i + 1) * 3), price: '12.50', grp: i < 30 ? 'A 组' : 'B 组',
}));
const GROUP_TYPE = { groupFields: ['grp'] };
const GROUP_DATA = Array.from({ length: 12 }, (_, i) => ({
  name: '商品' + (i + 1), qty: String(i + 1), price: '9.90', grp: i < 6 ? 'A 组' : 'B 组',
}));

/** 页眉/页脚线专项：占位元素把页面撑出多页，页眉线/页脚线才能看到位置与分页效果 */
const filler = (field: string): Array<{ type: string; options: Record<string, unknown> }> => [
  { type: 'longText', options: { left: 20, top: 20, width: 420, height: 760, field, fontSize: 9 } },
];

/**
 * 撑页 filler 放左侧窄栏（width:300），被测元素放右侧（left:360）。
 * 两者 x 不重叠：被测元素的 fixed 行为（每页重复 / 只在落点页）一眼可见，
 * 也不会因为两段长文本叠字把分页的微小差异放大成假差异。
 */
const FIXED_FILLER: Array<{ type: string; options: Record<string, unknown> }> = [
  { type: 'longText', options: { left: 20, top: 20, width: 300, height: 760, field: 'veryLong', fontSize: 9 } },
];
const FIXED_OPTIONS = { left: 360, top: 20, width: 160 };

const PAGE_BY_KEY: Record<string, any> = {
  pageBreak: { paperFooter: 600, extra: filler('mediumLong'), options: { top: 500 } },
  fixed: { paperFooter: 300, extra: FIXED_FILLER, options: { ...FIXED_OPTIONS, fixed: false } },
  showInPage: { paperFooter: 300, extra: FIXED_FILLER, options: { ...FIXED_OPTIONS, fixed: true } },
  unShowInPage: { paperFooter: 300, extra: FIXED_FILLER, options: { ...FIXED_OPTIONS, fixed: true } },
};

/** 各元素的基线场景。键 = 元素 type，与 catalog.elements 对应。 */
export const SCENES: Record<string, Scene> = {
  text: {
    options: { left: 20, top: 20, width: 160, height: 36, title: '文本内容', field: 'name', fontSize: 9 },
    printData: DATA,
  },
  longText: {
    options: { left: 20, top: 20, width: 160, height: 90, field: 'longText', fontSize: 9 },
    printData: DATA,
    note: '多行长文本，换行/缩进/行高才有得看',
    byKey: {
      textContentVerticalAlign: { options: { lHeight: 160 } },
      lHeight: { after: [{ type: 'text', options: { left: 20, top: 300, width: 160, height: 20, title: '哨兵' } }] },
    },
  },
  table: {
    options: { left: 20, top: 20, width: 320, height: 160, field: 'table', columns: COLS, tableHeaderRepeat: 'every', fontSize: 9 },
    printData: DATA,
    note: '8 行 3 列，表头/表体/边框/汇总都有内容',
    byKey: {
      tableHeaderRepeat: { options: { height: 700, columns: COLS_SUM }, printData: { ...DATA, table: MULTI } },
      tableFooterRepeat: { options: { height: 700, columns: COLS_SUM }, printData: { ...DATA, table: MULTI } },
      maxRows: { options: { height: 700 }, printData: { ...DATA, table: MULTI } },
      rowOverflow: {
        paperFooter: 200,
        options: { columns: [[
          { title: '名称', field: 'name', width: 180, checked: true },
          { title: '数量', field: 'qty', width: 70, checked: true },
          { title: '单价', field: 'price', width: 70, checked: true },
        ]] },
        printData: { ...DATA, table: [
          { name: '短', qty: '1', price: '1' },
          { name: '中等'.repeat(140), qty: '2', price: '2' },
          { name: '短2', qty: '3', price: '3' },
        ] },
      },
      groupSequenceContinue: {
        paperFooter: 200,
        options: { columns: [[{ title: '序号', field: 'no', checked: true, tableTextType: 'sequence' }, { title: '名称', field: 'name', checked: true }]] },
        printData: { ...DATA, table: GROUP_DATA }, typeOptions: GROUP_TYPE,
      },
      tableFooterBorder: { options: { columns: COLS_SUM } },
      tableFooterCellBorder: { options: { columns: COLS_SUM } },
      gridColumnsDirection: { options: { gridColumns: 3, width: 420 } },
      gridColumnsGutter: { options: { gridColumns: 3, width: 420 } },
      gridColumnsFooterFormatter: { options: { gridColumns: 3, width: 420, columns: COLS_SUM } },
      rowsColumnsMerge: { printData: { ...DATA, table: GROUP_DATA }, typeOptions: GROUP_TYPE },
      // 合并探针与 clean 开关都写在 options（设计器保存模板、参照实际读取的位置），
      // 只让 groupFields 留在 printElementType
      rowsColumnsMergeClean: {
        paperFooter: 70, printData: { ...DATA, table: GROUP_DATA.slice(0, 8) },
        options: { rowsColumnsMerge: 'function(row, col, ci, ri){ return ci === 0 && ri === 0 ? [6, 1] : (ci === 0 ? [0, 0] : [1, 1]) }' },
        keepInOptions: ['rowsColumnsMerge'],
        typeOptions: GROUP_TYPE,
      },
      // 不设 groupFields：参照有 groupFields 时会覆盖 groupFieldsFormatter，探针就不生效了
      groupFieldsFormatter: {
        printData: { ...DATA, table: GROUP_DATA },
        options: { groupFormatter: 'function(ct, rows, d, gd){ return "<div>组::" + (gd.grp || gd.name || "") + "</div>" }' },
      },
      groupFormatter: { printData: { ...DATA, table: GROUP_DATA }, typeOptions: GROUP_TYPE },
      groupFooterFormatter: { printData: { ...DATA, table: GROUP_DATA }, typeOptions: GROUP_TYPE },
      styler: { options: { borderLeft: 'solid', borderTop: 'solid' } },
      rowStyler: { options: { borderLeft: 'solid' } },
    },
  },
  barcode: {
    options: { left: 20, top: 20, width: 180, height: 50, field: 'sn', title: '条码', barcodeType: 'code128' },
    printData: DATA,
    note: 'title 只在没有码值时才当码用',
    byKey: { title: { printData: { ...DATA, sn: '' } } },
  },
  qrcode: {
    options: { left: 20, top: 20, width: 70, height: 70, field: 'url', title: '二维码' },
    printData: DATA,
    byKey: { title: { printData: { ...DATA, url: '' } } },
  },
  // 图片场景：field/src/formatter 的扰动值都指向图案图，避免拿文本当图片地址变成破图，
  // 保证三张对比图里元素始终有内容。
  image: {
    options: { left: 20, top: 20, width: 80, height: 60, src: PNG_PATTERN },
    printData: DATA,
    byKey: {
      field: { printData: { ...DATA, name: PNG_GREEN, sn: PNG_GREEN, amount: PNG_GREEN, url: PNG_GREEN, longText: PNG_GREEN } },
    },
  },
  hline: { options: { left: 20, top: 20, width: 200, height: 10 }, printData: DATA },
  vline: { options: { left: 20, top: 20, width: 10, height: 200 }, printData: DATA },
  rect: { options: { left: 20, top: 20, width: 120, height: 80 }, printData: DATA },
  oval: { options: { left: 20, top: 20, width: 120, height: 80 }, printData: DATA },
  // html 元素两端都靠 formatter / field 取值显示内容（参照还认 options.content），
  // 只设 html 属性是空的。content + field + printData 三重保证内容可见，属性扰动才看得出来。
  html: {
    options: { left: 20, top: 20, width: 200, height: 100, content: HTML_PROBE, field: 'html' },
    printData: { ...DATA, html: HTML_PROBE },
    note: 'HTML 元素用 formatter/field 取值，参照侧用 content 补上；放大到 200x100 让几何/旋转可见',
    byKey: {
      // field 扰动会换成 name/sn/... 等标量字段；参照侧 content 不变、本工程侧换成标量文本，
      // 会造成假差异。让所有候选字段都等于 HTML_PROBE，保证两端内容一致。
      field: { printData: { ...DATA, name: HTML_PROBE, sn: HTML_PROBE, amount: HTML_PROBE, url: HTML_PROBE, longText: HTML_PROBE, html: HTML_PROBE } },
    },
  },
  seal: { options: { left: 20, top: 20, width: 100, height: 100, text: '测试公司' }, printData: DATA },
};

const forPage = (s: Scene): Scene => ({ ...s, byKey: { ...PAGE_BY_KEY, ...(s.byKey ?? {}) } });
for (const t of Object.keys(SCENES)) SCENES[t] = forPage(SCENES[t]!);

/**
 * 已知「参照实现有 bug、本工程的做法正确」的场景。
 *
 * 这类场景像素差异可能极小（元素在整页上占比低），会被整页像素阈值漏判成 ok。
 * 但含义上两端表现确实不同，报告必须如实标为差异并写明原因——不靠放大像素比例
 * （那会误报条码/二维码/线类的已知亚像素差），而是用显式按含义判断。
 * 判定在 _core.mts 的 testOne 里：命中后强制 status=diff，detail 附原因。
 */
export interface KnownDiff {
  key: string;
  /** 变体值匹配（variantLabel） */
  match: (variant: string) => boolean;
  /** 只作用于某元素类型；不填=所有元素 */
  type?: string;
  reason: string;
}
export const KNOWN_DIFF: KnownDiff[] = [
  {
    key: 'showInPage',
    match: (v) => v === 'none',
    reason: '参照 showInPage() 只判断 first/odd/even/last，漏了 none，fixed 元素每页重复渲染；本工程按面板标签"始终隐藏"来隐藏。属参照实现问题，本工程的做法正确。',
  },
  {
    key: 'autoCompletion',
    match: (v) => v === 'false',
    type: 'table',
    reason: '参照用 t && options.autoCompletion 做 truthy 判断，字符串 "false" 被当真值补满行；本工程严格解析布尔。属参照实现问题，本工程的做法正确。',
  },
];

/** 明确不测的属性（理由必须写清） */
export const SKIP: Record<string, string> = {
  axis: '设计器拖拽方向约束，不进渲染',
  draggable: '设计器交互属性，不进渲染',
  __columnProps: '列属性编辑器的内部哨兵，不是真实模板字段',
  testData: '设计器预览专用：仅在无打印数据时用测试数据，渲染期不读（与旧引擎一致）',
};

export function contextFromWhen(when?: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!when) return out;
  const re = /o\.([A-Za-z_$][\w$]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(when))) {
    const rest = when.slice(m.index + m[0].length);
    const eq = rest.search(/(?<![!])===?/);
    if (eq < 0) continue;
    const lit = rest.slice(eq).match(/^===?\s*'([^']*)'/);
    if (lit && out[m[1]!] === undefined) out[m[1]!] = lit[1];
  }
  return out;
}

export const MANUAL_CONTEXT: Record<string, Record<string, unknown>> = {
  borderWidth: { borderLeft: 'solid', borderTop: 'solid', borderRight: 'solid', borderBottom: 'solid' },
  borderColor: { borderLeft: 'solid', borderTop: 'solid', borderRight: 'solid', borderBottom: 'solid' },
  borderStyle: { borderWidth: 2 },
  upperCase: { field: 'amount' },
  testData: { field: '' },
  barWidth: { textType: 'barcode' },
  barTextMode: { textType: 'barcode' },
  barAutoWidth: { textType: 'barcode', width: 60 },
  barcodeMode: { textType: 'barcode' },
  qrCodeLevel: { textType: 'qrcode', field: 'longUrl' },
  formatter: { field: 'name' },
};

const FIELD_CANDIDATES = ['name', 'sn', 'amount', 'url', 'longText'];

export const CODE_PROBES: Record<string, string> = {
  rowsColumnsMerge: 'function(row, col, ci, ri){ return ci === 0 && ri === 0 ? [3, 1] : (ci === 0 ? [0, 0] : [1, 1]) }',
  groupFieldsFormatter: 'function(rows){ return ["name"] }',
  groupFormatter: 'function(colTotal, rows, data, groupData){ return "<div>组头::" + (groupData && groupData.grp) + "</div>" }',
  groupFooterFormatter: 'function(colTotal, rows, data, groupData){ return "<div>组尾::" + (groupData && groupData.grp) + "</div>" }',
  gridColumnsFooterFormatter: 'function(options, rows, data, pageRows){ return "<div>多组表尾</div>" }',
};

export interface Variant { value: unknown; why: string }

export function variantsFor(key: string, control: any, current: unknown, type?: string): Variant[] {
  const eq = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '');
  const out: Variant[] = [];
  const push = (value: unknown, why: string) => {
    if (eq(value, current)) return;
    if (out.some((o) => eq(o.value, value))) return;
    out.push({ value, why });
  };
  switch (control.type) {
    case 'number': {
      const min = typeof control.min === 'number' ? control.min : 0;
      const max = typeof control.max === 'number' ? control.max : 100;
      const step = typeof control.step === 'number' ? control.step : 1;
      const big = Math.min(max, Math.max(min + step * 4, (Number(current) || 0) * 2.5 || max / 3));
      push(round(big, step), `number ${round(big, step)}`);
      push(min, `number ${min}`);
      break;
    }
    case 'select': {
      const list: Array<{ label: string; value: string | number }> = (control.options ?? []).filter((o: any) => o.value !== '');
      const mid = list[Math.floor(list.length / 2)];
      const order = list.length <= 3 ? list : [list[0]!, mid!, list[list.length - 1]!, ...list].filter(Boolean);
      for (const o of order as Array<{ label: string; value: string | number }>) {
        push(o.value, `select ${o.label}=${o.value}`);
        if (out.length >= 2) break;
      }
      break;
    }
    case 'switch':
      push(!current, `switch -> ${!current}`);
      break;
    case 'color':
      push('#ff0000', 'color #ff0000');
      if (!out.length) push('#0000ff', 'color #0000ff');
      break;
    case 'text':
    case 'textarea': {
      // image 的 src 是图片地址：填文本探针会变成破图，三张图都看不出内容。
      // 换成图案图地址，src 扰动能看到图片来源/对齐效果。
      if (type === 'image' && key === 'src') {
        push(PNG_GREEN, 'src 换绿底图');
      } else if (/Border$/.test(key)) {
        for (const v of ['noBorder', 'topBottomBorder', 'leftBorder']) push(v, `border 枚举 ${v}`);
      } else {
        push(PROBE_TEXT, 'text 探针串');
      }
      break;
    }
    case 'font':
      push('serif', 'font serif');
      break;
    case 'field-picker':
      for (const f of FIELD_CANDIDATES) { push(f, `field ${f}`); if (out.length >= 1) break; }
      break;
    case 'code': {
      const special = CODE_PROBES[key];
      if (special) { push(special, '按签名定制的探针函数'); break; }
      const isStyler = /styler/i.test(key);
      // image 的 formatter 返回值当图片地址：返回 CODE_PROBE 文本会破图，
      // 换成返回图案图地址，图才有内容可看。
      if (type === 'image' && key === 'formatter') {
        push(`function(){return ${JSON.stringify(PNG_GREEN)}}`, 'formatter 返回绿底图地址');
        break;
      }
      // html 元素的 formatter 返回值就是正文：返回醒目 HTML，图里才有内容可看。
      if (type === 'html' && key === 'formatter') {
        push(`function(){return ${JSON.stringify(HTML_PROBE)}}`, 'formatter 返回醒目 HTML');
        break;
      }
      push(
        isStyler ? 'function(){return {color:"#ff0000",backgroundColor:"#ffff00"}}' : 'function(){return "CODE_PROBE"}',
        isStyler ? 'styler 返回醒目配色' : 'formatter 返回固定串',
      );
      break;
    }
    case 'columns-editor': {
      const j = (v: unknown) => JSON.stringify(v ?? null);
      const cp = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
      const raw: any[] = Array.isArray(current) && current.length ? (current as any[]) : [{ title: '列1', field: 'name', checked: true }];
      const base: any[][] = Array.isArray(raw[0]) ? (raw as any[][]) : [raw as any[]];
      const row: any[] = base[0]!;
      const locals: Array<{ value: unknown; why: string }> = [];
      const add = (value: unknown, why: string) => {
        if (j(value) === j(current)) return;
        if (locals.some((o) => j(o.value) === j(value))) return;
        locals.push({ value, why });
      };
      if (row[0]) { const v = cp(base); v[0]![0] = { ...v[0]![0]!, title: '列头探针XYZ' }; add(v, '改首列标题'); }
      if (row.length > 1) { const v = cp(base); v[0] = cp(row).slice(0, 1); add(v, '删列'); }
      { const v = cp(base); v[0] = [...cp(row), { title: '序号', tableTextType: 'sequence', checked: true }]; add(v, '加序号列'); }
      if (row.length > 1) { const v = cp(base); const last = v[0]!.length - 1; v[0]![last] = { ...v[0]![last]!, field: 'name' }; add(v, '末列改绑 name'); }
      return locals;
    }
    default:
      return [];
  }
  return out;
}
const PROBE_TEXT = '属性探针 ABC';

function round(v: number, step: number): number {
  const n = Math.round(v / step) * step;
  return Math.round(n * 1000) / 1000;
}

// 函数源码写在 options 里：参照只对 options 里的字符串做 eval 编译，
// printElementType 上的字符串会被当成函数直接调用而报错。
// groupFields 是字段配置、rowsColumnsMerge 保留原用例测 printElementType 位置。
export const TYPE_OPTION_KEYS = new Set([
  'groupFields', 'rowsColumnsMerge',
]);

export function templateOf(
  scene: Scene, options: Record<string, unknown>, type: string,
  typeOptions?: Record<string, unknown>, paperFooter = 840,
  /** 显式保留在 options 里的 key（不走 TYPE_OPTION_KEYS 搬到 printElementType） */
  keepInOptions?: Set<string>,
) {
  const opt = { ...options };
  const pet: Record<string, unknown> = { type, title: type, ...scene.typeOptions, ...typeOptions };
  for (const k of Object.keys(opt)) {
    if (TYPE_OPTION_KEYS.has(k) && !keepInOptions?.has(k)) { pet[k] = opt[k]; delete opt[k]; }
  }
  const extraEls = (scene.extra ?? []).map((e) => ({ options: e.options, printElementType: { type: e.type, title: e.type } }));
  const afterEls = (scene.after ?? []).map((e) => ({ options: e.options, printElementType: { type: e.type, title: e.type } }));
  return {
    json: { panels: [{
      index: 0, width: 210, height: 296.6,
      paperHeader: 0, paperFooter,
      ...(scene.panel ?? {}),
      printElements: [...extraEls, { options: opt, printElementType: pet }, ...afterEls],
    }] },
    printData: scene.printData,
  };
}

/**
 * 视觉辅助（让属性效果「一眼可见」）。
 *
 * 很多属性在默认场景下看不出效果：内边距作用在无边框短文本上、字间距作用在 2 个字上、
 * 图片 fit 作用在 1px 纯色图上、zIndex 没有重叠元素、透明度没有衬底……
 * 这里按 key 提供「衬托物」——边框、浅背景、对照元素、图案图、长文本等。
 *
 * 设计原则：
 *  1. 只加衬托，绝不覆盖被测属性本身（被测值由 variantsFor 最后注入，优先级最高）；
 *  2. 衬托对参照/本工程两端完全相同，不会引入假差异；
 *  3. 集中在这一处维护，各元素脚本无需改动；byKey 里的专属场景优先级更高。
 */
export interface VisualAid {
  options?: Record<string, unknown>;
  printData?: Record<string, unknown>;
  panel?: Record<string, unknown>;
  extra?: Array<{ type: string; options: Record<string, unknown> }>;
  after?: Array<{ type: string; options: Record<string, unknown> }>;
  /** 只在指定元素类型生效；不填=所有 */
  type?: string;
  /** 只在列出的元素类型生效（多类型）；与 type 取并集 */
  types?: string[];
}

// 让内边距可见：四边实线边框 + 浅底 + 足够大的框
const PAD_BOX: Record<string, unknown> = {
  width: 200, height: 70,
  borderLeft: 'solid', borderTop: 'solid', borderRight: 'solid', borderBottom: 'solid',
  borderWidth: 2, borderColor: '#333333', backgroundColor: '#f5f5f5',
};

const VISUAL_AID: VisualAid[] = [
  // 内边距：无边框时 padding 完全看不出，加边框+浅底后文本距边框的距离一目了然
  { key: 'contentPaddingLeft', options: { ...PAD_BOX, field: 'word', fontSize: 9 }, printData: DATA },
  { key: 'contentPaddingTop', options: { ...PAD_BOX, field: 'word', fontSize: 9 }, printData: DATA },
  { key: 'contentPaddingRight', options: { ...PAD_BOX, field: 'word', fontSize: 9 }, printData: DATA },
  { key: 'contentPaddingBottom', options: { ...PAD_BOX, field: 'word', fontSize: 9 }, printData: DATA },
  // 字间距 / 行高 / 对齐 / 颜色：换成无空格长英文串放大差异。
  // 只作用于纯文本元素——条码/二维码改 field 会把码值换成超长串、撑爆码图（假差异），
  // 表格的 field 是数据数组也不能改；码类/表格保留原场景。
  { key: 'letterSpacing', types: ['text', 'longText'], options: { width: 200, field: 'word', fontSize: 9 }, printData: DATA },
  { key: 'textAlign', types: ['text', 'longText'], options: { width: 200, field: 'words', fontSize: 9 }, printData: DATA },
  { key: 'textContentVerticalAlign', types: ['text', 'longText'], options: { height: 90, field: 'words', fontSize: 9 }, printData: DATA },
  { key: 'lineHeight', types: ['text', 'longText'], options: { width: 120, field: 'words', fontSize: 9 }, printData: DATA },
  { key: 'color', types: ['text', 'longText'], options: { field: 'words', fontSize: 9 }, printData: DATA },
  // 图片 fit / borderRadius / rotate：1px 纯色图换成 3:2 图案图，容器 4:3
  { key: 'fit', options: { src: PNG_PATTERN, width: 80, height: 60 }, printData: DATA },
  { key: 'borderRadius', type: 'image', options: { src: PNG_PATTERN, width: 80, height: 60 }, printData: DATA },
  { key: 'rotate', type: 'image', options: { src: PNG_PATTERN, width: 80, height: 60 }, printData: DATA },
  // zIndex：加一个重叠的矩形对照物，改层级时能看出谁盖住谁
  {
    key: 'zIndex',
    extra: [{ type: 'rect', options: { left: 60, top: 45, width: 80, height: 40, backgroundColor: '#ff0000', borderWidth: 2, borderColor: '#000000' } }],
  },
  // 印章透明度：加一个灰色矩形衬底，透明度变化一眼可见（new-only 元素）
  {
    key: 'opacity', type: 'seal',
    extra: [{ type: 'rect', options: { left: 20, top: 20, width: 100, height: 100, backgroundColor: '#777777', borderWidth: 0 } }],
  },
  // 印章旋转 / 文字：给更大画布，旋转角度可见
  { key: 'rotate', type: 'seal', options: { width: 120, height: 120 } },
];

/** VISUAL_AID 元素带 key（接口未列，运行时用） */
type VisualAidWithKey = VisualAid & { key: string };
function aidFor(key: string, type: string): VisualAid | undefined {
  const list = (VISUAL_AID as VisualAidWithKey[]).filter((a) =>
    a.key === key && (!a.type || a.type === type) && (!a.types || a.types.includes(type)));
  if (!list.length) return undefined;
  // 合并同 key 的多条（目前每条 key 唯一，保留扩展余地）
  return list.reduce((acc, a) => ({
    options: { ...acc.options, ...a.options },
    printData: { ...acc.printData, ...a.printData },
    panel: { ...acc.panel, ...a.panel },
    extra: a.extra ?? acc.extra,
    after: a.after ?? acc.after,
  }), {} as VisualAid);
}

export function sceneFor(scene: Scene, key: string, type?: string): { sc: Scene; paperFooter: number } {
  const over = scene.byKey?.[key];
  const aid = type ? aidFor(key, type) : undefined;
  const merged: Scene = {
    ...scene,
    options: { ...scene.options, ...(aid?.options ?? {}), ...(over?.options ?? {}) },
    printData: { ...scene.printData, ...(aid?.printData ?? {}), ...(over?.printData ?? {}) },
    typeOptions: { ...scene.typeOptions, ...(over?.typeOptions ?? {}) },
    panel: { ...scene.panel, ...(aid?.panel ?? {}), ...(over?.panel ?? {}) },
    extra: over?.extra ?? aid?.extra ?? scene.extra,
    after: over?.after ?? aid?.after ?? scene.after,
    keepInOptions: over?.keepInOptions ?? scene.keepInOptions,
  };
  if (!over) return { sc: merged, paperFooter: 840 };
  return { sc: merged, paperFooter: over.paperFooter ?? 840 };
}

export const CATALOG_PATH = path.join(ROOT, '.tmp/props/catalog.json');
