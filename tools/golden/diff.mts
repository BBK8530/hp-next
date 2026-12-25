/**
 * golden:diff — 参照实现与本工程在**同一份输入**下的几何比对。
 *
 * 判据是「对照物是代码」，而不是某个时间点生成的 HTML 文件：
 *   - `--live`（默认）：参照实现在同一次运行里于浏览器现跑，本工程在 Node 现算，
 *     两者拿同一份 fixtures/templates/*.json，当场比几何。换机器、换时间都不影响结论。
 *   - `--from-snapshot`：从 fixtures/golden/<id>/full.html 读参照实现的**历史输出**。
 *     只在没有 Chrome 的离线环境用；它的含义是「本工程 vs 某台机器某一天的参照实现」，
 *     一旦那份 HTML 是用同一份代码自己生成的，一致率天然 100%，校验就失效了 ——
 *     所以它不是默认路径。
 *
 * 三层比对，都建立在「同一次运行、同一块 Chrome」上：
 *   1. 几何（left/top/width/height）—— 单位换算 / 流式加高 / 分页有没有错；
 *   2. DOM 文本结构 —— 可见文字逐段比（归一化掉标签类名，只留「哪些字、落在哪」）；
 *   3. 像素 —— 抗锯齿容差内逐像素比，抓边框、颜色、对齐、条码图案这类几何看不到的差异。
 *
 * 第 1 层能证明「元素落在声明的位置」，证明不了「框里画的东西一样」。三层都过，
 * 才算「同一份输入、两套代码、同一份输出」。
 * 像素之所以可行，是因为两边在同一个 print 媒体、同一套字体下渲染：跨机器跑，
 * 绝对像素会变，但两边一起变，差异率不变。
 *
 * 三类偏差严格分开：
 *   1. 坐标误差 —— 本工程自身的偏差，必须为 0；
 *   2. 阻塞偏差 —— 上游依赖了尚未实现的特性（renderFormatter 等），高度无法对齐，
 *                  单列出来，不计入一致率；
 *   3. 已知差异 —— 与参照实现有约定内的差异。每一项都要写清原因，
 *                  只允许命中单个字段。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { layoutTemplate, type Template } from '@hp/core';
import '@hp/elements';
// @ts-ignore  tools/ 不在 tsconfig scope 内，这个 .mjs 由 vite-node 直接加载
import { openLegacy } from './legacy-runner.mjs';
// @ts-ignore
import { visualDiff } from './visual-diff.mjs';
// @ts-ignore
import { VISUAL_KNOWN, VISUAL_DEFAULT } from './visual-known.mjs';

const ARGS = process.argv.slice(2);
/** --strict：CI / 提交前用，坐标误差 > 0、或出现未经声明的「参照实现无输出」就非零退出 */
const STRICT = ARGS.includes('--strict');
/** --from-snapshot：离线模式，从磁盘读历史快照（判断会变宽松，见文件头） */
const FROM_SNAPSHOT = ARGS.includes('--from-snapshot');
const LIVE = !FROM_SNAPSHOT;
const VERBOSE = ARGS.includes('--verbose');
const ONLY = ARGS.find((a) => a.startsWith('--only='))?.slice('--only='.length);
/** --no-visual：跳过渲染层比对（只比几何，快一倍） */
const NO_VISUAL = ARGS.includes('--no-visual');
/** --diff-png：把差异图写到 .tmp/golden-diff/<id>.png，便于人工看差异落在哪 */
const DIFF_PNG = ARGS.includes('--diff-png');

/**
 * 渲染层的上限不在代码里写死，而是逐样本登记在 `visual-known.mjs`。
 *
 * 标准是「±1pt / 2% 像素」：2% 是给抗锯齿留的余量（A4 一页约 89 万像素），
 * 文字内容则是零容忍。部分样本与参照实现存在已知差异（打印媒体下的表格字号、
 * 图片占位符、超高行处理），因此采用「逐样本上限 + 必须写原因」：新样本或超限的样本才报警。
 */

const ROOT = path.resolve(import.meta.dirname, '../..');
const TPL_DIR = path.join(ROOT, 'fixtures/templates');
const GOLD_DIR = path.join(ROOT, 'fixtures/golden');
const REPORT = process.env.DIFF_REPORT
  ? path.resolve(process.env.DIFF_REPORT)
  : LIVE
    ? path.join(ROOT, '.tmp/golden-diff.json')
    : path.join(GOLD_DIR, '_diff.json');

