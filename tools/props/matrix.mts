/**
 * 属性矩阵：对「每个元素的每个属性」逐个改值，用真实渲染结果判断它到底生效没有。
 *
 * 为什么需要它：设计器面板由 schema 驱动，schema 里写了什么，用户就能改什么。
 * 但「能改」和「改完渲染认」是两件事 —— 属性声明了、render 没读，面板照样给控件，
 * 用户点完什么都不会发生，而且**单元测试也测不出来**（单元测试只测写过的路径）。
 *
 * 判据分三层，从弱到强：
 *   dom     元素内部结构/内联样式变了
 *   style   浏览器算出来的 computedStyle 变了（能抓「写进 HTML 但被 CSS 覆盖」）
 *   visual  截图 PNG 变了（能抓「样式变了但肉眼没差」）
 * 三层都没变 = 该属性对这个元素**完全无效**，这是唯一的 FAIL 判据。
 *
 * 每个属性只做「改一个值」的 A/B 对比，基线是同元素的默认值 —— 所以失败项的含义
 * 很明确：把默认值改成一个合法值，输出一点没动。
 *
 * 用法：
 *   npx vite-node tools/props/matrix.mts                # 全量，写 .tmp/props/report.*
 *   npx vite-node tools/props/matrix.mts --only=text    # 只看某类元素
 *   npx vite-node tools/props/matrix.mts --key=fontSize # 只看某个属性
 *   npx vite-node tools/props/matrix.mts --strict       # 有 FAIL 就退出码非 0
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { openLegacy } from '../golden/legacy-runner.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT = path.join(ROOT, '.tmp/props');
const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};
const ONLY_TYPE = arg('only');
const ONLY_KEY = arg('key');
const STRICT = argv.includes('--strict');

/* ------------------------------------------------------------------ *
 * 场景：让每个属性都有东西可作用
 *
 * 属性的能测出的变化取决于场景。「字号 9→24」在空文本上看不出来，所以每个元素
 * 必须带着内容进测试 —— 这就是这里存在的理由。
 * ------------------------------------------------------------------ */

const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const LONG =
  '这一段长文本用来观察换行、行高、缩进与左右对齐的实际效果。\n' +
  // 第二行**真的**带四个前导空格（之前只是文案这么写，字面上没有空格，
  // 于是 leftSpaceRemoved 无从体现，测试把「场景不足」误报成「属性无效」）
  '    第二行带四个前导空格，用于验证 leftSpaceRemoved。\n' +
  '第三行继续拉长内容，确保窄框内一定会折行。';

interface Scene {
  /** 元素外框与默认内容 */
  options: Record<string, unknown>;
  printData: Record<string, unknown>;
  /** 写在 printElementType 上的类型级配置（分组函数、合并函数等） */
  typeOptions?: Record<string, unknown>;
  /**
   * 额外元素（只用于「多页/分页」专项）。
   *
   * 分页类属性（pageBreak / showInPage / fixed）必须有多页才看得出，而被测元素
   * 自己撑不出多页 —— 需要一个「占位元素」先把页面撑开，被测元素才有东西可比。
   * 占位元素排在被测元素**之前**（正文流按数组顺序）。
   */
  extra?: Array<{ type: string; options: Record<string, unknown> }>;
  /**
   * 排在被测元素**之后**的哨兵元素。
   *
   * 用于「只影响后续元素落点、不改被测元素自身」的属性——典型是参照规则的
   * longText.lHeight：它抬高 printLine（排版占位），被测长文本自身外观不变，
   * 只有后面的元素会被推下去。没有哨兵时指纹与整页哈希都看不出变化。
   */
  after?: Array<{ type: string; options: Record<string, unknown> }>;
  /**
   * 单个属性的专用场景。
   *
   * 有些属性的效果必须要有前提才看得见：`tableHeaderRepeat` 得跨页、
   * `gridColumnsDirection` 得先开多组、`maxRows` 得行数超限。
   * 没有前提时它们「不生效」是正常的，硬判失败只会污染报告。
   */
  byKey?: Record<
    string,
    {
      options?: Record<string, unknown>;
      printData?: Record<string, unknown>;
      typeOptions?: Record<string, unknown>;
      /**
       * 面板参数。**分页容量由 paperFooter 决定，不是元素 height** ——
       * 元素高度只是外框，能不能分页看的是「页脚 − 元素 top」。
       * 之前用 `height: 700` 想造跨页，其实一点作用没有，白测一轮。
       */
      paperFooter?: number;
    }
  >;
  note?: string;
}

const DATA = {
  name: '张三',
  sn: '123456789012',
  url: 'https://example.com/probe',
  /**
   * 长 URL 专供二维码容错率：25 字符的内容在 L 与 M 下会被 bwip 编成**同一个**
   * version 1 图案（长度都一样），看起来像「改容错率没反应」，其实是内容太短。
   * 120 字符才会拉开版本差（L 8763 / M 9313 / Q 13107 / H 18867 字节）。
   */
  longUrl: 'https://example.com/probe/' + 'segment-'.repeat(14) + 'end',
  amount: 1234.5,
  longText: LONG,
  /** pageBreak 专项占位：够长能产生 delta，但基线仍是一页（见 pageBreak 场景注释） */
  mediumLong: LONG.repeat(12),
  /** 刻意很长：多页专项用它当占位元素，paperFooter=300 时能撑出 3+ 页 */
  veryLong: LONG.repeat(24),
  img: PNG_1PX,
  html: '<b>HTML 探针</b>',
  table: Array.from({ length: 8 }, (_, i) => ({ name: '商品' + (i + 1), qty: String((i + 1) * 3), price: '12.50' })),
};

const COLS = [
  [
    { title: '名称', field: 'name', checked: true },
    { title: '数量', field: 'qty', checked: true },
    { title: '单价', field: 'price', checked: true },
  ],
];

/** 带列级汇总的列定义：表尾存在，才谈得上「表尾重复 / 表尾边框」 */
const COLS_SUM = [
  [
    { title: '名称', field: 'name', checked: true },
    { title: '数量', field: 'qty', checked: true, tableSummary: 'sum' },
    { title: '单价', field: 'price', checked: true },
  ],
];

/** 60 行：跨多页，用来暴露重复表头/表尾、每页行数上限、超高行、跨页序号续接 */
const MULTI = Array.from({ length: 60 }, (_, i) => ({
  name: '商品' + (i + 1),
  qty: String((i + 1) * 3),
  price: '12.50',
  grp: i < 30 ? 'A 组' : 'B 组',
}));

/** 分组场景：groupFields 写在 printElementType 上（旧引擎如此，写 options 不分组） */
const GROUP_TYPE = { groupFields: ['grp'] };
const GROUP_DATA = Array.from({ length: 12 }, (_, i) => ({
  name: '商品' + (i + 1),
  qty: String(i + 1),
  price: '9.90',
  grp: i < 6 ? 'A 组' : 'B 组',
}));

