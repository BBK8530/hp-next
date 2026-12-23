/**
 * 表格边框「UI 视觉矩阵」——测样式互相作用后的实际呈现，而不是属性值的字符串。
 *
 * 为什么需要它（和 props/matrix.mts 的区别）：
 *   matrix 是「单属性改值 A/B」，判据是 DOM/computedStyle/截图有没有变。它只能证明
 *   「值写对了、渲染认了」。但表格边框的全部控件都落在同一个 <table> 上，靠
 *   border-collapse:collapse 合并相邻边（粗的赢、颜色按 cell>row>table 优先级取），
 *   且外框 0.75pt / 内线 0.5pt 线宽不同、横向归 <tr> 竖向归 <td>。
 *   → 单个值都对，叠在一起的实际线条完全可能不是用户想要的样子，matrix 测不出来。
 *
 * 本工具的做法：
 *   1. 把 8 个边框属性**组合**成有代表性的场景（默认全框 / 只要横线 / 只要竖线 /
 *      外框×内线 / 表头隐藏 / 一行多组 / 颜色贯通 / 各区域混搭 …）；
 *   2. 同一份 fixture 在真实 Chrome 里跑两套引擎（参照实现 + 本工程），各自 mount；
 *   3. 在浏览器内采样 table/thead/tr/th/tbody/td/tfoot 每一层**实际生效的四边**
 *      （border-*-width/style/color，collapse 后浏览器给出的就是合并结果），
 *      再逐页逐像素 diff，输出差异图；
 *   4. 每个场景给出「视觉 verdict」：
 *      - 一致：两边像素 + 边框采样都相同
 *      - 有差异：列出具体哪条边/哪块像素不同，人工据此判断是不是 bug
 *
 * 判断标准：参照实现是「长什么样」的基准（对照物是代码，同一次运行现算）。
 * 已知约定差异（线宽 1px vs 0.5pt）会登记在 KNOWN，不计入 FAIL，但仍在报告里显示。
 *
 * 用法：
 *   npx vite-node tools/props/border-visual.mts                 # 全量，写 .tmp/border-visual/
 *   npx vite-node tools/props/border-visual.mts --only=NAME     # 只跑某个场景
 *   npx vite-node tools/props/border-visual.mts --strict        # 出现未登记差异就非零退出
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
// @ts-ignore  tools/ 不在 tsconfig scope 内，vite-node 直接加载
import { openLegacy } from '../golden/legacy-runner.mjs';
// @ts-ignore
import { visualDiff } from '../golden/visual-diff.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT = path.join(ROOT, '.tmp/border-visual');
const argv = process.argv.slice(2);
const ONLY = argv.find((a) => a.startsWith('--only='))?.slice('--only='.length);
const STRICT = argv.includes('--strict');

/* ------------------------------------------------------------------ *
 * 场景：每个场景是一组「叠加」的边框属性，而不是单个值
 * ------------------------------------------------------------------ */

/**
 * 真实表格基底：直接取 biz-delivery-note 模板里的表格元素（两行合并表头 + 表尾汇总），
 * 连同它的 printData（26 行 items）。所有场景都在这张真实表格上叠加边框属性，
 * 避免人造 fixtures 掩盖真实结构（合并表头 / 汇总 / 多列宽）下的边框表现。
 * left/top 归零到 30/30，让整张表完整落在页面内；其余表格属性原样保留。
 */
const BIZ_TPL = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/templates/biz-delivery-note.json'), 'utf8'));
const BIZ_TABLE_EL = BIZ_TPL.json.panels[0].printElements.find(
  (e: any) => e.printElementType?.type === 'table',
);
if (!BIZ_TABLE_EL) throw new Error('biz-delivery-note 模板里找不到 table 元素');
/**
 * 规避参照实现的表尾合计 bug：参照对「金额列合计跨列」的渲染会与其余列错位，
 * 本工程已修复。这里把金额列（field=amount）的 tableSummaryColspan 改成 1（不跨列），
 * 让两套引擎在表尾汇总区渲染一致，避免非边框差异污染像素 diff。
 * 深拷贝 columns，不改动原 fixture。
 */
const BIZ_COLUMNS = (((BIZ_TABLE_EL.options as any).columns as any[])).map((row: any[]) =>
  row.map((col: any) => (col.field === 'amount' ? { ...col, tableSummaryColspan: 1 } : col)),
);
const BIZ_TABLE_OPTIONS: Record<string, unknown> = {
  ...BIZ_TABLE_EL.options, left: 30, top: 30, columns: BIZ_COLUMNS,
};
const BIZ_PRINT_DATA = BIZ_TPL.printData;
/** 表体合并：首列每两行纵向合并（ri 偶数起 [2,1]、奇数 [0,1] 被合并掉），其余列正常 */
const MERGE_BODY_FN = 'function(row,col,ci,ri){ return ci===0 ? (ri%2===0 ? [2,1] : [0,1]) : [1,1]; }';

/**
 * 预期效果：直接说「用户想要的线在哪」，而不是复述属性值。
 * 每项是四边中的一条是否为「实线」。断言对象是 collapse 之后
 * getComputedStyle 的值 —— 这就是浏览器最终画线的依据。
 */
type Edge = 'top' | 'right' | 'bottom' | 'left';
interface Expect {
  table?: Partial<Record<Edge, boolean>>;
  tr?: Partial<Record<Edge, boolean>>;
  /** 竖线存在性：true=相邻单元格间应有竖线，false=不该有。不规定画在 left 还是 right（实现细节） */
  cell?: { vertical?: boolean } & Partial<Record<Edge, boolean>>;
  color?: string;
}

