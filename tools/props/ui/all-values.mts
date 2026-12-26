/**
 * 全值枚举的双引擎 UI 视觉矩阵。
 *
 * 与 tools/props/ui/run-all.mts 的区别：
 *   - 扰动值不再只抽 2 个代表值，而是把每个属性的每个可选值都测一遍
 *     （下拉枚举全部选项、开关 true/false、数字小范围全枚举 / 大范围取边界与代表值）；
 *   - 每个用例的模板 JSON 按本工程设计器的格式生成（designer.toJSON() 直接序列化 template），
 *     同时交给参照实现（new hiprint.PrintTemplate({template: json}).getHtml）和本工程打印渲染，
 *     在 print 媒体下逐页截图做像素 diff；
 *   - 报告形式与 UI 测试一致：按元素一个 report.html，卡片列每个属性每个值，
 *     按需看三栏高清大图（参照 / 本工程 / 差异图）与复制复现配置，另有总览 index.html。
 *
 * 用法：
 *   npx vite-node tools/props/ui/all-values.mts --workers=4
 *   npx vite-node tools/props/ui/all-values.mts --only=text,image
 *   npx vite-node tools/props/ui/all-values.mts --reindex
 *
 * 输出：.tmp/props-all-values/
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runElement, type CustomCase, type RunOptions } from './_core.mts';
import {
  type Scene, type Variant, SCENES, CODE_PROBES,
  PNG_PATTERN, PNG_GREEN, HTML_PROBE,
} from './_scenes.mts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const OUT = path.join(ROOT, '.tmp/props-all-values');
const argv = process.argv.slice(2);
const arg = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const ONLY = arg('only') ? arg('only')!.split(',').map((s) => s.trim()).filter(Boolean) : null;
const KEYS = arg('keys') ? arg('keys')!.split(',').map((s) => s.trim()).filter(Boolean) : null;
const WORKERS = Math.max(1, Number(arg('workers') ?? '4'));
const REINDEX = argv.includes('--reindex');

const FIELD_CANDIDATES = ['name', 'sn', 'amount', 'url', 'longText'];
const PROBE_TEXT = '属性探针 ABC';
const BORDER_VALUES = ['', 'noBorder', 'topBottomBorder', 'leftBorder', 'rightBorder', 'allBorder'];
const COLOR_VALUES = ['#ff0000', '#0000ff', '#00aa00', '#000000', '#ffffff'];
const FONT_VALUES = ['serif', 'sans-serif', 'monospace', 'SimSun', 'Microsoft YaHei'];

function round(v: number, step: number): number {
  const n = Math.round(v / step) * step;
  return Math.round(n * 1000) / 1000;
}

/** 把一个属性的每个可选值都展开成一条用例；基线值也保留一条 */
export function allValuesFor(key: string, control: any, current: unknown, type?: string): Variant[] {
  const eq = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '');
  const out: Variant[] = [];
  const push = (value: unknown, why: string) => {
    if (out.some((o) => eq(o.value, value))) return;
    out.push({ value, why });
  };
  push(current, '当前值');

  switch (control?.type) {
    case 'select': {
      const list: Array<{ label: string; value: string | number }> = control.options ?? [];
      for (const o of list) push(o.value, `select ${o.label}=${o.value}`);
      break;
    }
    case 'switch':
      push(true, 'switch true');
      push(false, 'switch false');
      break;
    case 'number': {
      const min = typeof control.min === 'number' ? control.min : 0;
      const max = typeof control.max === 'number' ? control.max : 100;
      const step = typeof control.step === 'number' && control.step > 0 ? control.step : 1;
      const span = Math.floor((max - min) / step) + 1;
      if (span <= 12) {
        // 取值范围不大时逐个枚举
        for (let v = min; v <= max + 1e-9; v += step) push(round(v, step), `number ${round(v, step)}`);
      } else {
        const mid = Math.round((min + max) / 2 / step) * step;
        const cands = [min, max, 0, min + step, max - step, mid, Number(current) || 0, (Number(current) || 0) * 2.5];
        for (const v of cands) if (v >= min && v <= max) push(round(v, step), `number ${round(v, step)}`);
      }
      break;
    }
    case 'color':
      for (const v of COLOR_VALUES) push(v, `color ${v}`);
      break;
    case 'font':
      for (const v of FONT_VALUES) push(v, `font ${v}`);
      break;
    case 'field-picker':
      for (const f of FIELD_CANDIDATES) push(f, `field ${f}`);
      break;
    case 'text':
    case 'textarea': {
      if (type === 'image' && key === 'src') {
        push(PNG_GREEN, 'src 换绿底图');
        push(PNG_PATTERN, 'src 换图案图');
      } else if (/Border$/.test(key)) {
        for (const v of BORDER_VALUES) push(v, `border 枚举 ${v}`);
      } else {
        push(PROBE_TEXT, 'text 探针串');
        push('', '空串');
      }
      break;
    }
    case 'code': {
      const special = CODE_PROBES[key];
      if (special) push(special, '按签名定制的探针函数');
      const isStyler = /styler/i.test(key);
      if (type === 'image' && key === 'formatter') {
        push(`function(){return ${JSON.stringify(PNG_GREEN)}}`, 'formatter 返回绿底图地址');
      } else if (type === 'html' && key === 'formatter') {
        push(`function(){return ${JSON.stringify(HTML_PROBE)}}`, 'formatter 返回醒目 HTML');
      } else if (isStyler) {
        push('function(){return {color:"#ff0000",backgroundColor:"#ffff00"}}', 'styler 返回醒目配色');
      } else {
        push('function(){return "CODE_PROBE"}', 'formatter 返回固定串');
      }
      break;
    }
    case 'columns-editor': {
      const j = (v: unknown) => JSON.stringify(v ?? null);
      const cp = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
      const add = (value: unknown, why: string) => push(value, why);
      const raw: any[] = Array.isArray(current) && current.length ? (current as any[]) : [{ title: '列1', field: 'name', checked: true }];
      const base: any[][] = Array.isArray(raw[0]) ? (raw as any[][]) : [raw as any[]];
      const row: any[] = base[0]!;
      const seen = new Set([j(current)]);
      const localPush = (value: unknown, why: string) => {
        if (seen.has(j(value))) return;
        seen.add(j(value));
        add(value, why);
      };
      if (row[0]) { const v = cp(base); v[0]![0] = { ...v[0]![0]!, title: '列头探针XYZ' }; localPush(v, '改首列标题'); }
      if (row.length > 1) { const v = cp(base); v[0] = cp(row).slice(0, 1); localPush(v, '删列'); }
      { const v = cp(base); v[0] = [...cp(row), { title: '序号', tableTextType: 'sequence', checked: true }]; localPush(v, '加序号列'); }
      if (row.length > 1) { const v = cp(base); const last = v[0]!.length - 1; v[0]![last] = { ...v[0]![last]!, field: 'name' }; localPush(v, '末列改绑 name'); }
      break;
    }
    default:
      break;
  }
  return out;
}