const SCENES: Record<string, Scene> = {
  text: {
    options: { left: 20, top: 20, width: 160, height: 36, title: '文本内容', field: 'name', fontSize: 9 },
    printData: DATA,
  },
  longText: {
    options: { left: 20, top: 20, width: 160, height: 90, field: 'longText', fontSize: 9 },
    printData: DATA,
    note: '多行长文本，换行/缩进/行高才有得看',
    byKey: {
      // 上下对齐要先有富余高度：长文本盒高默认等于内容高度，撑开最低高度才看得出居中/底部
      textContentVerticalAlign: { options: { lHeight: 160 } },
      // 参照规则：lHeight 不改长文本自身外观，只抬高 printLine 推后续元素。
      // 加一个后置哨兵，让占位变化在整页哈希里可见。
      lHeight: {
        after: [{ type: 'text', options: { left: 20, top: 300, width: 160, height: 20, title: '哨兵' } }],
      },
    },
  },
  table: {
    options: {
      left: 20, top: 20, width: 320, height: 160, field: 'table',
      columns: COLS, tableHeaderRepeat: 'every', fontSize: 9,
    },
    printData: DATA,
    note: '8 行 3 列，表头/表体/边框/汇总都有内容',
    byKey: {
      // 跨页才看得出：重复表头/表尾、每页最大行、超高行
      tableHeaderRepeat: { options: { height: 700, columns: COLS_SUM }, printData: { ...DATA, table: MULTI } },
      tableFooterRepeat: { options: { height: 700, columns: COLS_SUM }, printData: { ...DATA, table: MULTI } },
      maxRows: { options: { height: 700 }, printData: { ...DATA, table: MULTI } },
      rowOverflow: {
        // 要看出 avoid 与 auto 的差别，第二行必须「首页剩余放不下、但一整页放得下」：
        // paperFooter 200 → 首页可用 180pt、续页 200pt；该行约 184pt（rep 140）。
        // avoid 整行换页（首页只剩第一行），auto 在首页立即拆开填满。
        paperFooter: 200,
        options: {
          columns: [[
            { title: '名称', field: 'name', width: 180, checked: true },
            { title: '数量', field: 'qty', width: 70, checked: true },
            { title: '单价', field: 'price', width: 70, checked: true },
          ]],
        },
        printData: {
          ...DATA,
          table: [
            { name: '短', qty: '1', price: '1' },
            { name: '中等'.repeat(140), qty: '2', price: '2' },
            { name: '短2', qty: '3', price: '3' },
          ],
        },
      },
      // 跨页续接的序号：必须真有「序号列」才看得出跨组续不续
      groupSequenceContinue: {
        paperFooter: 200,
        options: { columns: [[{ title: '序号', field: 'no', checked: true, tableTextType: 'sequence' }, { title: '名称', field: 'name', checked: true }]] },
        printData: { ...DATA, table: GROUP_DATA },
        typeOptions: GROUP_TYPE,
      },
      // 表尾边框：没有列级 tableSummary 就没有表尾
      tableFooterBorder: { options: { columns: COLS_SUM } },
      tableFooterCellBorder: { options: { columns: COLS_SUM } },
      // 一行多组：先开 3 组，才谈得上排列方向与组间隔
      gridColumnsDirection: { options: { gridColumns: 3, width: 420 } },
      gridColumnsGutter: { options: { gridColumns: 3, width: 420 } },
      gridColumnsFooterFormatter: { options: { gridColumns: 3, width: 420, columns: COLS_SUM } },
      // 合并/分组函数需要分组字段 + 多行数据
      rowsColumnsMerge: { printData: { ...DATA, table: GROUP_DATA }, typeOptions: GROUP_TYPE },
      // 「合并后清空」只在**合并单元格跨页**时才有差别：要 6 行合并 + 页容量小到每页只放 2 行
      rowsColumnsMergeClean: {
        paperFooter: 70,
        printData: { ...DATA, table: GROUP_DATA.slice(0, 8) },
        typeOptions: { ...GROUP_TYPE, rowsColumnsMerge: 'function(row, col, ci, ri){ return ci === 0 && ri === 0 ? [6, 1] : (ci === 0 ? [0, 0] : [1, 1]) }' },
      },
      // 分组字段变了但组头不渲染，纸面上什么都看不到 —— 基线必须同时有一个组头函数
      groupFieldsFormatter: {
        printData: { ...DATA, table: GROUP_DATA },
        typeOptions: {
          ...GROUP_TYPE,
          groupFormatter: 'function(ct, rows, d, gd){ return "<div>组::" + (gd.grp || gd.name || "") + "</div>" }',
        },
      },
      groupFormatter: { printData: { ...DATA, table: GROUP_DATA }, typeOptions: GROUP_TYPE },
      groupFooterFormatter: { printData: { ...DATA, table: GROUP_DATA }, typeOptions: GROUP_TYPE },
      // 行样式函数：给一个有边的基线，才能看出「边框被改掉」
      styler: { options: { borderLeft: 'solid', borderTop: 'solid' } },
      rowStyler: { options: { borderLeft: 'solid' } },
    },
  },
  barcode: {
    options: { left: 20, top: 20, width: 180, height: 50, field: 'sn', title: '条码', barcodeType: 'code128' },
    printData: DATA,
    note: 'title 只在没有码值时才当码用（旧引擎 text || testData || title）',
    byKey: { title: { printData: { ...DATA, sn: '' } } },
  },
  qrcode: {
    options: { left: 20, top: 20, width: 70, height: 70, field: 'url', title: '二维码' },
    printData: DATA,
    note: '同上：title 是码值的备用来源',
    byKey: { title: { printData: { ...DATA, url: '' } } },
  },
  image: {
    options: { left: 20, top: 20, width: 80, height: 60, src: PNG_1PX },
    printData: DATA,
  },
  hline: { options: { left: 20, top: 20, width: 200, height: 10 }, printData: DATA },
  vline: { options: { left: 20, top: 20, width: 10, height: 200 }, printData: DATA },
  rect: { options: { left: 20, top: 20, width: 120, height: 80 }, printData: DATA },
  oval: { options: { left: 20, top: 20, width: 120, height: 80 }, printData: DATA },
  html: { options: { left: 20, top: 20, width: 140, height: 60, html: DATA.html }, printData: DATA },
  seal: { options: { left: 20, top: 20, width: 100, height: 100, text: '测试公司' }, printData: DATA },
};

/**
 * 明确不测的属性，附理由。**每加一条都要写清楚为什么不是 bug。**
 */