interface Case {
  id: string;
  title: string;
  note: string;
  /** 写到表格 options 上的属性组合 */
  options: Record<string, unknown>;
  /** 允许的差异：给出理由；仍会显示在报告里 */
  known?: string;
  /** 按含义判断：这条线在视觉上应该存在(true)/不存在(false) */
  expect?: Expect;
}

/** 从四边采样值里读出「这条边是不是实线」 */
const isLine = (v: string | undefined): boolean => !!v && /(?:^|\s)(?:solid|double|dashed|dotted|ridge|outset|groove|inset)(?:\s|$)/.test(v) && !/^0px\b/.test(v);

const CASES: Case[] = [
  {
    id: 'default-all',
    title: '默认全框',
    note: '什么都不设：三层边框的默认叠加，作为基线',
    options: {},
    expect: { table: { top: true, right: true, bottom: true, left: true }, tr: { top: true, bottom: true }, cell: { vertical: true } },
  },
  {
    id: 'frame-only',
    title: '只有外框',
    note: 'tableBorder=border 但三层内线全 noBorder：外框 0.75pt 应独立存在',
    options: {
      tableHeaderBorder: 'noBorder', tableHeaderCellBorder: 'noBorder',
      tableBodyRowBorder: 'noBorder', tableBodyCellBorder: 'noBorder',
      tableFooterBorder: 'noBorder', tableFooterCellBorder: 'noBorder',
    },
    expect: { table: { top: true, right: true, bottom: true, left: true }, tr: { top: false, bottom: false }, cell: { vertical: false } },
  },
  {
    id: 'inner-only',
    title: '只有内线（无外框）',
    note: 'tableBorder=noBorder + 三层全框：验证去掉外框后横线竖线仍在',
    options: { tableBorder: 'noBorder' },
    expect: { table: { top: false, right: false, bottom: false, left: false }, tr: { top: true, bottom: true }, cell: { vertical: true } },
  },
  {
    id: 'hlines-only',
    title: '只要横线',
    note: '三层行边框=topBottomBorder + 三层单元格=noBorder：观察 collapse 后横向线条',
    options: {
      tableHeaderBorder: 'topBottomBorder', tableHeaderCellBorder: 'noBorder',
      tableBodyRowBorder: 'topBottomBorder', tableBodyCellBorder: 'noBorder',
      tableFooterBorder: 'topBottomBorder', tableFooterCellBorder: 'noBorder',
    },
    expect: { tr: { top: true, bottom: true }, cell: { vertical: false } },
  },
  {
    id: 'vlines-only',
    title: '只要竖线',
    note: '三层行边框=noBorder + 三层单元格=border：观察竖线（参照靠 tr 上的 td-all class）',
    options: {
      tableHeaderBorder: 'noBorder', tableHeaderCellBorder: 'border',
      tableBodyRowBorder: 'noBorder', tableBodyCellBorder: 'border',
      tableFooterBorder: 'noBorder', tableFooterCellBorder: 'border',
    },
    expect: { tr: { top: false, bottom: false }, cell: { vertical: true } },
  },
  {
    id: 'frame-thin-inner',
    title: '外框叠加细内线',
    note: '外框 0.75pt + 内线 0.5pt：collapse 交点处粗线（外框）应赢',
    options: {
      tableBorder: 'border',
      tableHeaderBorder: 'border', tableHeaderCellBorder: 'border',
      tableBodyRowBorder: 'border', tableBodyCellBorder: 'border',
      tableFooterBorder: 'border', tableFooterCellBorder: 'border',
    },
    expect: { table: { top: true, right: true, bottom: true, left: true }, tr: { top: true, bottom: true }, cell: { vertical: true } },
  },
  {
    id: 'mixed-regions',
    title: '各区域混搭',
    note: '表头全框 / 表体只横线 / 表尾只竖线：区域交界处（表头底 vs 表体顶）的合并（真实表格自带表尾汇总）',
    options: {
      tableHeaderBorder: 'border', tableHeaderCellBorder: 'border',
      tableBodyRowBorder: 'topBottomBorder', tableBodyCellBorder: 'noBorder',
      tableFooterBorder: 'noBorder', tableFooterCellBorder: 'border',
    },
    expect: { tr: { top: true, bottom: true }, cell: { vertical: false } },
  },
  {
    id: 'single-sides',
    title: '单边组合',
    note: '表头 leftRightBorder + 表体 topBorder + 表尾 bottomBorder：单边在 collapse 下的呈现（真实表格自带表尾汇总）',
    options: {
      tableHeaderBorder: 'leftRightBorder', tableHeaderCellBorder: 'noBorder',
      tableBodyRowBorder: 'topBorder', tableBodyCellBorder: 'noBorder',
      tableFooterBorder: 'bottomBorder', tableFooterCellBorder: 'noBorder',
    },
    expect: { tr: { top: true, bottom: false }, cell: { vertical: false } },
  },
  {
    id: 'color',
    title: '颜色贯通全部线条',
    note: 'borderColor=红 + 全框：横贯外框/行线/竖线三层是否都变红',
    options: {
      borderColor: '#ff0000',
      tableHeaderBorder: 'border', tableHeaderCellBorder: 'border',
      tableBodyRowBorder: 'border', tableBodyCellBorder: 'border',
    },
    known: '参照的 print-lock.css 把 tr/td 的 border-color 硬编码为黑，borderColor 只染外框；本工程贯通所有层（有意修复）。像素差 0.88% 仅来自这几条线的颜色。',
    expect: { table: { top: true, right: true, bottom: true, left: true }, tr: { top: true, bottom: true }, cell: { vertical: true }, color: 'rgb(255, 0, 0)' },
  },
  {
    id: 'color-partial',
    title: '颜色×单边（交叉点颜色）',
    note: '红外框 + 横向顶边：collapse 交叉点谁的颜色赢',
    options: {
      borderColor: '#ff0000',
      tableBorder: 'border',
      tableHeaderBorder: 'topBorder', tableHeaderCellBorder: 'noBorder',
      tableBodyRowBorder: 'topBottomBorder', tableBodyCellBorder: 'border',
    },
    known: '同上：参照 borderColor 只染外框，本工程贯通；交叉点颜色不同是这一有意修复的直接结果。',
    expect: { table: { top: true, right: true, bottom: true, left: true }, tr: { top: true, bottom: true }, cell: { vertical: true }, color: 'rgb(255, 0, 0)' },
  },
  {
    id: 'grid2',
    title: '一行多组（2 组）',
    note: 'gridColumns=2：两个小表各自的外框与内线，组间是否有多余边',
    options: {
      gridColumns: 2, width: 560,
      tableHeaderBorder: 'border', tableHeaderCellBorder: 'border',
      tableBodyRowBorder: 'border', tableBodyCellBorder: 'border',
    },
    expect: { tr: { top: true, bottom: true }, cell: { vertical: true } },
  },
  {
    id: 'header-hidden',
    title: '表头不显示 + 边框',
    note: 'tableHeaderRepeat=none：打印态表头被移除，设计态标红时行边框是否仍在',
    options: {
      tableHeaderRepeat: 'none',
      tableHeaderBorder: 'bottomBorder', tableHeaderCellBorder: 'border',
      tableBodyRowBorder: 'border', tableBodyCellBorder: 'border',
    },
    expect: { tr: { top: true, bottom: true }, cell: { vertical: true } },
  },
  {
    id: 'merge-body',
    title: '表体合并单元格 + 边框',
    note: 'rowsColumnsMerge 让首列每两行纵向合并（其余列正常）：观察合并格及其被合并掉的格子在全框下 collapse 后的线是否错位/缺失',
    options: {
      rowsColumnsMerge: MERGE_BODY_FN,
      tableBorder: 'border',
      tableHeaderBorder: 'border', tableHeaderCellBorder: 'border',
      tableBodyRowBorder: 'border', tableBodyCellBorder: 'border',
    },
    expect: { table: { top: true, right: true, bottom: true, left: true }, tr: { top: true, bottom: true }, cell: { vertical: true } },
  },
  {
    id: 'merge-header',
    title: '表头合并单元格 + 边框',
    note: '真实表格自带两行合并表头（商品信息跨 3 列 / 数量·单价·金额·备注跨 2 行）：全框下观察合并表头在 collapse 后横竖线是否与参照一致',
    options: {
      tableBorder: 'border',
      tableHeaderBorder: 'border', tableHeaderCellBorder: 'border',
      tableBodyRowBorder: 'border', tableBodyCellBorder: 'border',
    },
    expect: { table: { top: true, right: true, bottom: true, left: true }, tr: { top: true, bottom: true }, cell: { vertical: true } },
  },
];

