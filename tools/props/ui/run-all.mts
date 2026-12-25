/**
 * 全元素 UI 视觉测试总入口。
 *
 * 逐个启动各元素脚本（独立 Chrome 会话，互不污染），全部跑完后生成索引报告：
 *   .tmp/props-ui/index.html   —— 按元素分，汇总一致/差异/跳过/出错，点进各元素报告
 *
 *   npx vite-node tools/props/ui/run-all.mts              # 全量
 *   npx vite-node tools/props/ui/run-all.mts --only=text,table  # 只跑指定元素
 *   npx vite-node tools/props/ui/run-all.mts --reindex     # 不重跑，按现有 report.json 重建总览
 *
 * 单个元素也可随时单独跑：npx vite-node tools/props/ui/text.mts
 * 注意：--only 只跑指定元素，但索引始终汇总全部 13 个元素（未跑到的沿用各自 report.json）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const OUT = path.join(ROOT, '.tmp/props-ui');

const ELEMENTS: Array<{ key: string; name: string; script: string }> = [
  { key: 'text', name: '文本', script: 'text.mts' },
  { key: 'longText', name: '长文本', script: 'longText.mts' },
  { key: 'seal', name: '电子印章', script: 'seal.mts' },
  { key: 'table', name: '表格', script: 'table.mts' },
  { key: 'barcode', name: '条形码', script: 'barcode.mts' },
  { key: 'qrcode', name: '二维码', script: 'qrcode.mts' },
  { key: 'image', name: '图片', script: 'image.mts' },
  { key: 'hline', name: '横线', script: 'hline.mts' },
  { key: 'vline', name: '竖线', script: 'vline.mts' },
  { key: 'rect', name: '矩形', script: 'rect.mts' },
  { key: 'oval', name: '椭圆', script: 'oval.mts' },
  { key: 'html', name: 'HTML', script: 'html.mts' },
  { key: 'page-lines', name: '页面/页眉页脚线', script: 'page-lines.mts' },
];

const argv = process.argv.slice(2);
const onlyArg = argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice(7).split(',').map((s) => s.trim()) : null;
const reindex = argv.includes('--reindex');
const targets = only ? ELEMENTS.filter((e) => only.includes(e.key)) : ELEMENTS;

fs.mkdirSync(OUT, { recursive: true });
const started = Date.now();

// --reindex 只重建索引，不启动浏览器
if (!reindex) {
  for (const el of targets) {
    console.log(`\n========== ${el.name} (${el.key}) ==========`);
    // Windows 下 npx 是 .cmd，spawnSync 需 shell:true 才能解析；路径含空格统一加引号
    const script = path.join(HERE, el.script);
    const r = spawnSync(`npx vite-node "${script}"`, {
      cwd: ROOT, stdio: 'inherit', encoding: 'utf8', shell: true,
    });
    if (r.status !== 0) {
      console.error(`[${el.key}] 脚本退出码 ${r.status}（该元素报告可能不完整）`);
    }
  }
}

// 索引始终汇总全部元素；--only 未跑到的沿用各自 report.json（报告里标注时间）
const summary = ELEMENTS.map((el) => {
  const jp = path.join(OUT, el.key, 'report.json');
  let data: any = null;
  try { data = JSON.parse(fs.readFileSync(jp, 'utf8')); } catch { /* 没跑出来 */ }
  const results = data?.results ?? [];
  const count = (s: string) => results.filter((r: any) => r.status === s).length;
  return {
    ...el,
    at: data?.at ?? null,
    total: results.length,
    ok: count('ok'), diff: count('diff'), skip: count('skip'), error: count('error'),
    diffs: results.filter((r: any) => r.status === 'diff').map((r: any) => `${r.key}(${r.variant})`),
  };
});

fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ at: new Date().toISOString(), summary }, null, 2));
fs.writeFileSync(path.join(OUT, 'index.html'), renderIndex(summary, Date.now() - started));

const tot = summary.reduce((a, s) => ({
  ok: a.ok + s.ok, diff: a.diff + s.diff, skip: a.skip + s.skip, error: a.error + s.error,
}), { ok: 0, diff: 0, skip: 0, error: 0 });
console.log(`\n========== 全部完成（${((Date.now() - started) / 1000).toFixed(0)}s）==========`);
console.log(`一致 ${tot.ok} · 差异 ${tot.diff} · 跳过 ${tot.skip} · 出错 ${tot.error}`);
console.log(`索引报告：.tmp/props-ui/index.html`);

