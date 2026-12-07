/**
 * golden:diff — 把新引擎的布局结果和旧引擎的黄金 HTML 做几何比对。
 *
 * 为什么先做几何比对而不是像素比对：
 *   - 像素比对依赖字体渲染，跨机器不可复现；
 *   - 几何（left/top/width/height）才是「单位换算 / 流式补偿 / 分页」有没有错的直接证据，
 *     也正好是 M0 验收里「坐标误差 < 0.5pt」那句话的度量方式。
 *
 * 三类偏差严格分开：
 *   1. 坐标误差 —— 新引擎自己的问题，必须为 0；
 *   2. 阻塞偏差 —— 上游依赖了尚未实现的特性（renderFormatter / rowsColumnsMerge…），
 *                  高度本来就不可能对齐，单列出来，不计入一致率，但也不隐藏；
 *   3. 有意修正 —— 旧引擎的缺陷，我们明确不复刻。每一项都要写清"为什么旧的是错的"，
 *                  只允许命中单个字段（避免用它掩盖整块错位）。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { layoutTemplate, type LegacyTemplate } from '@hp/core';
import '@hp/elements';

/** --strict：CI / 提交前用，坐标误差 > 0 或缺少黄金快照就非零退出 */
const STRICT = process.argv.includes('--strict');

const ROOT = path.resolve(import.meta.dirname, '../..');
const TPL_DIR = path.join(ROOT, 'fixtures/templates');
const GOLD_DIR = path.join(ROOT, 'fixtures/golden');

/** 新引擎已实现、可与旧引擎逐元素比对的类型（几何由声明值决定） */
const COMPARABLE = new Set(['text', 'image', 'hline', 'vline', 'rect', 'oval']);
/** 已实现但高度是算出来的，暂不参与几何比对 */
const AUTO_HEIGHT = new Set(['table', 'longText', 'html']);

/**
 * 仍然阻塞自动高度的代码型属性。
 *
 * `renderFormatter` 已实现，但它的行高来自**任意 HTML** —— Node 里没有 DOM，
 * 只能按文本折行估算（`TextHtmlMeasurer`）。纯文本流够准，遇到 flex 布局就高估
 * （template4 的 `.products{display:flex;flex-wrap:wrap}` 让 `.col-25 + .col-75`
 * 并排显示，估算却当成两行，算出 455pt，旧引擎实测 288pt）。
 *
 * 这类模板在**浏览器里是准的**（`DomHtmlMeasurer` 直接量），golden 跑在 Node
 * 所以仍然阻塞 —— 是工具限制，不是功能缺失。
 */
const BLOCKING_KEYS = [
  // 只有它还需要真实 DOM 量高（Node 侧只能估算），其余代码型属性都已实现
  'renderFormatter',
];

interface Box {
  type: string;
  x: number;
  y: number;
  w: number;
  h: number | null;
}

/**
 * 有意不复刻的旧引擎缺陷。
 *
 * 只允许解释**单个字段**的偏差 —— 如果同时有多个字段对不上，说明是真错位，
 * 不能靠白名单蒙过去。
 */
const INTENTIONAL: Array<{ id: string; type: string; field: 'x' | 'y' | 'w' | 'h'; note: string }> = [
  {
    id: 'codes-demo',
    type: 'text',
    field: 'w',
    // 实测：旧引擎 JsBarcode 输出的 svg viewBox 宽 101（条码自然宽度就是 101pt），
    // 但它按 `px.toPt(101 * 1.05)` = 79.5 → 只把元素撑到 80pt，
    // 条码照样被压到 79%。barAutoWidth 在旧引擎里等于没生效。
    note: 'barAutoWidth 单位换算：旧引擎把 pt 当 px 再 ×0.75，只撑到 80pt（符号实际 101pt，仍被压缩）；新引擎按 pt 撑到 101pt',
  },
];

