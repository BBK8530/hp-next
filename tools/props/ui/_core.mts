/**
 * 逐元素 UI 视觉测试内核。
 *
 * 每个元素一个独立脚本（text.mts / table.mts / ...），调用 runElement(type, scene)
 * 即可：双引擎真实 Chrome 渲染 → 逐像素 diff → 生成该元素独立报告。
 *
 * 与 tools/props/matrix.mts 的区别：matrix 只测「本工程属性改了有没有反应」（单引擎），
 * 本框架测「同一属性在参照与本工程下渲染是否一致」（双引擎像素对比），验收标准是
 * 对齐参照。场景/扰动值/上下文复用 _scenes.mts，与 matrix 保持同一份权威逻辑。
 *
 * 单跑：npx vite-node tools/props/ui/text.mts
 * 全跑：npx vite-node tools/props/ui/run-all.mts
 */
import fs from 'node:fs';
import path from 'node:path';
import { openLegacy } from '../../golden/legacy-runner.mjs';
import { visualDiff } from '../../golden/visual-diff.mjs';
import { stitchPages } from '../../golden/stitch-pages.mjs';
import {
  type Scene, type Variant, SKIP, DATA, KNOWN_DIFF, contextFromWhen, MANUAL_CONTEXT,
  variantsFor, templateOf, sceneFor, CATALOG_PATH,
} from './_scenes.mts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const OUT_BASE = path.join(ROOT, '.tmp/props-ui');

/** 各元素脚本共用：解析命令行 --keys=a,b --threshold=0.05 --strict */
export function cliArgs(): RunOptions {
  const argv = process.argv.slice(2);
  const arg = (name: string) => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : undefined;
  };
  const keys = arg('keys');
  const threshold = arg('threshold');
  return {
    keys: keys ? keys.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    threshold: threshold ? Number(threshold) : undefined,
    strict: argv.includes('--strict'),
  };
}

export interface CustomCase {
  key: string;
  label: string;
  tab: string;
  note: string;
  options: Record<string, unknown>;
  variantLabel: string;
  why: string;
  paperFooter?: number;
  typeOptions?: Record<string, unknown>;
  /** 模板层配置覆盖（paperHeader / paperFooter 等） */
  panel?: Record<string, unknown>;
  /** 测试数据覆盖（不传则用元素默认场景数据） */
  printData?: Record<string, unknown>;
  /** 强制保留在 options 中的 key（不搬到 printElementType，用于测参照实际读取位置） */
  keepInOptions?: string[];
}

export interface RunOptions {
  /** 只跑某些属性（逗号分隔） */
  keys?: string[];
  /** 输出子目录名，默认 = type */
  out?: string;
  /** 场景覆盖（合并到默认 scene） */
  sceneOverride?: Partial<Scene>;
  /** 像素差异阈值，默认 0.02 */
  threshold?: number;
  strict?: boolean;
  /** 自定义场景（模板层属性等不属于元素 schema 的测试） */
  custom?: CustomCase[];
  /** 只跑 custom，不跑元素 schema 属性 */
  customOnly?: boolean;
  /** 参照无此元素（本工程新增）时，只渲染本工程，报告标注而非判 diff */
  refMode?: 'both' | 'new-only';
}

interface Result {
  type: string;
  key: string;
  label: string;
  tab: string;
  control: string;
  status: 'ok' | 'diff' | 'skip' | 'error';
  ratio: number | null;
  variant: string;
  why: string;
  note: string;
  detail: string;
  oldThumb: string;
  newThumb: string;
  diffPngData: string;
  pageCount: { old: number; new: number };
  /** 该次测试实际使用的 fixture（模板配置 + 测试数据），供报告一键复制手动复现 */
  fixture?: { json: any; printData: any };
}

