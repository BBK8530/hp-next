/**
 * 三方可视化报告的放大对比视图。
 * 把同一个场景同一页的五张图放在一块可拖动、缩放的画布上，
 * 切页时五张一起换，方便放大看细节。
 */

export const VIEWER_CSS = `
.pv-overlay{position:fixed;inset:0;background:rgba(15,23,42,.72);z-index:9999;display:none;flex-direction:column}
.pv-open{border:1px solid #c7d2fe;background:#eef2ff;color:#3730a3;border-radius:5px;padding:2px 8px;font:inherit;font-size:11px;cursor:pointer}
.pv-open:hover{background:#e0e7ff}
.pv-bar{background:#fff;border-bottom:1px solid #d1d5db;display:flex;align-items:center;gap:8px;padding:8px 14px;flex-shrink:0;font-size:12px;flex-wrap:wrap}
.pv-title{font-weight:600;font-size:13px;max-width:30vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pv-meta{color:#6b7280;max-width:24vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pv-bar button{font:inherit;padding:4px 9px;border:1px solid #d1d5db;border-radius:5px;background:#fff;cursor:pointer;color:#222}
.pv-bar button:hover{background:#f3f4f6}
.pv-bar button:disabled{opacity:.45;cursor:default}
.pv-bar select{font:inherit;padding:4px 8px;border:1px solid #d1d5db;border-radius:5px;background:#fff;cursor:pointer;max-width:240px}
.pv-bar2{border-top:1px solid #e5e7eb;padding-top:6px;padding-bottom:6px}
.pv-page{font-weight:600;min-width:64px;text-align:center}
.pv-scale{color:#555;min-width:44px;text-align:center}
.pv-spacer{flex:1}
.pv-stage{position:relative;flex:1;overflow:hidden;cursor:grab;background:#e5e7eb;touch-action:none;user-select:none}
.pv-stage.dragging{cursor:grabbing}
.pv-stage img{pointer-events:none;-webkit-user-drag:none;user-select:none}
.pv-canvas{position:absolute;left:0;top:0;transform-origin:0 0;display:flex;gap:16px;padding:16px;background:#f3f4f6;will-change:transform}
.pv-item{background:#fff;box-shadow:0 1px 5px rgba(0,0,0,.14);flex:0 0 auto}
.pv-item figcaption{font-size:13px;font-weight:600;color:#374151;padding:6px 8px;border-bottom:1px solid #e5e7eb;white-space:nowrap}
.pv-item img{display:block;background:#fff}
.pv-hint{position:absolute;right:12px;bottom:10px;background:rgba(255,255,255,.9);border:1px solid #d1d5db;border-radius:5px;padding:4px 9px;color:#555;font-size:11px;pointer-events:none}
.pv-close{font-weight:600}
`;

export const VIEWER_HTML = `
<div class="pv-overlay" id="pv-overlay">
  <div class="pv-bar">
    <select id="pv-key" title="切换属性"></select>
    <select id="pv-case" title="切换同属性的变体"></select>
    <button id="pv-prev-case">上一组</button>
    <span class="pv-page" id="pv-case-no"></span>
    <button id="pv-next-case">下一组</button>
    <span class="pv-title" id="pv-title"></span>
    <span class="pv-meta" id="pv-meta"></span>
    <span class="pv-spacer"></span>
    <button id="pv-close" class="pv-close">关闭</button>
  </div>
  <div class="pv-bar pv-bar2">
    <button id="pv-prev">上一页</button>
    <span class="pv-page" id="pv-page"></span>
    <button id="pv-next">下一页</button>
    <span class="pv-spacer"></span>
    <button id="pv-fit5">五图全览</button>
    <button id="pv-fit1">单图展开</button>
    <button id="pv-out">缩小</button>
    <span class="pv-scale" id="pv-scale"></span>
    <button id="pv-in">放大</button>
    <button id="pv-reset">复位</button>
  </div>
  <div class="pv-stage" id="pv-stage">
    <div class="pv-canvas" id="pv-canvas"></div>
    <div class="pv-hint">滚轮缩放 · 按住拖动 · 双击复位 · 左右切页 / Shift+左右切组 · Esc 关闭</div>
  </div>
</div>
`;

const VIEWER_KEYS = ['html', 'raster', 'vector', 'diffHtmlRaster', 'diffHtmlVector'] as const;
const VIEWER_LABELS = ['HTML 原图', '光栅原图', '矢量原图', 'HTML ↔ 光栅', 'HTML ↔ 矢量'];

