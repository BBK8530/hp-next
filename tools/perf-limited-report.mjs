/** 生成受限 PDF 性能测试的可视化报告（自包含 HTML，无外网依赖） */
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtMs = (ms) => ms == null ? '—' : ms >= 60000 ? `${(ms / 60000).toFixed(2)} min` : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
const fmtMb = (v, digits = 0) => v == null ? '—' : `${v.toFixed(digits)} MB`;
const fmtBytes = (b) => b == null ? '—' : b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`;

function summarize(records) {
  const byTarget = new Map();
  for (const r of records) {
    if (!byTarget.has(r.target)) byTarget.set(r.target, []);
    byTarget.get(r.target).push(r);
  }
  const out = [];
  for (const [target, arr] of byTarget) {
    const ok = arr.filter((x) => !x.error);
    const err = arr.find((x) => x.error);
    if (!ok.length) { out.push({ target, error: err?.error, oom: err?.oom, runs: arr }); continue; }
    const avg = (fn) => ok.reduce((s, x) => s + (fn(x) || 0), 0) / ok.length;
    const max = (fn) => Math.max(...ok.map(fn));
    const p = (k, f) => avg((x) => x.phases?.[k]?.[f]);
    out.push({
      target,
      pages: Math.round(avg((x) => x.pageCount)),
      runs: ok.length,
      htmlMs: p('html', 'ms'), imageMs: p('image', 'ms'), pdfMs: p('pdf', 'ms'),
      prepareMs: avg((x) => x.phases?.prepareMs),
      rasterMs: avg((x) => x.phases?.rasterMs),
      assembleMs: avg((x) => x.phases?.assembleMs),
      totalMs: avg((x) => x.totalMs),
      wallMs: avg((x) => x.wallMs),
      htmlHeap: p('html', 'heapPeakMb'), imageHeap: p('image', 'heapPeakMb'), pdfHeap: p('pdf', 'heapPeakMb'),
      rssPeak: max((x) => x.rssPeakMb),
      bytes: avg((x) => x.bytes),
      notes: ok[0]?.notes ?? [],
      error: null,
    });
  }
  return out.sort((a, b) => a.target - b.target);
}

function lineChart(rows, series, { title, yLabel, unit, log = false, refLine = null, id }) {
  const W = 920, H = 320, L = 66, R = 28, T = 44, B = 52;
  const pw = W - L - R, ph = H - T - B;
  const xs = rows.map((_, i) => i);
  const maxX = Math.max(1, xs.length - 1);
  const allVals = series.flatMap((s) => rows.map((r) => r[s.key] || 0)).concat(refLine ? [refLine.value] : []);
  const maxV = Math.max(1, ...allVals);
  const minLog = Math.max(0, Math.log10(Math.max(1, Math.min(...allVals.filter((v) => v > 0)))));
  const maxLog = Math.max(minLog + 1, Math.log10(maxV * 1.15));
  const sx = (i) => L + (maxX === 0 ? pw / 2 : (i / maxX) * pw);
  const sy = (v) => {
    if (!v) return T + ph;
    const t = log ? (Math.log10(v) - minLog) / (maxLog - minLog) : v / (maxV * 1.12);
    return T + ph - Math.max(0, Math.min(1, t)) * ph;
  };
  let g = '';
  const ticks = log ? 5 : 4;
  for (let k = 0; k <= ticks; k++) {
    const v = log ? Math.pow(10, minLog + (maxLog - minLog) * k / ticks) : maxV * 1.12 * k / ticks;
    const y = sy(v);
    g += `<line x1="${L}" y1="${y.toFixed(1)}" x2="${W - R}" y2="${y.toFixed(1)}" class="grid"/>`;
    g += `<text x="${L - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="ax">${v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k' : v.toFixed(v < 10 ? 1 : 0)}</text>`;
  }
  rows.forEach((r, i) => {
    g += `<text x="${sx(i).toFixed(1)}" y="${H - B + 20}" text-anchor="middle" class="ax">${r.target}</text>`;
  });
  if (refLine) {
    const y = sy(refLine.value);
    g += `<line x1="${L}" y1="${y.toFixed(1)}" x2="${W - R}" y2="${y.toFixed(1)}" class="ref"/>`;
    g += `<text x="${W - R - 4}" y="${(y - 6).toFixed(1)}" text-anchor="end" class="ref-t">${esc(refLine.label)}</text>`;
  }
  const legend = series.map((s, i) => `<span class="lg"><i style="background:var(--s${i + 1})"></i>${esc(s.label)}</span>`).join('');
  for (const [si, s] of series.entries()) {
    const pts = rows.map((r, i) => `${sx(i).toFixed(1)},${sy(r[s.key] || 0).toFixed(1)}`).join(' ');
    g += `<polyline points="${pts}" fill="none" stroke="var(--s${si + 1})" stroke-width="2.4" stroke-linejoin="round"/>`;
    rows.forEach((r, i) => {
      const v = r[s.key];
      if (v == null) return;
      g += `<circle cx="${sx(i).toFixed(1)}" cy="${sy(v).toFixed(1)}" r="3.6" fill="var(--s${si + 1})"><title>${r.target} 页 · ${esc(s.label)}：${v.toFixed(1)}${unit}</title></circle>`;
    });
  }
  return `<section class="panel"><div class="ph"><h2>${esc(title)}</h2><div class="legend">${legend}</div></div>
    <svg viewBox="0 0 ${W} ${H}" class="chart" data-log="${log ? '1' : '0'}" data-id="${id}">${g}</svg>
    <div class="xlabel">页数（每档代表值） · 纵轴 ${esc(yLabel)}</div></section>`;
}