export async function runElement(type: string, baseScene: Scene, opts: RunOptions = {}) {
  const scene: Scene = {
    ...baseScene,
    options: { ...baseScene.options, ...(opts.sceneOverride?.options ?? {}) },
    printData: { ...baseScene.printData, ...(opts.sceneOverride?.printData ?? {}) },
    typeOptions: { ...baseScene.typeOptions, ...(opts.sceneOverride?.typeOptions ?? {}) },
    byKey: { ...baseScene.byKey, ...(opts.sceneOverride?.byKey ?? {}) },
    keepInOptions: opts.sceneOverride?.keepInOptions ?? baseScene.keepInOptions,
  };
  const OUT = path.join(OUT_BASE, opts.out ?? type);
  const name = opts.out ?? type; // 报告/日志显示名（page-lines 用 out 区分载体元素）
  fs.mkdirSync(OUT, { recursive: true });

  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const props = catalog.props.filter((p: any) => p.type === type);
  const sess: any = await openLegacy();
  const page = sess.page;
  const results: Result[] = [];
  const threshold = opts.threshold ?? 0.02;

  // 表体几何/交互类属性不在 schema 里，但属于「所有属性」范畴，单独逐项测
  const GEOM: Array<{ key: string; label: string; pick: (b: unknown) => unknown[] }> = [
    { key: 'left', label: 'X 坐标 (left)', pick: (b) => [Number(b ?? 0) + 40] },
    { key: 'top', label: 'Y 坐标 (top)', pick: (b) => [Number(b ?? 0) + 30] },
    { key: 'width', label: '宽度 (width)', pick: (b) => [Math.max(20, Number(b ?? 0) + 60)] },
    { key: 'height', label: '高度 (height)', pick: (b) => [Math.max(20, Number(b ?? 0) + 24)] },
    { key: 'transform', label: '旋转 (transform)', pick: () => [15] },
  ];
  const geomKeys = new Set(GEOM.map((g) => g.key));

  async function compare(fixture: any, id: string): Promise<{
    ratio: number | null; oldThumb: string; newThumb: string; diffPngData: string;
    pageCount: { old: number; new: number }; detail: string; renderFail: 'old' | 'new' | 'both' | null;
  }> {
    if (opts.refMode === 'new-only') {
      const newR = await sess.renderNew(fixture);
      const newShots = newR.ok ? await sess.shootPages(newR.html, newR.css, '.hp-page') : [];
      const stitchedNew = await stitchPages(newShots.map((s: any) => s.png));
      return {
        ratio: null,
        oldThumb: '',
        newThumb: stitchedNew ? stitchedNew.toString('base64') : '',
        diffPngData: '',
        pageCount: { old: 0, new: newShots.length },
        detail: newR.ok ? '参照无此元素（本工程新增），仅本工程渲染' : '本工程渲染失败',
        renderFail: newR.ok ? null : 'new',
      };
    }
    const oldR = await sess.render(fixture);
    const newR = await sess.renderNew(fixture);
    if (!oldR.ok || !newR.ok) {
      const renderFail = !oldR.ok && !newR.ok ? 'both' : !oldR.ok ? 'old' : 'new';
      return {
        ratio: null, oldThumb: '', newThumb: '', diffPngData: '',
        pageCount: { old: oldR.ok ? 1 : 0, new: newR.ok ? 1 : 0 },
        renderFail,
        detail: `渲染失败(${renderFail}) old=${oldR.ok ? '' : String(oldR.error).split('\n')[0]} new=${newR.ok ? '' : String(newR.error).split('\n')[0]}`,
      };
    }
    const oldShots = await sess.shootPages(oldR.html, null, '.hiprint-printPaper');
    const newShots = await sess.shootPages(newR.html, newR.css, '.hp-page');
    let ratio: number | null = null;
    let detail = '';
    let diffPngData = '';
    // 固定文件名覆盖：下一场景直接覆盖，避免累积大量 png（也避开环境的批量删除保护）
    const diffPng = path.join(OUT, '_diff.png');
    try {
      const vd = await visualDiff({
        runner: sess, id, oldHtml: oldR.html, newHtml: newR.html,
        newCss: newR.css, refCss: null, diffPng,
      });
      ratio = vd.pixel?.ratio ?? null;
      const worst = vd.pixel?.worst;
      if (worst) detail = `最差页 P${worst.page}: ${(worst.ratio * 100).toFixed(2)}%`;
      if (fs.existsSync(diffPng)) {
        diffPngData = fs.readFileSync(diffPng).toString('base64');
      }
    } catch (e) {
      detail = 'pixel diff 失败: ' + String(e).split('\n')[0];
    }
    const stitchedOld = await stitchPages(oldShots.map((s: any) => s.png));
    const stitchedNew = await stitchPages(newShots.map((s: any) => s.png));
    return {
      ratio,
      oldThumb: stitchedOld ? stitchedOld.toString('base64') : '',
      newThumb: stitchedNew ? stitchedNew.toString('base64') : '',
      diffPngData,
      pageCount: { old: oldShots.length, new: newShots.length },
      detail,
      renderFail: null,
    };
  }

  async function testOne(
    key: string, label: string, tab: string, control: string,
    options: Record<string, unknown>, variantLabel: string, why: string,
    note: string, paperFooter = 840, typeOptions?: Record<string, unknown>,
    panel?: Record<string, unknown>, aidScene?: Scene, keepInOptions?: string[],
  ) {
    // aidScene 携带视觉辅助的 extra/after/panel（zIndex 对照物、透明度衬底等）
    const base = aidScene ?? scene;
    const fixtureScene: Scene = { ...base, panel: { ...base.panel, ...(panel ?? {}) } };
    const fixture = templateOf(
      fixtureScene, options, type, typeOptions, paperFooter,
      keepInOptions?.length ? new Set(keepInOptions) : undefined,
    );
    const c = await compare(fixture, `${type}-${key}-${results.length}`);
    const ratio = c.ratio;
    // 页数不同也是差异（即便像素比算不出来）
    const pageDiff = c.pageCount.old !== c.pageCount.new;
    let status: Result['status'];
    if (opts.refMode === 'new-only') status = c.renderFail === 'new' ? 'error' : 'skip'; // 参照无此元素
    else if (c.renderFail === 'both') status = 'error';   // 两端都渲染失败 = 场景/探针问题
    else if (c.renderFail) status = 'diff';               // 仅一端失败 = 行为差异（函数型属性参照端不认）
    else status = (ratio! > threshold || pageDiff) ? 'diff' : 'ok';
    // 已知「参照 bug、本工程的做法正确」：像素比可能极低被漏判，用按含义判断强制标差异
    const known = KNOWN_DIFF.find((k) => k.key === key && (!k.type || k.type === type) && k.match(variantLabel));
    let detail = c.detail + (pageDiff ? ` · 页数 ${c.pageCount.old}→${c.pageCount.new}` : '');
    if (known) {
      status = 'diff';
      detail += (detail ? ' · ' : '') + '【已知差异】' + known.reason;
    }
    results.push({
      type, key, label, tab, control, status, ratio, variant: variantLabel, why, note,
      detail,
      oldThumb: c.oldThumb, newThumb: c.newThumb, diffPngData: c.diffPngData,
      pageCount: c.pageCount, fixture,
    });
  }

  let n = 0;
  const total = props.length + GEOM.length;
  for (const p of props) {
    if (opts.customOnly) break;
    const key = p.key;
    if (opts.keys && !opts.keys.includes(key)) continue;
    n++;
    const skipWhy = SKIP[key];
    if (skipWhy) {
      results.push({ type, key, label: p.label, tab: p.tab, control: p.control.type, status: 'skip', ratio: null, variant: '', why: '', note: skipWhy, detail: '', oldThumb: '', newThumb: '', diffPngData: '', pageCount: { old: 0, new: 0 } });
      console.log(`[${name}] ${key}  跳过：${skipWhy}`);
      continue;
    }
    const { sc, paperFooter } = sceneFor(scene, key, type);
    const ctx = { ...contextFromWhen(p.when), ...(MANUAL_CONTEXT[key] ?? {}) };
    const cur = { ...sc.options, ...ctx }[key] ?? p.def;
    const variants = variantsFor(key, p.control, cur, type);
    if (!variants.length) {
      results.push({ type, key, label: p.label, tab: p.tab, control: p.control.type, status: 'skip', ratio: null, variant: '', why: '', note: '找不到可用扰动值（控件类型未覆盖）', detail: '', oldThumb: '', newThumb: '', diffPngData: '', pageCount: { old: 0, new: 0 } });
      console.log(`[${name}] ${key}  跳过：无扰动值`);
      continue;
    }
    for (const v of variants) {
      const options = { ...sc.options, ...ctx, [key]: v.value };
      await testOne(key, p.label, p.tab, p.control.type, options, String(v.value).slice(0, 30), v.why, sc.note ?? '', paperFooter, sc.typeOptions, undefined, sc, sc.keepInOptions);
    }
    const last = results.filter((r) => r.key === key).slice(-1)[0]!;
    console.log(`[${name}] ${key}  像素差异=${last.ratio == null ? 'n/a' : (last.ratio * 100).toFixed(2) + '%'}  → ${last.status}  (${variants.length} 值)`);
  }

  // 外框几何专项：left/top/width/height/transform
  for (const g of GEOM) {
    if (opts.customOnly) break;
    if (opts.keys && !opts.keys.includes(g.key)) continue;
    n++;
    const skipGeom = (type === 'hline' || type === 'vline' || type === 'table') && g.key === 'transform';
    if (skipGeom) {
      results.push({ type, key: g.key, label: g.label, tab: '外框几何', control: 'geometry', status: 'skip', ratio: null, variant: '', why: '', note: '该元素不支持旋转（参照同样忽略）', detail: '', oldThumb: '', newThumb: '', diffPngData: '', pageCount: { old: 0, new: 0 } });
      continue;
    }
    const base = Number(scene.options[g.key] ?? 0);
    for (const v of g.pick(base)) {
      await testOne(g.key, g.label, '外框几何', 'geometry', { ...scene.options, [g.key]: v }, String(v), '几何扰动', scene.note ?? '');
    }
    const last = results.filter((r) => r.key === g.key).slice(-1)[0]!;
    console.log(`[${name}] ${g.key}  像素差异=${last.ratio == null ? 'n/a' : (last.ratio * 100).toFixed(2) + '%'}  → ${last.status}`);
  }

  // 自定义场景：模板层属性（页眉页脚线）等
  for (const cc of opts.custom ?? []) {
    if (opts.keys && !opts.keys.includes(cc.key)) continue;
    n++;
    const ccScene = cc.printData
      ? { ...scene, printData: { ...scene.printData, ...cc.printData } }
      : undefined;
    await testOne(
      cc.key, cc.label, cc.tab, 'panel', cc.options, cc.variantLabel, cc.why, cc.note,
      cc.paperFooter ?? 840, cc.typeOptions, cc.panel, ccScene, cc.keepInOptions,
    );
    const last = results.filter((r) => r.key === cc.key).slice(-1)[0]!;
    console.log(`[${name}] ${cc.key}  像素差异=${last.ratio == null ? 'n/a' : (last.ratio * 100).toFixed(2) + '%'}  → ${last.status}`);
  }

  await sess.close?.();

  const slim = JSON.parse(JSON.stringify(results, (k, v) =>
    /Thumb|PngData$/.test(k) ? undefined : v,
  ));
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), type: name, total: n, results: slim }, null, 2));
  const baseFixture = templateOf(scene, scene.options, type, scene.typeOptions, 840);
  fs.writeFileSync(path.join(OUT, 'report.html'), renderReport(name, results, baseFixture));

  const diff = results.filter((r) => r.status === 'diff').length;
  const err = results.filter((r) => r.status === 'error').length;
  const skip = results.filter((r) => r.status === 'skip').length;
  const ok = results.filter((r) => r.status === 'ok').length;
  console.log(`\n[${name}] 合计 ${n} 属性：一致 ${ok} · 差异 ${diff} · 跳过 ${skip} · 出错 ${err}`);
  console.log(`报告：.tmp/props-ui/${opts.out ?? type}/report.html`);
  if (opts.strict && (diff || err)) process.exitCode = 1;
  return { type, results, ok, diff, skip, err };
}