/** 把报告记录转成查看器用的紧凑数据，路径相对 HTML 所在目录加 base */
export function viewerDataScript(records: any[], base: string): string {
  const cases: Record<string, any> = {};
  const order: string[] = [];
  const keys: Record<string, string[]> = {};
  for (const r of records) {
    if (!r.pageFiles?.length) continue;
    const [w, h] = String(r.size ?? '794×1121').split('×').map(Number);
    cases[r.id] = {
      title: `${r.elementName} · ${r.label} · ${r.key}`,
      meta: [r.variant, r.why].filter(Boolean).join(' · '),
      key: r.key,
      label: r.label ?? r.key,
      variant: r.variant ?? '',
      count: r.pageFiles.length,
      w: w || 794,
      h: h || 1121,
      files: r.pageFiles.map((f: any) => VIEWER_KEYS.map((k) => `${base}${r.element}/${r.id}/${f[k]}`)),
    };
    order.push(r.id);
    if (!keys[r.key]) keys[r.key] = [];
    keys[r.key].push(r.id);
  }
  return `<script>window.__PV_DATA__=${JSON.stringify({ cases, order, keys, labels: VIEWER_LABELS }).replace(/</g, '\\u003c')};</script>`;
}

export const VIEWER_JS = `<script>
(function(){
  var DATA = window.__PV_DATA__ || {cases:{},order:[],keys:{},labels:[]};
  var LABELS = DATA.labels;
  var ORDER = DATA.order && DATA.order.length ? DATA.order : Object.keys(DATA.cases);
  var KEYS = DATA.keys || {};
  var ov = document.getElementById('pv-overlay');
  var stage = document.getElementById('pv-stage');
  var canvas = document.getElementById('pv-canvas');
  var elTitle = document.getElementById('pv-title');
  var elMeta = document.getElementById('pv-meta');
  var elPage = document.getElementById('pv-page');
  var elScale = document.getElementById('pv-scale');
  var elKey = document.getElementById('pv-key');
  var elCase = document.getElementById('pv-case');
  var elCaseNo = document.getElementById('pv-case-no');
  var cur = null, curId = '', page = 1, scale = 1, tx = 0, ty = 0, drag = null, imgs = [];

  Object.keys(KEYS).forEach(function(k){
    var o = document.createElement('option');
    o.value = k;
    o.textContent = k + '（' + KEYS[k].length + ' 组）';
    elKey.appendChild(o);
  });

  function clamp(v, a, b){ return Math.max(a, Math.min(b, v)); }
  function apply(){ canvas.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')'; elScale.textContent = Math.round(scale * 100) + '%'; }
  function preload(n){
    if(!cur || n < 1 || n > cur.count) return;
    cur.files[n-1].forEach(function(src){ var im = new Image(); im.src = src; });
  }
  function renderBar(){
    elTitle.textContent = cur.title;
    elMeta.textContent = cur.meta;
    elPage.textContent = '第 ' + page + ' / ' + cur.count + ' 页';
    document.getElementById('pv-prev').disabled = page <= 1;
    document.getElementById('pv-next').disabled = page >= cur.count;
  }
  function renderImgs(){
    var files = cur.files[page-1];
    canvas.innerHTML = '';
    imgs = [];
    files.forEach(function(src, i){
      var fig = document.createElement('figure');
      fig.className = 'pv-item';
      fig.style.width = cur.w + 'px';
      var cap = document.createElement('figcaption');
      cap.textContent = LABELS[i];
      var im = document.createElement('img');
      im.draggable = false;
      im.src = src;
      im.width = cur.w;
      im.height = cur.h;
      im.style.width = cur.w + 'px';
      im.style.height = cur.h + 'px';
      fig.appendChild(cap); fig.appendChild(im);
      canvas.appendChild(fig);
      imgs.push(im);
    });
    renderBar();
    preload(page + 1); preload(page - 1);
  }
  function fitAll(){
    var sw = stage.clientWidth, sh = stage.clientHeight;
    var totalW = cur.w * 5 + 16 * 6;
    scale = clamp(Math.min((sw - 32) / totalW, (sh - 32) / (cur.h + 60)), 0.05, 4);
    tx = Math.max(16, (sw - totalW * scale) / 2);
    ty = Math.max(16, (sh - (cur.h + 60) * scale) / 2);
    apply();
  }
  function focusOne(i){
    var sw = stage.clientWidth, sh = stage.clientHeight;
    scale = clamp(Math.min((sw - 48) / cur.w, (sh - 60) / cur.h), 0.05, 4);
    var itemX = 16 + i * (cur.w + 16);
    tx = sw / 2 - (itemX + cur.w / 2) * scale;
    ty = 16;
    apply();
  }
  function zoomAt(factor, mx, my){
    var s2 = clamp(scale * factor, 0.05, 4);
    tx = mx - (mx - tx) * (s2 / scale);
    ty = my - (my - ty) * (s2 / scale);
    scale = s2;
    apply();
  }
  function syncGroupControls(){
    var idx = ORDER.indexOf(curId);
    elCaseNo.textContent = '第 ' + (idx + 1) + ' / ' + ORDER.length + ' 组';
    document.getElementById('pv-prev-case').disabled = idx <= 0;
    document.getElementById('pv-next-case').disabled = idx >= ORDER.length - 1;
    elKey.value = cur.key;
    elCase.innerHTML = '';
    (KEYS[cur.key] || []).forEach(function(id){
      var c = DATA.cases[id];
      var o = document.createElement('option');
      o.value = id;
      o.textContent = (c.label || c.key) + (c.variant ? ' · ' + c.variant : '');
      elCase.appendChild(o);
    });
    elCase.value = curId;
  }
  function open(id, p, focus){
    cur = DATA.cases[id];
    if(!cur) return;
    curId = id;
    page = clamp(p || 1, 1, cur.count);
    ov.style.display = 'flex';
    renderImgs();
    syncGroupControls();
    if(focus === undefined) fitAll(); else focusOne(focus);
  }
  function close(){ ov.style.display = 'none'; cur = null; }
  function goCase(i){
    var idx = clamp(i, 0, ORDER.length - 1);
    if(ORDER[idx] !== curId) open(ORDER[idx], 1);
  }
  function go(n){
    if(!cur) return;
    var next = clamp(n, 1, cur.count);
    if(next === page) return;
    page = next;
    renderImgs();
  }

  document.addEventListener('click', function(e){
    var btn = e.target.closest('.pv-open');
    if(btn){ e.preventDefault(); open(btn.getAttribute('data-case'), Number(btn.getAttribute('data-page') || 1)); return; }
    var fig = e.target.closest('figure');
    if(fig && ov.style.display !== 'flex' && fig.closest('.case')){
      var card = fig.closest('.case');
      var openBtn = card.querySelector('.pv-open');
      if(!openBtn) return;
      var figs = Array.prototype.slice.call(card.querySelectorAll('.row figure'));
      e.preventDefault();
      open(openBtn.getAttribute('data-case'), Number(fig.getAttribute('data-page') || 1), figs.indexOf(fig));
    }
  });
  document.getElementById('pv-close').onclick = close;
  elKey.onchange = function(){ var ids = KEYS[this.value]; if(ids && ids.length) open(ids[0], 1); };
  elCase.onchange = function(){ open(this.value, 1); };
  document.getElementById('pv-prev-case').onclick = function(){ goCase(ORDER.indexOf(curId) - 1); };
  document.getElementById('pv-next-case').onclick = function(){ goCase(ORDER.indexOf(curId) + 1); };
  document.getElementById('pv-prev').onclick = function(){ go(page - 1); };
  document.getElementById('pv-next').onclick = function(){ go(page + 1); };
  document.getElementById('pv-fit5').onclick = fitAll;
  document.getElementById('pv-fit1').onclick = function(){ focusOne(0); };
  document.getElementById('pv-in').onclick = function(){ zoomAt(1.25, stage.clientWidth/2, stage.clientHeight/2); };
  document.getElementById('pv-out').onclick = function(){ zoomAt(0.8, stage.clientWidth/2, stage.clientHeight/2); };
  document.getElementById('pv-reset').onclick = fitAll;
  ov.addEventListener('click', function(e){ if(e.target === ov) close(); });

  stage.addEventListener('wheel', function(e){
    if(!cur) return;
    e.preventDefault();
    var r = stage.getBoundingClientRect();
    zoomAt(e.deltaY < 0 ? 1.12 : 1/1.12, e.clientX - r.left, e.clientY - r.top);
  }, {passive:false});
  stage.addEventListener('dragstart', function(e){ e.preventDefault(); });
  stage.addEventListener('pointerdown', function(e){
    if(!cur) return;
    e.preventDefault();
    drag = {x:e.clientX, y:e.clientY, tx:tx, ty:ty};
    stage.classList.add('dragging');
  });
  window.addEventListener('pointermove', function(e){
    if(!drag) return;
    tx = drag.tx + (e.clientX - drag.x);
    ty = drag.ty + (e.clientY - drag.y);
    apply();
  }, {passive:false});
  function endDrag(){ drag = null; stage.classList.remove('dragging'); }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  stage.addEventListener('dblclick', function(){ if(cur) fitAll(); });
  document.addEventListener('keydown', function(e){
    if(!cur) return;
    if(e.key === 'Escape') close();
    else if(e.shiftKey && e.key === 'ArrowLeft') goCase(ORDER.indexOf(curId) - 1);
    else if(e.shiftKey && e.key === 'ArrowRight') goCase(ORDER.indexOf(curId) + 1);
    else if(e.key === 'ArrowLeft') go(page - 1);
    else if(e.key === 'ArrowRight') go(page + 1);
    else if(e.key === '+' || e.key === '=') zoomAt(1.25, stage.clientWidth/2, stage.clientHeight/2);
    else if(e.key === '-') zoomAt(0.8, stage.clientWidth/2, stage.clientHeight/2);
    else if(e.key === '0') fitAll();
  });

  window.__PV_OPEN__ = open;
})();
</script>`;