const ELEMENTS: Array<{ key: string; name: string }> = [
  { key: 'text', name: '文本' },
  { key: 'longText', name: '长文本' },
  { key: 'seal', name: '电子印章' },
  { key: 'table', name: '表格' },
  { key: 'barcode', name: '条形码' },
  { key: 'qrcode', name: '二维码' },
  { key: 'image', name: '图片' },
  { key: 'hline', name: '横线' },
  { key: 'vline', name: '竖线' },
  { key: 'rect', name: '矩形' },
  { key: 'oval', name: '椭圆' },
  { key: 'html', name: 'HTML' },
  { key: 'page-lines', name: '页面/页眉页脚线' },
];

function tableCustomCases(): CustomCase[] {
  const tableScene = SCENES['table']!;
  const mergeByKey = tableScene.byKey!['rowsColumnsMerge']!;
  const mergeFn = CODE_PROBES['rowsColumnsMerge']!;
  const groupByKey = tableScene.byKey!['groupFormatter']!;
  const groupCase = (key: string, label: string, prop: 'groupFormatter' | 'groupFooterFormatter', fn: string, why: string): CustomCase => ({
    key, label, tab: '高级', note: '3 列分组表，分组函数返回不同写法',
    options: { ...tableScene.options, [prop]: fn }, variantLabel: why, why,
    printData: groupByKey.printData, typeOptions: groupByKey.typeOptions, paperFooter: 840,
  });
  return [{
    key: 'rowsColumnsMerge@options',
    label: '行/列合并函数（探针在 options）',
    tab: '高级',
    note: '与原 rowsColumnsMerge 同一探针函数，但写在 options',
    options: { ...tableScene.options, rowsColumnsMerge: mergeFn },
    variantLabel: String(mergeFn).slice(0, 30),
    why: '探针函数写在 options',
    printData: mergeByKey.printData,
    typeOptions: mergeByKey.typeOptions,
    keepInOptions: ['rowsColumnsMerge'],
    paperFooter: 840,
  },
  groupCase('groupFormatter@longText', '分组头·长文字', 'groupFormatter',
    `function(colTotal, rows, data, groupData){ return '分组头长文字：' + (groupData.grp || '') + '，用来观察第一列宽度内折行后行高怎么变化' }`, '返回普通长文字，按第一列宽度折行'),
  groupCase('groupFormatter@td', '分组头·返回 td', 'groupFormatter',
    `function(colTotal, rows, data, groupData){ return '<td>组头td::' + groupData.grp + '</td>' }`, '返回 <td> 不写 colspan'),
  groupCase('groupFormatter@td-full', '分组头·返回 td colspan=3', 'groupFormatter',
    `function(colTotal){ return '<td colspan="' + colTotal + '">整行td::' + colTotal + '</td>' }`, '返回 <td colspan=3>'),
  groupCase('groupFormatter@td-half', '分组头·返回 td colspan=2 长文字', 'groupFormatter',
    `function(colTotal){ return '<td colspan="2">两列td::' + '较长文字用来观察两列宽度内折行'.repeat(2) + '</td>' }`, '返回 <td colspan=2>'),
  groupCase('groupFormatter@tr', '分组头·返回 tr colspan=3', 'groupFormatter',
    `function(colTotal){ return '<tr><td colspan="' + colTotal + '">整行tr::' + colTotal + '</td></tr>' }`, '返回整个 <tr>'),
  groupCase('groupFormatter@tr-cells', '分组头·返回 tr 多个 td', 'groupFormatter',
    `function(){ return '<tr><td>头一</td><td>头二</td><td>头三</td></tr>' }`, '返回整个 <tr> 且自带三格'),
  groupCase('groupFooterFormatter@td-full', '分组脚·返回 td colspan=3', 'groupFooterFormatter',
    `function(colTotal, rows, data, groupData){ return '<td colspan="' + colTotal + '">组尾整行::' + groupData.grp + '</td>' }`, '组尾返回 <td colspan=3>')];
}