/** 本工程已实现、可与参照实现逐元素比对的类型（几何由声明值决定） */
const COMPARABLE = new Set(['text', 'image', 'hline', 'vline', 'rect', 'oval', 'longText']);
/**
 * 已实现但高度是算出来的，暂不参与几何比对。
 * longText 已移入 COMPARABLE：它外层不写 height，parseOld 读到 h=null，
 * diff 里 `dh = a.h === null ? 0 : ...` 会跳过高度、只比 x/y/w，可直接对照。
 */
const AUTO_HEIGHT = new Set(['table', 'html']);

/**
 * 仍然阻塞自动高度的代码型属性。
 *
 * `renderFormatter` 已实现，但它的行高来自**任意 HTML** —— Node 里没有 DOM，
 * 只能按文本折行估算（`TextHtmlMeasurer`）。纯文本流够准，遇到 flex 布局就高估
 * （template4 的 `.products{display:flex;flex-wrap:wrap}` 让 `.col-25 + .col-75`
 * 并排显示，估算却当成两行，算出 455pt，参照实现实测 288pt）。
 *
 * 这类模板在**浏览器里是准的**（`DomHtmlMeasurer` 直接量），golden 的主循环跑在 Node
 * 所以仍然阻塞 —— 属于工具限制。
 */
const BLOCKING_KEYS = ['renderFormatter'];

/**
 * 参照实现无输出的模板：本工程支持、参照实现的类型派发里没有该类型。
 * 必须在这里显式声明（带原因），否则 --strict 直接失败。
 *
 * 曾经的 two-tables 条目因 pageNumber 元素（参照实现用纸张属性做页码）而声明；
 * 页码元素已移除，two-tables fixture 改用面板自动页码，不再需要此声明。
 */
const LEGACY_UNSUPPORTED: Record<string, string> = {};

interface Box {
  type: string;
  x: number;
  y: number;
  w: number;
  h: number | null;
}

interface Capture {
  boxes: Box[];
  pages: number | null;
}

type CaptureResult = { ok: true; capture: Capture } | { ok: false; reason: string };

/** 渲染层比对结果（`visual-diff.mjs` 的返回形状） */
interface VisualResult {
  pageCount: { old: number; new: number };
  dom: {
    pages: number;
    contentSame: number;
    contentBadCount: number;
    contentBad: Array<{
      page: number;
      oldLen: number;
      newLen: number;
      onlyOld: string;
      onlyNew: string;
      onlyOldCount: number;
      onlyNewCount: number;
    }>;
    segments: number;
    movedCount: number;
    maxShift: number;
    moved: Array<{
      text: string;
      page: number;
      old: { page: number; x: number; y: number };
      new: { page: number; x: number; y: number };
      dx: number;
      dy: number;
    }>;
  };
  pixel: {
    width: number;
    height: number;
    diff: number;
    area: number;
    ratio: number;
    sizeMismatch: boolean;
    pages: Array<{ page: number; ratio: number; diff: number; bbox: { x: number; y: number; w: number; h: number } | null }>;
    worstPage: { page: number; ratio: number; bbox: { x: number; y: number; w: number; h: number } | null } | null;
  };
}

/**
 * 约定保留本工程行为的已知差异。
 *
 * 只允许解释**单个字段**的偏差 —— 如果同时有多个字段对不上，说明是真错位，
 * 不能靠白名单蒙过去。
 */
const INTENTIONAL: Array<{ id: string; type: string; field: 'x' | 'y' | 'w' | 'h'; note: string }> = [
  {
    id: 'codes-demo',
    type: 'text',
    field: 'w',
    // 实测：参照实现 JsBarcode 输出的 svg viewBox 宽 101（条码自然宽度就是 101pt），
    // 但它按 `px.toPt(101 * 1.05)` = 79.5 → 只把元素撑到 80pt，
    // 条码照样被压到 79%。barAutoWidth 在参照实现里等于没生效。
    note: 'barAutoWidth 单位换算：参照实现把 pt 当 px 再 ×0.75，只撑到 80pt（符号实际 101pt，仍被压缩）；本工程按 pt 撑到 101pt',
  },
  {
    id: 'biz-edge-dirty',
    type: 'longText',
    field: 'y',
    // longText 纳入几何判据后暴露：该样本上游表格高度按行高累积，本工程与参照
    // 对 8pt 字号的默认行高（fontSize×LINE_RATIO=8.67pt）逐行舍入略有不同，
    // 累积到这个 longText 的 top 差 0.82pt（<1pt，不可感知）。宽高一致、内容一致。
    note: '上游表格行高累积舍入差：8pt 默认行高逐行四舍五入后，longText 落点差 0.82pt（<1pt 不可感知）；x/宽/内容一致',
  },
];