const SKIP: Record<string, string> = {
  // 外框几何（left/top/width/height/transform）不在元素 schema 里 —— 它们是模板层的
  // 元素定位，由 layoutTemplate 统一处理，不经 defineElement。所以不会出现在 catalog，
  // 也不走下面的 schema 循环；改由「外框几何专项」单独逐项测（见 geometrySection）。
  // 交互/设计器专用
  axis: '设计器拖拽方向约束，不进渲染（旧引擎同样只在拖拽时读）',
  draggable: '设计器交互属性，不进渲染',
  __columnProps: '列属性编辑器的内部哨兵，不是真实模板字段',
  // 测试数据只在「没有任何打印数据」时补上（旧引擎 getData 的分支）：
  //   e = t ? (绑了 field ? 取字段 : '') : (testData || printElementType.getData())
  // 渲染期永远有 printData（哪怕是 {}），所以它在纸面上不可能生效，不是 bug。
  testData: '设计器预览专用：仅在无打印数据时用测试数据，渲染期不读（与旧引擎一致）',
};

/* ------------------------------------------------------------------ *
 * 分页专项：分页类属性必须有多页才看得出
 *
 * 做法是「占位元素 + 被测元素」的双元素模板：
 *   - 占位元素排在前面（正文流按数组顺序），负责把页面撑开；
 *   - 被测元素排在后面，用 data-hp-i 精确定位。
 * paperFooter 压小，是因为**分页容量由页脚决定**，跟元素 height 没关系。
 * ------------------------------------------------------------------ */

/** 占位元素：一个很高的长文本。field 决定它撑几页 */
const filler = (field: string): Array<{ type: string; options: Record<string, unknown> }> => [
  { type: 'longText', options: { left: 20, top: 20, width: 420, height: 760, field, fontSize: 9 } },
];

const PAGE_BY_KEY: Record<string, any> = {
  /**
   * 强制分页：基线是「一页放得下」，勾上之后整块挪到第 2 页。
   *
   * 触发条件是 `declaredTop + delta > bodyTop`：delta 由前序占位元素的高度差产生，
   * 且被测元素不能与占位元素的声明盒重叠（否则被判并排、delta 往回扣成负数）。
   * 所以占位用「够长但基线仍是一页」的 mediumLong(LONG×12)，被测元素 top=500
   * 落在占位盒 (top20+height760) 之外的正文区下沿 —— 实测基线 1 页(page0,y121)、
   * 勾上后 2 页(page1)。用 veryLong 会把基线本身推到第 2 页，两值反而相同。
   */
  pageBreak: { paperFooter: 600, extra: filler('mediumLong'), options: { top: 500 } },
  /** 跨页固定：基线只在最后一页出现一次，勾上之后每页都出现 */
  fixed: { paperFooter: 300, extra: filler('veryLong'), options: { top: 20 } },
  /** 显示 / 隐藏规则只对 fixed / 页眉 / 页脚生效，所以基线必须先是 fixed */
  showInPage: { paperFooter: 300, extra: filler('veryLong'), options: { top: 20, fixed: true } },
  unShowInPage: { paperFooter: 300, extra: filler('veryLong'), options: { top: 20, fixed: true } },
};

for (const t of Object.keys(SCENES)) {
  SCENES[t]!.byKey = { ...PAGE_BY_KEY, ...(SCENES[t]!.byKey ?? {}) };
}

/* ------------------------------------------------------------------ *
 * 扰动值：把「默认值」改成一个明显不同的合法值
 * ------------------------------------------------------------------ */

interface Variant { value: unknown; why: string }

const PROBE_TEXT = '属性探针 ABC';

/**
 * 从 schema 的 `when` 源码里反解「这个控件出现的前提」，把它设进场景。
 *
 * 例：条码系列属性的 when 是 `String(o.textType ?? 'text') === 'barcode'`，
 * 不先把 textType 切成 barcode，控件都不会出现，更别说测它生不生效。
 * 自动推导比手写 O(属性数) 条前提可靠 —— 前提和面板用的是同一份源码。
 */
function contextFromWhen(when?: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!when) return out;
  const re = /o\.([A-Za-z_$][\w$]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(when))) {
    const rest = when.slice(m.index + m[0].length);
    // 跳过 `!==` / `!=`：它们表达的是「不等于」，反解不出具体值，交给 MANUAL_CONTEXT
    const eq = rest.search(/(?<![!])===?/);
    if (eq < 0) continue;
    const lit = rest.slice(eq).match(/^===?\s*'([^']*)'/);
    if (lit && out[m[1]!] === undefined) out[m[1]!] = lit[1];
  }
  return out;
}

/**
 * `when` 反解不出来的前提，手工补。
 *
 * 每条都必须说明「为什么需要它」——否则半年后没人敢删。
 */
const MANUAL_CONTEXT: Record<string, Record<string, unknown>> = {
  // 边框宽度/颜色对「没有边的元素」无意义：先开四条边
  borderWidth: { borderLeft: 'solid', borderTop: 'solid', borderRight: 'solid', borderBottom: 'solid' },
  borderColor: { borderLeft: 'solid', borderTop: 'solid', borderRight: 'solid', borderBottom: 'solid' },
  borderStyle: { borderWidth: 2 },
  // 转大写只对数字有意义
  upperCase: { field: 'amount' },
  // 测试数据只在「没绑字段」时才作为内容
  testData: { field: '' },
  // 条码属性要先把 textType 设为 barcode

  barWidth: { textType: 'barcode' },
  barTextMode: { textType: 'barcode' },
  // 自动增宽只在「符号自然宽度 > 元素宽度」时才动手，所以先把框改窄
  barAutoWidth: { textType: 'barcode', width: 60 },
  barcodeMode: { textType: 'barcode' },
  qrCodeLevel: { textType: 'qrcode', field: 'longUrl' },
  // formatter 要有字段才有输入
  formatter: { field: 'name' },
};

/** 字段探针候选：挑一个与当前值不同的 */
const FIELD_CANDIDATES = ['name', 'sn', 'amount', 'url', 'longText'];

/**
 * 函数型属性的专用探针。每个签名都从对应调用点抄的，不靠猜：
 *   rowsColumnsMerge(row, column, colIndex, rowIndex, rows, data) -> [rowSpan, colSpan]
 *   groupFieldsFormatter(rows, options, printData) -> string[]
 *   groupFormatter / groupFooterFormatter(colTotal, rows, printData, groupData, options) -> html
 *   gridColumnsFooterFormatter(options, rows, printData, pageRows) -> html
 * 返回「0」表示该单元格被合并吃掉（隐藏）。
 */