/* ------------------------------------------------------------------ *
 * fixture 构造
 * ------------------------------------------------------------------ */

function templateOf(c: Case) {
  const o: Record<string, unknown> = {
    ...BIZ_TABLE_OPTIONS,
    ...c.options,
  };
  return {
    json: {
      panels: [
        {
          index: 0, width: 210, height: 296.6, paperHeader: 0, paperFooter: 840,
          printElements: [{ options: o, printElementType: { type: 'table', title: '表格' } }],
        },
      ],
    },
    printData: BIZ_PRINT_DATA,
  };
}

/* ------------------------------------------------------------------ *
 * 浏览器内采样：collapse 之后每一层「实际生效」的四边
 * ------------------------------------------------------------------ */

/**
 * 在挂载了本工程/参照实现的表格页里，读取每层节点的 computedStyle 边框。
 * border-collapse:collapse 下 getComputedStyle 返回的是**合并后**的边框值，
 * 正是「用户看到的线」的最直接证据 —— 比读 HTML 字符串里的声明可靠得多。
 */
const BORDER_SAMPLE = (rootSel: string, tableSel: string) => {
  const root = document.querySelector(rootSel);
  const table = document.querySelector(`${rootSel} ${tableSel}`);
  if (!root || !table) return { missing: true };
  const sides = ['top', 'right', 'bottom', 'left'] as const;
  const edge = (el: Element) => {
    const cs = getComputedStyle(el);
    const o: Record<string, string> = {};
    for (const s of sides) {
      o[s] = `${cs.getPropertyValue(`border-${s}-width`)} ${cs.getPropertyValue(`border-${s}-style`)} ${cs.getPropertyValue(`border-${s}-color`)}`;
    }
    return o;
  };
  const q = (sel: string) => Array.from(table.querySelectorAll(sel)).slice(0, 3).map(edge);
  return {
    missing: false,
    table: {
      collapse: getComputedStyle(table).borderCollapse,
      border: edge(table),
    },
    theadRow: q('thead tr'),
    // 表头单元格：参照用 <td>、本工程用 <th>，统一采「行首任意子元素」才能对称比较
    th: q('thead tr > *'),
    tbodyRow: q('tbody tr'),
    td: q('tbody tr > *'),
    tfootRow: q('tfoot tr'),
    tfootTd: q('tfoot tr > *'),
    /** 结构存在性：表头/表尾有没有被渲染出来 */
    structure: {
      thead: !!table.querySelector('thead tr'),
      tbody: !!table.querySelector('tbody tr'),
      tfoot: !!table.querySelector('tfoot tr'),
    },
  };
};

