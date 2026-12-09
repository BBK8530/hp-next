import { CanvasMeasurer, DomHtmlMeasurer, InlineRunner, defaultRegistry, type LegacyTemplate } from '@hp/core';
import '@hp/elements';
import { BASE_CSS, downloadPdf, downloadVectorPdf, printViaBrowser, renderTemplate } from '@hp/render-html';

const fixtures = import.meta.glob('/fixtures/templates/*.json', { eager: true }) as Record<
  string,
  { default: { id: string; name: string; json: LegacyTemplate; printData: Record<string, unknown>; extendCss?: string } }
>;

const list = Object.entries(fixtures)
  .filter(([p]) => !p.includes('/_'))
  .map(([p, m]) => ({ path: p, ...m.default }))
  .sort((a, b) => a.id.localeCompare(b.id));

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const select = $<HTMLSelectElement>('#fixture');
const stage = $<HTMLDivElement>('#stage');
const statusEl = $<HTMLSpanElement>('#status');

let current = list[0]!;

/** ?rows=N 压力测试：把模板里第一个「对象数组」字段替换成 N 行生成数据 */
function stressData(fixture: { printData: Record<string, unknown> }, n: number): Record<string, unknown> {
  const data = { ...fixture.printData };
  const key = Object.keys(data).find((k) => Array.isArray(data[k]) && typeof (data[k] as unknown[])[0] === 'object');
  if (!key) return data;
  const sample = (data[key] as Record<string, unknown>[])[0] ?? {};
  const fields = Object.keys(sample);
  data[key] = Array.from({ length: n }, (_, i) => {
    const row: Record<string, unknown> = {};
    for (const f of fields) row[f] = typeof sample[f] === 'number' ? (i + 1) * 3 : `${sample[f] ?? ''}${i + 1}`;
    return row;
  });
  return data;
}

const STRESS_ROWS = Number(new URLSearchParams(location.search).get('rows') ?? 0) || 0;
let injected = false;
let lastHtml = '';
/** 最近一次渲染用的完整样式（BASE_CSS + 模板 extendCss），打印 / PDF 必须复用 */
let lastCss = BASE_CSS;
let lastW = 595.28;
let lastH = 841.89;

for (const f of list) {
  const opt = document.createElement('option');
  opt.value = f.id;
  opt.textContent = `${f.id} · ${f.name}`;
  select.appendChild(opt);
}

const runner = new InlineRunner();
// 浏览器里用 canvas 真实量字宽；Node 下没有 canvas 会自动退回估算
const measurer = new CanvasMeasurer();
/**
 * renderFormatter 这类「返回自定义 HTML」的属性只能靠真实 DOM 量高度。
 * 量测环境必须带上模板自带的 extendCss —— template4 的 `.products{padding:5pt}`
 * 不注入的话表格量到 407pt（旧引擎 484.5pt），分页会错位。
 */
let htmlMeasurer = new DomHtmlMeasurer(current.extendCss);

function setStatus(html: string) {
  statusEl.innerHTML = html;
}

async function draw() {
  const tpl = injected ? withSeal(current.json) : current.json;
  const t0 = performance.now();
  const data = STRESS_ROWS ? stressData(current, STRESS_ROWS) : current.printData;
  const res = await renderTemplate(tpl, data, { runner, measurer, htmlMeasurer, extendCss: current.extendCss });
  const ms = (performance.now() - t0).toFixed(1);

  // 用 res.css（BASE_CSS + 模板 extendCss），而不是裸的 BASE_CSS
  stage.innerHTML = `<style>${res.css}</style>` + res.html;
  lastHtml = res.html;
  lastCss = res.css;
  lastW = res.pages[0]?.width ?? lastW;
  lastH = res.pages[0]?.height ?? lastH;

  const parts: string[] = [`${res.pages.length} 页 · ${ms}ms · 编译缓存 ${runner.size}`];
  if (res.codeErrors.length) {
    parts.push(
      `<span class="err">代码属性错误 ${res.codeErrors.length}：${res.codeErrors
        .map((e) => `${e.key}.${e.prop} ${e.error}`)
        .join(' | ')}</span>`,
    );
  }
  if (res.warnings.length) {
    const uniq = [...new Set(res.warnings.map((w) => w.replace(/^panel\[\d+\]\s*/, '')))];
    parts.push(`<span class="warn">${uniq.length} 类降级：${uniq.slice(0, 3).join(' / ')}</span>`);
  }
  setStatus(parts.join(' · '));
}

/** 验收锚点：这就是「加一个自定义组件」的全部成本 —— 往模板里塞一个对象 */
function withSeal(tpl: LegacyTemplate): LegacyTemplate {
  const clone = JSON.parse(JSON.stringify(tpl)) as LegacyTemplate;
  const panel = clone.panels[0]!;
  panel.printElements = panel.printElements ?? [];
  panel.printElements.push({
    options: {
      left: 380,
      top: 640,
      width: 120,
      height: 120,
      text: '示例科技有限公司',
      bottomText: '合同专用章',
    },
    printElementType: { type: 'seal', title: '电子印章' },
  });
  return clone;
}

select.addEventListener('change', () => {
  current = list.find((f) => f.id === select.value) ?? list[0]!;
  injected = false;
  // 每个模板自带不同的 extendCss，量测器要跟着换（内部会重新注入 style）
  document.getElementById('hp-extend-css')?.remove();
  htmlMeasurer = new DomHtmlMeasurer(current.extendCss);
  void draw();
});

$('#render').addEventListener('click', () => void draw());

$('#seal').addEventListener('click', () => {
  injected = !injected;
  void draw();
});

$('#pdf').addEventListener('click', () => {
  if (!lastHtml) return;
  setStatus('正在生成 PDF（光栅）…');
  void downloadPdf(lastHtml, { widthPt: lastW, heightPt: lastH }, {
    filename: `${current.id}.pdf`,
    css: lastCss,
    onProgress: (i, total) => setStatus(`正在生成 PDF… ${i}/${total} 页`),
  })
    .then((r) => {
      const clamp = r.clampedPages.length ? `（${r.clampedPages.length} 页因超画布上限已自动降采样）` : '';
      const note = r.notes.length ? ` · ${r.notes.join('；')}` : '';
      setStatus(`PDF 已生成：${r.pages} 页 / ${(r.bytes / 1024 / 1024).toFixed(1)} MB${clamp}${note}`);
    })
    .catch((e) => setStatus(`<span class="err">PDF 失败：${String(e.message ?? e)}</span>`));
});

$('#pdf-vector').addEventListener('click', () => {
  if (!lastHtml) return;
  setStatus('正在生成矢量 PDF…');
  void downloadVectorPdf(lastHtml, { widthPt: lastW, heightPt: lastH }, {
    filename: `${current.id}-vector.pdf`,
    css: lastCss,
    onProgress: (i, total) => setStatus(`正在生成矢量 PDF… ${i}/${total} 页`),
  })
    .then((r) => {
      const note = r.notes.length ? ` · ${r.notes.join('；')}` : '';
      setStatus(`矢量 PDF 已生成：${r.pages} 页 / ${Math.round(r.bytes / 1024)} KB${note}`);
    })
    .catch((e) => setStatus(`<span class="err">矢量 PDF 失败：${String(e.message ?? e)}</span>`));
});

$('#print').addEventListener('click', () => {
  if (!lastHtml) return;
  void printViaBrowser({ html: lastHtml, css: lastCss, widthPt: lastW, heightPt: lastH, title: current.name });
});

// 启动自检：元素注册表里有什么
console.table(defaultRegistry.list().map((d) => ({ type: d.type, name: d.name, group: d.group })));
void draw();