const CODE_PROBES: Record<string, string> = {
  rowsColumnsMerge:
    'function(row, col, ci, ri){ return ci === 0 && ri === 0 ? [3, 1] : (ci === 0 ? [0, 0] : [1, 1]) }',
  groupFieldsFormatter: 'function(rows){ return ["name"] }',
  groupFormatter: 'function(colTotal, rows, data, groupData){ return "<div>组头::" + (groupData && groupData.grp) + "</div>" }',
  groupFooterFormatter: 'function(colTotal, rows, data, groupData){ return "<div>组尾::" + (groupData && groupData.grp) + "</div>" }',
  gridColumnsFooterFormatter: 'function(options, rows, data, pageRows){ return "<div>多组表尾</div>" }',
};

function variantsFor(key: string, control: any, current: unknown): Variant[] {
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
      const list: Array<{ label: string; value: string | number }> = (control.options ?? []).filter(
        (o: any) => o.value !== '',
      );
      /**
       * 候选要**分散**取，不能只取前几项。
       *
       * 两个真实陷阱：
       *   1. 第一项往往就是渲染代码里的隐式默认值（`barcodeMode ?? 'code128'`），
       *      只试它等于「把默认值改成默认值」，必然测出「无效」；
       *   2. 相邻几项可能是等价编码 —— Code128 / 128A / 128B 对纯数字串输出相同，
       *      只有换成 Code39 / EAN13 才看得出区别。
       * 所以按「首 / 中 / 尾」取样，其余全部覆盖。
       */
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
      /**
       * 表格的六个边框属性**不是 CSS 简写**，值是旧引擎的 8 档边界枚举
       * （`border` / `noBorder` / `leftBorder` / `topBorder` / `topBottomBorder` …）。
       * 之前 schema 的 placeholder 写「solid / dashed / dotted / none」是错的，
       * 用户照填 `none` 会命中 default 分支 → 变成全边框。这里给出合法值。
       */
      if (/Border$/.test(key)) {
        for (const v of ['noBorder', 'topBottomBorder', 'leftBorder']) push(v, `border 枚举 ${v}`);
      } else {
        push(PROBE_TEXT, 'text 探针串');
      }
      break;
    }
    case 'font':
      push('serif', 'font serif');
      break;
    case 'field-picker': {
      for (const f of FIELD_CANDIDATES) {
        push(f, `field ${f}`);
        if (out.length >= 1) break;
      }
      break;
    }
    case 'code': {
      /**
       * styler / rowStyler 必须返回 CSS 对象；formatter 系列返回可辨认的字符串；
       * 表格的几个「函数型」属性各有自己的签名，用统一探针等于喂错参数 —— 函数抛错
       * 就被 try/catch 吞掉，结果和「没设」一模一样，看起来像功能缺失。
       * 所以按 key 给签名正确的探针。
       */
      const special = CODE_PROBES[key];
      if (special) {
        push(special, '按签名定制的探针函数');
        break;
      }
      const isStyler = /styler/i.test(key);
      push(
        isStyler
          ? 'function(){return {color:"#ff0000",backgroundColor:"#ffff00"}}'
          : 'function(){return "CODE_PROBE"}',
        isStyler ? 'styler 返回醒目配色' : 'formatter 返回固定串',
      );
      break;
    }
    case 'columns-editor': {
      /**
       * 列编辑器是复合控件：值是 ColDef[][]（二维表头，第一层是表头行）。
       *
       * 外层 eq 用 String() 比较，而 String([{...}]) 恒为 "[object Object]..."，
       * 「改了标题的 3 列」会和「原 3 列」判成同一个值、全被去重掉 —— 这正是
       * 它一直被跳过的原因。这里改用 JSON 深比较单独构造扰动。
       *
       * 每个扰动都是合法的列配置，且必然在 DOM 上留下证据：
       *   ① 改首列标题 → 表头文字变（text/inner 层）
       *   ② 删到一列   → 表头/表体少列（text/inner/geometry 层）
       *   ③ 加序号列   → 多一列（tableTextType=sequence 不需要数据字段）
       *   ④ 末列改绑字段 → 该列单元格内容变（text 层）
       */
      const j = (v: unknown) => JSON.stringify(v ?? null);
      const cp = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
      const raw: any[] =
        Array.isArray(current) && current.length ? (current as any[]) : [{ title: '列1', field: 'name', checked: true }];
      // 兼容一维 def（schema 默认）与二维场景（COLS）：统一成二维表头
      const base: any[][] = Array.isArray(raw[0]) ? (raw as any[][]) : [raw as any[]];
      const row: any[] = base[0]!;
      const locals: Array<{ value: unknown; why: string }> = [];
      const add = (value: unknown, why: string) => {
        if (j(value) === j(current)) return;
        if (locals.some((o) => j(o.value) === j(value))) return;
        locals.push({ value, why });
      };

      if (row[0]) {
        const v = cp(base);
        v[0]![0] = { ...v[0]![0]!, title: '列头探针XYZ' };
        add(v, '改首列标题 → 表头文字变');
      }
      if (row.length > 1) {
        const v = cp(base);
        v[0] = cp(row).slice(0, 1);
        add(v, '删列 → 表头/表体少一列');
      }
      {
        const v = cp(base);
        v[0] = [...cp(row), { title: '序号', tableTextType: 'sequence', checked: true }];
        add(v, '加序号列 → 多一列');
      }
      if (row.length > 1) {
        const v = cp(base);
        const last = v[0]!.length - 1;
        v[0]![last] = { ...v[0]![last]!, field: 'name' };
        add(v, '末列改绑 name → 单元格内容变');
      }
      return locals;
    }
    default:
      return [];
  }
  return out;
}

function round(v: number, step: number): number {
  const n = Math.round(v / step) * step;
  return Math.round(n * 1000) / 1000;
}

/* ------------------------------------------------------------------ *
 * 渲染 + 指纹
 * ------------------------------------------------------------------ */

/**
 * 采集元素级指纹：外框样式、内部每个子节点的关键样式、bbox、文本、HTML 长度。
 *
 * 跨页元素会渲染成**多段**（每页一段），所以要遍历全部 `.hp-el` —— 只取第一段
 * 会让「重复表头」「表尾只在末页」这类差异完全看不见（差异在第 2 页）。
 */