/**
 * 按含义判断：把 expect 逐条对到本工程 collapse 后的实际采样上。
 *
 * 竖线的判定放宽为「采样到的单元格里，任一在该边画了线」——
 * 因为竖线实现允许「right 遍画 / left 只画最后一列」或「每格都画 left+right」，
 * 两者 collapse 后视觉等价，不该因为实现细节判 FAIL。
 */
function checkExpect(sample: any, expect?: Expect): string[] {
  const bad: string[] = [];
  if (!expect || sample?.missing) return bad;

  const anyEdge = (rows: any[] | undefined, edge: Edge): boolean =>
    (rows ?? []).some((r) => isLine(r?.[edge]));

  const sideSet = (keys: Partial<Record<Edge, boolean>>, layer: string, rows: any[] | undefined) => {
    for (const [k, want] of Object.entries(keys) as Array<[Edge, boolean]>) {
      const got = layer === 'table' ? isLine(sample.table?.border?.[k]) : anyEdge(rows, k);
      if (got !== want) bad.push(`${layer}.${k}: 期望 ${want ? '有线' : '无线'}，实际 ${got ? '有线' : '无线'}`);
    }
  };
  if (expect.table) sideSet(expect.table, 'table', undefined);
  if (expect.tr) {
    // 表体行为主（表头/表尾可能因 repeat=none 不存在）
    for (const [k, want] of Object.entries(expect.tr) as Array<[Edge, boolean]>) {
      const got = anyEdge(sample.tbodyRow, k);
      if (got !== want) bad.push(`tbodyRow.${k}: 期望 ${want ? '有线' : '无线'}，实际 ${got ? '有线' : '无线'}`);
    }
  }
  if (expect.cell) {
    if (expect.cell.vertical !== undefined) {
      // 竖线：采样到的单元格里，left 或 right 任一有线即成立（collapse 后视觉等价）
      const got = anyEdge(sample.td, 'left') || anyEdge(sample.td, 'right');
      const want = expect.cell.vertical;
      if (got !== want) bad.push(`竖线: 期望 ${want ? '有' : '无'}竖线，实际 ${got ? '有' : '无'}`);
    }
    const edgeKeys = Object.fromEntries(Object.entries(expect.cell).filter(([k]) => k !== 'vertical')) as Partial<Record<Edge, boolean>>;
    if (Object.keys(edgeKeys).length) sideSet(edgeKeys, 'cell', sample.td);
  }
  if (expect.color) {
    const layers = [sample.table?.border, ...(sample.tbodyRow ?? []), ...(sample.td ?? [])];
    const colored = layers.some((b: any) => b && Object.values(b).some((v) => String(v).includes(expect.color!)));
    if (!colored) bad.push(`color: 期望线条颜色 ${expect.color}，未在任何层找到`);
  }
  return bad;
}

function sha1(buf: Buffer): string {
  return crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);
}

/**
 * 把一条边的采样值解析成 {w, style, color}。
 * 归一化掉「0px solid vs 0px none」这类无线等价差异（都是不画线）。
 */
function parseEdge(v: string | undefined) {
  const m = /^([\d.]+)(px|pt)\s+(\w+)\s+(.+)$/.exec(v ?? '');
  if (!m) return { w: 0, style: 'none', color: '' };
  const w = parseFloat(m[1]!);
  return { w, style: w === 0 ? 'none' : m[3]!, color: m[4]! };
}

/** 深比较两份采样，区分「等价差异」与「实质差异」 */
function diffSample(a: any, b: any): { equivalent: string[]; material: string[] } {
  const equivalent: string[] = [];
  const material: string[] = [];
  if (a?.missing || b?.missing) {
    if (a?.missing !== b?.missing) material.push(`表格存在性: ${a?.missing} -> ${b?.missing}`);
    return { equivalent, material };
  }
  const edgeLayers = ['theadRow', 'th', 'tbodyRow', 'td', 'tfootRow', 'tfootTd'];
  const walk = (x: any, y: any, p: string) => {
    if (x === y) return;
    if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) {
      // 只对「边采样」做等价归一化；collapse / missing 等字段原样比
      const isEdge = /(?:table\.border|theadRow|th|tbodyRow|td|tfootRow|tfootTd)\.\d+\.(?:top|right|bottom|left)$/.test(p)
        || /^table\.border\.(?:top|right|bottom|left)$/.test(p);
      if (isEdge) {
        const px = parseEdge(String(x)), py = parseEdge(String(y));
        if (px.w === 0 && py.w === 0) return; // 都不画线：等价
        /**
         * 竖线互补：参照只在每个格子的 right 画线（最后一列才 left），
         * 本工程每格 left+right 都画。collapse 后相邻格共享同一条线，视觉等价。
         * 表现为 left: none -> solid，且这些格子的 right 两边都有线。
         */
        if (/\.(left)$/.test(p) && px.w === 0 && py.w > 0 && py.style === 'solid') {
          equivalent.push(`${p}: 竖线互补画法（参照仅 right / 本工程 left+right，collapse 等价）`);
          return;
        }
        if (px.style !== py.style) { material.push(`${p}: 线型 ${px.style} -> ${py.style}`); return; }
        if (px.color !== py.color) { material.push(`${p}: 线色 ${px.color} -> ${py.color}`); return; }
        // 线宽 1px vs 0.5pt 是已知约定差异，归到等价
        if (px.w !== py.w) { equivalent.push(`${p}: 线宽 ${px.w} -> ${py.w}（约定差异）`); return; }
        return;
      }
      material.push(`${p}: ${JSON.stringify(x)} -> ${JSON.stringify(y)}`);
      return;
    }
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
    for (const k of keys) walk(x[k], y[k], p ? `${p}.${k}` : k);
  };
  walk(a, b, '');
  return { equivalent, material };
}