function pageLinesCustomCases(): CustomCase[] {
  const LONG = '这一段长文本用来把页面撑开产生多页，以便观察页眉线页脚线与分页的实际效果。'.repeat(40);
  const scene: Scene = {
    options: { left: 20, top: 40, width: 160, height: 30, title: '位置哨兵', field: 'name', fontSize: 9 },
    printData: { name: '张三', veryLong: LONG },
    extra: [{ type: 'longText', options: { left: 20, top: 20, width: 420, height: 700, field: 'veryLong', fontSize: 9 } }],
    note: '多页内容 + 位置哨兵，观察页眉页脚线对分页与落点的影响',
  };
  const out: CustomCase[] = [];
  const add = (key: string, vals: unknown[], tab: string, why: string, panelKey = key) => {
    for (const v of vals) {
      out.push({
        key, label: `${key}=${v}`, tab, note: scene.note!, options: scene.options,
        variantLabel: String(v), why, panel: { [panelKey]: v },
      });
    }
  };
  add('paperHeader', [10, 30, 60], '页眉页脚线', '页眉线位置');
  add('paperFooter', [200, 400, 780], '页眉页脚线', '页脚线位置（决定分页容量）');
  for (const key of ['firstPaperFooter', 'evenPaperFooter', 'oddPaperFooter', 'lastPaperFooter']) {
    add(key, [200, 400], '页眉页脚线', '分页页脚线');
  }
  add('topOffset', [10, 40], '页面设置', '页面级配置');
  add('leftOffset', [10, 40], '页面设置', '页面级配置');
  add('scale', [0.8, 1.2], '页面设置', '页面级配置');
  add('orient', ['landscape'], '页面设置', '页面级配置');
  add('fontFamily', ['SimSun'], '页面设置', '页面级配置');
  return out;
}

async function runOne(el: { key: string; name: string }) {
  const base: RunOptions = {
    outRoot: OUT,
    out: el.key,
    variantFn: allValuesFor,
    ...(KEYS ? { keys: KEYS } : {}),
  };
  console.log(`\n========== ${el.name} (${el.key}) ==========`);
  if (el.key === 'seal') {
    await runElement('seal', SCENES['seal']!, { ...base, refMode: 'new-only' });
  } else if (el.key === 'table') {
    await runElement('table', SCENES['table']!, { ...base, custom: tableCustomCases() });
  } else if (el.key === 'page-lines') {
    const scene: Scene = {
      options: { left: 20, top: 40, width: 160, height: 30, title: '位置哨兵', field: 'name', fontSize: 9 },
      printData: { name: '张三' },
      extra: [{ type: 'longText', options: { left: 20, top: 20, width: 420, height: 700, field: 'veryLong', fontSize: 9 } }],
      note: '多页内容 + 位置哨兵',
    };
    await runElement('text', scene, { ...base, custom: pageLinesCustomCases(), customOnly: true });
  } else {
    await runElement(el.key, SCENES[el.key]!, base);
  }
}

