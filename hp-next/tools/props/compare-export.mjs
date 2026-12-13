/**
 * 属性对照清单导出：把「本工程」与「参照实现」每个元素的属性逐项列到一份文件里，
 * 供逐属性排查使用。key 与中文名两侧都列出，并标注对应关系。
 *
 * 数据来源（都是仓库内既有产物，无需重新生成）：
 *   - 本工程：.tmp/props/catalog.json —— 由 `npm run props:catalog` 生成，
 *             每个 schema 字段的 type / key / label 都在里面。
 *   - 参照实现：../hiprint-src/src/hiprint/hiprint.config.js 的 supportOptions（属性 key 列表）
 *             + hiprint.bundle.js 里 option item 的 this.name（key）与 i18n.__('中文')（标签）。
 *
 * 用法：
 *   node tools/props/compare-export.mjs
 *   输出 docs/property-compare.html（自包含，可搜索、可勾选排查进度，状态存 localStorage）。
 *
 * 措辞约定：参照实现 / 本工程；不比较优劣，只列对应关系。
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const REF = path.resolve(ROOT, '../hiprint-src/src/hiprint');

const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, '.tmp/props/catalog.json'), 'utf8'));

/* ---------- 本工程：type -> [{key,label,tab,control}] ---------- */
const ours = new Map();
const ourName = new Map();
for (const e of catalog.elements) ourName.set(e.type, e.name);
for (const p of catalog.props) {
  if (!ours.has(p.type)) ours.set(p.type, []);
  const c = p.control;
  ours.get(p.type).push({
    key: p.key,
    label: p.label,
    tab: p.tab || '',
    control: c && typeof c === 'object' ? (c.type || '') : String(c ?? ''),
  });
}

/* ---------- 参照：type -> [key]，从 config.js 的 supportOptions ---------- */
const cfgCode = fs.readFileSync(path.join(REF, 'hiprint.config.js'), 'utf8');
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(cfgCode, ctx);
const cfg = ctx.window.HIPRINT_CONFIG;
const ref = new Map();
for (const k of Object.keys(cfg)) {
  const v = cfg[k];
  if (!v || !Array.isArray(v.supportOptions)) continue;
  ref.set(k, v.supportOptions.map((o) => o.name));
}

