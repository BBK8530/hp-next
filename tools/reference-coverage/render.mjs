import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRANCHES } from './branches.mjs';
import { CONTROL_LABEL, fmtSaved } from './facts.mjs';


const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.REF_COVERAGE_OUT || '.tmp/reference-coverage';
const ALL_VALUES = process.env.PROPS_ALL_VALUES_OUT || '.tmp/props-all-values';
const ID_FILE = path.join(HERE, 'ids.json');
const REVIEWED_FILE = path.join(HERE, 'reviewed.json');
const REPORT_FILE = path.join(HERE, 'report.html');
const props = JSON.parse(fs.readFileSync(`${OUT}/props-audit.json`, 'utf8'));
const values = JSON.parse(fs.readFileSync(`${OUT}/values-audit.json`, 'utf8'));
const valByKey = new Map(values.map(v => [`${v.type}.${v.name}`, v]));
const fmtVal = (v, label) => {
  const s = String(v ?? '');
  const t = String(label ?? '').trim();
  if (!s) return t || '默认';
  return t && t !== s ? `${t}(${s})` : s;
};
const i18n = JSON.parse(fs.readFileSync(`${OUT}/ref-i18n.json`, 'utf8'));

// 收集全值枚举差异
const diffs = [];
for (const d of fs.existsSync(ALL_VALUES) ? fs.readdirSync(ALL_VALUES) : []) {
  try {
    const r = JSON.parse(fs.readFileSync(`${ALL_VALUES}/${d}/report.json`, 'utf8'));
    for (const x of r.results) if (x.status === 'diff') diffs.push({ type: d, key: x.key, variant: String(x.variant), ratio: x.ratio, detail: x.detail || '' });
  } catch {}
}
const diffByKey = new Map();
for (const d of diffs) {
  const k = `${d.type}.${d.key}`;
  if (!diffByKey.has(k)) diffByKey.set(k, []);
  diffByKey.get(k).push(d);
}

// 稳定编号旧表：取值分支行只按已有编号生成，避免新增选项把编号挤走
let idMap = {};
try { idMap = JSON.parse(fs.readFileSync(ID_FILE, 'utf8')); } catch {}

const rows = [];
// 属性逐项（283 条）
for (const p of props) {
  const key = `${p.type}.${p.name}`;
  const ds = diffByKey.get(key) ?? [];
  let status = p.locs.length ? '有' : '无';
  let note = p.mineTab?.startsWith('页面设置')
    ? '页面设置面板'
    : (p.mineKey ? `本工程 schema：${p.mineKey}` : '不在元素属性表，见代码分支清单');
  if (p.name === 'transform') { status = '无'; note = '参照未下线前的 CSS transform 字段；本工程用 rotate 数字角度，不读写 transform 字符串'; }
  if (ds.length) { status = '部分'; note += `；全值枚举 ${ds.length} 处差异：${ds.map(d => `${String(d.variant).slice(0, 28)}(${(d.ratio * 100).toFixed(2)}%)`).join('、')}`; }
  const myDisplay = p.mineValues.length
    ? p.mineValues.map(v => v.display).join(' / ')
    : (p.mineControl?.type === 'group' ? '一组控件'
      : (p.type === 'panel' && p.mineControl?.type === 'text' ? '文本框'
        : (CONTROL_LABEL[p.mineControl?.type] ?? '未使用')));
  const refDisplay = p.refValues.length
    ? p.refValues.map(v => v.display).join(' / ')
    : (CONTROL_LABEL[p.refControl] ?? '未识别控件');
  // 下拉里的值和真正保存进模板的值不一样时，把两边保存的值都列出来
  const plain = (o, s) => s != null && s === (String(o.value ?? '') === '' ? '未设置' : String(o.value));
  const converted = p.refValues.some(v => v.saved != null && !plain(v, v.saved))
    || p.mineValues.some(v => v.saved != null && !plain(v, v.saved));
  const showSaved = s => s === '' ? '""' : fmtSaved(s);
  const refSaved = p.refValues.filter(v => v.saved != null).map(v => `${v.display}→${showSaved(v.saved)}`);
  const mySaved = p.mineValues.filter(v => v.saved != null).map(v => `${v.display}→${showSaved(v.saved)}`);
  const savedText = converted && refSaved.length && mySaved.length
    ? `；保存值：参照 ${refSaved.join(' / ')}；保存值：本工程 ${mySaved.join(' / ')}`
    : '';
  rows.push({
    idKey: `prop:${key}`,
    domain: `属性 · ${p.type}`,
    ref: `hiprint.config.js ${key}`,
    branch: `属性 ${p.name}；参照：${refDisplay}；本工程：${myDisplay}${savedText}`,
    mine: p.locs.slice(0, 3).join('、'),
    status,
    note,
  });
  // 有固定档位的属性，逐值核对一行（只按已有编号生成）
  if (idMap[`val:${key}`] && p.refValues.length && p.type !== 'panel') {
    const mineVals = (valByKey.get(key)?.mineValues ?? []).filter(Boolean);
    const missing = p.refValues.map(v => String(v.value ?? '')).filter(v => v !== '' && !mineVals.includes(v));
    const isNumberCover = p.mineControl?.type === 'number';
    const isDynamic = ['fontFamily', 'dataType', 'src', 'field', 'paperNumberFormat', 'watermarkOptions', 'tableSummaryNumFormat'].includes(p.name);
    const covered = missing.length === 0 || isNumberCover || isDynamic;
    const note = isNumberCover
      ? '本工程用自由数字输入，覆盖参照全部档位'
      : isDynamic
        ? '候选项由字体表 / 字段字典 / 条码库动态生成，见 controlOf'
        : (missing.length ? `本工程缺少取值：${missing.join('、')}` : '');
    rows.push({
      idKey: `val:${key}`,
      domain: `取值分支 · ${p.type}`,
      ref: `optionItem ${p.name} createTarget`,
      branch: `参照取值 ${refDisplay}；本工程取值 ${myDisplay}`,
      mine: p.locs.slice(0, 2).join('、'),
      status: covered ? '有' : '部分',
      note,
    });
  }
}