const FINGERPRINT = (targetIdx?: number) => {
  const root = document.querySelector('#stage .hp-root');
  if (!root) return { missing: true as const };
  // 有 data-hp-i 就精确取「被测元素」：多页专项里模板有两个元素，
  // 只按 .hp-el 取会把占位元素也算进来，两组指纹混在一起永远比不出差异。
  const els =
    targetIdx === undefined
      ? Array.from(root.querySelectorAll('.hp-el'))
      : Array.from(root.querySelectorAll(`.hp-el[data-hp-i="${targetIdx}"]`));
  if (!els.length) return { missing: true as const };
  const BOX = [
    'font-family', 'font-size', 'font-weight', 'color', 'background-color', 'background-image',
    'text-align', 'text-decoration-line', 'letter-spacing', 'line-height', 'white-space',
    'border-top-width', 'border-top-style', 'border-top-color',
    'border-right-width', 'border-right-style', 'border-bottom-width', 'border-bottom-style', 'border-bottom-color',
    'border-left-width', 'border-left-style', 'border-left-color',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'transform', 'opacity', 'visibility', 'display', 'overflow', 'text-overflow', 'z-index', 'border-radius',
  ];
  const pick = (node: Element) => {
    const s = getComputedStyle(node);
    const o: Record<string, string> = {};
    for (const p of BOX) o[p] = s.getPropertyValue(p);
    return o;
  };
  const per: Array<{ bbox: number[]; box: Record<string, string>; inner: string; text: string; htmlLen: number }> = [];
  for (const el of els) {
    const inner: string[] = [];
    const walk = (node: Element, depth: number) => {
      if (depth > 5) return;
      for (const c of Array.from(node.children)) {
        const tag = c.tagName.toLowerCase();
        if (tag === 'svg' || tag === 'path' || tag === 'rect' || tag === 'g' || tag === 'text') {
          inner.push(`${tag}:${(c.getAttribute('viewBox') || '')}:${c.outerHTML.length}`);
          continue;
        }
        const s = getComputedStyle(c);
        inner.push(
          `${tag}|fs=${s.fontSize}|c=${s.color}|ta=${s.textAlign}|fw=${s.fontWeight}|lh=${s.lineHeight}` +
          `|bb=${s.borderBottomWidth}|bg=${s.backgroundColor}|w=${s.whiteSpace}|td=${s.textDecorationLine}`,
        );
        walk(c, depth + 1);
      }
    };
    walk(el, 0);
    const r = el.getBoundingClientRect();
    const pageEl = el.closest('.hp-page');
    per.push({
      /** 该片段落在第几页（0 起）。分页类属性（fixed / showInPage / pageBreak）的唯一可见证据 */
      page: pageEl ? Number(pageEl.getAttribute('data-page') ?? -1) : -1,
      bbox: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      box: pick(el),
      inner: inner.join(' ; '),
      text: el.textContent || '',
      htmlLen: el.outerHTML.length,
    });
  }
  return { missing: false as const, segments: per.length, per };
};

interface Segment {
  /** 该片段所在页（0 起） */
  page: number;
  bbox: number[];
  box: Record<string, string>;
  inner: string;
  text: string;
  htmlLen: number;
}

interface Fingerprint {
  missing?: boolean;
  /** 该元素在纸面上渲染成几段（跨页表格会有多段） */
  segments: number;
  per: Segment[];
  /** 引擎告警。无法按行拆的超高行（含 renderFormatter / 合并单元格）只有这里有痕迹 */
  warnings?: string[];
}

interface Shot {
  ok: true;
  fingerprint: Fingerprint;
  /** 截图内容哈希，用于判「视觉是否变化」 */
  png: string;
  /** 截图本体（base64），只进 HTML 报告，不进 JSON */
  pngData: string;
  pageCount: number;
}
interface Failure { ok: false; error: string }

function sha1(buf: Buffer): string {
  return crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);
}

/**
 * 少数属性实际写在 `printElementType` 上而不是 `options` 上。
 *
 * 旧引擎把分组/合并函数挂在元素类型上（`printElementType.groupFields` 等），
 * 只写进 options 完全不分组 —— 面板侧（`TYPE_OPTION_KEYS`）也是这么分流的。
 * 矩阵必须按同一规则落位，否则测的是「一个模板里根本不会存在的位置」。
 */
const TYPE_OPTION_KEYS = new Set([
  'groupFields', 'groupFormatter', 'groupFooterFormatter', 'groupFieldsFormatter',
  'rowsColumnsMerge', 'gridColumnsFooterFormatter',
]);

function templateOf(
  scene: Scene,
  options: Record<string, unknown>,
  type: string,
  typeOptions?: Record<string, unknown>,
  paperFooter = 840,
) {
  const opt = { ...options };
  const pet: Record<string, unknown> = { type, title: type, ...scene.typeOptions, ...typeOptions };
  for (const k of Object.keys(opt)) {
    if (TYPE_OPTION_KEYS.has(k)) {
      pet[k] = opt[k];
      delete opt[k];
    }
  }
  const extraEls = (scene.extra ?? []).map((e) => ({
    options: e.options,
    printElementType: { type: e.type, title: e.type },
  }));
  const afterEls = (scene.after ?? []).map((e) => ({
    options: e.options,
    printElementType: { type: e.type, title: e.type },
  }));
  return {
    json: {
      panels: [
        {
          index: 0,
          width: 210,
          height: 296.6,
          paperHeader: 0,
          paperFooter,
          // 占位元素在前：正文流按数组顺序排，被测元素要排在它后面；
          // after 哨兵排在被测元素之后，用于观察「只推后续元素」的属性。
          printElements: [...extraEls, { options: opt, printElementType: pet }, ...afterEls],
        },
      ],
    },
    printData: scene.printData,
  };
}