function writeIndex() {
  const summary = ELEMENTS.map((el) => {
    let data: any = null;
    try { data = JSON.parse(fs.readFileSync(path.join(OUT, el.key, 'report.json'), 'utf8')); } catch { /* 未跑 */ }
    const results: any[] = data?.results ?? [];
    const count = (s: string) => results.filter((r) => r.status === s).length;
    return {
      ...el, at: data?.at ?? null, total: results.length,
      ok: count('ok'), diff: count('diff'), skip: count('skip'), error: count('error'),
      diffs: results.filter((r) => r.status === 'diff').map((r) => `${r.key}(${r.variant})`),
    };
  });
  const tot = summary.reduce((a, s) => ({
    ok: a.ok + s.ok, diff: a.diff + s.diff, skip: a.skip + s.skip, error: a.error + s.error,
  }), { ok: 0, diff: 0, skip: 0, error: 0 });
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ at: new Date().toISOString(), summary, total: tot }, null, 2));
  fs.writeFileSync(path.join(OUT, 'index.html'), renderIndex(summary, tot));
  console.log(`\n========== 索引：${path.relative(ROOT, path.join(OUT, 'index.html'))} ==========`);
  console.log(`一致 ${tot.ok} · 差异 ${tot.diff} · 跳过 ${tot.skip} · 出错 ${tot.error}`);
}

function renderIndex(summary: any[], tot: any): string {
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!),
  );
  const rows = summary.map((s) => `<tr>
    <td><a href="${s.key}/report.html">${esc(s.name)}</a> <code>${esc(s.key)}</code></td>
    <td>${s.total}</td><td class="ok">${s.ok}</td><td class="diff">${s.diff}</td><td>${s.skip}</td><td>${s.error}</td>
    <td class="difflist">${esc((s.diffs ?? []).slice(0, 12).join('、'))}${s.diffs?.length > 12 ? ` 等 ${s.diffs.length} 项` : ''}</td>
  </tr>`).join('');
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>全值枚举 · 参照与本工程打印视觉矩阵</title>
<style>
:root{--fg:#1a1a1a;--bg:#fff;--mut:#6b7280;--line:#e5e7eb;--ok:#15803d;--diff:#b91c1c}
@media (prefers-color-scheme:dark){:root{--fg:#e8e8e8;--bg:#141414;--mut:#9ca3af;--line:#2c2c2c;--ok:#4ade80;--diff:#f87171}}
body{margin:0;padding:24px;font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--fg)}
h1{font-size:21px;margin:0 0 4px}.lead{color:var(--mut);margin:0 0 20px;max-width:900px}
table{border-collapse:collapse;width:100%;max-width:1200px}th,td{border-bottom:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}
th{font-size:12px;color:var(--mut);font-weight:600}code{font-size:11.5px;color:var(--mut)}
a{color:var(--ok);text-decoration:none}a:hover{text-decoration:underline}
.ok{color:var(--ok)}.diff{color:var(--diff);font-weight:600}.difflist{font-size:12px;color:var(--mut);max-width:460px}
.sum{display:flex;gap:16px;margin:0 0 18px;font-size:13px}.sum b{font-size:16px}
</style></head><body>
<h1>全值枚举 · 参照与本工程打印视觉矩阵</h1>
<p class="lead">本工程导出的模板 JSON 逐项填写每个属性的每个可选值，同时交给参照实现（vue-plugin-hiprint）与本工程在 print 媒体下打印渲染，逐页比像素。点进各元素报告看每个值的截图与差异。</p>
<div class="sum"><span>一致 <b class="ok">${tot.ok}</b></span><span>差异 <b class="diff">${tot.diff}</b></span><span>跳过 <b>${tot.skip}</b></span><span>出错 <b>${tot.error}</b></span></div>
<table><thead><tr><th>元素</th><th>用例</th><th>一致</th><th>差异</th><th>跳过</th><th>出错</th><th>差异项</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`;
}

function spawnChild(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['vite-node', path.join(import.meta.dirname, 'all-values.mts'), ...args], {
      cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32',
    });
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`子进程失败 (${code})：${args.join(' ')}`)));
  });
}

fs.mkdirSync(OUT, { recursive: true });

if (REINDEX) {
  writeIndex();
} else if (ONLY && ONLY.length === 1) {
  const el = ELEMENTS.find((e) => e.key === ONLY[0]);
  if (!el) throw new Error(`未知元素：${ONLY[0]}`);
  await runOne(el);
  writeIndex();
} else {
  const targets = ONLY ? ELEMENTS.filter((e) => ONLY.includes(e.key)) : ELEMENTS;
  if (WORKERS === 1) {
    for (const el of targets) await runOne(el);
    writeIndex();
  } else {
    const queue = [...targets];
    const worker = async () => {
      while (queue.length) {
        const el = queue.shift()!;
        await spawnChild([`--only=${el.key}`, '--workers=1', ...(KEYS ? [`--keys=${KEYS.join(',')}`] : [])]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(WORKERS, queue.length) }, worker));
    writeIndex();
  }
}