// 代码分支：套用按源码核实后的位置与说明修正
let branchFixes = {};
try { branchFixes = JSON.parse(fs.readFileSync(path.join(HERE, 'branch-fixes.json'), 'utf8')); } catch {}
BRANCHES.forEach(([domain, ref, branch, mine, status, note], bi) => {
  const fix = branchFixes[`branch:${bi}`] ?? branchFixes[idMap[`branch:${bi}`]] ?? {};
  rows.push({
    idKey: `branch:${bi}`,
    domain,
    ref: fix.ref ?? ref,
    branch: fix.branch ?? branch,
    mine: fix.mine ?? mine,
    status: fix.status ?? status,
    note: fix.note ?? note,
  });
});

// 界面文案：扫描本工程源码字符串（去掉注释），给出准确状态和文件行号
function stringsOf(src) {
  const found = [];
  let i = 0, line = 1;
  while (i < src.length) {
    const ch = src[i], next = src[i + 1];
    if (ch === '\n') { line++; i++; continue; }
    if (ch === '/' && next === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
      i += 2; continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch, startLine = line; let s = ''; i++;
      while (i < src.length && src[i] !== q) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '\n') line++;
        s += src[i++];
      }
      i++;
      if (s.trim()) found.push({ text: s, line: startLine });
      continue;
    }
    i++;
  }
  return found;
}
const tsFiles = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.ts')) tsFiles.push(p);
  }
};
walk('packages');
const allStr = [];
for (const f of tsFiles) {
  for (const s of stringsOf(fs.readFileSync(f, 'utf8'))) {
    allStr.push({ file: f.replace(/\\/g, '/'), line: s.line, text: s.text });
  }
}
const texts = [...new Set(i18n.map(x => x.text))];
for (const t of texts) {
  const hits = allStr.filter(s => s.text === t || s.text.includes(t));
  const exact = allStr.filter(s => s.text.trim() === t);
  const locs = (exact.length ? exact : hits).slice(0, 3).map(h => `${h.file}:${h.line}`);
  const commentOnly = hits.length ? [] : tsFiles.filter(f => fs.readFileSync(f, 'utf8').includes(t)).map(f => f.replace(/\\/g, '/'));
  rows.push({
    idKey: `i18n:${t}`,
    domain: '界面文案',
    ref: `i18n.__("${t}")`,
    branch: '参照界面标签 / 下拉选项 / 提示语',
    mine: locs.length ? locs.join('、') : (commentOnly.length ? `仅注释：${commentOnly.slice(0, 2).join('、')}` : '无同名文案'),
    status: hits.length ? '有' : '部分',
    note: hits.length ? '' : (commentOnly.length ? '只出现在注释里，界面上没有这行字' : '本工程源码里找不到这行字'),
  });
}

// 稳定编号：C-0001…，只按每行的固定身份派号，改文案或源码行号都不影响编号
let maxId = 0;
for (const id of Object.values(idMap)) {
  const n = Number(String(id).replace(/^C-/, ''));
  if (Number.isFinite(n) && n > maxId) maxId = n;
}
const used = new Set();
const nextId = () => {
  let id;
  do { id = `C-${String(++maxId).padStart(4, '0')}`; } while (used.has(id));
  return id;
};
const newIdMap = {};
for (const r of rows) {
  const key = r.idKey;
  r.id = idMap[key] && !used.has(idMap[key]) ? idMap[key] : nextId();
  used.add(r.id);
  newIdMap[key] = r.id;
}
fs.writeFileSync(ID_FILE, JSON.stringify(newIdMap, null, 2));