function renderReport(type: string, results: Result[], baseFixture: { json: any; printData: any }): string {
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!),
  );
  // 每个属性测试实际使用的 fixture（模板配置 + 测试数据），集中存一份，按钮按需复制
  const fixtures = { base: baseFixture, items: results.map((r) => r.fixture ?? null) };
  const fixturesJson = JSON.stringify(fixtures).replace(/</g, '\\u003c');
  const img = (b64: string, label: string, group: string, idx: number, r: Result, fixIdx: number) =>
    b64 ? `<figure><figcaption>${esc(label)}</figcaption><img class="zoomable" data-group="${esc(group)}" data-idx="${idx}" data-fix="${fixIdx}" data-scene="${esc(labelOf(r))}" data-variant="${esc(r.variant)}" data-why="${esc(r.why)}" data-note="${esc(r.note)}" data-label="${esc(label)}" src="data:image/png;base64,${b64}" alt="${esc(label)}"></figure>` : '';

  const labelOf = (r: Result) => `${r.key} · ${r.label}`;
  const copyBtn = (fix: string, title: string) =>
    `<button type="button" class="copy-fix" data-fix="${fix}" title="${esc(title)}">复制复现配置</button>`;
  const cards = results.map((r, i) => {
    if (r.status === 'skip') {
      const why = r.detail || r.note;
      const label = r.detail ? '参照不支持' : '跳过';
      return `<article class="card skip"><h2>${esc(labelOf(r))} <code>${esc(r.key)}</code> <span class="v skip">${label}</span></h2><p class="note">${esc(why)}</p></article>`;
    }
    const pr = r.ratio == null ? 'n/a' : (r.ratio * 100).toFixed(2) + '%';
    const vCls = r.status === 'ok' ? 'ok' : r.status === 'diff' ? 'diff' : 'diff';
    const vLabel = r.status === 'ok' ? '视觉一致' : r.status === 'diff' ? '有差异' : '出错';
    const group = r.key + '-' + r.variant;
    return `<article class="card ${vCls}">
      <h2>${esc(labelOf(r))} <code>${esc(r.key)}</code> <span class="v ${vCls}">${vLabel}</span>${copyBtn(String(i), '复制该属性测试用的模板配置与测试数据（JSON），可直接导入设计器或打印调试页手动复现')}</h2>
      <p class="note">${esc(r.note)} · 扰动：${esc(r.variant)} (${esc(r.why)})${r.tab ? ' · ' + esc(r.tab) : ''}</p>
      <div class="stats">像素差异 <b>${pr}</b> · 页数 <b>${r.pageCount.old}/${r.pageCount.new}</b>${r.detail ? ' · ' + esc(r.detail) : ''}</div>
      <div class="shots">${img(r.oldThumb, '参照实现', group, 0, r, i)}${img(r.newThumb, '本工程', group, 1, r, i)}${img(r.diffPngData, '差异图（红=不同）', group, 2, r, i)}</div>
    </article>`;
  }).join('');

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(type)} 元素 UI 视觉矩阵</title>
<style>
:root{--fg:#1a1a1a;--bg:#fff;--mut:#6b7280;--line:#e5e7eb;--ok:#15803d;--diff:#b91c1c;--skip:#6b7280}
@media (prefers-color-scheme:dark){:root{--fg:#e8e8e8;--bg:#141414;--mut:#9ca3af;--line:#2c2c2c;--ok:#4ade80;--diff:#f87171;--skip:#9ca3af}}
body{margin:0;padding:24px;font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--fg)}
h1{font-size:21px;margin:0 0 2px}.lead{color:var(--mut);margin:0 0 20px;max-width:820px}
.back{display:inline-block;margin-bottom:12px;color:var(--ok);text-decoration:none}
.card{border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:0 0 16px;border-left:4px solid var(--line)}
.card.ok{border-left-color:var(--ok)}.card.diff{border-left-color:var(--diff)}.card.skip{border-left-color:var(--skip);opacity:.7}
h2{font-size:15px;margin:0 0 4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}h2 code{font-size:12px;color:var(--mut);font-weight:400}
.v{font-size:11px;padding:1px 8px;border-radius:10px;border:1px solid currentColor;margin-left:6px}
.v.ok{color:var(--ok)}.v.diff{color:var(--diff);font-weight:600}.v.skip{color:var(--skip)}
.copy-fix{margin-left:auto;flex:none;background:color-mix(in srgb,var(--ok) 10%,transparent);color:var(--ok);border:1px solid color-mix(in srgb,var(--ok) 40%,transparent);border-radius:6px;padding:3px 9px;font-size:11.5px;line-height:1.4;cursor:pointer;white-space:nowrap}
.copy-fix:hover{background:color-mix(in srgb,var(--ok) 22%,transparent)}
.copy-fix.done{color:var(--ok);font-weight:600}
.head-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 18px}
.head-bar .copy-fix{margin-left:0;font-size:12px;padding:4px 11px}
.head-bar span{font-size:12px;color:var(--mut)}
.note{color:var(--mut);font-size:12.5px;margin:0 0 6px}.stats{font-size:12.5px;margin-bottom:10px}.stats b{color:var(--fg)}
.shots{display:flex;gap:12px;flex-wrap:wrap}figure{margin:0}figcaption{font-size:11px;color:var(--mut);margin-bottom:3px}
img{max-width:340px;max-height:240px;border:1px solid var(--line);background:#fff}
.zoomable{cursor:zoom-in;transition:opacity .15s,outline-color .15s}
.zoomable:hover{opacity:.82;outline:2px solid var(--ok)}
#lb{display:none;position:fixed;inset:0;z-index:99999;background:rgba(8,8,10,.96);flex-direction:column}
#lb.on{display:flex}
.lb-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 16px;color:#eee;border-bottom:1px solid rgba(255,255,255,.14);font-size:13px;flex:none}
.lb-title{font-weight:600;flex:none}.lb-meta{color:#9fd0a8;font-size:12px;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lb-meta b{color:#fff;font-weight:600}.lb-ctrls{display:flex;align-items:center;gap:8px;margin-left:auto;flex:none}
.lb-ctrls button{background:rgba(255,255,255,.1);color:#eee;border:1px solid rgba(255,255,255,.2);border-radius:6px;min-width:32px;height:30px;cursor:pointer;font-size:15px;line-height:1}
.lb-ctrls button:hover{background:rgba(255,255,255,.22)}
.lb-ctrls button.copy-fix{background:rgba(74,222,128,.16);color:#9fd0a8;border-color:rgba(74,222,128,.4);font-size:12px;padding:0 10px;min-width:0}
.lb-ctrls button.copy-fix:hover{background:rgba(74,222,128,.3)}
.lb-sep{width:1px;height:20px;background:rgba(255,255,255,.2);margin:0 4px}
#lb-count,#lb-zoom{color:#ddd;font-variant-numeric:tabular-nums;min-width:46px;text-align:center}
.lb-grid{flex:1;min-height:0;display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:10px 14px}
.lb-stage{min-width:0;min-height:0;display:flex;flex-direction:column;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.12);border-radius:8px;overflow:hidden}
.lb-cap{flex:none;padding:6px 10px;font-size:12px;color:#ddd;background:rgba(255,255,255,.06);border-bottom:1px solid rgba(255,255,255,.1)}
.lb-cap.diff{color:#f87171}
.lb-view{flex:1;min-height:0;overflow:hidden;position:relative;display:flex;align-items:flex-start;justify-content:flex-start}
.lb-img{display:block;max-width:none;max-height:none;border:0;background:#fff;user-select:none;cursor:grab;will-change:transform;transform-origin:0 0;flex:none}
.lb-img.drag{cursor:grabbing}
.lb-empty{margin:auto;color:#777;font-size:12px}
.lb-thumbs{display:flex;gap:8px;justify-content:center;padding:8px 16px 2px;flex:none;overflow-x:auto}
.lb-thumbs img{width:92px;height:58px;object-fit:contain;background:#fff;border:2px solid transparent;border-radius:5px;cursor:pointer;opacity:.55;flex:none}
.lb-thumbs img.act{border-color:#4ade80;opacity:1}
.lb-hint{text-align:center;color:#999;font-size:11px;padding:4px 0 10px;flex:none}
@media(max-width:820px){.lb-grid{grid-template-columns:1fr;grid-auto-rows:1fr}}
</style></head><body>
<a class="back" href="../index.html">← 返回总览</a>
<h1>${esc(type)} 元素 UI 视觉矩阵</h1>
<p class="lead">逐属性把默认值改成扰动值，在真实 Chrome 下对比「参照实现 vs 本工程」的逐像素结果。绿色=视觉一致，红色=有差异（需人工判断是否为 bug）。截图左=参照，中=本工程，右=差异图，点击放大三栏同步对比。</p>
<div class="head-bar">${copyBtn('base', '复制本元素基线场景的模板配置与测试数据（JSON），可用于手动打开设计器对照')}<span>每个属性卡片右上角及放大弹窗内也有「复制复现配置」，复制内容为测试用的模板配置 json + 测试数据 printData，可直接存为 fixture 文件或导入设计器手动复现。</span></div>
${cards}
<script id="props-fixtures" type="application/json">${fixturesJson}</script>
<div id="lb" role="dialog" aria-modal="true">
  <div class="lb-bar"><span class="lb-title" id="lb-title"></span><span class="lb-meta" id="lb-meta"></span>
    <div class="lb-ctrls">
      <button id="lb-copy" type="button" class="copy-fix" data-fix="" title="复制当前场景的模板配置与测试数据（JSON），手动复现">复制复现配置</button>
      <span class="lb-sep"></span><button id="lb-prev" title="上一场景 (←)">‹</button><span id="lb-count"></span><button id="lb-next" title="下一场景 (→)">›</button>
      <span class="lb-sep"></span><button id="lb-out" title="缩小 (-)">−</button><span id="lb-zoom"></span><button id="lb-in" title="放大 (+)">+</button><button id="lb-fit" title="按宽度铺满 (0)">⤢</button><button id="lb-100" title="原尺寸 1:1 (1)">1:1</button>
      <span class="lb-sep"></span><button id="lb-close" title="关闭 (ESC)">✕</button>
    </div>
  </div>
  <div class="lb-grid" id="lb-grid"></div>
  <div class="lb-thumbs" id="lb-thumbs"></div>
  <div class="lb-hint">参照 / 本工程 / 差异图按宽度铺满、上下拖动查看 · 滚轮或按钮缩放 · 1:1 原尺寸 · 双击按宽度复位 · 点缩略图或 ← → 切场景 · ESC 关闭</div>
</div>
<script>
(function(){
  var lb=document.getElementById('lb'), grid=document.getElementById('lb-grid');
  var title=document.getElementById('lb-title'), meta=document.getElementById('lb-meta'), count=document.getElementById('lb-count');
  var zoom=document.getElementById('lb-zoom'), thumbs=document.getElementById('lb-thumbs');
  var groups={}, order=[], cur=0, imgs=[];
  var scale=1, tx=0, ty=0, dragging=false, sx=0, sy=0, mx=40, my=40;
  var FIX=JSON.parse(document.getElementById('props-fixtures').textContent);
  function collect(){
    [].slice.call(document.querySelectorAll('.zoomable')).forEach(function(im){
      var g=im.getAttribute('data-group');
      if(!groups[g]){groups[g]={scene:im.getAttribute('data-scene')||'',variant:im.getAttribute('data-variant')||'',why:im.getAttribute('data-why')||'',note:im.getAttribute('data-note')||'',fix:im.getAttribute('data-fix')||'',items:[]};order.push(g);}
      groups[g].items.push(im);
    });
  }
  function copyText(text, btn){
    var done=function(){var old=btn.getAttribute('data-label')||btn.textContent;btn.setAttribute('data-label',old);btn.textContent='已复制 ✓';btn.classList.add('done');setTimeout(function(){btn.textContent=old;btn.classList.remove('done');},1500);};
    var fallback=function(){
      var ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();
      try{document.execCommand('copy');done();}catch(err){window.prompt('复制失败，请手动复制：',text);}
      document.body.removeChild(ta);
    };
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done,fallback);}
    else fallback();
  }
  document.addEventListener('click',function(e){
    var t=e.target;
    if(!t||!t.classList||!t.classList.contains('copy-fix'))return;
    e.stopPropagation();
    var k=t.getAttribute('data-fix');
    var fix=k==='base'?FIX.base:FIX.items[+k];
    if(!fix){window.alert('该场景没有可复制的模板配置');return;}
    copyText(JSON.stringify(fix,null,2),t);
  });
  function applyZoom(){imgs.forEach(function(im){if(im)im.style.transform='translate('+tx+'px,'+ty+'px) scale('+scale+')';});zoom.textContent=Math.round(scale*100)+'%';}
  function zoomAt(factor,ax,ay){var px=(ax-tx)/scale,py=(ay-ty)/scale;scale=Math.max(.5,Math.min(8,scale*factor));tx=ax-px*scale;ty=ay-py*scale;applyZoom();}
  // 按栏宽铺满：不按整页高度压缩，竖向超出部分由拖动查看（三栏同步平移）
  function fit(){
    var first=imgs.filter(Boolean)[0];
    var vw=first&&first.parentElement?first.parentElement.clientWidth:0;
    var nw=first&&first.naturalWidth?first.naturalWidth:0;
    scale=(vw&&nw)?vw/nw:1;
    tx=0;ty=0;applyZoom();
  }
  function show(i){
    if(!order.length)return;cur=(i+order.length)%order.length;
    var g=order[cur],info=groups[g];
    title.textContent=info.scene;
    // 标题栏显示被测属性值；场景说明/扰动原因放到副标题，鼠标悬停看完整说明
    var bits=[];
    if(info.variant)bits.push('属性值 <b>'+info.variant+'</b>');
    if(info.why)bits.push(info.why);
    meta.innerHTML=bits.join(' · ');
    meta.title=(info.note?info.note+'\\n':'')+(info.variant?'属性值：'+info.variant+'\\n':'')+(info.why?'扰动：'+info.why:'');
    count.textContent=(cur+1)+' / '+order.length;
    document.getElementById('lb-copy').setAttribute('data-fix',info.fix);
    grid.innerHTML='';imgs=[];
    var slots=[[0,'参照实现'],[1,'本工程'],[2,'差异图（红=不同）']];
    slots.forEach(function(slot){
      var im=info.items.filter(function(x){return +x.getAttribute('data-idx')===slot[0];})[0];
      var stage=document.createElement('div');stage.className='lb-stage';
      var cap=document.createElement('div');cap.className='lb-cap'+(slot[0]===2?' diff':'');cap.textContent=slot[1];
      var view=document.createElement('div');view.className='lb-view';
      if(im){var pic=document.createElement('img');pic.className='lb-img';pic.src=im.src;pic.alt=slot[1];view.appendChild(pic);imgs[slot[0]]=pic;}
      else{var empty=document.createElement('div');empty.className='lb-empty';empty.textContent='（无）';view.appendChild(empty);imgs[slot[0]]=null;}
      stage.appendChild(cap);stage.appendChild(view);grid.appendChild(stage);
    });
    var snap=cur;
    imgs.forEach(function(pic){if(pic&&!pic.complete)pic.onload=function(){if(cur===snap)fit();};});
    fit();thumbs.innerHTML='';
    order.forEach(function(g2,k){var rep=groups[g2].items[0];var t=document.createElement('img');t.src=rep.src;t.alt=groups[g2].scene;t.className=(k===cur?'act':'');(function(kk){t.onclick=function(){show(kk);};})(k);thumbs.appendChild(t);});
  }
  function open(im){if(!order.length)collect();var g=im.getAttribute('data-group');lb.classList.add('on');document.body.style.overflow='hidden';show(order.indexOf(g));}
  function close(){lb.classList.remove('on');document.body.style.overflow='';grid.innerHTML='';imgs=[];fit();}
  document.addEventListener('click',function(e){var t=e.target;if(t&&t.classList&&t.classList.contains('zoomable'))open(t);});
  document.getElementById('lb-close').onclick=close;
  document.getElementById('lb-prev').onclick=function(){show(cur-1)};
  document.getElementById('lb-next').onclick=function(){show(cur+1)};
  document.getElementById('lb-out').onclick=function(){zoomAt(.8,40,40)};
  document.getElementById('lb-in').onclick=function(){zoomAt(1.25,40,40)};
  document.getElementById('lb-fit').onclick=fit;
  document.getElementById('lb-100').onclick=function(){scale=1;tx=0;ty=0;applyZoom();};
  lb.addEventListener('click',function(e){if(e.target===lb)close();});
  grid.addEventListener('dblclick',fit);
  grid.addEventListener('mousedown',function(e){if(!e.target.classList||!e.target.classList.contains('lb-img'))return;dragging=true;sx=e.clientX-tx;sy=e.clientY-ty;imgs.forEach(function(im){if(im)im.classList.add('drag');});e.preventDefault();});
  document.addEventListener('mousemove',function(e){mx=e.clientX;my=e.clientY;if(dragging){tx=e.clientX-sx;ty=e.clientY-sy;applyZoom();}});
  document.addEventListener('mouseup',function(){dragging=false;imgs.forEach(function(im){if(im)im.classList.remove('drag');});});
  grid.addEventListener('wheel',function(e){e.preventDefault();zoomAt(e.deltaY<0?1.25:.8,mx,my);},{passive:false});
  document.addEventListener('keydown',function(e){if(!lb.classList.contains('on'))return;if(e.key==='Escape')close();else if(e.key==='ArrowLeft')show(cur-1);else if(e.key==='ArrowRight')show(cur+1);else if(e.key==='+'||e.key==='=')zoomAt(1.25,40,40);else if(e.key==='-')zoomAt(.8,40,40);else if(e.key==='0')fit();else if(e.key==='1'){scale=1;tx=0;ty=0;applyZoom();}});
  collect();
})();
</script>
</body></html>`;
}