function stackChart(rows) {
  const W = 920, H = 250, L = 46, R = 20, T = 30, B = 48;
  const pw = W - L - R, ph = H - T - B;
  const bw = Math.min(64, pw / Math.max(1, rows.length) * 0.66);
  const keys = [['htmlMs', 'HTML', 'var(--s1)'], ['imageMs', '图片', 'var(--s2)'], ['pdfMs', 'PDF', 'var(--s3)']];
  let g = '';
  for (let k = 0; k <= 4; k++) {
    const y = T + ph - ph * k / 4;
    g += `<line x1="${L}" y1="${y.toFixed(1)}" x2="${W - R}" y2="${y.toFixed(1)}" class="grid"/>`;
    g += `<text x="${L - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="ax">${k * 25}%</text>`;
  }
  rows.forEach((r, i) => {
    const cx = L + (i + 0.5) * pw / Math.max(1, rows.length);
    const tot = r.htmlMs + r.imageMs + r.pdfMs || 1;
    let acc = 0;
    for (const [key, , color] of keys) {
      const frac = (r[key] || 0) / tot;
      const h = frac * ph;
      const y = T + ph - acc - h;
      g += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, h).toFixed(1)}" fill="${color}"><title>${r.target} 页 · ${key}：${(frac * 100).toFixed(1)}% (${fmtMs(r[key])})</title></rect>`;
      acc += h;
    }
    g += `<text x="${cx.toFixed(1)}" y="${H - B + 20}" text-anchor="middle" class="ax">${r.target}</text>`;
  });
  const legend = keys.map(([, label, color]) => `<span class="lg"><i style="background:${color}"></i>${label}</span>`).join('');
  return `<section class="panel"><div class="ph"><h2>三环节时间占比</h2><div class="legend">${legend}</div></div>
    <svg viewBox="0 0 ${W} ${H}" class="chart">${g}</svg><div class="xlabel">页数 · 每档 HTML / 图片 / PDF 耗时百分比</div></section>`;
}