function findBlocking(template: Template): string[] {
  const hit = new Set<string>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (BLOCKING_KEYS.includes(k) && typeof v === 'string' && v.trim()) hit.add(k);
      else walk(v);
    }
  };
  walk(template);
  return [...hit];
}

/** 从参照实现的 HTML 里抽第一页的元素几何（pt 内联样式即参照实现的布局结果） */
function parseOld(html: string): Box[] {
  const marker = 'class="hiprint-printPaper"';
  const start = html.indexOf(marker);
  const next = start >= 0 ? html.indexOf(marker, start + marker.length) : -1;
  const scope = start >= 0 ? html.slice(start, next > 0 ? next : undefined) : html;

  const out: Box[] = [];
  const re = /class="hiprint-printElement hiprint-printElement-([\w-]+)"([^>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(scope))) {
    const type = m[1]!;
    const styleMatch = /style="([^"]*)"/.exec(m[2] ?? '');
    const style = styleMatch?.[1] ?? '';
    const get = (k: string) => {
      const r = new RegExp(`(?:^|;)\\s*${k}:\\s*(-?[\\d.]+)pt`).exec(style);
      return r ? parseFloat(r[1]!) : null;
    };
    const w = get('width');
    const h = get('height');
    const x = get('left');
    const y = get('top');
    if (w === null || x === null || y === null) continue;
    out.push({ type, x, y, w, h });
  }
  return out;
}

/** 纸张数：必须是完整类名，避免把 `hiprint-printPaper-content` 也算成一页 */
const countPapers = (html: string) => (html.match(/class="hiprint-printPaper(?=[\s"])/g) ?? []).length;

/** 从参照实现的 HTML 文本构造 capture */
function captureFromHtml(html: string): Capture {
  return { boxes: parseOld(html), pages: countPapers(html) || null };
}

const round = (n: number) => Math.round(n * 100) / 100;
const firstLine = (s: string) => s.split('\n')[0]!.trim().slice(0, 300);

/** 模板自带的 formatter 里常有作者遗留的 console.log（官方 demo 模板就有好几处）。
 *  本工程在 Node 里执行代码型属性会原样打印，对比时不关心这些噪声 —— 默认静默，--verbose 放行。 */
let silencedLogs = 0;
async function layoutQuiet(template: Template, data: Record<string, unknown>) {
  if (VERBOSE) return layoutTemplate(template, data);
  const realLog = console.log;
  console.log = () => void silencedLogs++;
  try {
    return await layoutTemplate(template, data);
  } finally {
    console.log = realLog;
  }
}