async function main() {
  const catalog = JSON.parse(fs.readFileSync(path.join(OUT, 'catalog.json'), 'utf8'));
  const sess: any = await openLegacy();
  const page = sess.page;

  /**
   * 渲染一次 + 指纹 + 元素缩略图。
   *
   * **不做全页截图**：判据 90% 靠指纹就能定，而全页截图在跨页表格上要 8 张
   * 793×1120 的 PNG，一个属性两次 = 十几秒，全量跑下来会拖到超时。
   * 只有指纹完全没差异（疑似无效）时才去补全页像素比对 —— 见 `fullHashes`。
   */
  async function shot(type: string, scene: Scene, options: Record<string, unknown>, typeOptions?: Record<string, unknown>, paperFooter = 840, targetIdx?: number): Promise<Shot | Failure> {
    const r = await sess.renderNew(templateOf(scene, options, type, typeOptions, paperFooter));
    if (!r.ok) return { ok: false, error: String(r.error).split('\n')[0] };
    await page.evaluate((h: string, c: string) => (window as any).__hp.mount(h, c), r.html, r.css);
    const fp = (await page.evaluate(FINGERPRINT, targetIdx)) as any;
    // 告警算指纹的一部分：确实拆不了的行溢出时，可见差异只体现在这里
    fp.warnings = r.warnings ?? [];
    /**
     * 元素整个不见了也是**合法结果**：`showInPage: 'none'` 的意思是「始终隐藏」。
     * 早先这里当成错误处理，等于把这个属性的正确行为报成「测试失败」。
     */
    if (fp.missing) {
      return { ok: true, fingerprint: { segments: 0, per: [], warnings: fp.warnings }, png: '', pngData: '', pageCount: r.pages };
    }

    const first = fp.per[0] as Segment;
    const [x, y, w, h] = first.bbox;
    const clip = {
      x: Math.max(0, x - 6),
      y: Math.max(0, y - 6),
      width: Math.max(4, Math.min(w + 12, 980 - Math.max(0, x - 6))),
      height: Math.max(4, h + 12),
    };
    const thumb = (await page.screenshot({ clip })) as Buffer;

    return {
      ok: true,
      fingerprint: fp as Fingerprint,
      png: '',
      pngData: thumb.toString('base64'),
      pageCount: r.pages,
    };
  }

  /**
   * 逐页截整页并求哈希。只在指纹无差异时调用 —— 用来回答「真的一个像素都没动吗」。
   * 取整页而不是裁元素：跨页属性的差异常常只出现在第 2 页（重复表头、末页表尾）。
   */
  async function fullHashes(type: string, scene: Scene, options: Record<string, unknown>, typeOptions?: Record<string, unknown>, paperFooter = 840): Promise<string> {
    const r = await sess.renderNew(templateOf(scene, options, type, typeOptions, paperFooter));
    if (!r.ok) return 'render-failed';
    await page.evaluate((h: string, c: string) => (window as any).__hp.mount(h, c), r.html, r.css);
    const pages = await page.$$('.hp-page');
    const hashes: string[] = [];
    for (const ph of pages) {
      const b = (await ph.screenshot({ type: 'png' })) as Buffer;
      hashes.push(sha1(b));
      await ph.dispose();
    }
    return hashes.join(',');
  }

  const rows: any[] = [];
  const total = { pass: 0, dead: 0, skipped: 0, error: 0 };

  for (const el of catalog.elements) {
    const type: string = el.type;
    if (ONLY_TYPE && type !== ONLY_TYPE) continue;
    const scene = SCENES[type];
    if (!scene) continue;

    const props = catalog.props.filter((p: any) => p.type === type);

    /** 取某属性该用的场景：有专用场景就叠加，没有就用元素基线场景 */
    const sceneFor = (key: string): { sc: Scene; paperFooter: number } => {
      const over = scene.byKey?.[key];
      if (!over) return { sc: scene, paperFooter: 840 };
      return {
        sc: {
          ...scene,
          options: { ...scene.options, ...(over.options ?? {}) },
          printData: { ...scene.printData, ...(over.printData ?? {}) },
          typeOptions: { ...scene.typeOptions, ...(over.typeOptions ?? {}) },
          // 分页专项靠 extra 里的占位元素撑出多页；漏合并会让 fixed 改成单页，
          // true/false 都只有 1 段、指纹无差异，被误报成「属性无效」。
          extra: over.extra ?? scene.extra,
          after: over.after ?? scene.after,
        },
        paperFooter: over.paperFooter ?? 840,
      };
    };

    /**
     * 基线按「场景 + 前置上下文」缓存。
     *
     * 测条码属性时基线必须是 textType=barcode 的样子，否则比的是「切了 textType」
     * 而不是「改了条宽」—— 前提和被测属性必须只在被测属性上不同。
     * 前提相同的属性共用一次基线渲染。
     */
    const baseCache = new Map<string, Shot | Failure>();
    /** 全页像素哈希的基线缓存，只在指纹看不出差异时用来复核 */
    const fullBaseCache = new Map<string, string>();
    const baseFor = async (sc: Scene, ctx: Record<string, unknown>, pf: number): Promise<Shot | Failure> => {
      const k = JSON.stringify([sc.options, sc.printData, sc.typeOptions, ctx, pf]);
      if (!baseCache.has(k)) baseCache.set(k, await shot(type, sc, { ...sc.options, ...ctx }, sc.typeOptions, pf, sc.extra?.length ?? 0));
      return baseCache.get(k)!;
    };

    let pass = 0, dead = 0, skipped = 0, error = 0;
    for (const p of props) {
      const key = p.key;
      if (ONLY_KEY && key !== ONLY_KEY) continue;
      const skipWhy = SKIP[key];
      if (skipWhy) {
        skipped++;
        rows.push({ type, key, label: p.label, tab: p.tab, status: 'skip', why: skipWhy, control: p.control.type });
        continue;
      }

      const { sc, paperFooter } = sceneFor(key);
      const ctx = { ...contextFromWhen(p.when), ...(MANUAL_CONTEXT[key] ?? {}) };
      const base = await baseFor(sc, ctx, paperFooter);
      if (!base.ok) {
        error++;
        rows.push({ type, key, label: p.label, tab: p.tab, status: 'error', error: `基线渲染失败：${base.error}`, control: p.control.type });
        continue;
      }

      const current = { ...sc.options, ...ctx }[key] ?? p.def;
      const variants = variantsFor(key, p.control, current);
      if (!variants.length) {
        skipped++;
        rows.push({ type, key, label: p.label, tab: p.tab, status: 'skip', why: '找不到可用的扰动值（控件类型未覆盖）', control: p.control.type });
        continue;
      }

      const results: any[] = [];
      for (const v of variants) {
        const opts = { ...sc.options, ...ctx, [key]: v.value };
        const got = await shot(type, sc, opts, sc.typeOptions, paperFooter, sc.extra?.length ?? 0);
        if (!got.ok) {
          results.push({ variant: v.value, why: v.why, status: 'error', error: got.error });
          continue;
        }
        let d = diffFp(base.fingerprint, got.fingerprint);
        if (!d.levels.length) {
          // 指纹一点没动，再从像素层面确认一次（有些差异只在绘制层）
          const fk = JSON.stringify([sc.options, sc.printData, sc.typeOptions, ctx, paperFooter]);
          if (!fullBaseCache.has(fk)) {
            fullBaseCache.set(fk, await fullHashes(type, sc, { ...sc.options, ...ctx }, sc.typeOptions, paperFooter));
          }
          const bh = fullBaseCache.get(fk);
          const gh = await fullHashes(type, sc, opts, sc.typeOptions, paperFooter);
          if (bh !== gh) d = { levels: ['visual'], detail: '只有像素不同（DOM/样式未变）' };
        }
        results.push({
          variant: v.value,
          why: v.why,
          status: d.levels.length ? 'pass' : 'dead',
          levels: d.levels,
          detail: d.detail,
          png: got.png,
          pngData: got.pngData,
        });
      }

      const best = results.find((r) => r.status === 'pass') ?? results[0];
      if (best.status === 'pass') pass++;
      else if (best.status === 'error') error++;
      else dead++;
      rows.push({
        type, key, label: p.label, tab: p.tab, control: p.control.type,
        status: best.status,
        levels: best.levels ?? [],
        detail: best.detail ?? '',
        error: best.error,
        variants: results.map((r) => ({ value: r.variant, why: r.why, status: r.status, levels: r.levels, png: r.png })),
        basePng: base.png,
        basePngData: base.pngData,
        pngData: best.pngData,
      });
    }

    total.pass += pass; total.dead += dead; total.skipped += skipped; total.error += error;
    console.log(`[${type}] 生效 ${pass} / 无效 ${dead} / 跳过 ${skipped} / 出错 ${error}  （共 ${props.length} 项）`);
  }

  /* ---------------------------------------------------------------- *
   * 外框几何专项
   *
   * left/top/width/height/transform 不在任何元素的 schema 里：它们是模板层的
   * 元素定位，由 layoutTemplate 统一写进 PlacedElement，再经 elementBoxTag 变成
   * CSS left/top/width/height 与 transform。所以 schema 循环永远扫不到它们，
   * 旧的 SKIP 里那几条也只是死配置 —— 这里才是它们真正被逐项验证的地方。
   *
   * 判据仍然复用 shot + diffFp：几何类看 bbox（geometry 层），旋转看 computed
   * style 的 transform（style 层）。截图裁剪会跟着元素漂移，但判定根本不看截图
   * 内容，所以不影响结论。
   * ---------------------------------------------------------------- */
  interface GeomProp { key: string; label: string; pick: (base: number) => number[] }
  const GEOM_PROPS: GeomProp[] = [
    { key: 'left', label: 'X 坐标 (left)', pick: (b) => [b + 40] },
    { key: 'top', label: 'Y 坐标 (top)', pick: (b) => [b + 30] },
    { key: 'width', label: '宽度 (width)', pick: (b) => [Math.max(20, b + 60)] },
    { key: 'height', label: '高度 (height)', pick: (b) => [Math.max(20, b + 24)] },
    { key: 'transform', label: '旋转 (transform)', pick: () => [15] },
  ];
  let geomPass = 0, geomDead = 0, geomErr = 0, geomSkipped = 0, geomTypes = 0;
  const geomDeadList: string[] = [];
  /** breakable 元素（longText/table）的高度由内容决定，声明 height 只是分页容量上限，不改最终盒高 */
  const CONTENT_HEIGHT = new Set(['longText', 'table']);
  for (const el of catalog.elements) {
    const type: string = el.type;
    if (ONLY_TYPE && type !== ONLY_TYPE) continue;
    const scene = SCENES[type];
    if (!scene) continue;
    geomTypes++;
    for (const gp of GEOM_PROPS) {
      if (ONLY_KEY && gp.key !== ONLY_KEY) continue;
      if (CONTENT_HEIGHT.has(type) && gp.key === 'height') {
        geomSkipped++;
        rows.push({
          type, key: gp.key, label: gp.label, tab: '外框几何', control: 'geometry', status: 'skip',
          why: 'breakable 元素：高度由内容决定（渲染返回 res.height），声明 height 只是分页容量上限，不改最终盒高——与旧引擎一致',
        });
        continue;
      }
      /**
       * 有意不支持旋转的元素：照常扰动 transform 量到的必然是「无效」，那是设计结果而不是缺口。
       * - 横线/竖线只认 rotate：面板已不提供「旋转角度」(transform)，渲染层也不再读它；
       *   旋转属性由 schema 循环里的 rotate 覆盖。
       * - 表格是分页排版块，外壳旋转会让表头/续页/分页与打印框错位，参照也没有该功能；
       *   rotateOf() 对 table 恒返回 0，面板不注入旋转控件（TABLE_COMPAT.style 为空）。
       */
      if ((type === 'hline' || type === 'vline' || type === 'table') && gp.key === 'transform') {
        geomSkipped++;
        rows.push({
          type, key: gp.key, label: gp.label, tab: '外框几何', control: 'geometry', status: 'skip',
          why: type === 'table'
            ? '表格不支持旋转：分页排版块旋转后表头/续页会与打印框错位（参照也不支持）；面板无旋转控件，画布与打印侧都忽略 rotate/transform'
            : '线元素旋转统一走 rotate（样式 Tab）；transform 已从面板与渲染层移除，rotate 由 schema 逐项覆盖',
        });
        continue;
      }
      const baseOpts = { ...scene.options };
      const baseVal = Number(baseOpts[gp.key] ?? 0);
      const base = await shot(type, scene, baseOpts, undefined, 840, 0);
      if (!base.ok) {
        geomErr++;
        rows.push({ type, key: gp.key, label: gp.label, tab: '外框几何', control: 'geometry', status: 'error', error: `基线渲染失败：${base.error}` });
        continue;
      }
      const results: any[] = [];
      for (const v of gp.pick(baseVal)) {
        const opts = { ...baseOpts, [gp.key]: v };
        const got = await shot(type, scene, opts, undefined, 840, 0);
        if (!got.ok) { results.push({ variant: v, status: 'error', error: got.error }); continue; }
        const d = diffFp(base.fingerprint, got.fingerprint);
        results.push({ variant: v, status: d.levels.length ? 'pass' : 'dead', levels: d.levels, detail: d.detail, pngData: got.pngData });
      }
      const best = results.find((r) => r.status === 'pass') ?? results[0]!;
      if (best.status === 'pass') geomPass++;
      else if (best.status === 'error') geomErr++;
      else { geomDead++; geomDeadList.push(`${type}.${gp.key}`); }
      rows.push({
        type, key: gp.key, label: gp.label, tab: '外框几何', control: 'geometry',
        status: best.status, levels: best.levels ?? [], detail: best.detail ?? '',
        variants: results.map((r) => ({ value: r.variant, status: r.status, levels: r.levels })),
        basePngData: base.pngData, pngData: best.pngData,
      });
    }
  }
  total.pass += geomPass; total.dead += geomDead; total.error += geomErr; total.skipped += geomSkipped;
  console.log(`[外框几何] 生效 ${geomPass} / 无效 ${geomDead} / 跳过 ${geomSkipped} / 出错 ${geomErr}  （${geomTypes} 类 × ${ONLY_KEY ? 1 : GEOM_PROPS.length} 项）`);
  if (geomDeadList.length) console.log(`  无效项: ${geomDeadList.join(', ')}`);

  await sess.close?.();

  fs.mkdirSync(OUT, { recursive: true });
  // base64 截图只进 HTML 报告，JSON 里剔除，避免报告文件几 MB 且无法 diff
  const slim = JSON.parse(JSON.stringify(rows, (k, v) => (k.endsWith('PngData') ? undefined : v)));
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), rows: slim, total }, null, 1));
  fs.writeFileSync(path.join(OUT, 'report.html'), renderReport(rows, total));

  console.log(`\n合计：生效 ${total.pass}，**无效 ${total.dead}**，跳过 ${total.skipped}，出错 ${total.error}`);
  console.log(`报告：.tmp/props/report.html`);
  const dead = rows.filter((r) => r.status === 'dead');
  if (dead.length) {
    console.log('\n== 改了不生效 ==');
    for (const d of dead) console.log(`  ${d.type}.${d.key}  (${d.label} / ${d.control})`);
  }
  if (STRICT && (total.dead || total.error)) process.exitCode = 1;
}

