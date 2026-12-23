/**
 * 属性面板完整流程矩阵：逐个元素、逐个属性，**用真实面板控件改值**，再看设计器画布的渲染有没有变。
 *
 * 为什么不能只靠 matrix.mts：
 *   matrix 直接往模板 `options` 里塞值，验证的是「渲染侧认不认这个键」。
 *   它测不到面板这一层 —— 控件在不在、写回的值是什么形态、写的位置对不对。
 *   `hideTitle` 就是活例子：渲染侧读 `!o.hideTitle` 完全正确，面板却把 option 的
 *   字符串 `'false'` 原样写进模板，于是「显示」和「隐藏」在纸面上一样 ——
 *   matrix 全绿，用户点两下就发现不对。
 *
 * 判据：同一个属性，改动前 / 后各采一次画布指纹（几何 + 计算样式 + 子树 + 文本）。
 *   变了   → 生效
 *   没变   → 无效（要人看）
 *   无控件 → 面板里根本没有这一行（schema 没声明，或被 when 挡住）
 *
 * 用法（需要开发服务器在 localhost:5178）：
 *   node tools/props/panel-matrix.mjs                 # 全部元素
 *   node tools/props/panel-matrix.mjs --only=text     # 只跑 text
 *   node tools/props/panel-matrix.mjs --only=text --key=hideTitle
 *   node tools/props/panel-matrix.mjs --headful       # 看着跑，便于排查
 *   node tools/props/panel-matrix.mjs --report-only   # 只把已有 JSON 重新出成 HTML
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { findChrome } from '../chrome-path.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT = path.join(ROOT, '.tmp/props');
const URL_BASE = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';
const argv = process.argv.slice(2);
const arg = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};
const ONLY_TYPE = arg('only');
const ONLY_KEY = arg('key');
const HEADFUL = argv.includes('--headful');

/**
 * 场景：元素进面板时必须带着内容，否则「字号 9→24」在空框上看不出任何差别。
 * 与 matrix.mts 的 SCENES 保持同一份几何，差别只在数据来源 ——
 * 这里用的是 designer.html 挂的 fixture 数据（name/sn/url/longText/table/code/count）。
 */
const COLS = [[
  { title: '名称', field: 'name', checked: true },
  { title: '数量', field: 'qty', checked: true },
  { title: '单价', field: 'price', checked: true },
]];

/** 带列级汇总：没有 tableSummary 就没有表尾，表尾类属性一律看不出效果 */
const COLS_SUM = [[
  { title: '名称', field: 'name', checked: true },
  { title: '数量', field: 'qty', checked: true, tableSummary: 'sum' },
  { title: '单价', field: 'price', checked: true },
]];

/** 60 行：跨多页，表头/表尾重复、每页行数上限才有得看 */
const MULTI = Array.from({ length: 60 }, (_, i) => ({
  name: '商品' + (i + 1),
  qty: String((i + 1) * 3),
  price: '12.50',
  grp: i < 30 ? 'A 组' : 'B 组',
}));

/** 分组数据 + 分组字段（旧引擎把 groupFields 挂在 printElementType 上） */
const GROUP_DATA = Array.from({ length: 12 }, (_, i) => ({
  name: '商品' + (i + 1),
  qty: String(i + 1),
  price: '9.90',
  grp: i < 6 ? 'A 组' : 'B 组',
}));
const GROUP_TYPE = { groupFields: ['grp'] };