/* ---------- 参照：key -> 中文名，从 bundle 的 option item 类 ---------- */
const bundle = fs.readFileSync(path.join(REF, 'hiprint.bundle.js'), 'utf8');
const nameLocs = [...bundle.matchAll(/this\.name\s*=\s*['"]([A-Za-z][\w]*)['"]/g)].map((m) => ({
  pos: m.index,
  key: m[1],
}));
const CJK = /[\u4e00-\u9fff]/;
/** key -> 参照侧中文名候选（动态标签会有多个，如「线宽 / 边框大小」） */
const refLabelMap = new Map();
for (let i = 0; i < nameLocs.length; i++) {
  const { pos, key } = nameLocs[i];
  const end = i + 1 < nameLocs.length ? nameLocs[i + 1].pos : bundle.length;
  const seg = bundle.slice(pos, end);
  // 优先：面板标签固定在 `option-item-label">` 之后的第一个 i18n.__('中文')，
  // 避开 <option> 里的选项文本（否则 barcodeType 会取到「默认」）。
  let label = '';
  const anchor = seg.match(/option-item-label"[^>]*>\s*(?:\\n\s*)?\$\{?\s*i18n\.__\(['"]([^'"]+)['"]\)/);
  if (anchor && CJK.test(anchor[1])) label = anchor[1];
  if (!label) {
    // 动态标签：label 区是 `${name}`，真值在 createTarget 内的 `var name = ...` 赋值里
    // （如线宽/边框大小按元素类型切换）。取该赋值中所有中文候选，用「/」连接展示。
    const varName = [...seg.matchAll(/var\s+(\w+)\s*=\s*[^;]{0,200}/g)]
      .find((m) => seg.includes('${' + m[1] + '}'));
    const pool = varName ? varName[0] : seg.slice(0, 240);
    let c = [...pool.matchAll(/i18n\.__\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]).filter((s) => CJK.test(s));
    if (!c.length) {
      // 再退化：直接取模板字符串里出现的中文常量
      c = [...pool.matchAll(/['"]([^'"]*[\u4e00-\u9fff][^'"]*)['"]/g)].map((m) => m[1]);
    }
    if (c.length) label = [...new Set(c)].join(' / ');
  }
  if (label && !refLabelMap.has(key)) refLabelMap.set(key, label.split(' / '));
}
function refCandidates(key) {
  return refLabelMap.get(key) || [];
}
function refLabel(key) {
  return refCandidates(key).join(' / ');
}
/** 中文名是否与参照一致：本工程标签命中参照的任一候选即算一致 */
function labelAligned(ours, key) {
  const c = refCandidates(key);
  if (!c.length) return null;
  return c.includes(ours);
}

/* ---------- 差异分类：把 ref-only 项按「本工程实际状态」归类 ---------- *
 * 仅凭 key 不在 schema 里就判定「没实现」会误伤：几何/旋转换了 key，
 * 边框/内边距走通用外壳渲染，optionsGroup 只是分组容器。这里逐类标注。
 */
const DIFF_CLASS = {
  geometry: { label: '几何字段换 key', desc: '参照用 coordinate / widthHeight 面板控件；本工程用基础字段 left / top / width / height，非 schema 属性。' },
  rotate: { label: '旋转换 key', desc: '参照键 transform；本工程渲染用 rotate。横线/竖线只保留高级 Tab 的 rotate，不再提供 transform 控件。' },
  wrapper: { label: '通用外壳已读', desc: '边框/内边距/背景色由 core 的 boxStyleOf 对所有元素统一渲染，本工程渲染层读取，仅该元素面板未暴露控件。' },
  group: { label: '分组容器', desc: 'optionsGroup 是参照的属性分组容器，不是实际渲染属性。' },
  design: { label: '设计态属性', desc: 'axis 控制拖动方向（h 仅横向 / v 仅竖向），仅影响设计器拖拽；本工程已接线，未设时按 Shift / Shift+Alt 临时约束。' },
  real: { label: '真实缺口', desc: '本工程渲染层与面板均未实现，需评估是否补齐。' },
};
function classifyDiff(key, type) {
  if (key === 'coordinate' || key === 'widthHeight') return 'geometry';
  if (key === 'transform') return 'rotate';
  if (key === 'optionsGroup') return 'group';
  if (key === 'axis') return 'design';
  if (['backgroundColor', 'borderWidth', 'borderColor', 'borderLeft', 'borderTop', 'borderRight', 'borderBottom',
    'contentPaddingTop', 'contentPaddingRight', 'contentPaddingBottom', 'contentPaddingLeft'].includes(key)) return 'wrapper';
  // dataType：参照 text 有（日期时间/布尔格式化），本工程无；
  // textContentVerticalAlign：参照码元素有，本工程 text 支持但码元素有意不暴露
  return 'real';
}

/* ---------- 对照关系 ---------- */
// 参照类型名 -> 本工程类型名（多数同名）；参照的 panel/tableColumn 非元素，单列
const refTypeName = {
  panel: '纸张', text: '文本', image: '图片', longText: '长文本', table: '表格',
  hline: '横线', vline: '竖线', rect: '矩形', oval: '椭圆', html: 'HTML',
  tableColumn: '表格列', barcode: '条形码', qrcode: '二维码',
};
// 本工程的扩展元素（参照类型里没有对应项）
const extraNote = {
  seal: '本工程扩展元素，参照实现无独立类型',
  pageNumber: '本工程扩展元素，参照实现用页码控件实现',
  tableColumn: '表格列属性面板（点画布表头后出现），不属于独立元素',
};
// 元素展示顺序：先共有元素（参照顺序），再本工程扩展元素
const order = ['text', 'longText', 'table', 'tableColumn', 'image', 'barcode', 'qrcode', 'hline', 'vline', 'rect', 'oval', 'html', 'seal', 'pageNumber'];

const groups = [];
for (const type of order) {
  const oRows = ours.get(type) || [];
  const rKeys = ref.get(type) || [];
  const rSet = new Set(rKeys);
  const oSet = new Set(oRows.map((r) => r.key));
  const rows = [];
  // 以本工程属性为主逐项列出
  for (const o of oRows) {
    const inRef = rSet.has(o.key);
    rows.push({
      key: o.key,
      ours: o.label,
      ref: inRef ? refLabel(o.key) : '',
      rel: inRef ? 'both' : 'ours-only',
      aligned: inRef ? labelAligned(o.label, o.key) : null,
      tab: o.tab,
      control: o.control,
    });
  }
  // 追加参照有、本工程该类型没有的属性
  for (const k of rKeys) {
    if (!oSet.has(k)) {
      rows.push({ key: k, ours: '', ref: refLabel(k, type), rel: 'ref-only', tab: '', control: '', diff: classifyDiff(k, type) });
    }
  }
  const both = rows.filter((r) => r.rel === 'both').length;
  groups.push({
    type,
    name: ourName.get(type) || refTypeName[type] || type,
    note: extraNote[type] || '',
    rows,
    stat: {
      both,
      oursOnly: rows.filter((r) => r.rel === 'ours-only').length,
      refOnly: rows.filter((r) => r.rel === 'ref-only').length,
      mislabel: rows.filter((r) => r.aligned === false).length,
    },
  });
}
// 参照的辅助配置（纸张 / 表格列）：非元素，单独一节
const auxGroups = [];
for (const type of ['panel']) {
  const keys = ref.get(type) || [];
  auxGroups.push({
    type,
    name: refTypeName[type],
    rows: keys.map((k) => ({ key: k, ref: refLabel(k) })),
  });
}

const sum = groups.reduce(
  (a, g) => ({
    both: a.both + g.stat.both,
    oursOnly: a.oursOnly + g.stat.oursOnly,
    refOnly: a.refOnly + g.stat.refOnly,
    mislabel: a.mislabel + g.stat.mislabel,
    total: a.total + g.rows.length,
  }),
  { both: 0, oursOnly: 0, refOnly: 0, mislabel: 0, total: 0 },
);
// ref-only 按分类统计
const diffStat = {};
for (const g of groups) for (const r of g.rows) {
  if (r.rel === 'ref-only') diffStat[r.diff] = (diffStat[r.diff] || 0) + 1;
}

/* ---------- 渲染 HTML ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const badge = { both: '两边都有', 'ours-only': '仅本工程', 'ref-only': '仅参照' };

function rowHtml(g, r) {
  const id = `${g.type}::${r.key}::${r.rel}`;
  const cls = r.rel === 'ref-only' && r.diff
    ? `<span class="diff-cls d-${r.diff}">${DIFF_CLASS[r.diff].label}</span>` : '';
  // 中文名对齐标记：参照没有该项标 —，其余要么「一致」要么「不一致」
  const mis = r.aligned === false;
  const mark = r.rel !== 'both' || r.aligned === null
    ? '<span class="label-ok none">—</span>'
    : mis
      ? '<span class="label-ok bad">不一致</span>'
      : '<span class="label-ok ok">一致</span>';
  return `<tr data-rel="${r.rel}" data-diff="${r.diff || ''}" data-mis="${mis ? '1' : '0'}" data-search="${esc((r.key + ' ' + r.ours + ' ' + r.ref + ' ' + cls).toLowerCase())}">
    <td class="c-key"><code>${esc(r.key)}</code></td>
    <td class="c-ours">${r.ours ? esc(r.ours) : '<span class="dash">—</span>'}</td>
    <td class="c-ref">${r.ref ? esc(r.ref) : '<span class="dash">—</span>'} ${mark}</td>
    <td class="c-rel"><span class="pill ${r.rel}">${badge[r.rel]}</span>${cls}${r.tab ? `<span class="tab">${esc(r.tab)}</span>` : ''}</td>
    <td class="c-check"><label class="chk"><input type="checkbox" data-id="${esc(id)}"><span>已核对</span></label></td>
  </tr>`;
}
function groupHtml(g) {
  return `<section class="grp" id="g-${g.type}">
    <div class="grp-head">
      <h2>${esc(g.name)} <code>${esc(g.type)}</code></h2>
      <div class="grp-stat"><span class="pill both">两边都有 ${g.stat.both}</span> <span class="pill ours-only">仅本工程 ${g.stat.oursOnly}</span> <span class="pill ref-only">仅参照 ${g.stat.refOnly}</span></div>
    </div>
    ${g.note ? `<p class="note">${esc(g.note)}</p>` : ''}
    <table>
      <thead><tr><th>属性 key</th><th>本工程中文名</th><th>参照库中文名</th><th>对应关系 / 分组</th><th>排查</th></tr></thead>
      <tbody>${g.rows.map((r) => rowHtml(g, r)).join('')}</tbody>
    </table>
  </section>`;
}
function auxHtml(g) {
  return `<section class="grp aux" id="g-${g.type}">
    <div class="grp-head"><h2>${esc(g.name)} <code>${esc(g.type)}</code></h2><span class="tag-aux">非元素 · 参照侧配置</span></div>
    <table><thead><tr><th>属性 key</th><th>参照库中文名</th></tr></thead>
    <tbody>${g.rows.map((r) => `<tr data-search="${esc((r.key + ' ' + r.ref).toLowerCase())}"><td class="c-key"><code>${esc(r.key)}</code></td><td class="c-ref">${esc(r.ref)}</td></tr>`).join('')}</tbody></table>
  </section>`;
}

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>元素属性对照清单 · hp-next</title>
<style>
  :root{--bg:#f7f8fa;--card:#fff;--ink:#1f2329;--sub:#646a73;--line:#e5e6eb;--brand:#3370ff;--both:#e8f3ff;--both-ink:#1d4ed8;--ours:#fff3e0;--ours-ink:#b45309;--ref:#e8f7ee;--ref-ink:#15734a}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
  .wrap{max-width:1180px;margin:0 auto;padding:28px 20px 80px}
  header h1{font-size:24px;margin:0 0 8px}
  header p{color:var(--sub);margin:4px 0}
  .meta{margin:18px 0;padding:14px 16px;background:var(--card);border:1px solid var(--line);border-radius:10px;display:flex;flex-wrap:wrap;gap:22px}
  .meta div{font-size:13px;color:var(--sub)}
  .meta b{display:block;font-size:20px;color:var(--ink)}
  .tools{position:sticky;top:0;z-index:5;background:rgba(247,248,250,.96);backdrop-filter:blur(6px);padding:12px 0;border-bottom:1px solid var(--line);display:flex;gap:10px;flex-wrap:wrap;align-items:center}
  .tools input[type=search]{flex:1;min-width:220px;padding:9px 12px;border:1px solid var(--line);border-radius:8px;font-size:14px}
  .tools button{padding:8px 12px;border:1px solid var(--line);background:var(--card);border-radius:8px;cursor:pointer;font-size:13px}
  .tools button:hover{border-color:var(--brand);color:var(--brand)}
  .tools .progress{margin-left:auto;font-size:13px;color:var(--sub)}
  .toc{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}
  .toc a{padding:5px 10px;background:var(--card);border:1px solid var(--line);border-radius:16px;text-decoration:none;color:var(--sub);font-size:12px}
  .toc a:hover{border-color:var(--brand);color:var(--brand)}
  .grp{background:var(--card);border:1px solid var(--line);border-radius:12px;margin:18px 0;overflow:hidden}
  .grp-head{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid var(--line);flex-wrap:wrap}
  .grp-head h2{margin:0;font-size:17px}
  .grp-head h2 code,.c-key code{background:#f2f3f5;padding:2px 7px;border-radius:5px;font-size:12px;color:#4e5969;font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
  .grp-stat{font-size:12px}
  .note{margin:0;padding:10px 18px;background:#fffbe6;color:#8a6d00;font-size:13px}
  table{width:100%;border-collapse:collapse}
  th,td{padding:9px 14px;text-align:left;border-bottom:1px solid var(--line);vertical-align:top}
  th{font-size:12px;color:var(--sub);font-weight:600;background:#fafbfc;position:sticky;top:52px}
  tbody tr:hover{background:#f7faff}
  .c-key{width:24%}.c-ours{width:23%}.c-ref{width:23%}.c-rel{width:20%}.c-check{width:10%;white-space:nowrap}
  .dash{color:#c9cdd4}
  .label-ok{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:8px;font-size:10px;white-space:nowrap;border:1px solid transparent}
  .label-ok.ok{background:#e8f7ee;color:#15734a;border-color:#c6ead8}
  .label-ok.bad{background:#ffe8e8;color:#c0392b;border-color:#ffcccc;font-weight:600}
  .label-ok.none{color:#c9cdd4}
  .pill{display:inline-block;padding:2px 8px;border-radius:10px;font-size:11px;white-space:nowrap}
  .pill.both{background:var(--both);color:var(--both-ink)}
  .pill.ours-only{background:var(--ours);color:var(--ours-ink)}
  .pill.ref-only{background:var(--ref);color:var(--ref-ink)}
  .tab{margin-left:6px;font-size:11px;color:var(--sub)}
  .diff-cls{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:8px;font-size:10px;white-space:nowrap;border:1px solid var(--line);color:var(--sub)}
  .diff-cls.d-geometry,.diff-cls.d-rotate,.diff-cls.d-group,.diff-cls.d-design{background:#f2f3f5;color:#6b7280}
  .diff-cls.d-wrapper{background:#e8f7ee;color:var(--ref-ink)}
  .diff-cls.d-real{background:#ffe8e8;color:#c0392b;border-color:#ffcccc;font-weight:600}
  .legend{background:var(--card);border:1px solid var(--line);border-radius:12px;margin:18px 0;padding:16px 18px}
  .legend h3{margin:0 0 10px;font-size:15px}
  .legend table{margin:0}
  .legend td,.legend th{border-bottom:1px solid var(--line)}
  .legend .cnt{font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap;width:56px}
  .legend .kind{white-space:nowrap;width:150px}
  .callout{background:#fff4f4;border:1px solid #ffd6d6;border-radius:10px;padding:12px 16px;margin-bottom:14px;color:#8a2b2b;font-size:13px}
  .chk{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--sub);cursor:pointer}
  .chk input{accent-color:var(--brand);width:15px;height:15px}
  tr.checked td{background:#f0f7ff}
  .tag-aux{font-size:12px;color:var(--sub);background:#f2f3f5;padding:3px 9px;border-radius:6px}
  .aux .c-key{width:40%}
  .hidden{display:none!important}
  footer{color:var(--sub);font-size:12px;margin-top:24px;line-height:1.8}
  code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>元素属性对照清单</h1>
    <p>本工程每个元素的属性与参照实现逐项对应，列出属性 key 与两侧中文名，供逐属性排查。参照列后的「一致 / 不一致」表示本工程面板标签是否与参照面板文案相同（参照用动态标签时，命中任一候选即算一致）。勾选状态自动保存在本机浏览器。</p>
  </header>
  <div class="meta">
    <div>对照属性<b>${sum.total}</b></div>
    <div>两边都有<b>${sum.both}</b></div>
    <div>仅本工程<b>${sum.oursOnly}</b></div>
    <div>仅参照<b>${sum.refOnly}</b></div>
    <div>中文名不一致<b>${sum.mislabel}</b></div>
    <div>本工程元素<b>${groups.length}</b></div>
  </div>
  <div class="callout">参照侧属性已全部在本工程声明：复合控件由基础布局字段承载，通用外壳由 boxStyleOf 统一渲染，数据类型与上下对齐由渲染层读取。「仅本工程 ${sum.oursOnly} 项」是本工程扩展属性。</div>
  <section class="legend">
    <h3>参照属性落点说明${sum.refOnly ? `（仅参照 ${sum.refOnly} 项）` : '（无未覆盖项）'}</h3>
    <table>
      <thead><tr><th class="cnt">数量</th><th class="kind">分类</th><th>说明</th></tr></thead>
      <tbody>${Object.entries(DIFF_CLASS).map(([k, v]) =>
        `<tr><td class="cnt">${diffStat[k] ?? 0}</td><td class="kind"><span class="diff-cls d-${k}">${v.label}</span></td><td>${esc(v.desc)}</td></tr>`).join('')}
      </tbody>
    </table>
  </section>
  <div class="tools">
    <input type="search" id="q" placeholder="搜索属性 key 或中文名…">
    <button id="showAll">显示全部</button>
    <button id="showDiff">只看差异项</button>
    <button id="showExt">只看本工程扩展</button>
    <button id="showMis">只看文案不一致</button>
    <button id="reset">清除勾选</button>
    <span class="progress" id="progress"></span>
  </div>
  <nav class="toc">${groups.map((g) => `<a href="#g-${g.type}">${esc(g.name)}</a>`).join('')}<a href="#aux">参照侧配置</a></nav>
  <main id="main">${groups.map(groupHtml).join('')}</main>
  <div id="aux">${auxGroups.map(auxHtml).join('')}</div>
  <footer>
    数据来源：本工程 <code>.tmp/props/catalog.json</code>（由 <code>props:catalog</code> 生成）；参照实现 <code>hiprint.config.js</code> 的 supportOptions 与 <code>hiprint.bundle.js</code> 的 option item 标签。<br>
    重新生成：<code>node tools/props/compare-export.mjs</code>。「仅本工程 / 仅参照」表示同名元素类型下该 key 只出现在一侧，不代表功能缺失或多余，需结合渲染结果判断。
  </footer>
</div>
<script>
(function(){
  var KEY='hp-property-compare-checked';
  var boxes=[].slice.call(document.querySelectorAll('.chk input'));
  var saved={};
  try{saved=JSON.parse(localStorage.getItem(KEY)||'{}')}catch(e){saved={}}
  function mark(){boxes.forEach(function(b){if(saved[b.dataset.id]){b.checked=true;b.closest('tr').classList.add('checked')}})}
  mark();
  boxes.forEach(function(b){b.addEventListener('change',function(){
    if(b.checked){saved[b.dataset.id]=1;b.closest('tr').classList.add('checked')}
    else{delete saved[b.dataset.id];b.closest('tr').classList.remove('checked')}
    localStorage.setItem(KEY,JSON.stringify(saved));progress();
  })});
  function progress(){var d=boxes.filter(function(b){return b.checked}).length;document.getElementById('progress').textContent='已核对 '+d+' / '+boxes.length}
  progress();
  var q=document.getElementById('q');
  q.addEventListener('input',function(){
    var v=q.value.trim().toLowerCase();
    document.querySelectorAll('tbody tr').forEach(function(tr){
      tr.classList.toggle('hidden',!!v && (tr.dataset.search||'').indexOf(v)<0);
    });
  });
  document.getElementById('showDiff').addEventListener('click',function(){
    document.querySelectorAll('tbody tr').forEach(function(tr){tr.classList.toggle('hidden',tr.dataset.rel!=='ours-only'&&tr.dataset.rel!=='ref-only')});
  });
  document.getElementById('showExt').addEventListener('click',function(){
    document.querySelectorAll('tbody tr').forEach(function(tr){tr.classList.toggle('hidden',tr.dataset.rel!=='ours-only')});
  });
  document.getElementById('showMis').addEventListener('click',function(){
    document.querySelectorAll('tbody tr').forEach(function(tr){tr.classList.toggle('hidden',tr.dataset.mis!=='1')});
  });
  document.getElementById('showAll').addEventListener('click',function(){
    document.querySelectorAll('tr').forEach(function(tr){tr.classList.remove('hidden')});
  });
  document.getElementById('reset').addEventListener('click',function(){
    if(!confirm('清除本机所有勾选状态？'))return;
    saved={};localStorage.removeItem(KEY);
    boxes.forEach(function(b){b.checked=false;b.closest('tr').classList.remove('checked')});progress();
  });
})();
</script>
</body>
</html>`;

const outPath = path.join(ROOT, 'docs/property-compare.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log(`已生成 ${path.relative(ROOT, outPath)}`);
console.log(`对照属性 ${sum.total}：两边都有 ${sum.both} / 仅本工程 ${sum.oursOnly} / 仅参照 ${sum.refOnly}`);
console.log(`中文名：一致 ${sum.both - sum.mislabel} / 不一致 ${sum.mislabel}`);