/** 逐字段比对两个指纹，返回「哪几层发生了变化」 */
function diffFp(a: Fingerprint, b: Fingerprint) {
  const levels: string[] = [];
  const detail: string[] = [];

  if (a.segments !== b.segments) {
    levels.push('pages');
    detail.push(`跨页段数 ${a.segments} -> ${b.segments}`);
  } else {
    // 段数可能一样但落在不同页（pageBreak、showInPage 的典型表现）
    const pa = a.per.map((x) => x.page).join(',');
    const pb = b.per.map((x) => x.page).join(',');
    if (pa !== pb) {
      levels.push('pages');
      detail.push(`出现页 [${pa}] -> [${pb}]`);
    }
  }

  const aw = (a.warnings ?? []).join('|');
  const bw = (b.warnings ?? []).join('|');
  if (aw !== bw) {
    levels.push('warnings');
    detail.push(`告警：${aw.slice(0, 60) || '无'} -> ${bw.slice(0, 60) || '无'}`);
  }

  const n = Math.min(a.segments, b.segments);
  for (let i = 0; i < n; i++) {
    const sa = a.per[i]!;
    const sb = b.per[i]!;
    const tag = a.segments > 1 ? `第${i + 1}段 ` : '';
    if (sa.bbox.join(',') !== sb.bbox.join(',')) {
      levels.push('geometry');
      detail.push(`${tag}bbox ${sa.bbox.join('x')} -> ${sb.bbox.join('x')}`);
    }
    for (const k of Object.keys(sa.box)) {
      if (sa.box[k] !== sb.box[k]) {
        levels.push('style');
        detail.push(`${tag}${k}: ${sa.box[k] || '∅'} -> ${sb.box[k] || '∅'}`);
      }
    }
    if (sa.inner !== sb.inner) {
      levels.push('inner');
      detail.push(`${tag}元素内部子树样式/结构变化`);
    }
    if (sa.text !== sb.text) {
      levels.push('text');
      detail.push(`${tag}文本 ${JSON.stringify(sa.text).slice(0, 36)} -> ${JSON.stringify(sb.text).slice(0, 36)}`);
    }
    if (sa.htmlLen !== sb.htmlLen) {
      levels.push('dom');
      detail.push(`${tag}HTML 长度 ${sa.htmlLen} -> ${sb.htmlLen}`);
    }
  }
  return { levels: [...new Set(levels)], detail: detail.slice(0, 4).join(' ; ') };
}