let reviewed = new Set();
try {
  const raw = JSON.parse(fs.readFileSync(REVIEWED_FILE, 'utf8'));
  reviewed = new Set(Array.isArray(raw) ? raw : Object.keys(raw).filter((k) => raw[k]));
} catch {}

const count = { 有: 0, 部分: 0, 无: 0, 不适用: 0 };
for (const r of rows) count[r.status] = (count[r.status] ?? 0) + 1;
const byDomain = {};
for (const r of rows) {
  const d = r.domain.startsWith('属性 · ') ? '属性逐项（283）' : r.domain;
  byDomain[d] ??= { 有: 0, 部分: 0, 无: 0 };
  byDomain[d][r.status] = (byDomain[d][r.status] ?? 0) + 1;
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// 分支说明按「参照 / 本工程 / 保存值」分行，长说明不再挤成一串
const fmtBranch = (s) => esc(s)
  .replace(/^(属性 [^；]+)；/, '<strong>$1</strong>；')
  .replace(/；(?=(参照|本工程|保存值)(：|取值))/g, '<br>');
const tr = (r, i) => `<tr id="${esc(r.id)}" data-id="${esc(r.id)}" data-status="${esc(r.status)}" data-domain="${esc(r.domain)}" data-reviewed="${reviewed.has(r.id) ? '1' : '0'}" data-i="${i}">
  <td><button type="button" class="idbtn" data-copy="${esc(r.id)}" title="点击复制编号">${esc(r.id)}</button></td>
  <td>${esc(r.domain)}</td><td><code>${esc(r.ref)}</code></td><td>${fmtBranch(r.branch)}</td>
  <td><code>${esc(r.mine)}</code></td><td><span class="badge s-${esc(r.status)}">${esc(r.status)}</span></td>
  <td>${esc(r.note)}</td><td class="rv"><input type="checkbox" class="rvchk" data-id="${esc(r.id)}"${reviewed.has(r.id) ? ' checked' : ''} title="标记已核对"></td></tr>`;

const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>参照功能逐分支核对清单</title>
<style>
body{font:13px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;margin:0;color:#222;background:#f6f7f9}
header{position:sticky;top:0;background:#fff;border-bottom:1px solid #dfe3e8;padding:14px 20px;z-index:2}
h1{margin:0 0 6px;font-size:19px}.sub{color:#666;margin-bottom:10px}
.controls{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
input:not([type=checkbox]),select{padding:6px 10px;border:1px solid #ccd3dc;border-radius:5px;font-size:13px}
input:not([type=checkbox]){flex:1;min-width:220px}.stat{color:#555}
table{border-collapse:collapse;table-layout:fixed;width:100%;background:#fff}
col.c-id{width:6%}col.c-domain{width:8%}col.c-ref{width:15%}col.c-branch{width:31%}col.c-mine{width:15%}col.c-status{width:5%}col.c-note{width:15%}col.c-rv{width:5%}
th,td{border-bottom:1px solid #e7ebef;padding:7px 10px;text-align:left;vertical-align:top;overflow-wrap:anywhere;word-break:break-word}
th{background:#eef2f6;position:sticky;top:160px;z-index:1;white-space:nowrap}
code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11.5px;color:#334;overflow-wrap:anywhere;word-break:break-word}
.idbtn{font:inherit;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11.5px;color:#1d4ed8;background:#eff6ff;border:1px solid #dbeafe;border-radius:4px;padding:1px 6px;cursor:pointer;white-space:nowrap}
.idbtn:hover{background:#dbeafe}.idbtn.copied{background:#dcfce7;border-color:#bbf7d0;color:#166534}
.rv{text-align:center}.rvchk{flex:none;min-width:0;margin:0;padding:0;width:15px;height:15px;cursor:pointer}
.btn{font:inherit;font-size:12px;padding:6px 10px;border:1px solid #ccd3dc;border-radius:5px;background:#fff;color:#222;cursor:pointer}
.btn:hover{background:#f0f4f8}.hint{color:#666;font-size:12px;width:100%;margin:2px 0}
.badge{display:inline-block;padding:1px 7px;border-radius:9px;font-size:11px;white-space:nowrap}
.s-有{background:#e3f6e8;color:#1c7a3c}.s-部分{background:#fff3d6;color:#9a6100}.s-无{background:#fde8e8;color:#b42318}.s-不适用{background:#eceff3;color:#667}
tr:hover td{background:#f9fbfd}
</style></head><body>
<header><h1>参照代码逐分支核对清单</h1>
<div class="sub">共 ${rows.length} 条：属性逐项 ${props.length} · 代码逻辑分支 ${BRANCHES.length} · 界面文案 ${texts.length}。状态：有 ${count['有']} · 部分 ${count['部分']} · 无 ${count['无']}。每条有稳定唯一编号（如 <code>C-0001</code>），反馈时给出编号即可精确定位；点击编号可复制</div>
<div class="controls">
<input id="q" placeholder="输入编号（如 C-0427）或搜索属性名、参照位置、本工程文件、说明…">
<select id="st"><option value="">全部状态</option><option>有</option><option>部分</option><option>无</option></select>
<select id="dm"><option value="">全部分类</option>${Object.keys(byDomain).map(d => `<option>${esc(d)}</option>`).join('')}</select>
<select id="rv"><option value="">全部核对</option><option>已核对</option><option>未核对</option></select>
<span class="stat" id="shown"></span><span class="stat" id="rvstat"></span>
<button type="button" class="btn" id="download">下载 reviewed.json</button>
<button type="button" class="btn" id="copyall">复制核对结果</button>
<div class="hint" id="hint">勾选后下载或复制，覆盖 tools/reference-coverage/reviewed.json 并提交 git</div>
</div></header>
<table><colgroup><col class="c-id"><col class="c-domain"><col class="c-ref"><col class="c-branch"><col class="c-mine"><col class="c-status"><col class="c-note"><col class="c-rv"></colgroup><thead><tr><th>编号</th><th>分类</th><th>参照位置</th><th>分支说明</th><th>本工程位置</th><th>状态</th><th>说明</th><th>已核对</th></tr></thead>
<tbody id="body">${rows.map(tr).join('')}</tbody></table>
<script>
const q=document.getElementById('q'),st=document.getElementById('st'),dm=document.getElementById('dm'),rv=document.getElementById('rv'),shown=document.getElementById('shown'),rvstat=document.getElementById('rvstat'),hint=document.getElementById('hint');
const trs=[...document.querySelectorAll('#body tr')],chks=[...document.querySelectorAll('.rvchk')];
const checkedIds=()=>chks.filter(c=>c.checked).map(c=>c.dataset.id);
function apply(){let n=0;const s=q.value.toLowerCase();for(const r of trs){
  const ok=(!s||r.textContent.toLowerCase().includes(s))&&(!st.value||r.dataset.status===st.value)&&(!dm.value||r.dataset.domain===dm.value)&&(!rv.value||r.dataset.reviewed===(rv.value==='已核对'?'1':'0'));
  r.style.display=ok?'':'none';if(ok)n++;}shown.textContent='显示 '+n+' / '+trs.length;}
function updateRv(){for(const r of trs)r.dataset.reviewed=r.querySelector('.rvchk').checked?'1':'0';rvstat.textContent='已核对 '+checkedIds().length+' / '+trs.length;apply();}
q.addEventListener('input',apply);st.addEventListener('change',apply);dm.addEventListener('change',apply);rv.addEventListener('change',apply);
document.getElementById('body').addEventListener('change',e=>{if(e.target.classList.contains('rvchk'))updateRv();});
document.getElementById('body').addEventListener('click',e=>{
  const b=e.target.closest('[data-copy]');if(!b)return;
  navigator.clipboard&&navigator.clipboard.writeText(b.dataset.copy);
  b.classList.add('copied');setTimeout(()=>b.classList.remove('copied'),800);
});
const reviewJson=()=>JSON.stringify(checkedIds(),null,2)+'\\n';
document.getElementById('download').addEventListener('click',()=>{
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([reviewJson()],{type:'application/json'}));
  a.download='reviewed.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  hint.textContent='已下载 reviewed.json，覆盖 tools/reference-coverage/reviewed.json 后提交 git';
});
document.getElementById('copyall').addEventListener('click',async()=>{
  try{await navigator.clipboard.writeText(reviewJson());hint.textContent='已复制核对结果，粘贴到 tools/reference-coverage/reviewed.json 后提交 git';}
  catch{hint.textContent='复制失败，请用下载按钮';}
});
updateRv();
const syncHeader=()=>{const h=document.querySelector('header').getBoundingClientRect().height;for(const t of document.querySelectorAll('thead th'))t.style.top=h+'px';};
syncHeader();addEventListener('resize',syncHeader);
</script></body></html>`;

fs.writeFileSync(REPORT_FILE, html);
fs.writeFileSync(`${OUT}/report.html`, html);
fs.writeFileSync(`${OUT}/summary.json`, JSON.stringify({ total: rows.length, count, byDomain, gaps: rows.filter(r => r.status !== '有'), reviewed: reviewed.size }, null, 2));
console.log('rows', rows.length, count, 'reviewed', reviewed.size);
console.log('domains', Object.keys(byDomain).length);
console.log('gaps', rows.filter(r => r.status !== '有').length);