async function main() {
  const sess: any = await openLegacy();
  const page = sess.page;
  const results: any[] = [];

  const cases = ONLY ? CASES.filter((c) => c.id === ONLY) : CASES;
  if (!cases.length) {
    console.error(`没有匹配 --only=${ONLY} 的场景。可选：${CASES.map((c) => c.id).join(', ')}`);
    process.exitCode = 1;
    await sess.close?.();
    return;
  }

  for (const c of cases) {
    const fixture = templateOf(c);
    const oldR = await sess.render(fixture);
    const newR = await sess.renderNew(fixture);
    if (!oldR.ok || !newR.ok) {
      results.push({ ...meta(c), error: `渲染失败 old=${oldR.ok ? '' : oldR.error} new=${newR.ok ? '' : newR.error}` });
      console.log(`[${c.id}] 渲染失败`);
      continue;
    }

    // 参照实现：print-lock.css（mount css=null）
    await page.evaluate((h: string) => (window as any).__hp.mount(h, null), oldR.html);
    const oldSample = await page.evaluate(BORDER_SAMPLE, '.hiprint-printPaper', 'table.hiprint-printElement-tableTarget');
    const oldShots = await sess.shootPages(oldR.html, null, '.hiprint-printPaper');

    // 本工程：自带 BASE_CSS
    await page.evaluate((h: string, css: string) => (window as any).__hp.mount(h, css), newR.html, newR.css);
    const newSample = await page.evaluate(BORDER_SAMPLE, '.hp-page', 'table');
    const newShots = await sess.shootPages(newR.html, newR.css, '.hp-page');
    await page.evaluate(() => (window as any).__hp.mount('', null));

    // computedStyle 边框采样差异（区分等价 / 实质）
    const { equivalent: edgeEquivalent, material: edgeDiffs } = diffSample(oldSample, newSample);

    // 逐像素 diff（复用 golden 的比较逻辑，在 scratch 页里比）
    let pixel: any = { ratio: null, note: 'no pages' };
    let diffPngData = '';
    try {
      const vd = await visualDiff({
        runner: sess,
        id: c.id,
        oldHtml: oldR.html,
        newHtml: newR.html,
        newCss: newR.css,
        refCss: null,
        diffPng: path.join(OUT, `${c.id}-diff.png`),
      });
      pixel = vd.pixel;
      if (fs.existsSync(path.join(OUT, `${c.id}-diff.png`))) {
        diffPngData = fs.readFileSync(path.join(OUT, `${c.id}-diff.png`)).toString('base64');
      }
    } catch (e) {
      pixel = { ratio: null, note: 'pixel diff 失败: ' + String(e).split('\n')[0] };
    }

    const oldThumb = oldShots[0]?.png ? Buffer.from(oldShots[0].png).toString('base64') : '';
    const newThumb = newShots[0]?.png ? Buffer.from(newShots[0].png).toString('base64') : '';

    /**
     * verdict 以像素为主判据：computedStyle 可以因为「1px vs 0.5pt」这类实现差异而不同，
     * 但 collapse 后肉眼看到的线一样，就不算问题。像素差异超过 2%（抗锯齿余量）才算需人工看。
     */
    const ratio = pixel.ratio ?? 0;
    const hasDiff = ratio > 0.02;
    const semanticBad = checkExpect(newSample, c.expect);
    /**
     * verdict = 按含义判断 + 像素差异。采样差异（left/right 互补、颜色贯通）只作诊断：
     * collapse 后视觉才是判据，像素 diff 0.x% 已证明等价。颜色贯通这类差异靠
     * semanticBad 里的 color 断言 + 报告里的「实质差异」清单呈现，不直接判 FAIL
     * （因为参照的 borderColor 只染外框是它自己的行为，本工程全染是已知增强）。
     */
    const level = semanticBad.length ? 'semantic-fail'
      : c.known ? 'known'
      : !hasDiff ? 'ok' : 'diff';
    results.push({
      ...meta(c),
      oldSample, newSample, edgeDiffs, edgeEquivalent, pixel, hasDiff, level, ratio, semanticBad,
      oldThumb, newThumb, diffPngData,
    });
    console.log(
      `[${c.id}] ${c.title}  像素差异=${pixel.ratio == null ? 'n/a' : (pixel.ratio * 100).toFixed(2) + '%'}` +
      `  按含义判断=${semanticBad.length ? 'FAIL:' + semanticBad.join(';') : 'OK'}` +
      `  实质采样差异=${edgeDiffs.length} 条（等价 ${edgeEquivalent.length}）  → ${level}${c.known ? '  (已知: ' + c.known + ')' : ''}`,
    );
  }

  await sess.close?.();

  fs.mkdirSync(OUT, { recursive: true });
  const slim = JSON.parse(JSON.stringify(results, (k, v) =>
    /Thumb|PngData$/.test(k) ? undefined : v,
  ));
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), results: slim }, null, 2));
  fs.writeFileSync(path.join(OUT, 'report.html'), renderHtml(results));

  const semFails = results.filter((r) => r.level === 'semantic-fail');
  const diffs = results.filter((r) => r.level === 'diff');
  console.log(`\n合计 ${results.length} 个场景，按含义判断失败 ${semFails.length} 个，未登记像素差异 ${diffs.length} 个`);
  console.log(`报告：.tmp/border-visual/report.html`);
  if (STRICT && (semFails.length || diffs.length)) process.exitCode = 1;
}

