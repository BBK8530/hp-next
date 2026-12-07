import { CanvasMeasurer, DomHtmlMeasurer, InlineRunner, defaultRegistry, type LegacyTemplate } from '@hp/core';
import '@hp/elements';
import { BASE_CSS, downloadPdf, printViaBrowser, renderTemplate } from '@hp/render-html';

const fixtures = import.meta.glob('/fixtures/templates/*.json', { eager: true }) as Record<
  string,
  { default: { id: string; name: string; json: LegacyTemplate; printData: Record<string, unknown> } }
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
let injected = false;
let lastHtml = '';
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
// renderFormatter 这类「返回自定义 HTML」的属性只能靠真实 DOM 量高度
const htmlMeasurer = new DomHtmlMeasurer();

function setStatus(html: string) {
  statusEl.innerHTML = html;
}

async function draw() {
  const tpl = injected ? withSeal(current.json) : current.json;
  const t0 = performance.now();
  const res = await renderTemplate(tpl, current.printData, { runner, measurer, htmlMeasurer });
  const ms = (performance.now() - t0).toFixed(1);

  stage.innerHTML = `<style>${BASE_CSS}</style>` + res.html;
  lastHtml = res.html;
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
  void downloadPdf(lastHtml, { widthPt: lastW, heightPt: lastH }, { filename: `${current.id}.pdf` })
    .then((r) => setStatus(`PDF 已生成：${r.pages} 页 / ${(r.bytes / 1024).toFixed(0)} KB`))
    .catch((e) => setStatus(`<span class="err">PDF 失败：${String(e.message ?? e)}</span>`));
});

$('#print').addEventListener('click', () => {
  if (!lastHtml) return;
  void printViaBrowser({ html: lastHtml, css: BASE_CSS, widthPt: lastW, heightPt: lastH, title: current.name });
});

// 启动自检：元素注册表里有什么
console.table(defaultRegistry.list().map((d) => ({ type: d.type, name: d.name, group: d.group })));
void draw();