function renderIndex(summary: any[], elapsedMs: number): string {
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!),
  );
  const rows = summary.map((s) => {
    const has = s.total > 0;
    const cls = !has ? 'na' : s.diff || s.error ? 'bad' : 'good';
    const bar = has
      ? `<div class="bar"><i style="width:${(s.ok / s.total * 100).toFixed(1)}%"></i></div>`
      : '<span class="muted">未生成</span>';
    const when = s.at ? new Date(s.at).toLocaleString('zh-CN', { hour12: false }) : '';
    const link = has
      ? `<a href="${esc(s.key)}/report.html">${esc(s.name)} <small>${esc(s.key)}</small>${when ? `<em class="when">${esc(when)}</em>` : ''}</a>`
      : `<span class="muted">${esc(s.name)} <small>${esc(s.key)}</small></span>`;
    const diffDetail = s.diffs.length
      ? `<div class="difflist">差异：${s.diffs.map((d: string) => esc(d)).join('、')}</div>`
      : '';
    return `<tr class="${cls}"><td>${link}</td><td>${s.total}</td><td class="ok">${s.ok}</td><td class="dif">${s.diff}</td><td class="mut">${s.skip}</td><td class="err">${s.error}</td><td>${bar}${diffDetail}</td></tr>`;
  }).join('');
  const t = summary.reduce((a, s) => ({ ok: a.ok + s.ok, diff: a.diff + s.diff, skip: a.skip + s.skip, error: a.error + s.error }), { ok: 0, diff: 0, skip: 0, error: 0 });
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>全元素 UI 视觉测试总览</title>
<style>
:root{--fg:#1a1a1a;--bg:#fff;--mut:#6b7280;--line:#e5e7eb;--ok:#15803d;--diff:#b91c1c;--err:#b45309}
@media (prefers-color-scheme:dark){:root{--fg:#e8e8e8;--bg:#141414;--mut:#9ca3af;--line:#2c2c2c;--ok:#4ade80;--diff:#f87171;--err:#fbbf24}}
*{box-sizing:border-box}body{margin:0;padding:28px;font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--fg)}
h1{font-size:22px;margin:0 0 4px}.lead{color:var(--mut);margin:0 0 22px;max-width:900px}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{padding:9px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font-size:12px;color:var(--mut);font-weight:600;border-bottom:2px solid var(--line)}
a{color:var(--ok);text-decoration:none;font-weight:600}a:hover{text-decoration:underline}a small{color:var(--mut);font-weight:400}.when{display:block;font-style:normal;font-size:10px;color:var(--mut);font-weight:400}
td.ok,.ok{color:var(--ok)}td.dif,.dif{color:var(--diff);font-weight:600}td.mut,.mut{color:var(--mut)}td.err,.err{color:var(--err)}
.bar{height:6px;background:var(--line);border-radius:4px;overflow:hidden;min-width:120px}.bar i{display:block;height:100%;background:var(--ok)}
.difflist{font-size:11px;color:var(--diff);margin-top:5px;font-family:ui-monospace,monospace}
tr.bad{background:color-mix(in srgb,var(--diff) 5%,transparent)}tr.na{opacity:.55}
.sum{display:flex;gap:20px;margin:0 0 20px;flex-wrap:wrap}.sum div{background:color-mix(in srgb,var(--mut) 8%,transparent);padding:8px 16px;border-radius:8px}
.sum b{font-size:20px;display:block}.sum span{font-size:12px;color:var(--mut)}
</style></head><body>
<h1>全元素 · 全属性 UI 视觉测试总览</h1>
<p class="lead">每个元素的每个属性在真实 Chrome 下由「参照实现 vs 本工程」双引擎渲染并逐像素对比。点元素名进入该元素的独立报告（三栏并排：参照 / 本工程 / 差异图，点击可放大同步对比）。单个元素脚本可独立运行与维护。</p>
<div class="sum"><div><b>${t.ok}</b><span>视觉一致</span></div><div><b style="color:var(--diff)">${t.diff}</b><span>有差异</span></div><div><b>${t.skip}</b><span>跳过</span></div><div><b style="color:var(--err)">${t.error}</b><span>出错</span></div><div><b>${(elapsedMs / 1000).toFixed(0)}s</b><span>耗时</span></div></div>
<table><thead><tr><th>元素</th><th>场景数</th><th>一致</th><th>差异</th><th>跳过</th><th>出错</th><th>一致率</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`;
}