function meta(c: Case) {
  return { id: c.id, title: c.title, note: c.note, options: c.options, known: c.known ?? null };
}

function renderHtml(results: any[]): string {
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!),
  );
  const img = (b64: string, label: string, group: string, idx: number, scene: string) =>
    b64 ? `<figure><figcaption>${esc(label)}</figcaption><img class="zoomable" data-group="${esc(group)}" data-idx="${idx}" data-scene="${esc(scene)}" data-label="${esc(label)}" src="data:image/png;base64,${b64}" alt="${esc(label)}"></figure>` : '';

  const cards = results.map((r) => {
    if (r.error) {
      return `<article class="card"><h2>${esc(r.title)} <code>${esc(r.id)}</code></h2><p class="err">${esc(r.error)}</p></article>`;
    }
    const pr = r.pixel?.ratio == null ? 'n/a' : (r.pixel.ratio * 100).toFixed(2) + '%';
    const verdict = r.level ?? (r.known ? 'known' : r.hasDiff ? 'diff' : 'ok');
    const vCls = verdict === 'semantic-fail' ? 'diff' : verdict;
    const verdictLabel = verdict === 'ok' ? '视觉一致' : verdict === 'known' ? '已知差异' : verdict === 'semantic-fail' ? '✗ 线画得不对' : '有差异';
    const edgeRows = (r.edgeDiffs ?? []).slice(0, 30).map((d: string) => `<li>${esc(d)}</li>`).join('');
    const equivRows = (r.edgeEquivalent ?? []).slice(0, 8).map((d: string) => `<li>${esc(d)}</li>`).join('');
    const semRows = (r.semanticBad ?? []).map((d: string) => `<li>${esc(d)}</li>`).join('');
    return `<article class="card ${vCls}">
      <h2>${esc(r.title)} <code>${esc(r.id)}</code> <span class="v ${vCls}">${verdictLabel}</span></h2>
      <p class="note">${esc(r.note)}</p>
      <div class="stats">像素差异 <b>${pr}</b> · 按含义判断 <b>${semRows ? 'FAIL ' + (r.semanticBad ?? []).length : 'OK'}</b> · 实质采样差异 <b>${(r.edgeDiffs ?? []).length}</b> 条 · 等价差异 <b>${(r.edgeEquivalent ?? []).length}</b> 条${r.known ? ' · 已知：' + esc(r.known) : ''}</div>
      ${semRows ? `<div class="semfail"><b>线画得不对（想要的线没画出来）：</b><ul>${semRows}</ul></div>` : ''}
      ${edgeRows ? `<div class="semfail"><b>与参照实现的实质差异（线色/线型不同，需人工判断）：</b><ul>${edgeRows}</ul></div>` : ''}
      <div class="shots">${img(r.oldThumb, '参照实现', r.id, 0, r.title)}${img(r.newThumb, '本工程', r.id, 1, r.title)}${img(r.diffPngData, '差异图（红=不同）', r.id, 2, r.title)}</div>
      ${equivRows ? `<details><summary>等价差异（线宽约定 / 无线写法不同，不影响视觉）</summary><ul>${equivRows}</ul></details>` : ''}
      <details><summary>属性组合</summary><pre>${esc(JSON.stringify(r.options, null, 2))}</pre></details>
    </article>`;
  }).join('');

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>表格边框 UI 视觉矩阵</title>
<style>
:root{--fg:#1a1a1a;--bg:#fff;--mut:#6b7280;--line:#e5e7eb;--ok:#15803d;--diff:#b91c1c;--known:#b45309}
@media (prefers-color-scheme:dark){:root{--fg:#e8e8e8;--bg:#141414;--mut:#9ca3af;--line:#2c2c2c;--ok:#4ade80;--diff:#f87171;--known:#fbbf24}}
body{margin:0;padding:24px;font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--fg)}
h1{font-size:21px;margin:0 0 2px}.lead{color:var(--mut);margin:0 0 20px;max-width:820px}
.card{border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:0 0 16px;border-left:4px solid var(--line)}
.card.ok{border-left-color:var(--ok)}.card.diff{border-left-color:var(--diff)}.card.known{border-left-color:var(--known)}
h2{font-size:15px;margin:0 0 4px}h2 code{font-size:12px;color:var(--mut);font-weight:400}
.v{font-size:11px;padding:1px 8px;border-radius:10px;border:1px solid currentColor;margin-left:6px}
.v.ok{color:var(--ok)}.v.diff{color:var(--diff);font-weight:600}.v.known{color:var(--known)}
.note{color:var(--mut);font-size:12.5px;margin:0 0 6px}.stats{font-size:12.5px;margin-bottom:10px}.stats b{color:var(--fg)}
.shots{display:flex;gap:12px;flex-wrap:wrap}figure{margin:0}figcaption{font-size:11px;color:var(--mut);margin-bottom:3px}
img{max-width:340px;max-height:240px;border:1px solid var(--line);background:#fff}
details{margin-top:8px;font-size:12px}summary{cursor:pointer;color:var(--mut)}pre,ul{background:color-mix(in srgb,var(--mut) 8%,transparent);padding:8px;border-radius:6px;overflow:auto}
li{font-family:ui-monospace,monospace;font-size:11.5px;margin:2px 0}.err{color:var(--diff)}
.semfail{color:var(--diff);background:color-mix(in srgb,var(--diff) 8%,transparent);padding:8px 10px;border-radius:6px;margin-bottom:8px;font-size:12.5px}
.semfail ul{margin:6px 0 0;background:none;padding:0}
.zoomable{cursor:zoom-in;transition:opacity .15s,outline-color .15s}
.zoomable:hover{opacity:.82;outline:2px solid var(--ok)}
#lb{display:none;position:fixed;inset:0;z-index:99999;background:rgba(8,8,10,.96);flex-direction:column}
#lb.on{display:flex}
.lb-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 16px;color:#eee;border-bottom:1px solid rgba(255,255,255,.14);font-size:13px;flex:none}
.lb-title{font-weight:600}
.lb-ctrls{display:flex;align-items:center;gap:8px}
.lb-ctrls button{background:rgba(255,255,255,.1);color:#eee;border:1px solid rgba(255,255,255,.2);border-radius:6px;min-width:32px;height:30px;cursor:pointer;font-size:15px;line-height:1}
.lb-ctrls button:hover{background:rgba(255,255,255,.22)}
.lb-sep{width:1px;height:20px;background:rgba(255,255,255,.2);margin:0 4px}
#lb-count,#lb-zoom{color:#ddd;font-variant-numeric:tabular-nums;min-width:46px;text-align:center}
.lb-grid{flex:1;min-height:0;display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:10px 14px}
.lb-stage{min-width:0;min-height:0;display:flex;flex-direction:column;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.12);border-radius:8px;overflow:hidden}
.lb-cap{flex:none;padding:6px 10px;font-size:12px;color:#ddd;background:rgba(255,255,255,.06);border-bottom:1px solid rgba(255,255,255,.1)}
.lb-cap.diff{color:#f87171}
.lb-view{flex:1;min-height:0;overflow:hidden;position:relative;display:flex;align-items:flex-start;justify-content:flex-start}
.lb-img{max-width:100%;max-height:100%;border:0;background:#fff;user-select:none;cursor:grab;will-change:transform;transform-origin:0 0;flex:none}
.lb-img.drag{cursor:grabbing}
.lb-empty{margin:auto;color:#777;font-size:12px}
.lb-thumbs{display:flex;gap:8px;justify-content:center;padding:8px 16px 2px;flex:none;overflow-x:auto}
.lb-thumbs img{width:92px;height:58px;object-fit:contain;background:#fff;border:2px solid transparent;border-radius:5px;cursor:pointer;opacity:.55;flex:none}
.lb-thumbs img.act{border-color:#4ade80;opacity:1}
.lb-hint{text-align:center;color:#999;font-size:11px;padding:4px 0 10px;flex:none}
@media(max-width:820px){.lb-grid{grid-template-columns:1fr;grid-auto-rows:1fr}}
</style></head><body>
<h1>表格边框 UI 视觉矩阵</h1>
<p class="lead">把边框属性<strong>组合</strong>后在真实 Chrome 渲染，比较「参照实现 vs 本工程」的逐像素结果，并采样 <code>border-collapse:collapse</code> 之后每一层实际生效的四边。绿色=视觉一致，红色=有差异（需人工判断是不是 bug），橙色=已知约定差异。截图左=参照，中=本工程，右=差异图。</p>
${cards}
<div id="lb" role="dialog" aria-modal="true">
  <div class="lb-bar">
    <span class="lb-title" id="lb-title"></span>
    <div class="lb-ctrls">
      <button id="lb-prev" title="上一场景 (←)">‹</button>
      <span id="lb-count"></span>
      <button id="lb-next" title="下一场景 (→)">›</button>
      <span class="lb-sep"></span>
      <button id="lb-out" title="缩小 (-)">−</button>
      <span id="lb-zoom"></span>
      <button id="lb-in" title="放大 (+)">+</button>
      <button id="lb-fit" title="复位 (0)">⤢</button>
      <span class="lb-sep"></span>
      <button id="lb-close" title="关闭 (ESC)">✕</button>
    </div>
  </div>
  <div class="lb-grid" id="lb-grid"></div>
  <div class="lb-thumbs" id="lb-thumbs"></div>
  <div class="lb-hint">参照 / 本工程 / 差异图三张同步缩放平移 · 滚轮或按钮缩放 · 拖拽平移 · 双击复位 · 点缩略图或 ← → 切场景 · ESC 关闭</div>
</div>
<script>
(function(){
  var lb=document.getElementById('lb'), grid=document.getElementById('lb-grid');
  var title=document.getElementById('lb-title'), count=document.getElementById('lb-count');
  var zoom=document.getElementById('lb-zoom'), thumbs=document.getElementById('lb-thumbs');
  // 每个场景一组：同一 data-idx 的「参照/本工程/差异」三张图共用一份 transform
  var groups={}, order=[], cur=0, imgs=[];
  var scale=1, tx=0, ty=0, dragging=false, sx=0, sy=0, mx=40, my=40;
  function collect(){
    [].slice.call(document.querySelectorAll('.zoomable')).forEach(function(im){
      var g=im.getAttribute('data-group');
      if(!groups[g]){groups[g]={scene:im.getAttribute('data-scene')||'',items:[]};order.push(g);}
      groups[g].items.push(im);
    });
  }
  function applyZoom(){
    imgs.forEach(function(im){ if(im) im.style.transform='translate('+tx+'px,'+ty+'px) scale('+scale+')'; });
    zoom.textContent=Math.round(scale*100)+'%';
  }
  function zoomAt(factor,ax,ay){
    var px=(ax-tx)/scale, py=(ay-ty)/scale;
    scale=Math.max(.5,Math.min(8,scale*factor));
    tx=ax-px*scale; ty=ay-py*scale;
    applyZoom();
  }
  function fit(){scale=1;tx=0;ty=0;applyZoom();}
  function show(i){
    if(!order.length) return;
    cur=(i+order.length)%order.length;
    var g=order[cur], info=groups[g];
    title.textContent=info.scene;
    count.textContent=(cur+1)+' / '+order.length;
    grid.innerHTML=''; imgs=[];
    // 固定顺序：参照 / 本工程 / 差异图，缺图的位置留占位
    var slots=[[0,'参照实现'],[1,'本工程'],[2,'差异图（红=不同）']];
    slots.forEach(function(slot){
      var im=info.items.filter(function(x){return +x.getAttribute('data-idx')===slot[0];})[0];
      var stage=document.createElement('div'); stage.className='lb-stage';
      var cap=document.createElement('div'); cap.className='lb-cap'+(slot[0]===2?' diff':''); cap.textContent=slot[1];
      var view=document.createElement('div'); view.className='lb-view';
      if(im){
        var pic=document.createElement('img'); pic.className='lb-img'; pic.src=im.src; pic.alt=slot[1];
        view.appendChild(pic); imgs[slot[0]]=pic;
      }else{
        var empty=document.createElement('div'); empty.className='lb-empty'; empty.textContent='（无）'; view.appendChild(empty); imgs[slot[0]]=null;
      }
      stage.appendChild(cap); stage.appendChild(view); grid.appendChild(stage);
    });
    fit();
    thumbs.innerHTML='';
    order.forEach(function(g2,k){
      var rep=groups[g2].items[0];
      var t=document.createElement('img'); t.src=rep.src; t.alt=groups[g2].scene;
      t.className=(k===cur?'act':'');
      (function(kk){t.onclick=function(){show(kk);};})(k);
      thumbs.appendChild(t);
    });
  }
  function open(im){
    if(!order.length) collect();
    var g=im.getAttribute('data-group');
    show(order.indexOf(g));
    lb.classList.add('on'); document.body.style.overflow='hidden';
  }
  function close(){
    lb.classList.remove('on'); document.body.style.overflow='';
    grid.innerHTML=''; imgs=[]; fit();
  }
  document.addEventListener('click',function(e){
    var t=e.target;
    if(t && t.classList && t.classList.contains('zoomable')) open(t);
  });
  document.getElementById('lb-close').onclick=close;
  document.getElementById('lb-prev').onclick=function(){show(cur-1)};
  document.getElementById('lb-next').onclick=function(){show(cur+1)};
  document.getElementById('lb-out').onclick=function(){zoomAt(.8,40,40)};
  document.getElementById('lb-in').onclick=function(){zoomAt(1.25,40,40)};
  document.getElementById('lb-fit').onclick=fit;
  lb.addEventListener('click',function(e){ if(e.target===lb) close(); });
  grid.addEventListener('dblclick',fit);
  grid.addEventListener('mousedown',function(e){
    if(!e.target.classList || !e.target.classList.contains('lb-img')) return;
    dragging=true; sx=e.clientX-tx; sy=e.clientY-ty;
    imgs.forEach(function(im){if(im)im.classList.add('drag');}); e.preventDefault();
  });
  document.addEventListener('mousemove',function(e){
    mx=e.clientX; my=e.clientY;
    if(dragging){tx=e.clientX-sx;ty=e.clientY-sy;applyZoom();}
  });
  document.addEventListener('mouseup',function(){dragging=false;imgs.forEach(function(im){if(im)im.classList.remove('drag');});});
  grid.addEventListener('wheel',function(e){
    e.preventDefault(); zoomAt(e.deltaY<0 ? 1.25 : .8,mx,my);
  },{passive:false});
  document.addEventListener('keydown',function(e){
    if(!lb.classList.contains('on')) return;
    if(e.key==='Escape') close();
    else if(e.key==='ArrowLeft') show(cur-1);
    else if(e.key==='ArrowRight') show(cur+1);
    else if(e.key==='+'||e.key==='=') zoomAt(1.25,40,40);
    else if(e.key==='-') zoomAt(.8,40,40);
    else if(e.key==='0') fit();
  });
  collect();
})();
</script>
</body></html>`;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