const SCENES = {
  text: { left: 20, top: 20, width: 200, height: 40, title: '文本内容', field: 'name', fontSize: 9 },
  longText: { left: 20, top: 20, width: 200, height: 90, field: 'longText', fontSize: 9 },
  // 表格必须带列定义，否则一行都渲染不出来，所有属性都会被误判成「无效」
  table: { left: 20, top: 20, width: 360, height: 160, field: 'table', fontSize: 9, columns: COLS },
  barcode: { left: 20, top: 20, width: 180, height: 50, field: 'code', title: '条码', barcodeType: 'code128' },
  qrcode: { left: 20, top: 20, width: 80, height: 80, field: 'url', title: '二维码' },
  image: { left: 20, top: 20, width: 80, height: 60, src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' },
  hline: { left: 20, top: 20, width: 200, height: 10 },
  vline: { left: 20, top: 20, width: 10, height: 200 },
  rect: { left: 20, top: 20, width: 120, height: 80 },
  oval: { left: 20, top: 20, width: 120, height: 80 },
  html: { left: 20, top: 20, width: 160, height: 60, html: '<b>HTML 探针</b>' },
  seal: { left: 20, top: 20, width: 100, height: 100, text: '测试公司' },
};

/**
 * 不适用 / 需要特殊场景的属性，附理由。每条都要能说清「为什么不是 bug」。
 */
const SKIP = {
  // 分页类不在这里跳过：PAGE_SETUP 用「占位长文本 + 小页容量」把它们撑成多页再判定
  // 交互属性，不进渲染
  axis: '设计器拖动约束，不进渲染；由 designer 拖动测试覆盖（含 Shift / Shift+Alt）',
  draggable: '设计器交互属性，不进渲染',
  // 设计期特例
  testData: '设计器预览专用：仅在无打印数据时用测试数据，画布有打印数据时不参与',
  __columnProps: '列属性编辑器内部哨兵，不是模板字段',
  // 复合控件：不是「一个控件改一个值」，驱动方式与普通字段不同，单独人工核对
  dataType: '复合控件（数据类型 + 格式联动），已单独实测：切日期时间后格式变 45 项下拉',
  columnsEditor: '复合控件（列编辑器）',
  columnProps: '复合控件（列属性面板）',
  optionsGroup: '复合控件（边框分组标题），无独立值',
};

/**
 * 前置条件：有些控件只有在某属性取特定值时才渲染（schema 的 `when`）。
 * 面板里没有那一行时，先按 key 把前提设好，再看被测属性。
 * 前提本身也是面板控件，所以这一步同样走真实控件。
 */
const CONTEXT = {
  borderWidth: { borderLeft: 'solid', borderTop: 'solid', borderRight: 'solid', borderBottom: 'solid' },
  borderColor: { borderLeft: 'solid', borderTop: 'solid', borderRight: 'solid', borderBottom: 'solid' },
  borderStyle: { borderWidth: 2 },
  // 转大写只对带小数的数字有区别（整数 12 在「十点八」和「一十点八」下都写成 12）
  upperCase: { field: 'amount' },
  barWidth: { textType: 'barcode' },
  barTextMode: { textType: 'barcode' },
  barcodeMode: { textType: 'barcode' },
  barTextHide: { textType: 'barcode' },
  // 自动增宽只在「符号自然宽度 > 元素宽度」时才动手，所以框要够窄（见 API_CONTEXT）
  barAutoWidth: { textType: 'barcode' },
  // 容错率要靠内容长度拉开版本：短串在 L/M 下会被编成同一个图案
  qrCodeLevel: { textType: 'qrcode', field: 'longUrl' },
  formatter: { field: 'name' },
  // 一行多组的排列方向 / 间隔只在开了多组之后才渲染出来
  gridColumnsDirection: { gridColumns: 3 },
  gridColumnsGutter: { gridColumns: 3 },
};

/**
 * 按元素覆盖前置条件。
 * 线/矩形/椭圆的边框是 `borderWidth + borderStyle + borderColor` 三件套（默认实线），
 * 没有 text 那种分边开关；照搬 text 的前提只会得到「无控件」。
 */
const CONTEXT_BY_TYPE = {
  rect: { borderWidth: null, borderColor: null },
  oval: { borderWidth: null, borderColor: null },
  hline: { borderWidth: null, borderColor: null },
  vline: { borderWidth: null, borderColor: null },
};

/**
 * 单属性专用场景：把「这个属性要看的东西」先摆好。
 *
 * 和 matrix.mts 的 `byKey` 同一套思路 —— 分页类要有多页，表尾类要有汇总列，
 * 分组类要有分组字段。这里额外支持三样：
 *   paperFooter  页容量（决定能不能跨页）
 *   data         预览数据覆盖（行数 / 空码值 …）
 *   options      元素 options 覆盖（汇总列、加宽画布）
 *   typeOptions  写在 printElementType 上的东西（分组字段 / 合并函数）
 */
/**
 * 分页专项：分页类属性必须有多页才看得出。
 *
 * 做法与 matrix.mts 一致 —— 前面放一个撑页的占位长文本，被测元素排在它后面用
 * `data-hp-i` 定位；容量由 paperFooter 决定（跟元素 height 无关）。
 */
const filler = (field) => [{ type: 'longText', options: { left: 20, top: 20, width: 420, height: 760, field, fontSize: 9 } }];
const PAGE_SETUP = {
  pageBreak: { paperFooter: 600, extra: filler('mediumLong'), options: { top: 500 } },
  fixed: { paperFooter: 300, extra: filler('veryLong'), options: { top: 20 } },
  showInPage: { paperFooter: 300, extra: filler('veryLong'), options: { top: 20, fixed: true } },
  unShowInPage: { paperFooter: 300, extra: filler('veryLong'), options: { top: 20, fixed: true } },
};

const SETUP = {
  // 上下对齐要先有富余高度：长文本盒高默认等于内容高度，撑开最低高度才看得出居中/底部
  longText: {
    textContentVerticalAlign: { options: { lHeight: 200 } },
    // 最低高度抬高的是后续元素的落点，后面放一个哨兵文本才看得出变化
    lHeight: {
      options: { height: 600, top: 20 },
      after: [{ type: 'text', options: { left: 20, top: 640, width: 200, height: 20, field: 'name' } }],
    },
  },
  table: {
    tableHeaderRepeat: { paperFooter: 200, data: { table: MULTI }, options: { columns: COLS_SUM } },
    tableFooterRepeat: { paperFooter: 200, data: { table: MULTI }, options: { columns: COLS_SUM } },
    maxRows: { paperFooter: 200, data: { table: MULTI } },
    rowOverflow: {
      // 第二行要「首页剩余放不下、整页放得下」才看得出 avoid 与 auto 的差异
      paperFooter: 200,
      options: {
        columns: [[
          { title: '名称', field: 'name', width: 180, checked: true },
          { title: '数量', field: 'qty', width: 70, checked: true },
          { title: '单价', field: 'price', width: 70, checked: true },
        ]],
      },
      data: {
        table: [
          { name: '短', qty: '1', price: '1' },
          { name: '中等'.repeat(140), qty: '2', price: '2' },
          { name: '短2', qty: '3', price: '3' },
        ],
      },
    },
    // 表尾边框要有表尾：列上带 tableSummary 才会生成表尾
    tableFooterBorder: { options: { columns: COLS_SUM } },
    tableFooterCellBorder: { options: { columns: COLS_SUM } },
    // 一组多列要够宽，三列挤在 360pt 里看不出间隔
    gridColumns: { options: { width: 520 } },
    gridColumnsDirection: { options: { width: 520 } },
    gridColumnsGutter: { options: { width: 520 } },
    gridColumnsFooterFormatter: { options: { width: 520, columns: COLS_SUM } },
    // 合并 / 分组函数要有分组字段与多行数据
    rowsColumnsMerge: { data: { table: GROUP_DATA }, typeOptions: GROUP_TYPE },
    rowsColumnsMergeClean: {
      paperFooter: 70,
      data: { table: GROUP_DATA.slice(0, 8) },
      typeOptions: {
        ...GROUP_TYPE,
        rowsColumnsMerge: 'function(row, col, ci, ri){ return ci === 0 && ri === 0 ? [6, 1] : (ci === 0 ? [0, 0] : [1, 1]) }',
      },
    },
    // 组头函数是分组字段的「显示面」：没有它，改分组字段纸面上什么都看不到
    groupFieldsFormatter: {
      data: { table: GROUP_DATA },
      typeOptions: {
        ...GROUP_TYPE,
        groupFormatter: 'function(ct, rows, d, gd){ return "<div>组::" + (gd.grp || gd.name || "") + "</div>" }',
      },
    },
    // 序号续编要有「序号列」+ 分组 + 跨页
    groupSequenceContinue: {
      paperFooter: 200,
      data: { table: GROUP_DATA },
      options: {
        columns: [[
          { title: '序号', field: 'no', checked: true, tableTextType: 'sequence' },
          { title: '名称', field: 'name', checked: true },
        ]],
      },
      typeOptions: GROUP_TYPE,
    },
    groupFormatter: { data: { table: GROUP_DATA }, typeOptions: GROUP_TYPE },
    groupFooterFormatter: { data: { table: GROUP_DATA }, typeOptions: GROUP_TYPE },
    // 最低高度：内容比它矮时才起作用，所以把框先拉高
    lHeight: { options: { height: 600 } },
    // 分组字段要有组头 / 组尾函数，纸面上才看得到分组变化
    groupFields: {
      data: { table: GROUP_DATA },
      typeOptions: {
        ...GROUP_TYPE,
        groupFormatter: 'function(colTotal, rows, data, groupData){ return "<div>组::" + (groupData && groupData.grp) + "</div>" }',
        groupFooterFormatter: 'function(colTotal, rows, data, groupData){ return "<div>组尾::" + (groupData && groupData.grp) + "</div>" }',
      },
    },
  },
  // 条码的 title 只有在没有码值时才当码用
  barcode: { title: { data: { code: '' } } },
};

/**
 * 用 API 设的**场景前提**：几何在「位置坐标 / 宽高大小」复合控件里，面板单字段驱动不了。
 * 它们不是被测对象，只是让被测属性有作用对象 ——
 * 条码自动增宽要求框比符号窄，二维码要够大才排得下。
 */
const API_CONTEXT = {
  barAutoWidth: { width: 60 },
  qrCodeLevel: { width: 100, height: 100 },
};

/**
 * 预览数据：判定用的是最终渲染，所以要给渲染管线一份「什么都有」的数据。
 * 属性失效的假象十有八九是场景没内容（转大写没有小数、容错率没有长串），
 * 与其逐个属性配场景，不如一开始就把数据铺满。
 */
const PROBE_DATA = {
  name: '张三',
  sn: 'HP-2026-000123',
  code: '128-9001',
  url: 'https://example.com/probe',
  // 二维码容错率要靠内容长度拉开版本：120 字符才会让 L/M/Q/H 编出不同图案
  longUrl: 'https://example.com/probe/' + 'segment-'.repeat(14) + 'end',
  amount: 1234.5,
  count: 128,
  longText:
    '这一段长文本用来观察换行、行高、缩进与左右对齐的实际效果。\n' +
    // 第二行真的带四个前导空格：leftSpaceRemoved 要有东西可去掉
    '    第二行带四个前导空格，用于验证 leftSpaceRemoved。\n' +
    '第三行继续拉长内容，确保窄框内一定会折行。',
  html: '<b>HTML 探针</b>',
  // 分页类：占位元素撑页用，mediumLong 基线仍是一页，veryLong 能撑到 3+ 页
  // 行高约 12pt：mediumLong ≈ 480pt（paperFooter 600 时仍是一页），
  // veryLong ≈ 1440pt（paperFooter 300 时 4~5 页），分页类属性才有东西可看
  mediumLong: ('分页占位文本，用于把页面撑开。\n'.repeat(40)),
  veryLong: ('分页占位文本，用于把页面撑开。\n'.repeat(120)),
  table: Array.from({ length: 8 }, (_, i) => ({ name: '商品' + (i + 1), qty: String((i + 1) * 3), price: '12.50' })),
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ *
 * 画布指纹
 * ------------------------------------------------------------------ */

/**
 * 采集**最终渲染结果**的指纹：几何、计算样式、子树、文本。
 *
 * 不取设计器画布：那是「设计态」—— 条码只画占位框、不真出码，码制 / 条宽 / 容错率
 * 这类属性在设计态天然看不出差别，会被误判成「无效」。预览面板走的是 renderTemplate，
 * 与打印 / PDF 导出同一条管线，所以拿它当判据。
 */
const FINGERPRINT = (targetIdx) => {
  /** 内容哈希：颜色这类「改了但长度不变」的差异也要看得到 */
  const hash = (str) => {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  };
  const stage = document.querySelector('[data-p="stage"]');
  if (!stage) return { missing: true, noStage: true };
  // 跨页元素每页一段：只看第一段会漏掉「第 2 页起不重复表头」这类差异。
  // 有占位元素时用 data-hp-i 精确取被测元素，别把占位元素算进来。
  const els = Array.from(
    stage.querySelectorAll(targetIdx === undefined ? '.hp-el' : `.hp-el[data-hp-i="${targetIdx}"]`),
  );
  if (!els.length) return { missing: true, pageCount: stage.querySelectorAll('.hp-page').length };

  const BOX = [
    'font-family', 'font-size', 'font-weight', 'color', 'background-color', 'background-image',
    'text-align', 'text-decoration-line', 'letter-spacing', 'line-height', 'white-space',
    'border-top-width', 'border-top-style', 'border-top-color',
    'border-right-width', 'border-right-style', 'border-right-color',
    'border-bottom-width', 'border-bottom-style', 'border-bottom-color',
    'border-left-width', 'border-left-style', 'border-left-color',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'transform', 'opacity', 'visibility', 'display', 'overflow', 'border-radius', 'z-index',
  ];
  const boxOf = (node) => {
    const s = getComputedStyle(node);
    const o = {};
    for (const p of BOX) o[p] = s.getPropertyValue(p);
    return o;
  };
  const per = els.map((el) => {
    const inner = [];
    const walk = (node, depth) => {
      if (depth > 4) return;
      for (const c of Array.from(node.children)) {
        const tag = c.tagName.toLowerCase();
        if (['svg', 'path', 'rect', 'g', 'text', 'circle'].includes(tag)) {
          // 码/图形类：结构、viewBox、节点数，外加内容哈希 ——
          // 只比长度会漏掉「颜色变了但长度一样」（barColor 正是这种）
          inner.push(`${tag}:${c.getAttribute('viewBox') ?? ''}:${c.outerHTML.length}:${hash(c.outerHTML)}`);
          continue;
        }
        const s = getComputedStyle(c);
        // 边框要分四条边都记：线/矩形只画 top 或 left，只看 bottom 等于没记
        inner.push(
          `${tag}|fs=${s.fontSize}|c=${s.color}|bg=${s.backgroundColor}|ta=${s.textAlign}` +
          `|fw=${s.fontWeight}|lh=${s.lineHeight}|w=${s.whiteSpace}` +
          `|bt=${s.borderTopWidth}/${s.borderTopColor}|bl=${s.borderLeftWidth}/${s.borderLeftColor}` +
          `|br=${s.borderRightWidth}/${s.borderRightColor}` +
          `|bb=${s.borderBottomWidth}/${s.borderBottomColor}`,
        );
        walk(c, depth + 1);
      }
    };
    walk(el, 0);
    const r = el.getBoundingClientRect();
    const page = el.closest('.hp-page');
    return {
      page: page ? Number(page.getAttribute('data-page') ?? -1) : -1,
      bbox: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      box: boxOf(el),
      inner: inner.join(' ; '),
      text: el.textContent ?? '',
      htmlLen: el.outerHTML.length,
    };
  });
  return {
    missing: false,
    pageCount: stage.querySelectorAll('.hp-page').length,
    stageLen: stage.innerHTML.length,
    per,
  };
};

function diffFp(a, b) {
  if (a.noStage || b.noStage) return '预览渲染没跑起来（stage 缺失）';
  if (a.missing !== b.missing) return a.missing ? '元素消失' : '元素出现';
  if (a.missing) return null;
  const d = [];
  if (a.pageCount !== b.pageCount) d.push(`页数 ${a.pageCount} → ${b.pageCount}`);
  if (a.per.length !== b.per.length) d.push(`段数 ${a.per.length} → ${b.per.length}`);
  const n = Math.min(a.per.length, b.per.length);
  for (let i = 0; i < n; i++) {
    const sa = a.per[i];
    const sb = b.per[i];
    const tag = a.per.length > 1 ? `第${i + 1}段 ` : '';
    if (sa.page !== sb.page) d.push(`${tag}出现页 ${sa.page} → ${sb.page}`);
    if (sa.bbox.join(',') !== sb.bbox.join(',')) d.push(`${tag}bbox ${sa.bbox.join('x')} → ${sb.bbox.join('x')}`);
    for (const k of Object.keys(sa.box)) {
      if (sa.box[k] !== sb.box[k]) d.push(`${tag}${k}: ${sa.box[k] || '∅'} → ${sb.box[k] || '∅'}`);
    }
    if (sa.inner !== sb.inner) d.push(`${tag}内部子树结构/样式变化`);
    if (sa.text !== sb.text) d.push(`${tag}文本 ${JSON.stringify(sa.text).slice(0, 24)} → ${JSON.stringify(sb.text).slice(0, 24)}`);
    if (sa.htmlLen !== sb.htmlLen) d.push(`${tag}段落 HTML 长度 ${sa.htmlLen} → ${sb.htmlLen}`);
  }
  return d.length ? d.slice(0, 4).join(' ; ') : null;
}

/* ------------------------------------------------------------------ *
 * 面板操作
 * ------------------------------------------------------------------ */

/** 找到某个 key 对应的面板行；不在当前 Tab 就翻 Tab */
const FIND_ROW = (key) => {
  const inProps = (k) => document.querySelector(`.hp-designer-props .hp-designer-field[data-key="${k}"]`);
  if (inProps(key)) return { found: true };
  const tabs = [...document.querySelectorAll('.hp-designer-tabs .hp-designer-tab')];
  for (const tab of tabs) {
    const title = tab.textContent.trim();
    if (tab.classList.contains('is-active') || tab.getAttribute('aria-selected') === 'true') continue;
    tab.click();
    if (inProps(key)) return { found: true, tab: title };
  }
  return { found: false, tabs: tabs.map((t) => t.textContent.trim()) };
};

/**
 * 数字控件的两个候选：小步改一点 + 大幅改一下。
 *
 * 只给 `当前值 + step*4` 会漏掉「最低高度」这类只有量级变化才看得出的属性
 * （从 0 改成 4pt，表格照样是内容高度）。
 */
const NUMBER_CANDIDATES = (key) => {
  const row = document.querySelector(`.hp-designer-props .hp-designer-field[data-key="${key}"]`);
  const ctl = row?.querySelector('input[type="number"]');
  if (!ctl) return [];
  const cur = Number(ctl.value) || 0;
  const min = ctl.min === '' ? 0 : Number(ctl.min);
  const max = ctl.max === '' ? 100 : Number(ctl.max);
  const step = Number(ctl.step) || 1;
  const small = Math.min(max, cur + step * 4);
  const big = Math.min(max, Math.max(min + step, max / 2));
  const out = [];
  for (const v of [small, big]) {
    if (v === cur) continue;
    if (out.some((x) => x.value === v)) continue;
    out.push({ value: v, label: `数值 ${v}` });
  }
  return out;
};

/**
 * 候选档位排序。
 *
 * 不能只取「第一个非空项」：这批下拉里第一项往往就是渲染代码的隐式默认值
 * （`textType` 默认 text、`barcodeMode` 默认 code128、`upperCase` 默认不转换），
 * 拿它当扰动等于「把默认值改成默认值」，必然测出「无效」。
 * 所以先取中、尾，最后才是首项。
 */
const CANDIDATES = (key) => {
  const row = document.querySelector(`.hp-designer-props .hp-designer-field[data-key="${key}"]`);
  const ctl = row?.querySelector('select');
  if (!ctl) return [];
  const opts = [...ctl.options].filter((o) => o.value !== '');
  if (!opts.length) return [];
  const cur = ctl.value;
  const mid = opts[Math.floor(opts.length / 2)];
  const order = [mid, opts[opts.length - 1], opts[0], ...opts];
  const seen = new Set();
  const out = [];
  for (const o of order) {
    if (!o || seen.has(o.value)) continue;
    seen.add(o.value);
    if (o.value === cur) continue;
    out.push({ value: o.value, label: o.textContent.trim() });
    if (out.length >= 3) break;
  }
  return out;
};

/**
 * 函数型属性的专用探针：签名从对应调用点抄，不猜。
 *
 * 统一喂 `function(){ return "XXX" }` 等于给合并函数传错参数，
 * 函数报错被 try/catch 吞掉，结果和「没设置」一模一样 —— 会被误判成功能缺失。
 */
const CODE_PROBES = {
  rowsColumnsMerge: 'function(row, col, ci, ri){ return ci === 0 && ri === 0 ? [3, 1] : (ci === 0 ? [0, 0] : [1, 1]) }',
  groupFieldsFormatter: 'function(rows){ return ["name"] }',
  groupFormatter: 'function(colTotal, rows, data, groupData){ return "<div>组头::" + (groupData && groupData.grp) + "</div>" }',
  groupFooterFormatter: 'function(colTotal, rows, data, groupData){ return "<div>组尾::" + (groupData && groupData.grp) + "</div>" }',
  gridColumnsFooterFormatter: 'function(options, rows, data, pageRows){ return "<div>多组表尾</div>" }',
};

/**
 * 几何复合控件拆成子键来驱动。
 *
 * 「位置坐标」「宽高大小」在面板里是两个 number 输入 + 一个联动锁，
 * 每个输入都带 `data-prop-key`，所以逐个子键就能验证 —— 不需要拖画布。
 * 内容高度由内容决定的元素（长文本 / 表格）改 height 不会改盒子，记跳过。
 */
const SUB_KEYS = { coordinate: ['left', 'top'], widthHeight: ['width', 'height'] };
const CONTENT_HEIGHT = new Set(['longText', 'table']);

const DRIVE_SUB = (key, subKey, want) => {
  const q = (k) => document.querySelector(`.hp-designer-props .hp-designer-field[data-key="${k}"]`);
  if (!q(key)) {
    for (const t of document.querySelectorAll('.hp-designer-tabs .hp-designer-tab')) { t.click(); if (q(key)) break; }
  }
  const row = q(key);
  if (!row) return { ok: false, why: 'row-missing' };
  const input = row.querySelector(`input[data-prop-key="${subKey}"]`);
  if (!input) return { ok: false, why: 'sub-control-missing' };
  const from = input.value;
  const to = want ?? ((Number(from) || 0) + 30);
  input.value = String(to);
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true, kind: 'number', from, to: String(to) };
};

/**
 * 用一个与当前值不同的合法值驱动控件，走真实 DOM 事件（change / input / click）。
 * 返回 from / to，供恢复与报告使用。
 */
const DRIVE = (key, want, probes) => {
  const row = document.querySelector(`.hp-designer-props .hp-designer-field[data-key="${key}"]`);
  if (!row) return { ok: false, why: 'row-missing' };
  const ctl = row.querySelector('select,input,textarea');
  if (!ctl) {
    // 多选下拉：点按钮开浮层，勾一个未选项，再点按钮收起并提交
    const trigger = row.querySelector('.hp-designer-multi-trigger');
    if (trigger) {
      const from = trigger.textContent.trim();
      trigger.click();
      const items = [...document.querySelectorAll('.hp-designer-multi-pop-item input[type="checkbox"]')];
      const pick = want !== undefined
        ? items.find((i) => i.value === String(want) && !i.checked)
        : items.find((i) => !i.checked);
      if (!pick) { trigger.click(); return { ok: false, why: 'no-unchecked-option' }; }
      const to = pick.value;
      pick.click();
      trigger.click();
      return { ok: true, kind: 'multi', from, to };
    }
    return { ok: false, why: 'control-missing', control: row.querySelector('*')?.tagName };
  }

  const fire = (node, types) => types.forEach((t) => node.dispatchEvent(new Event(t, { bubbles: true })));

  if (ctl.tagName === 'SELECT') {
    const opts = [...ctl.options].filter((o) => o.value !== '');
    if (!opts.length) return { ok: false, why: 'no-option' };
    const pick = want ? opts.find((o) => o.value === String(want)) : opts.find((o) => o.value !== ctl.value) ?? opts[0];
    if (!pick) return { ok: false, why: 'want-not-found', have: opts.map((o) => o.value) };
    const from = { value: ctl.value, text: ctl.selectedOptions[0]?.textContent.trim() };
    ctl.value = pick.value;
    fire(ctl, ['change']);
    return { ok: true, kind: 'select', from: from.value, fromText: from.text, to: pick.value, toText: pick.textContent.trim() };
  }

  if (ctl.tagName === 'TEXTAREA') {
    const from = ctl.value;
    let to;
    if (ctl.classList.contains('hp-designer-code')) {
      to = probes?.[key]
        ?? (key.toLowerCase().includes('styler')
          ? 'function(){ return { color: "#ff0000", backgroundColor: "#ffff00" } }'
          : 'function(){ return "PANEL_PROBE" }');
    } else if (key === 'title' || key === 'html') {
      to = '面板探针 ABC';
    } else {
      to = '面板探针 ABC';
    }
    if (to === from) to = from + 'X';
    ctl.value = to;
    fire(ctl, ['change']);
    const err = ctl.classList.contains('is-error');
    if (err) return { ok: false, why: 'probe-rejected', to };
    return { ok: true, kind: 'textarea', from, to };
  }

  const type = ctl.getAttribute('type');
  if (type === 'checkbox') {
    const from = ctl.checked;
    ctl.click();
    return { ok: true, kind: 'switch', from, to: ctl.checked };
  }
  if (type === 'color') {
    const from = ctl.value;
    const to = from.toLowerCase() === '#ff0000' ? '#0000ff' : '#ff0000';
    ctl.value = to;
    fire(ctl, ['change']);
    return { ok: true, kind: 'color', from, to };
  }
  if (type === 'number') {
    const from = ctl.value;
    if (want !== undefined) {
      ctl.value = String(want);
      fire(ctl, ['change']);
      return { ok: true, kind: 'number', from, to: String(want) };
    }
    const min = ctl.min === '' ? -Infinity : Number(ctl.min);
    const max = ctl.max === '' ? Infinity : Number(ctl.max);
    const step = Number(ctl.step) || 1;
    let v = (Number(from) || 0) + step * 4;
    if (!Number.isFinite(v) || v > max) v = (Number(from) || 0) - step * 2;
    if (v < min) v = min;
    ctl.value = String(v);
    fire(ctl, ['change']);
    return { ok: true, kind: 'number', from, to: String(v) };
  }
  // 文本 / 字段名 / 字体（若改成输入框）
  const from = ctl.value;
  // want 由前置条件（CONTEXT）给出时以它为准：之前这里忽略了 want，
  // 结果「field=amount」被替换成 code，测出来的当然是别的字段
  const to = want !== undefined
    ? String(want)
    : key === 'field' ? (from === 'name' ? 'code' : 'name') : '面板探针 ABC';
  ctl.value = to;
  fire(ctl, ['change']);
  return { ok: true, kind: 'text', from, to };
};

/** 恢复：把控件改回原值（不依赖 undo 栈，避免中间态残留） */
const RESTORE = (key, from) => {
  const row = document.querySelector(`.hp-designer-props .hp-designer-field[data-key="${key}"]`);
  if (!row) return false;
  const ctl = row.querySelector('select,input,textarea');
  if (!ctl) return false;
  const fire = (node, types) => types.forEach((t) => node.dispatchEvent(new Event(t, { bubbles: true })));
  if (ctl.tagName === 'SELECT') {
    ctl.value = String(from);
    fire(ctl, ['change']);
    return true;
  }
  if (ctl.getAttribute('type') === 'checkbox') {
    ctl.click();
    return true;
  }
  ctl.value = String(from);
  fire(ctl, ['change']);
  return true;
};

/* ------------------------------------------------------------------ *
 * 主流程
 * ------------------------------------------------------------------ */

/** 把结果渲染成一页 HTML：按元素分组，无效项高亮，逐条列出试过哪些档位 */
function renderReport(rows, total) {
  const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const byType = new Map();
  for (const r of rows) {
    if (!byType.has(r.type)) byType.set(r.type, []);
    byType.get(r.type).push(r);
  }
  const badge = (r) => {
    if (r.status === 'pass') return '<span class="b ok">生效</span>';
    if (r.status === 'skip') return '<span class="b sk">跳过</span>';
    if (r.status === 'missing') return '<span class="b ms">无控件</span>';
    if (r.status === 'error') return '<span class="b er">出错</span>';
    return '<span class="b dead">无效</span>';
  };
  const sections = [...byType].map(([type, list]) => {
    const dead = list.filter((r) => r.status === 'dead').length;
    const body = list.map((r) => `
      <tr class="${r.status}">
        <td class="k"><code>${esc(r.key)}</code><div class="lb">${esc(r.label)} · ${esc(r.control)}${r.tab ? ' · ' + esc(r.tab) : ''}</div></td>
        <td>${badge(r)}</td>
        <td class="d">${esc(r.detail)}
          ${r.tried?.length ? `<details><summary>试过的档位</summary><ul>${r.tried.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></details>` : ''}
        </td>
      </tr>`).join('');
    return `<section><h2>${esc(type)} <small>${list.length - dead}/${list.length} 生效</small></h2>
      <table><thead><tr><th>属性</th><th>结果</th><th>判据</th></tr></thead><tbody>${body}</tbody></table></section>`;
  }).join('');
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>属性面板矩阵</title>
<style>
:root{--fg:#1a1a1a;--bg:#fff;--mut:#6b7280;--line:#e5e7eb;--ok:#15803d;--dead:#b91c1c;--sk:#6b7280;--er:#b45309;--ms:#7c3aed}
@media (prefers-color-scheme:dark){:root{--fg:#e8e8e8;--bg:#141414;--mut:#9ca3af;--line:#2c2c2c;--ok:#4ade80;--dead:#f87171;--sk:#9ca3af;--er:#fbbf24;--ms:#c4b5fd}}
body{margin:0;padding:24px;font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--fg)}
h1{font-size:20px;margin:0 0 4px}.sum{color:var(--mut);margin-bottom:18px}
h2{font-size:16px;margin:26px 0 8px;border-bottom:1px solid var(--line);padding-bottom:6px}
h2 small{font-weight:400;color:var(--mut);font-size:12px}
table{border-collapse:collapse;width:100%}
th{text-align:left;font-weight:600;font-size:12px;color:var(--mut);padding:6px 8px;border-bottom:1px solid var(--line)}
td{padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
td.k code{font-size:12.5px}.lb{font-size:11.5px;color:var(--mut)}
.d{color:var(--mut);font-size:12px}
.b{font-size:11.5px;padding:1px 7px;border-radius:10px;white-space:nowrap;border:1px solid}
.b.ok{color:var(--ok);border-color:currentColor}.b.dead{color:var(--dead);border-color:currentColor;font-weight:600}
.b.sk{color:var(--sk);border-color:currentColor}.b.er{color:var(--er);border-color:currentColor}
.b.ms{color:var(--ms);border-color:currentColor}
tr.dead{background:color-mix(in srgb,var(--dead) 6%,transparent)}
details{margin-top:4px}details summary{cursor:pointer;font-size:11.5px}
</style></head><body>
<h1>属性面板矩阵（面板 → 模板 → 最终渲染）</h1>
<div class="sum">生效 ${total.pass} · <b style="color:var(--dead)">无效 ${total.dead}</b> · 无控件 ${total.missing} · 跳过 ${total.skip} · 出错 ${total.error}</div>
${sections}</body></html>`;
}

function reportOnly() {
  const file = path.join(OUT, 'panel-report.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(path.join(OUT, 'panel-report.html'), renderReport(data.rows, data.total));
  console.log(`报告：${path.join(OUT, 'panel-report.html')}`);
}

async function main() {
  if (argv.includes('--report-only')) return reportOnly();
  const catalog = JSON.parse(fs.readFileSync(path.join(OUT, 'catalog.json'), 'utf8'));
  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: !HEADFUL,
    args: ['--no-sandbox'],
  });
  const rows = [];
  const total = { pass: 0, dead: 0, missing: 0, skip: 0, error: 0 };

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1680, height: 1050 });
    await page.goto(URL_BASE, { waitUntil: 'networkidle0' });
    await page.waitForFunction('window.__ready === true', { timeout: 30000 });
    await sleep(400);
    // 预览面板里的数据框：判定用最终渲染，先把场景数据灌进去
    await page.evaluate((json) => {
      const ta = document.querySelector('[data-p="data"]');
      if (ta) ta.value = json;
    }, JSON.stringify(PROBE_DATA));
    /**
     * 把预览面板打开（display:none 的子树没有布局，bbox 全是 0，
     * 「条码自动增宽」这类只改盒子宽度的属性就无从判定）。
     */
    await page.evaluate(() => window.__designer?.onPreview?.());
    await sleep(300);

    /**
     * 重置成「只有一个被测元素」的模板，保证每次测的是同一个起点。
     *
     * setup 是「场景」不是「被测对象」：页容量、预览数据、元素 options、类型级配置
     * 都在这里备好，被测属性的改动才看得出效果。
     */
    const resetScene = async (type, setup = {}) => {
      const scene = SCENES[type];
      if (!scene) return null;
      const extras = (setup.extra ?? []).map((e) => ({
        options: e.options,
        printElementType: { type: e.type, title: e.type },
      }));
      const after = (setup.after ?? []).map((e) => ({
        options: e.options,
        printElementType: { type: e.type, title: e.type },
      }));
      const tpl = {
        panels: [{
          index: 0, width: 210, height: 296.6, paperHeader: 0, paperFooter: setup.paperFooter ?? 840,
          printElements: [
            ...extras,
            { options: { ...scene, ...(setup.options ?? {}) }, printElementType: { type, title: type, ...(setup.typeOptions ?? {}) } },
            ...after,
          ],
        }],
      };
      // 预览数据：场景覆盖叠在通用探针数据上
      await page.evaluate((json) => {
        const ta = document.querySelector('[data-p="data"]');
        if (ta) ta.value = json;
      }, JSON.stringify({ ...PROBE_DATA, ...(setup.data ?? {}) }));

      const targetIdx = setup.extra?.length ?? 0;
      const key = await page.evaluate(({ t, targetIdx }) => {
        window.__designer.importTemplate(t);
        // 跳过前置的撑页占位元素，选中被测元素本身（后面可能还有观察用的哨兵）
        const el = [...document.querySelectorAll('.hp-designer-layer [data-key]')][targetIdx];
        if (!el) return null;
        const k = el.getAttribute('data-key');
        // 选中：设计器按 pointerdown 起的选择流程
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return k;
      }, { t: tpl, targetIdx });
      await sleep(180);
      return key;
    };

    /** 触发一次「最终渲染」（与打印/PDF 同一条管线），返回是否成功 */
    const renderPreview = async () => {
      const ok = await page.evaluate(() => window.__renderPreview?.() ?? false);
      await sleep(60);
      return Boolean(ok);
    };

    /** 面板是否真的挂上了这个元素（选中失败会让整轮全是「无控件」，必须先确认） */
    const panelReady = () => page.evaluate(() => document.querySelectorAll('.hp-designer-props .hp-designer-field').length);

    for (const el of catalog.elements) {
      const type = el.type;
      if (ONLY_TYPE && type !== ONLY_TYPE) continue;
      if (!SCENES[type]) continue;

      const key = await resetScene(type);
      const rowCount = await panelReady();
      if (!key || !rowCount) {
        console.log(`[${type}] 跳过：元素没能在画布上选中（key=${key} rows=${rowCount}）`);
        continue;
      }

      const props = catalog.props.filter((p) => p.type === type);
      let pass = 0, dead = 0, missing = 0, skip = 0, error = 0;

      for (const p of props) {
        const propKey = p.key;
        if (ONLY_KEY && propKey !== ONLY_KEY) continue;

      // 几何复合控件：拆子键逐个驱动
        const subKeys = SUB_KEYS[propKey];
        if (subKeys) {
          await resetScene(type, SETUP[type]?.[propKey] ?? PAGE_SETUP[propKey] ?? {});
          const ok = await renderPreview();
          const before = ok ? await page.evaluate(FINGERPRINT, undefined) : null;
          const tried = [];
          let changed = null;
          for (const sk of subKeys) {
            if (sk === 'height' && CONTENT_HEIGHT.has(type)) {
              tried.push(`${sk}：内容高度由内容决定，改声明 height 不改盒子`);
              continue;
            }
            const drive = await page.evaluate(DRIVE_SUB, propKey, sk, undefined);
            if (!drive.ok) { tried.push(`${sk}：${drive.why}`); continue; }
            const rok = await renderPreview();
            const after = rok ? await page.evaluate(FINGERPRINT, undefined) : null;
            const detail = before && after ? diffFp(before, after) : null;
            tried.push(`${sk} ${drive.from} → ${drive.to}：${detail ?? '无变化'}`);
            if (detail) { changed = detail; break; }
          }
          if (changed) {
            pass++;
            rows.push({ type, key: propKey, label: p.label, tab: p.tab, control: p.control?.type, status: 'pass', detail: changed, tried });
          } else {
            dead++;
            rows.push({ type, key: propKey, label: p.label, tab: p.tab, control: p.control?.type, status: 'dead', detail: '子键都试过，最终渲染没有变化', tried });
          }
          continue;
        }

        const composite = ['dataType'].includes(propKey)
          || ['columns-editor', 'column-props'].includes(p.control?.type);
        const skipWhy = SKIP[propKey] ?? (composite ? SKIP[p.control?.type === 'columns-editor' ? 'columnsEditor' : 'columnProps'] : undefined);
        if (skipWhy) {
          skip++;
          rows.push({ type, key: propKey, label: p.label, tab: p.tab, control: p.control?.type, status: 'skip', detail: skipWhy });
          continue;
        }

        const setup = SETUP[type]?.[propKey] ?? PAGE_SETUP[propKey] ?? {};

        // 每次从干净模板起跑：属性之间不串味，失败的改动也不会污染下一条
        await resetScene(type, setup);

        // 前置条件：控件被 when 挡住时，先把前提设好（前提本身也走面板控件）
        const ctxFail = [];
        const override = CONTEXT_BY_TYPE[type]?.[propKey];
        const ctx = override === null ? undefined : (override ?? CONTEXT[propKey]);
        if (ctx) {
          for (const [ck, cv] of Object.entries(ctx)) {
            const found = await page.evaluate(FIND_ROW, ck);
            if (!found.found) { ctxFail.push(`${ck}=${cv}（无控件）`); continue; }
            const r = await page.evaluate(DRIVE, ck, cv, CODE_PROBES);
            if (!r.ok) ctxFail.push(`${ck}=${cv}（${r.why}）`);
            await sleep(70);
          }
        }

        // 几何类前提用 API 设：宽度/高度在复合控件里，面板单字段驱动不了
        const apiCtx = API_CONTEXT[propKey];
        if (apiCtx) {
          await page.evaluate((over) => {
            for (const [k, v] of Object.entries(over)) window.__designer.updateOption(k, v);
          }, apiCtx);
          await sleep(60);
        }

        const found = await page.evaluate(FIND_ROW, propKey);
        if (!found.found) {
          missing++;
          rows.push({
            type, key: propKey, label: p.label, tab: p.tab, control: p.control?.type, status: 'missing',
            detail: `面板里没有这一行（现有 Tab：${(found.tabs ?? []).join('/')}）${ctxFail.length ? `；前置失败：${ctxFail.join('、')}` : ''}`,
          });
          continue;
        }

        // 下拉要让候选弹到「中 / 尾 / 首」，其余控件只试一个扰动
        const cands = p.control?.type === 'select'
          ? await page.evaluate(CANDIDATES, propKey)
          : p.control?.type === 'number'
            ? await page.evaluate(NUMBER_CANDIDATES, propKey)
            : [{ value: undefined, label: '默认扰动' }];
        if (!cands.length) {
          error++;
          rows.push({ type, key: propKey, label: p.label, tab: p.tab, control: p.control?.type, status: 'error', detail: '下拉没有任何可选档位' });
          continue;
        }

        // 基线：前提设好之后的「最终渲染」长什么样
        const baseOk = await renderPreview();
        if (!baseOk) {
          error++;
          rows.push({ type, key: propKey, label: p.label, tab: p.tab, control: p.control?.type, status: 'error', detail: '基线预览渲染失败' });
          continue;
        }
        const targetIdx = setup.extra?.length || undefined;
        const before = await page.evaluate(FINGERPRINT, targetIdx);

        let best = null;
        const tried = [];
        for (const c of cands) {
          const drive = await page.evaluate(DRIVE, propKey, c.value, CODE_PROBES);
          if (!drive.ok) {
            tried.push(`${c.label}：驱动失败（${drive.why}）`);
            continue;
          }
          const ok = await renderPreview();
          if (!ok) { tried.push(`${c.label}：预览渲染失败`); continue; }
          const after = await page.evaluate(FINGERPRINT, targetIdx);
          const detail = diffFp(before, after);
          if (process.env.PM_DEBUG) {
            console.log('    [dbg]', propKey, c.label, 'drive=', JSON.stringify(drive));
            const brief = (f) => JSON.stringify({
              missing: f.missing,
              pageCount: f.pageCount,
              segs: (f.per ?? []).map((x) => `${x.page}@${x.bbox.join('x')}`),
              text: (f.per ?? []).map((x) => x.text).join('|').slice(0, 40),
            });
            console.log('    [dbg] before=', brief(before));
            console.log('    [dbg] after =', brief(after));
            const o = await page.evaluate(() => window.__designerTemplate.panels[0].printElements[0].options);
            console.log('    [dbg] options=', JSON.stringify(o).slice(0, 300));
          }
          tried.push(`${c.label} ${JSON.stringify(drive.from)} → ${JSON.stringify(drive.to)}：${detail ?? '无变化'}`);
          if (detail) { best = { drive, detail, candidate: c }; break; }
        }

        if (best) {
          pass++;
          rows.push({
            type, key: propKey, label: p.label, tab: p.tab, control: p.control?.type, status: 'pass',
            detail: `${best.drive.kind} ${JSON.stringify(best.drive.from)} → ${JSON.stringify(best.drive.to)}（${best.candidate.label}）：${best.detail}`,
            tried,
          });
        } else {
          dead++;
          rows.push({
            type, key: propKey, label: p.label, tab: p.tab, control: p.control?.type, status: 'dead',
            detail: `试过 ${tried.length} 个档位，最终渲染都没有变化${ctxFail.length ? `；前置失败：${ctxFail.join('、')}` : ''}`,
            tried,
          });
        }
      }

      total.pass += pass; total.dead += dead; total.missing += missing; total.skip += skip; total.error += error;
      console.log(`[${type}] 生效 ${pass} / 无效 ${dead} / 无控件 ${missing} / 跳过 ${skip} / 出错 ${error}  （共 ${props.length} 项）`);
    }
  } finally {
    await browser.close();
  }

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'panel-report.json'), JSON.stringify({ at: new Date().toISOString(), rows, total }, null, 1));
  fs.writeFileSync(path.join(OUT, 'panel-report.html'), renderReport(rows, total));
  console.log(`\n合计：生效 ${total.pass}，**无效 ${total.dead}**，无控件 ${total.missing}，跳过 ${total.skip}，出错 ${total.error}`);
  const dead = rows.filter((r) => r.status === 'dead');
  const missing = rows.filter((r) => r.status === 'missing');
  if (dead.length) {
    console.log('\n== 改了不生效 ==');
    for (const d of dead) console.log(`  ${d.type}.${d.key}（${d.label} / ${d.control}） ${d.detail}`);
  }
  if (missing.length) {
    console.log('\n== 面板里没有这一行 ==');
    for (const d of missing) console.log(`  ${d.type}.${d.key}（${d.label} / ${d.control}）`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
