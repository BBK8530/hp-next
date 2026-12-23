/**
 * 设计器演示入口：加载一个 fixture 作为初始模板，接回现有 renderTemplate 预览。
 *
 * 验收点：印章组件在注册表里就是 defineElement({...}) 一个对象，
 * 这里不写任何「印章专用」代码，它照样出现在组件库、可拖入、改色、撤销、保存、打印。
 */
import { CanvasMeasurer, DomHtmlMeasurer, InlineRunner, type Template } from '@hp/core';
import '@hp/elements';
import { createDesigner, matchPaperPreset } from '@hp/designer';
import { downloadPdf, downloadVectorPdf, printViaBrowser, renderTemplate } from '@hp/render-html';

// 手测模板放 manual-templates/：进入设计器下拉，但不参与 golden 对照（那份基线只收对照样本）
const fixtures = import.meta.glob(['../../fixtures/templates/*.json', '../../fixtures/manual-templates/*.json'], { eager: true }) as Record<
  string,
  { default: { id: string; name: string; json: Template; printData: Record<string, unknown>; extendCss?: string } }
>;
const list = Object.entries(fixtures)
  .filter(([p]) => !p.includes('/_'))
  .map(([p, m]) => ({ path: p.replace(/^\.\.\/\.\.\//, '/'), ...m.default }))
  .sort((a, b) => a.id.localeCompare(b.id));

// 通过 ?fixture=<id> 指定要加载的模板；无参数时回退到第一项。
// 整页刷新加载同一份 fixture，避免 importTemplate 不带 printData/extendCss 的半切换问题。
const requestedId = new URLSearchParams(location.search).get('fixture');
let current = (requestedId ? list.find((f) => f.id === requestedId) : undefined) ?? list[0]!;
const container = document.getElementById('designer-root')!;

const runner = new InlineRunner();
const measurer = new CanvasMeasurer();
let htmlMeasurer = new DomHtmlMeasurer(current.extendCss);
let lastCss = '';
let lastW = 595.28;
let lastH = 841.89;
let lastOrient: 'portrait' | 'landscape' | undefined;
let previewHtml = '';

// 预览面板（复用现有渲染代码），挂在页面底部
const previewBox = document.createElement('div');
previewBox.style.cssText = 'position:fixed;right:0;top:0;width:min(860px,92vw);height:100vh;display:none;flex-direction:column;background:#eceff3;z-index:99;box-shadow:-2px 0 12px rgba(0,0,0,.12)';
previewBox.innerHTML = `<div style="flex:0 0 auto;display:flex;gap:8px;align-items:center;padding:10px 12px;background:#fff;border-bottom:1px solid #e3e6ea;flex-wrap:wrap">
  <strong style="font-weight:600">预览</strong>
  <button data-p="close">关闭</button>
  <button data-p="print">打印</button>
  <button data-p="pdf">PDF(光栅)</button>
  <button data-p="pdf-vector">PDF(矢量)</button>
  <span data-p="status" style="font-size:12px;color:#6b7280"></span>
</div>
<div style="flex:1 1 auto;min-height:0;overflow:auto;padding:12px">
  <div style="margin-bottom:10px">
    <label style="display:block;font-size:12px;color:#57606a;margin-bottom:4px">打印数据 JSON（留空则用当前模板的默认数据）</label>
    <textarea data-p="data" rows="6" spellcheck="false" placeholder='{"字段": "值"}' style="width:100%;font:12px/1.5 ui-monospace,Consolas,monospace;padding:7px 9px;border:1px solid #d5d9de;border-radius:5px;resize:vertical;box-sizing:border-box"></textarea>
    <div style="margin-top:6px"><button data-p="apply">应用数据并渲染</button></div>
  </div>
  <div data-p="stage"></div>
</div>`;
document.body.appendChild(previewBox);

// 图片回填演示：?imageDemo=return 用 async return 回填；?imageDemo=seturl 用 ctx.setUrl 回填。
// 默认不启用 —— 走设计器内置「选文件 -> 压缩 -> base64」。仅供验收外部回填通道。
const imageDemo = new URLSearchParams(location.search).get('imageDemo');
const imageDemoOptions = imageDemo
  ? {
      onImageChoose: async (ctx: import('@hp/designer').ImagePickContext) => {
        const base64 = await ctx.toDataUrl({ maxEdge: 800 });
        if (imageDemo === 'seturl') {
          ctx.setUrl(base64);
          return; // 不 return，走 setUrl 通道
        }
        return base64; // return 通道
      },
    }
  : {};

/**
 * 字段字典演示：`?fieldsDemo=1` 时给当前模板的数据 key 配中文名。
 *
 * 真实业务里这份字典来自后端字段定义，
 * 这里只是让「字段名」下拉能看到中文名、写回仍是 key。
 */
const DEMO_FIELD_TEXT: Record<string, string> = {
  name: '姓名',
  longText: '长文本',
  table: '表格',
  code: '编码',
  url: '链接',
  count: '数量',
  waybillNo: '运单号',
  addr: '地址',
  items: '明细',
  note: '备注',
};
const fieldsDemo = new URLSearchParams(location.search).get('fieldsDemo');
const demoFields = fieldsDemo
  ? Object.keys(current.printData).map((k) => ({ field: k, text: DEMO_FIELD_TEXT[k] ?? k }))
  : undefined;

const designer = createDesigner({
  container,
  // 操作按钮组挂到页面最上方栏的右侧（导入/查看 JSON、清空、预览/打印、保存 JSON）
  actionsContainer: document.getElementById('designer-actions') ?? undefined,
  template: JSON.parse(JSON.stringify(current.json)) as Template,
  data: current.printData,
  fields: demoFields,
  extendCss: current.extendCss,
  fontFamily: (current.json.panels[0] as { fontFamily?: string })?.fontFamily,
  measurer,
  ...imageDemoOptions,
});

/**
 * 预览数据：文本框留空用当前模板默认数据；否则按 JSON 解析，
 * 必须是对象（PrintData = Record<string, unknown>）。解析失败时保留上一次
 * 成功的预览，不覆盖画面，只在状态栏报错。
 */
function resolvePreviewData(): { data: Record<string, unknown>; error?: string } {
  const raw = (previewBox.querySelector('[data-p="data"]') as HTMLTextAreaElement).value.trim();
  if (!raw) return { data: current.printData };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    return { data: current.printData, error: `JSON 解析失败：${String((e as Error).message ?? e)}` };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { data: current.printData, error: 'JSON 必须是对象，例如 {"字段": "值"}' };
  }
  return { data: parsed as Record<string, unknown> };
}

async function renderPreview(): Promise<boolean> {
  const { data, error } = resolvePreviewData();
  const statusEl = previewBox.querySelector('[data-p="status"]')!;
  if (error) {
    statusEl.textContent = error;
    (statusEl as HTMLElement).style.color = '#c0392b';
    return false;
  }
  (statusEl as HTMLElement).style.color = '';
  const res = await renderTemplate(designer.template, data, {
    runner, measurer, htmlMeasurer, extendCss: current.extendCss,
  });
  previewHtml = res.html;
  lastCss = res.css;
  lastW = res.pages[0]?.width ?? lastW;
  lastH = res.pages[0]?.height ?? lastH;
  lastOrient = res.pages[0]?.orient;
  previewBox.querySelector('[data-p="stage"]')!.innerHTML = `<style>${res.css}</style>${res.html}`;
  statusEl.textContent = `${res.pages.length} 页`;
  return true;
}

designer.onPreview = () => {
  previewBox.style.display = 'flex';
  void renderPreview();
};

previewBox.querySelector('[data-p="close"]')!.addEventListener('click', () => {
  previewBox.style.display = 'none';
});
previewBox.querySelector('[data-p="apply"]')!.addEventListener('click', () => {
  void renderPreview();
});
/** 打印/导出前先按当前输入框重新渲染，保证输出用的是最新 JSON 数据 */
async function outputWithCurrentData(): Promise<boolean> {
  const ok = await renderPreview();
  return ok && Boolean(previewHtml);
}

previewBox.querySelector('[data-p="print"]')!.addEventListener('click', () => {
  void outputWithCurrentData().then((ok) => {
    if (!ok) return;
    const panel = designer.template.panels[0];
    const preset = panel ? matchPaperPreset(panel.width, panel.height) : null;
    void printViaBrowser({
      html: previewHtml, css: lastCss, widthPt: lastW, heightPt: lastH,
      title: current.name, orient: lastOrient,
      paperType: preset?.name,
      widthMm: panel?.width, heightMm: panel?.height,
    });
  });
});
previewBox.querySelector('[data-p="pdf"]')!.addEventListener('click', () => {
  void outputWithCurrentData().then((ok) => {
    if (!ok) return;
    const status = previewBox.querySelector('[data-p="status"]')!;
    status.textContent = '生成中…';
    void downloadPdf(previewHtml, { widthPt: lastW, heightPt: lastH }, { filename: `${current.id}.pdf`, css: lastCss })
      .then(() => { status.textContent = 'PDF 已生成'; });
  });
});

previewBox.querySelector('[data-p="pdf-vector"]')!.addEventListener('click', () => {
  void outputWithCurrentData().then((ok) => {
    if (!ok) return;
    const status = previewBox.querySelector('[data-p="status"]')!;
    status.textContent = '矢量 PDF 生成中…';
    void downloadVectorPdf(previewHtml, { widthPt: lastW, heightPt: lastH }, {
      filename: `${current.id}-vector.pdf`, css: lastCss,
    })
      .then((r) => { status.textContent = `矢量 PDF 已生成：${r.pages} 页 / ${Math.round(r.bytes / 1024)} KB`; })
      .catch((e) => { status.textContent = `矢量 PDF 失败：${String(e.message ?? e)}`; });
  });
});

document.title = `设计器 · ${current.id}`;

type CompareGlobals = {
  __designerTemplate?: Template;
  __designer?: typeof designer;
  /** 按当前模板 + 数据重渲染一次预览，返回是否成功（属性矩阵用它取「真实渲染结果」） */
  __renderPreview?: () => Promise<boolean>;
  __fixtures?: Array<{ id: string; name: string }>;
  __fixtureId?: string;
  __ready?: boolean;
};
const g = window as unknown as CompareGlobals;

// 调试/验收入口：暴露实时模板引用与 designer 实例，便于自动化断言属性写回
g.__designerTemplate = designer.template;
g.__designer = designer;
// 设计画布是「设计态」（条码只画占位框、不真出码），属性矩阵要判的是最终渲染，
// 所以这里把预览渲染也暴露出来，让自动化拿到的就是打印/导出的那一份 HTML。
g.__renderPreview = () => renderPreview();
// 顶部 fixture 下拉列表所需数据
g.__fixtures = list.map((f) => ({ id: f.id, name: f.name }));
g.__fixtureId = current.id;
g.__ready = true;