function findBlocking(template: LegacyTemplate): string[] {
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

/** 从旧引擎的 full.html 里抽第一页的元素几何 */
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

const round = (n: number) => Math.round(n * 100) / 100;

async function main() {
  const files = (await fs.readdir(TPL_DIR)).filter((f) => f.endsWith('.json') && !f.startsWith('_'));
  const rows: Array<Record<string, unknown>> = [];
  const detail: Record<string, unknown> = {};
  const intentionalDetail: Record<string, unknown> = {};
  const skipped: string[] = [];

  for (const file of files.sort()) {
    const id = file.replace(/\.json$/, '');
    const fixture = JSON.parse(await fs.readFile(path.join(TPL_DIR, file), 'utf8')) as {
      json: LegacyTemplate;
      printData: Record<string, unknown>;
    };
    let old: Box[];
    try {
      old = parseOld(await fs.readFile(path.join(GOLD_DIR, id, 'full.html'), 'utf8'));
    } catch {
      console.warn(`[skip] ${id}: 缺少 golden/full.html`);
      skipped.push(id);
      continue;
    }

    const blocking = findBlocking(fixture.json);
    const res = await layoutTemplate(fixture.json, fixture.printData);
    const neu: Box[] = (res.pages[0]?.elements ?? []).map((e) => ({
      type: e.type,
      x: round(e.x as number),
      y: round(e.y as number),
      w: round(e.w as number),
      h: round(e.h as number),
    }));

    const oldByType = groupBy(old.filter((b) => COMPARABLE.has(b.type)), (b) => b.type);
    const newByType = groupBy(neu, (b) => b.type);
    const unsupported = old.filter((b) => !COMPARABLE.has(b.type) && !AUTO_HEIGHT.has(b.type)).length;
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
      const over = ([['x', dx], ['y', dy], ['w', dw], ['h', dh]] as const)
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

    const denom = pairs.length;
    const accuracy = denom ? (denom - coordErrors) / denom : 0;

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
      unsupported,
      blocked: blocking.length ? blocking.join(',') : '-',
      newPages: res.pages.length,
    });
    if (diffs.length) detail[id] = diffs.slice(0, 10);
    if (intentionalDiffs.length) intentionalDetail[id] = intentionalDiffs;
  }

  console.log('\n=== 几何一致率（新引擎 vs 旧引擎）===\n');
  const header = ['样本', '旧元素', '可比较', '坐标误差', '阻塞偏差', '一致率', '最大偏差', '旧缺', '新多', '自动高', '未实现', '新页', '阻塞特性'];
  console.log(header.join(' | '));
  for (const r of rows) {
    console.log(
      [
        r.id, r.oldTotal, r.comparable, r.mismatch, r.blockedDev, r.accuracy,
        r.maxDelta, r.missing, r.extra, r.autoHeight, r.unsupported, r.newPages, r.blocked,
      ].join(' | '),
    );
  }

  const testable = rows.filter((r) => r.blocked === '-');
  const totalComparable = testable.reduce((s, r) => s + (r.comparable as number), 0);
  const totalErr = testable.reduce((s, r) => s + (r.mismatch as number), 0);
  const overall = totalComparable ? ((totalComparable - totalErr) / totalComparable) * 100 : 0;
  const blockedTotal = rows.reduce((s, r) => s + (r.blockedDev as number), 0);
  const blockedCount = rows.filter((r) => r.blocked !== '-').length;

  console.log(
    `\n可测样本一致率：${overall.toFixed(1)}%（可比 ${totalComparable} 个元素，坐标误差 ${totalErr} 个）`,
  );
  console.log(
    `另：${blockedCount} 个样本用到未实现的代码型属性，共 ${blockedTotal} 个元素高度不可比，已单列不计入。`,
  );

  const intentionalTotal = rows.reduce((s, r) => s + ((r.intentionalDev as number) ?? 0), 0);
  if (intentionalTotal) {
    console.log(`另：${intentionalTotal} 个偏差属于「有意修正旧引擎缺陷」，不计入坐标误差。`);
    console.log('\n=== 有意修正（旧引擎的 bug，不复刻）===');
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

  const failing = Object.entries(detail).filter(([id]) => rows.find((r) => r.id === id)?.blocked === '-');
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

  const blockedDetail = Object.entries(detail).filter(([id]) => rows.find((r) => r.id === id)?.blocked !== '-');
  if (blockedDetail.length) {
    console.log('\n=== 阻塞偏差（已知，等对应特性实现后再校验）===');
    for (const [id, list] of blockedDetail) {
      const row = rows.find((r) => r.id === id)!;
      console.log(`\n[${id}] 阻塞于 ${row.blocked}`);
      for (const d of (list as Array<Record<string, any>>).slice(0, 2)) {
        console.log(`  ${d.type}  Δx=${d.dx} Δy=${d.dy} Δw=${d.dw} Δh=${d.dh}`);
      }
    }
  }

  await fs.writeFile(
    path.join(GOLD_DIR, '_diff.json'),
    JSON.stringify(
      { generatedAt: new Date().toISOString(), testableAccuracy: `${overall.toFixed(1)}%`, rows, detail },
      null,
      2,
    ),
  );
  console.log('\n报告已写入 fixtures/golden/_diff.json');

  if (STRICT) {
    const problems: string[] = [];
    if (totalErr > 0) problems.push(`坐标误差 ${totalErr} 个（阈值 0）`);
    if (skipped.length) problems.push(`缺少黄金快照：${skipped.join(', ')}`);
    if (problems.length) {
      console.error(`\n✗ golden:check 未通过：${problems.join('；')}`);
      console.error('  修复方式：修正代码，或确认变更合理后跑 `npm run golden:snapshot` 并一并提交。');
      process.exit(1);
    }
    console.log('\n✓ golden:check 通过（坐标误差 0，黄金快照齐全）');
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