function renderReport(rows: any[], total: any): string {
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const byType = new Map<string, any[]>();
  for (const r of rows) {
    if (!byType.has(r.type)) byType.set(r.type, []);
    byType.get(r.type)!.push(r);
  }
  const badge = (r: any) =>
    r.status === 'pass'
      ? `<span class="b ok">生效 · ${esc(r.levels?.join('+'))}</span>`
      : r.status === 'skip'
        ? `<span class="b sk">跳过</span>`
        : r.status === 'error'
          ? `<span class="b er">出错</span>`
          : `<span class="b dead">无效</span>`;

  const sections = [...byType].map(([type, list]) => {
    const dead = list.filter((r) => r.status === 'dead').length;
    const body = list.map((r) => `
      <tr class="${r.status}">
        <td class="k"><code>${esc(r.key)}</code><div class="lb">${esc(r.label)} · ${esc(r.control)}${r.tab ? ' · ' + esc(r.tab) : ''}</div></td>
        <td>${badge(r)}</td>
        <td class="d">${esc(r.why || r.detail || '')}</td>
        <td class="im">${r.basePngData ? `<div class="pair"><img src="data:image/png;base64,${r.basePngData}" title="默认值"><img src="data:image/png;base64,${r.pngData}" title="改动后"></div>` : ''}</td>
      </tr>`).join('');
    return `<section><h2>${esc(type)} <small>${list.length - dead}/${list.length} 生效</small></h2>
      <table><thead><tr><th>属性</th><th>结果</th><th>判据</th><th>前 / 后</th></tr></thead><tbody>${body}</tbody></table></section>`;
  }).join('');

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>属性矩阵报告</title>
<style>
:root{--fg:#1a1a1a;--bg:#fff;--mut:#6b7280;--line:#e5e7eb;--ok:#15803d;--dead:#b91c1c;--sk:#6b7280;--er:#b45309}
@media (prefers-color-scheme:dark){:root{--fg:#e8e8e8;--bg:#141414;--mut:#9ca3af;--line:#2c2c2c;--ok:#4ade80;--dead:#f87171;--sk:#9ca3af;--er:#fbbf24}}
body{margin:0;padding:24px;font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--fg)}
h1{font-size:20px;margin:0 0 4px}
.sum{color:var(--mut);margin-bottom:20px}
h2{font-size:16px;margin:28px 0 8px;border-bottom:1px solid var(--line);padding-bottom:6px}
h2 small{font-weight:400;color:var(--mut);font-size:12px}
table{border-collapse:collapse;width:100%}
th{text-align:left;font-weight:600;font-size:12px;color:var(--mut);padding:6px 8px;border-bottom:1px solid var(--line)}
td{padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
td.k code{font-size:12.5px}
.lb{font-size:11.5px;color:var(--mut)}
.d{color:var(--mut);font-size:12px;max-width:520px}
.b{font-size:11.5px;padding:1px 7px;border-radius:10px;white-space:nowrap;border:1px solid}
.b.ok{color:var(--ok);border-color:currentColor}
.b.dead{color:var(--dead);border-color:currentColor;font-weight:600}
.b.sk{color:var(--sk);border-color:currentColor}
.b.er{color:var(--er);border-color:currentColor}
tr.dead{background:color-mix(in srgb,var(--dead) 6%,transparent)}
.im .pair{display:flex;gap:4px}
.im img{max-width:150px;max-height:90px;border:1px solid var(--line);background:#fff;object-fit:contain}
</style></head><body>
<h1>属性矩阵报告</h1>
<div class="sum">生效 ${total.pass} · <b style="color:var(--dead)">无效 ${total.dead}</b> · 跳过 ${total.skipped} · 出错 ${total.error}　（截图左=默认值，右=改动后）</div>
${sections}
</body></html>`;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