async function main() {
  const files = (await fs.readdir(TPL_DIR)).filter((f) => f.endsWith('.json') && !f.startsWith('_'));
  const ids = files
    .map((f) => f.replace(/\.json$/, ''))
    .filter((id) => !ONLY || id === ONLY)
    .sort();

  // 参照实现：live 时开浏览器；snapshot 时只读文件
  const legacy = LIVE ? await openLegacy() : null;
  const sourceLabel = LIVE
    ? `参照实现当场运行（${legacy!.version}，Chrome + 本机字体）`
    : '参照实现历史快照（fixtures/golden/*/full.html）';

  const rows: Array<Record<string, unknown>> = [];
  const detail: Record<string, unknown> = {};
  const intentionalDetail: Record<string, unknown> = {};
  const unsupported: Array<{ id: string; reason: string; declared: boolean }> = [];

  for (const id of ids) {
    const fixture = JSON.parse(await fs.readFile(path.join(TPL_DIR, `${id}.json`), 'utf8')) as {
      json: Template;
      printData: Record<string, unknown>;
      extendCss?: string;
    };

    let cap: CaptureResult;
    /** 渲染层比对要原始 HTML，几何解析完不能就把字符串丢了 */
    let oldHtml: string | null = null;
    if (LIVE) {
      const res = await legacy!.render(fixture);
      if (res.ok) oldHtml = res.html;
      cap = res.ok
        ? { ok: true, capture: captureFromHtml(res.html) }
        : { ok: false, reason: firstLine(res.error) };
    } else {
      try {
        cap = { ok: true, capture: captureFromHtml(await fs.readFile(path.join(GOLD_DIR, id, 'full.html'), 'utf8')) };
      } catch {
        cap = { ok: false, reason: '缺少 golden/full.html（先跑 npm run golden:snapshot）' };
      }
    }

    if (!cap.ok) {
      unsupported.push({ id, reason: cap.reason, declared: Boolean(LEGACY_UNSUPPORTED[id]) });
      rows.push({ id, status: '参照实现无输出', reason: cap.reason });
      continue;
    }

    const old = cap.capture.boxes;
    const blocking = findBlocking(fixture.json);

    /**
     * 本工程：live 模式下**也在这块浏览器里跑**，和参照实现共用同一套字体与排版。
     *
     * 之前本工程在 Node 里算，两边测量方式不同：参照实现量真实 DOM 行高，
     * 本工程按字符估算。结果是同一份模板稳定地旧 4 页 / 新 3 页 ——
     * 那差距来自「怎么量」，不是「怎么分页」，永远关不上 G1 那条门。
     */
    let neu: Box[];
    let newPages: number;
    let newHtml: string | null = null;
    let newCss: string | null = null;
    if (LIVE) {
      const nr = await legacy!.renderNew(fixture);
      if (!nr.ok) {
        rows.push({ id, status: '本工程无输出', reason: firstLine(nr.error) });
        continue;
      }
      if (process.env.HP_DUMP_HTML) {
        await fs.mkdir(path.join(ROOT, '.tmp/html'), { recursive: true });
        await fs.writeFile(path.join(ROOT, '.tmp/html', `${id}.old.html`), oldHtml ?? '');
        await fs.writeFile(path.join(ROOT, '.tmp/html', `${id}.new.html`), nr.html);
      }
      neu = (nr.boxes[0] ?? []).map((b) => ({
        type: b.type,
        x: round(b.x),
        y: round(b.y),
        w: round(b.w),
        h: round(b.h),
      }));
      newPages = nr.pages;
      newHtml = nr.html;
      newCss = nr.css;
    } else {
      const res = await layoutQuiet(fixture.json, fixture.printData);
      neu = (res.pages[0]?.elements ?? []).map((e) => ({
        type: e.type,
        x: round(e.x as number),
        y: round(e.y as number),
        w: round(e.w as number),
        h: round(e.h as number),
      }));
      newPages = res.pages.length;
    }

    const oldByType = groupBy(
      old.filter((b) => COMPARABLE.has(b.type)),
      (b) => b.type,
    );
    const newByType = groupBy(neu, (b) => b.type);
    const unsupportedCount = old.filter((b) => !COMPARABLE.has(b.type) && !AUTO_HEIGHT.has(b.type)).length;
    const autoHeight = old.filter((b) => AUTO_HEIGHT.has(b.type)).length;

    const { pairs, missing, extra } = pairByNearest(oldByType, newByType);

    let coordErrors = 0;
    let blockedDev = 0;
    let intentionalDev = 0;
    let maxDelta = 0;
    const diffs: Array<Record<string, unknown>> = [];
    const intentionalDiffs: Array<Record<string, unknown>> = [];

    for (const { a, b } of pairs) {
      const dx = Math.abs(a.x - b.x);
      const dy = Math.abs(a.y - b.y);
      const dw = Math.abs(a.w - b.w);
      const dh = a.h === null ? 0 : Math.abs(a.h - b.h!);
      const d = Math.max(dx, dy, dw, dh);
      if (d <= 0.5) continue;

      // 有意修正：偏差只落在一个被白名单解释的字段上
      const over = (
        [
          ['x', dx],
          ['y', dy],
          ['w', dw],
          ['h', dh],
        ] as const
      )
        .filter(([, v]) => v > 0.5)
        .map(([k]) => k);
      const excuse =
        over.length === 1
          ? INTENTIONAL.find((it) => it.id === id && it.type === a.type && it.field === over[0])
          : undefined;

      if (excuse) {
        intentionalDev++;
        intentionalDiffs.push({ type: a.type, old: a, new: b, field: over[0], note: excuse.note });
        continue;
      }

      if (blocking.length) blockedDev++;
      else coordErrors++;
      maxDelta = Math.max(maxDelta, d);
      diffs.push({
        type: a.type,
        old: a,
        new: b,
        dx: round(dx),
        dy: round(dy),
        dw: round(dw),
        dh: round(dh),
        blocked: blocking.length > 0,
      });
    }

    /**
     * 渲染层比对（S3 的第二层）：几何只能证明「元素落在声明的位置」，
     * 证明不了「里面画的东西一样」—— 少一段字、边框粗一号、条码图案不对，
     * 几何全是 0 误差。这里补上 DOM 文本结构与像素两路。
     */
    let visual: VisualResult | null = null;
    if (LIVE && !NO_VISUAL && oldHtml && newHtml) {
      // 参照侧也要带 extendCss：官方 demo 用 styleHandler 把这段 CSS 注入参照引擎，
      // 而 harness 的 snapshot 只调 getHtml（不吃 styleHandler），所以手工把模板自带的
      // extendCss 剥掉 <style> 标签后挂给参照截图，否则带 .products 等自定义类的模板
      // 参照是裸渲染、本工程带样式，像素差被单边放大。与 core 的 stripStyleTag 同款正则。
      const refCss = fixture.extendCss
        ? fixture.extendCss.replace(/^\s*<style[^>]*>/i, '').replace(/<\/style>\s*$/i, '').trim()
        : '';
      visual = (await visualDiff({
        runner: legacy!,
        id,
        oldHtml,
        newHtml,
        newCss,
        refCss,
        diffPng: DIFF_PNG ? path.join(ROOT, '.tmp/golden-diff', `${id}.png`) : undefined,
      })) as VisualResult;
    }

    const denom = pairs.length;
    const accuracy = denom ? (denom - coordErrors) / denom : 1;

    rows.push({
      id,
      oldTotal: old.length,
      comparable: denom,
      mismatch: coordErrors,
      blockedDev,
      intentionalDev,
      accuracy: `${(accuracy * 100).toFixed(1)}%`,
      maxDelta: round(maxDelta),
      missing,
      extra,
      autoHeight,
      unsupportedCount,
      blocked: blocking.length ? blocking.join(',') : '-',
      oldPages: cap.capture.pages,
      newPages,
      textTotal: visual ? visual.dom.segments : null,
      textBad: visual ? visual.dom.contentBadCount : null,
      shiftCount: visual ? visual.dom.movedCount : null,
      pixelPct: visual ? round(visual.pixel.ratio * 100) : null,
      pixel: visual ? visual.pixel : null,
      dom: visual ? visual.dom : null,
    });
    if (diffs.length) detail[id] = diffs.slice(0, 10);
    if (intentionalDiffs.length) intentionalDetail[id] = intentionalDiffs;
  }

  const measured = rows.filter((r) => r.status !== '参照实现无输出');
  const testable = measured.filter((r) => r.blocked === '-');
  const totalComparable = testable.reduce((s, r) => s + (r.comparable as number), 0);
  const totalErr = testable.reduce((s, r) => s + (r.mismatch as number), 0);
  const overall = totalComparable ? ((totalComparable - totalErr) / totalComparable) * 100 : 0;
  const blockedTotal = measured.reduce((s, r) => s + (r.blockedDev as number), 0);
  const blockedCount = measured.filter((r) => r.blocked !== '-').length;

  console.log(`\n=== 几何一致率（本工程 vs 参照实现）===`);
  console.log(`参照：${sourceLabel}\n`);

  const header = [
    '样本',
    '旧元素',
    '可比较',
    '坐标误差',
    '阻塞偏差',
    '一致率',
    '最大偏差',
    '旧缺',
    '新多',
    '自动高',
    '未实现',
    '旧页',
    '新页',
    '文本段',
    '文本差异',
    '像素差异',
    '阻塞特性',
  ];
  console.log(header.join(' | '));
  for (const r of measured) {
    console.log(
      [
        r.id,
        r.oldTotal,
        r.comparable,
        r.mismatch,
        r.blockedDev,
        r.accuracy,
        r.maxDelta,
        r.missing,
        r.extra,
        r.autoHeight,
        r.unsupportedCount,
        r.oldPages,
        r.newPages,
        r.textTotal ?? '-',
        r.textBad ?? '-',
        r.pixelPct == null ? '-' : `${r.pixelPct}%`,
        r.blocked,
      ].join(' | '),
    );
  }

  console.log(
    `\n可测样本一致率：${overall.toFixed(1)}%（可比 ${totalComparable} 个元素，坐标误差 ${totalErr} 个）`,
  );
  console.log(
    `另：${blockedCount} 个样本用到未实现的代码型属性，共 ${blockedTotal} 个元素高度不可比，已单列不计入。`,
  );

  if (unsupported.length) {
    console.log('\n=== 参照实现无输出（不计入一致率）===');
    for (const u of unsupported) {
      console.log(`  [${u.declared ? '已声明' : '!! 未声明'}] ${u.id}: ${u.reason}`);
      if (u.declared) console.log(`    原因：${LEGACY_UNSUPPORTED[u.id]}`);
    }
  }

  const pageMismatch = measured.filter((r) => r.oldPages !== r.newPages);
  /**
   * 分页一致率：页数完全相同的样本占比。
   *
   * 这是 G1 决策门的度量标准（门要求 > 90%）。它比几何一致率更严 ——
   * 坐标对得上只说明元素落在同一处，页数对得上才说明**分页规则**一致：
   * 每页能放多少行、表格怎么切、长文本在哪断行。
   */
  const pageAccuracy = measured.length ? (measured.length - pageMismatch.length) / measured.length : 0;
  if (pageMismatch.length) {
    console.log(
      LIVE
        ? `\n=== 页数不一致（分页一致率 ${(pageAccuracy * 100).toFixed(1)}%，G1 门要求 > 90%）===`
        : `\n=== 页数差异（本模式仅记录，不判定：快照可能来自另一套字体环境）===`,
    );
    for (const r of pageMismatch) {
      console.log(`  ${r.id}: 旧 ${r.oldPages} 页 / 新 ${r.newPages} 页`);
    }
    console.log(
      '  排查顺序：① 表格行高（td height 在表格布局里是最小值，量最终 HTML 而不是估算）\n' +
        '           ② 行高（参照实现不写 line-height，用 normal；写死倍数会每行差 1~2pt）\n' +
        '           ③ 字号（参照实现靠继承 body 16px；写死 9pt 会让一行多塞三成字）',
    );
  } else if (measured.length) {
    console.log(`\n分页一致率：100.0%（${measured.length} 个样本页数全部相同）`);
  }

  /**
   * 渲染层比对汇总。
   *
   * 几何一致不等于输出一致：元素框对得上，框里画的可能是别的东西。
   * 这一节回答「画出来的到底一样不一样」。
   */
  type VisualRow = Record<string, any>;
  const visualRows = measured.filter((r) => r.pixel != null) as VisualRow[];
  /** 每个样本的上限来自登记表；没登记的用默认上限（新样本先用这个） */
  const limitOf = (id: string) => VISUAL_KNOWN[id] ?? VISUAL_DEFAULT;
  const pixelBad: VisualRow[] = visualRows.filter((r) => (r.pixelPct as number) > limitOf(r.id).pixel);
  const textBad: VisualRow[] = visualRows.filter((r) => (r.textBad as number) > limitOf(r.id).content);
  if (visualRows.length) {
    const maxPct = Math.max(...visualRows.map((r) => r.pixelPct as number));
    const totalSeg = visualRows.reduce((s, r) => s + ((r.textTotal as number) ?? 0), 0);
    const totalShift = visualRows.reduce((s, r) => s + ((r.shiftCount as number) ?? 0), 0);
    console.log('\n=== 渲染层（DOM 文本 + 像素，同一块 Chrome / 同一 print 媒体）===');
    console.log(
      `文本内容：${visualRows.length - textBad.length}/${visualRows.length} 个样本在各自上限内` +
        `（共 ${totalSeg} 段文字；未登记样本要求逐页字符一致）`,
    );
    console.log(
      `文本位置：${totalShift} 段落点偏差 > 1pt（只作诊断，不计入判定 —— 换行位置取决于字体度量）`,
    );
    console.log(`像素：最大差异 ${maxPct.toFixed(2)}%，逐样本上限见 tools/golden/visual-known.mjs`);

    const known = visualRows.filter((r) => VISUAL_KNOWN[r.id]);
    if (known.length) {
      if (VERBOSE) {
        console.log('\n=== 已登记差异（暂时不修，闸门只对超限报警）===');
        for (const r of known) {
          const lim = VISUAL_KNOWN[r.id]!;
          console.log(`  ${r.id}：像素 ${r.pixelPct}%（上限 ${lim.pixel}%）文字坏页 ${r.textBad}（上限 ${lim.content}）`);
          console.log(`    ${lim.why}`);
        }
      } else {
        console.log(
          `\n已登记差异 ${known.length} 个样本（加 --verbose 看原因，或直接读 tools/golden/visual-known.mjs）`,
        );
      }
    }

    const shown = [...new Set([...textBad, ...pixelBad])];
    for (const r of shown) {
      const dom = r.dom as VisualResult['dom'];
      const px = r.pixel as VisualResult['pixel'];
      console.log(
        `\n[${r.id}]  像素差异 ${(px.ratio * 100).toFixed(2)}%（${px.diff}/${px.area}，${px.pages.length} 页合计）`,
      );
      if (px.worstPage?.bbox) {
        const b = px.worstPage.bbox;
        console.log(
          `  最差第 ${px.worstPage.page + 1} 页：${(px.worstPage.ratio * 100).toFixed(2)}%，` +
            `差异外接框 x=${b.x} y=${b.y} ${b.w}×${b.h}（px）`,
        );
      }
      for (const c of dom.contentBad) {
        console.log(
          `  第 ${c.page + 1} 页文字对不上（旧 ${c.oldLen} 字 / 新 ${c.newLen} 字）：` +
            `旧有新无 ${c.onlyOldCount} 字，新有旧无 ${c.onlyNewCount} 字`,
        );
        if (c.onlyOld) console.log(`    旧有新无：${c.onlyOld.slice(0, Number(process.env.HP_TEXT_CHARS || 40))}`);
        if (c.onlyNew) console.log(`    新有旧无：${c.onlyNew.slice(0, Number(process.env.HP_TEXT_CHARS || 40))}`);
      }
      if (dom.maxShift > 0) {
        console.log(`  最大落点偏差 ${dom.maxShift.toFixed(1)}pt（${dom.movedCount} 段超 1pt，属排版差异）`);
      }
    }
    if (DIFF_PNG) console.log(`\n差异图已写入 .tmp/golden-diff/*.png`);
  }

  const intentionalTotal = measured.reduce((s, r) => s + ((r.intentionalDev as number) ?? 0), 0);
  if (intentionalTotal) {
    console.log(`\n另：${intentionalTotal} 个偏差属于「约定差异」，不计入坐标误差。`);
    console.log('\n=== 约定差异（与参照实现不同）===');
    for (const [id, list] of Object.entries(intentionalDetail)) {
      console.log(`\n[${id}]`);
      for (const d of list as Array<Record<string, any>>) {
        console.log(
          `  ${d.type}  字段=${d.field}  old=(${d.old.x},${d.old.y},${d.old.w},${d.old.h}) new=(${d.new.x},${d.new.y},${d.new.w},${d.new.h})`,
        );
        console.log(`    ${d.note}`);
      }
    }
  }

  const failing = Object.entries(detail).filter(([id]) => measured.find((r) => r.id === id)?.blocked === '-');
  if (failing.length) {
    console.log('\n=== 坐标误差明细 ===');
    for (const [id, list] of failing) {
      console.log(`\n[${id}]`);
      for (const d of (list as Array<Record<string, any>>).slice(0, 3)) {
        console.log(
          `  ${d.type}  Δx=${d.dx} Δy=${d.dy} Δw=${d.dw} Δh=${d.dh}  old=(${d.old.x},${d.old.y},${d.old.w},${d.old.h}) new=(${d.new.x},${d.new.y},${d.new.w},${d.new.h})`,
        );
      }
    }
  }

  const blockedDetail = Object.entries(detail).filter(([id]) => measured.find((r) => r.id === id)?.blocked !== '-');
  if (blockedDetail.length) {
    console.log('\n=== 阻塞偏差（已知，等对应特性实现后再校验）===');
    for (const [id, list] of blockedDetail) {
      const row = measured.find((r) => r.id === id)!;
      console.log(`\n[${id}] 阻塞于 ${row.blocked}`);
      for (const d of (list as Array<Record<string, any>>).slice(0, 2)) {
        console.log(`  ${d.type}  Δx=${d.dx} Δy=${d.dy} Δw=${d.dw} Δh=${d.dh}`);
      }
    }
  }

  await fs.mkdir(path.dirname(REPORT), { recursive: true });
  await fs.writeFile(
    REPORT,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        mode: LIVE ? 'live' : 'snapshot',
        legacyVersion: legacy?.version ?? null,
        testableAccuracy: `${overall.toFixed(1)}%`,
        pageAccuracy: `${(pageAccuracy * 100).toFixed(1)}%`,
        pageMismatch: pageMismatch.map((r) => ({ id: r.id, oldPages: r.oldPages, newPages: r.newPages })),
        visual: visualRows.length
          ? {
              samples: visualRows.length,
              defaultLimit: VISUAL_DEFAULT,
              maxPixelPct: Math.max(...visualRows.map((r) => r.pixelPct as number)),
              exceededPixel: pixelBad.map((r) => ({ id: r.id, pixelPct: r.pixelPct, limit: limitOf(r.id).pixel })),
              exceededText: textBad.map((r) => ({ id: r.id, pages: r.textBad, limit: limitOf(r.id).content })),
              rows: visualRows.map((r) => ({
                id: r.id,
                pixelPct: r.pixelPct,
                textBadPages: r.textBad,
                limit: limitOf(r.id),
                registered: Boolean(VISUAL_KNOWN[r.id]),
              })),
            }
          : null,
        rows,
        detail,
        unsupported,
      },
      null,
      2,
    ),
  );
  console.log(`\n报告已写入 ${path.relative(ROOT, REPORT)}`);
  if (!VERBOSE && silencedLogs) {
    console.log(`（已静默 ${silencedLogs} 条模板 formatter 自带的 console.log，加 --verbose 可见）`);
  }

  if (legacy) await legacy.close();

  if (STRICT) {
    const problems: string[] = [];
    if (totalErr > 0) problems.push(`坐标误差 ${totalErr} 个（阈值 0）`);
    const undeclared = unsupported.filter((u) => !u.declared).map((u) => u.id);
    if (undeclared.length) {
      problems.push(`参照实现无输出且未声明：${undeclared.join(', ')}`);
    }
    /**
     * 分页一致率（G1 决策门的标准）。
     *
     * 只在 live 模式判定：那时两边都在浏览器里跑、用的是同一套字体，
     * 「页数必须相同」是可达的硬标准。`--from-snapshot` 下本工程退回 Node 估算，
     * 页数天然会漂，判定没有意义，所以只打印不拦。
     */
    if (LIVE && pageMismatch.length) {
      problems.push(
        `分页不一致 ${pageMismatch.length}/${measured.length} 个样本：${pageMismatch
          .map((r) => `${r.id} 旧${r.oldPages}/新${r.newPages}`)
          .join('，')}`,
      );
    }
    if (!measured.length) problems.push('没有任何样本取到参照实现结果，判定无意义');
    /**
     * 渲染层：文本必须逐段一致（无容差），像素差异不超过 2%。
     *
     * 只在 live 下判定：这两项的成立前提是「两边在同一块 Chrome、同一个 print 媒体下渲染」，
     * `--from-snapshot` 没有参照实现的实时渲染，无从比。
     */
    if (LIVE && textBad.length) {
      problems.push(
        `渲染文本超出登记上限 ${textBad.length} 个样本：${textBad
          .map((r) => `${r.id}(${r.textBad} 页 > ${limitOf(r.id).content})`)
          .join('，')}`,
      );
    }
    if (LIVE && pixelBad.length) {
      problems.push(
        `像素差异超出登记上限 ${pixelBad.length} 个样本：${pixelBad
          .map((r) => `${r.id} ${(r.pixelPct as number).toFixed(2)}% > ${limitOf(r.id).pixel}%`)
          .join('，')}（加 --diff-png 可导出差异图）`,
      );
    }
    if (problems.length) {
      console.error(`\n✗ golden:check 未通过：${problems.join('；')}`);
      console.error(
        FROM_SNAPSHOT
          ? '  当前是 --from-snapshot 模式，先跑 `npm run golden:snapshot` 补快照。'
          : '  坐标类问题：修代码，或登记到 INTENTIONAL 并写明理由；\n' +
              '  渲染层问题：修代码，或登记到 tools/golden/visual-known.mjs 并写明「为什么这个差异可以接受」。',
      );
      process.exit(1);
    }
    console.log(
      LIVE
        ? `\n✓ golden:check 通过（${measured.length} 个样本同机双跑：参照实现当场跑、本工程当场算\n` +
            `  几何一致率 100%、坐标误差 0、分页一致率 ${(pageAccuracy * 100).toFixed(1)}%；\n` +
            `  渲染层 ${visualRows.length} 个样本在登记上限内，最大像素差异 ${Math.max(
              ...visualRows.map((r) => r.pixelPct as number),
            ).toFixed(2)}%）`
        : `\n✓ golden:check 通过（${measured.length} 个样本 vs 历史快照，坐标误差 0 —— 注意本模式判据会随快照生成机器漂移，且不校验分页与渲染层）`,
    );
  }
}

function pairByNearest(oldByType: Record<string, Box[]>, newByType: Record<string, Box[]>) {
  const pairs: Array<{ a: Box; b: Box }> = [];
  let missing = 0;
  let extra = 0;
  for (const [, olds] of Object.entries(oldByType)) {
    const news = newByType[olds[0]!.type] ?? [];
    const cand: Array<{ a: Box; b: Box; d: number }> = [];
    for (const a of olds) {
      for (const b of news) {
        cand.push({ a, b, d: Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) });
      }
    }
    cand.sort((p, q) => p.d - q.d);
    const usedA = new Set<Box>();
    const usedB = new Set<Box>();
    for (const c of cand) {
      if (usedA.has(c.a) || usedB.has(c.b)) continue;
      usedA.add(c.a);
      usedB.add(c.b);
      pairs.push({ a: c.a, b: c.b });
    }
    missing += olds.filter((a) => !usedA.has(a)).length;
    extra += news.filter((b) => !usedB.has(b)).length;
  }
  return { pairs, missing, extra };
}

function groupBy<T>(arr: T[], key: (t: T) => string): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const item of arr) {
    const k = key(item);
    (out[k] ??= []).push(item);
  }
  return out;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