export function renderHtml(report) {
  const rows = summarize(report.records);
  const ok = rows.filter((r) => !r.error);
  const last = ok[ok.length - 1];
  const slowest = ok.reduce((a, b) => (!a || b.totalMs > a.totalMs ? b : a), null);
  const peakRss = ok.reduce((a, b) => Math.max(a, b.rssPeak), 0);
  const share = last ? (['htmlMs', 'imageMs', 'pdfMs'].map((k) => [k, last[k] / (last.totalMs || 1)])).sort((a, b) => b[1] - a[1])[0] : null;
  const shareName = { htmlMs: 'HTML', imageMs: '图片', pdfMs: 'PDF' }[share?.[0]] ?? '—';
  const L = report.limits;

  const table = report.records.map((r) => {
    if (r.error) return `<tr class="fail"><td>${r.target}</td><td>${r.run}</td><td colspan="8">${esc(r.error)}</td><td>${r.rssLimitMb ? esc(`RSS 上限 ${fmtMb(r.rssLimitMb)}`) : '—'}</td></tr>`;
    const p = r.phases;
    const note = [r.rssLimitMb ? `RSS 上限 ${fmtMb(r.rssLimitMb)}` : null, ...(r.notes ?? [])].filter(Boolean).join('；');
    return `<tr><td><b>${r.target}</b></td><td>${r.run}</td><td>${r.pageCount}</td>
      <td>${fmtMs(p.html.ms)}<small>${fmtMb(p.html.heapPeakMb, 1)}</small></td>
      <td>${fmtMs(p.image.ms)}<small>${fmtMb(p.image.heapPeakMb, 1)}</small></td>
      <td>${fmtMs(p.pdf.ms)}<small>${fmtMb(p.pdf.heapPeakMb, 1)}</small></td>
      <td><b>${fmtMs(r.totalMs)}</b></td><td>${fmtMb(r.rssPeakMb)}</td><td>${fmtBytes(r.bytes)}</td>
      <td>${note ? esc(note) : '—'}</td></tr>`;
  }).join('');

  const conclusion = ok.length
    ? `<li>最大成功生成 <b>${last.target} 页</b>（实际 ${last.pages} 页），总耗时 <b>${fmtMs(last.totalMs)}</b>，PDF 体积 <b>${fmtBytes(last.bytes)}</b>。</li>
       <li>停止原因：<b>${esc(report.stopReason ?? '已完成全部档位')}</b>；全程 Chrome 进程树 RSS 峰值 <b>${fmtMb(peakRss)}</b>。</li>
       <li>最大成功档位里 <b>${shareName}</b> 占比最高（${(share[1] * 100).toFixed(1)}%）；HTML ${fmtMs(last.htmlMs)}、图片 ${fmtMs(last.imageMs)}（其中截图 ${fmtMs(last.prepareMs + last.rasterMs)}）、PDF ${fmtMs(last.pdfMs)}。</li>
       <li>最高单档耗时出现在 <b>${slowest.target} 页</b>（${fmtMs(slowest.totalMs)}），距离 ${fmtMs(L.timeoutMs)} 上限还有 ${fmtMs(Math.max(0, L.timeoutMs - slowest.totalMs))}。</li>`
    : `<li>没有成功完成的档位，停止原因：<b>${esc(report.stopReason ?? '未知')}</b>。</li>`;

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>受限 PDF 生成性能报告</title><style>
:root{--bg:#f7f8fa;--card:#fff;--fg:#1a1d24;--mut:#667085;--line:#e4e7ec;--s1:#2563eb;--s2:#e06720;--s3:#0d9488;--s4:#9333ea;--bad:#dc2626}
@media(prefers-color-scheme:dark){:root{--bg:#111318;--card:#1b1e25;--fg:#e9ecf2;--mut:#98a2b3;--line:#30343d;--s1:#60a5fa;--s2:#fb923c;--s3:#2dd4bf;--s4:#c084fc;--bad:#f87171}}
*{box-sizing:border-box}body{margin:0;padding:28px 32px 60px;background:var(--bg);color:var(--fg);font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
h1{font-size:24px;margin:0 0 6px}h2{font-size:15px;margin:0}.sub{color:var(--mut);font-size:12.5px;margin:0 0 22px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:20px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.card .k{color:var(--mut);font-size:12px}.card .v{font-size:22px;font-weight:700;margin-top:2px;font-variant-numeric:tabular-nums}
.panel{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 18px 10px;margin-bottom:16px}
.ph{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:6px}
.legend{display:flex;gap:14px;font-size:12px;color:var(--mut)}.lg{display:flex;align-items:center;gap:5px}.lg i{width:10px;height:10px;border-radius:2px;display:inline-block}
.chart{width:100%;height:auto;display:block}.grid{stroke:var(--line);stroke-width:1}.ax{fill:var(--mut);font-size:11px}
.ref{stroke:var(--bad);stroke-width:1.3;stroke-dasharray:5 4}.ref-t{fill:var(--bad);font-size:11px}
.xlabel{text-align:center;color:var(--mut);font-size:11.5px;padding-bottom:4px}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden;font-size:12.5px;font-variant-numeric:tabular-nums}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:right}th:first-child,td:first-child,th:last-child,td:last-child{text-align:left}
th{background:color-mix(in srgb,var(--mut) 7%,transparent);color:var(--mut);font-weight:600;font-size:11.5px}
td small{display:block;color:var(--mut);font-size:10.5px}tr.fail td{color:var(--bad)}
ul{margin:6px 0 0;padding-left:20px}li{margin:4px 0}
.note{color:var(--mut);font-size:12px;margin-top:10px}
</style></head><body>
<h1>受限环境 · 光栅 PDF 生成性能报告</h1>
<p class="sub">测试时间 ${esc(new Date(report.at).toLocaleString('zh-CN', { hour12: false }))} · 模板含 12 类常规元素 + 明细表，第二张图片模拟 ${L.asyncImageDelayMs}ms 异步解析 · 页数由数据行自然分页</p>
<div class="cards">
  <div class="card"><div class="k">最大成功页数</div><div class="v">${last ? last.target + ' 页' : '—'}</div></div>
  <div class="card"><div class="k">该档总耗时</div><div class="v">${last ? fmtMs(last.totalMs) : '—'}</div></div>
  <div class="card"><div class="k">Chrome 进程树峰值</div><div class="v">${fmtMb(peakRss)}</div></div>
  <div class="card"><div class="k">停止原因</div><div class="v" style="font-size:14px">${esc(report.stopReason ?? '全部档位完成')}</div></div>
</div>
${lineChart(ok, [{ key: 'htmlMs', label: 'HTML' }, { key: 'imageMs', label: '图片' }, { key: 'pdfMs', label: 'PDF' }], { title: '三环节耗时随页数变化（对数纵轴）', yLabel: '毫秒', unit: ' ms', log: true, id: 'time', refLine: { value: L.timeoutMs, label: `单档上限 ${fmtMs(L.timeoutMs)}` } })}
${lineChart(ok, [{ key: 'htmlHeap', label: 'HTML 堆峰值' }, { key: 'imageHeap', label: '图片堆峰值' }, { key: 'pdfHeap', label: 'PDF 堆峰值' }, { key: 'rssPeak', label: 'Chrome 进程树 RSS' }], { title: '三环节 JS 堆峰值与进程内存', yLabel: 'MB', unit: ' MB', log: false, id: 'mem', refLine: { value: L.chromeHeapMb, label: `JS 堆上限 ${L.chromeHeapMb}MB` } })}
${stackChart(ok)}
<section class="panel"><h2>结论</h2><ul>${conclusion}</ul>
<div class="note">资源限制：Node 堆 ${L.nodeHeapMb}MB · Chrome JS 堆 ${L.chromeHeapMb}MB · 最多 ${L.rendererLimit} 个渲染进程 · 单组截图最多 ${L.maxBatchPages} 页 · 禁用 GPU · 单档超时 ${fmtMs(L.timeoutMs)} · RSS 上限 ${fmtMb(L.maxRssMb)}。各环节内存取该环节时间窗内的 JS 堆峰值（MB）；RSS 为本次 Chrome 进程树工作集之和。</div>
${report.limitHistory?.length > 1 ? `<div class="note">RSS 上限调整记录：${report.limitHistory.map((h) => `${esc(new Date(h.at).toLocaleTimeString('zh-CN', { hour12: false }))} → ${fmtMb(h.maxRssMb)} / 超时 ${fmtMs(h.timeoutMs)}`).join('；')}</div>` : ''}</section>
<table><thead><tr><th>目标页数</th><th>次序</th><th>实际页数</th><th>HTML 用时 / 堆峰值</th><th>图片用时 / 堆峰值</th><th>PDF 用时 / 堆峰值</th><th>总用时</th><th>RSS 峰值</th><th>PDF 体积</th><th>说明</th></tr></thead><tbody>${table}</tbody></table>
</body></html>`;
}
