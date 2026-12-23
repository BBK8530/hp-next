# 自研架构设计：可扩展的打印模板引擎

> 决策前提：主诉求是 **"自定义组件必须是一等公民"**，而非像素级复刻 hiprint。
> 因此本设计把 **元素插件契约** 当作第一性架构，内置 11 种元素**全部作为插件实现**，用它们反过来验证契约。
> 兼容性目标：旧模板 JSON 可导入、模板存储格式不变（不改动 `electron-hiprint` 客户端所需的 JSON）。

---

## 0. 先说清楚：为什么现有架构加不了自定义组件

| 死结 | 代码证据 | 后果 |
|---|---|---|
| 元素类型只有 3 种形态 | `createPrintElementType`：`text`→文本类，`table`→表格类，`else`→通用类 | 自定义组件只能是"通用类 + formatter 塞 HTML" |
| 渲染逻辑是类方法，不是数据 | `BasePrintElement.prototype.getHtml` 被 6 个子类覆写 | 无法从外部注入新渲染器 |
| formatter 是函数**字符串** | `eval("formatter=" + this.options.formatter)` | 无法传闭包、无法引用依赖、有 RCE 面 |
| 属性面板 = 手写控件类 | ~130 个 `this.name=...` + `createTarget()/css()/getValue()` | 每加一个字段要写一个类并注册进 config |
| 无扩展 hook | 全库仅 `provider.addElementTypes` 一个入口 | 无法介入分页、量测、设计态渲染 |
| 设计器与渲染不可分离 | `designer` 与 `renderer` 共享同一批类 | 无法"只渲染不设计"，也无法 Node 端跑 |

**新架构的判定标准**：新增一个自定义组件，**只能写一个对象 + 一个渲染函数**，不改任何库代码，设计器拖拽 / 属性面板 / 分页 / 打印 / PDF 全部自动可用。

---

## 1. 分层与数据流

```
旧模板 JSON（直接就是文档模型，零转换）─────────┐
                                              │
数据 data ────────────────────────────────────>┤
                                              ▼
                                     ┌─────────────────┐
                                     │   Layout Engine │  纯计算，不碰 DOM
                                     │  定位 + 分页     │
                                     └────────┬────────┘
                                              │ PageModel[]
                    ┌─────────────┬───────────┼───────────┬─────────────┐
                    ▼             ▼           ▼           ▼             ▼
              render-html    render-pdf   print(iframe)
              (字符串)        (光栅PDF)     (浏览器)
```

关键约定：

1. **元素插件只产出 HTML 字符串**，不碰全局 DOM、不返回活节点。
   → 可在 Node 里跑（happy-dom 量测）、可 diff、可直接塞给 electron 客户端、可复用给 PDF。
2. **布局引擎不认识具体元素类型**，只认 `{ html, height, breakable, breakAt }`。
3. **设计器是插件的消费者，不是插件的宿主**。插件写一次，设计态（`mode:'design'`）与输出态（`mode:'print'`）都走同一个 `render()`。

---

## 2. 核心契约（这是整个项目的价值所在）

```ts
// packages/core/src/types.ts

export type Unit = 'pt' | 'mm';

export interface ElementOptions {
  left: number; top: number; width: number; height: number;   // pt
  rotate?: number; zIndex?: number;
  fixed?: boolean;             // 每页固定（页眉页脚类）
  pageBreak?: boolean;         // 强制另起一页
  hidden?: boolean;
  [option: string]: unknown;   // 插件自定义字段，引擎不解析
}

export interface RenderContext<T = any> {
  /** 已按 options.field 从 printData 解析后的值；无 field 时为 options.testData */
  value: unknown;
  options: Readonly<ElementOptions> & T;
  data: Record<string, unknown>;      // 整份打印数据（表格/汇总需要）
  mode: 'design' | 'print';
  page: { index: number; total: number };
  runtime: {
    escape(text: unknown): string;                    // HTML 转义，必须用
    format(name: string, value: unknown): string;     // 注册表里的具名格式化器（替代 eval）
    toChineseMoney(n: number): string;                // nzh 封装
    unit: (pt: number) => string;                     // '12.5pt'
  };
}

export interface RenderResult {
  /** 元素内容 HTML（不含外层定位，定位由引擎写） */
  html: string;
  /** 可选：精确高度（pt）。给了就跳过量测，图片/条码/图表务必给 */
  height?: number;
  width?: number;
  /** 是否允许跨页（默认 false）。true 时必须实现 paginate */
  breakable?: boolean;
}

export interface PaginateResult {
  fragments: Array<{ html: string; height: number }>;
  /** 剩余未排完的增量状态，用于下一页继续（表格游标） */
  cursor?: unknown;
}

export interface ElementDefinition<T = any> {
  // ---- 身份 ----
  type: string;                      // 'text' | 'table' | 'seal' | 'chart.bar'
  name: string;                      // 中文显示名
  group?: string;                    // 左侧面板分组：'常规' | '辅助' | '自定义'
  icon?: string;

  // ---- 默认值与属性面板 ----
  defaultOptions: Partial<ElementOptions> & T;
  schema: SchemaNode[];              // 见 §3

  // ---- 渲染 ----
  render(ctx: RenderContext<T>): RenderResult;

  // ---- 分页（可选）----
  canBreak?: boolean;
  paginate?(ctx: RenderContext<T> & { availableHeight: number; cursor?: unknown }): PaginateResult;

  // ---- 设计态辅助（可选）----
  sizing?: 'free' | 'aspect-lock' | 'auto-height';
  /** 设计态额外吸附点/约束，如表格列宽拖拽手柄 */
  designHandles?(ctx: RenderContext<T>): Array<{ x: number; y: number; cursor: string }>;
}
```

**这就是"加组件"的全部成本**：一个对象、一个 `render` 纯函数、一个 `schema` 数组。

---

## 3. 属性面板：schema 驱动 + 自定义控件逃生舱

```ts
export type SchemaNode =
  | { kind: 'group'; title: string; children: SchemaNode[] }
  | { kind: 'field'; key: string; label: string; control: Control; when?: (o: any) => boolean }
  | { kind: 'custom'; key: string; label?: string; component: CustomControl };

export type Control =
  | { type: 'text'; placeholder?: string; maxLength?: number }
  | { type: 'textarea' }
  | { type: 'number'; min?: number; max?: number; step?: number; suffix?: 'pt' | 'mm' | '%' }
  | { type: 'select'; options: Array<{ label: string; value: string | number }> }
  | { type: 'color' }
  | { type: 'switch' }
  | { type: 'font' }                                  // 字体族 + 字号 + 粗细组合控件
  | { type: 'field-picker' }                          // 从 setFields() 注册的字段里挑
  | { type: 'code'; lang: 'js'; signature: CodeSignature } // 函数代码输入（formatter/styler 族），见 §3.1
  | { type: 'columns-editor' };                       // 表格专用（引擎内置）
```

- 内置控件共 10 个，覆盖 90% 场景；**hiprint 用 ~130 个手写类做的事，这里 10 个控件 + schema 声明即可**。
- `code` 控件是刻意保留的：函数代码作为**字符串**存储是存量模板的既定事实，也是用户的既有手感，不能砍（详见 §3.1）。
- `when` 支持条件显隐（如"仅当 `textType==='barcode'` 时显示 `barcodeFormat`"），替代 hiprint 的 `HIPRINT_CONFIG.hidden` 静态表。
- `kind: 'custom'` 是逃生舱：自定义组件可以塞任意 Vue/React 组件作为属性编辑器，**不需要继承任何内部类**。

### 3.1 代码型属性：`code` 控件 + `CodeRunner`（formatter / styler 兼容策略）

**结论先行：字符串函数体作为"存储格式"必须保留；要换掉的是"执行位置"，不是"书写方式"。** 把 `formatter` 改成"注册函数名 / 引用"的方案对存量模板和用户手感都是破坏性的，不做。

旧引擎共 16 处 `eval`，其中 15 处是同一个模式：

```js
if (this.options.formatter) { var s = "formatter=" + this.options.formatter; eval(s); }
```

字符串本身就是**完整函数表达式**（`function(v,o,d){…}` 或箭头函数），覆盖 13 个 option key + 1 个页码模板串：

| 类别 | option key | 调用签名 | 返回 |
|---|---|---|---|
| 元素值 | `formatter` | `(value, options, templateData)` | 任意值 |
| 元素样式 | `styler` | `(value, options, $el, templateData)` | CSS 对象 |
| 表格 | `footerFormatter` / `groupFormatter` / `groupFooterFormatter` / `groupFieldsFormatter` / `rowStyler` / `rowsColumnsMerge` | `(value, options, row, templateData)` 族 | 值 / CSS / 二维数组 |
| 列级 | `formatter2` / `styler2` / `stylerHeader` / `renderFormatter` / `tableSummaryFormatter` | `(value, column, row, data)` | 值 / CSS |
| 页码 | `paperNumberFormat` | **不是函数**：`eval("`" + fmt + "`")` | 字符串 |

处理方式：

1. **`code` 作为第 10 个内置控件**（`{ type:'code', lang:'js', signature:'formatter' }`）。属性面板里依然是一个能写函数代码的输入框，用户手感不变；额外给语法高亮、形参签名提示、"试算"按钮（填一行测试数据当场看输出）。
2. **存储格式不变**：`options.formatter` 仍是字符串，旧模板原样读取，新编辑器保存后仍是字符串 → 后端、`electron-hiprint`、`node-hiprint-*` 全部无感。
3. **新增 `CodeRunner` 策略接口**，引擎只依赖接口，不依赖 `eval`：

```ts
export interface CompiledFn { (...args: any[]): any }

export interface CodeRunner {
  /** 批量编译；按 source 去重；返回的全纯可调用 */
  compile(sources: string[]): Promise<CompiledFn[]>
  readonly isolation: 'none' | 'worker' | 'wasm'
}
```

三档设计，按模板来源的信任级选择（也可显式注入）。**当前只落地 `InlineRunner`**（2026-12-08 决定 C2 `WorkerRunner` 不做）：

| Runner | 实现 | 隔离效果 | 体量 |
|---|---|---|---|
| `InlineRunner` | `new Function('return (' + src + ')')()`，按 source 缓存 | 切断闭包（已严于当前的直接 `eval`），仍在主 realm | ~30 行 |
| ~~`WorkerRunner`~~ | ~~blob worker，bootstrap 里 `delete self.fetch / XMLHttpRequest / WebSocket / importScripts / indexedDB / caches`，`postMessage` 传参~~ | 物理上无 DOM / 无 cookie / 无网络，任意 JS 语义不变 | ~~120 行~~（不做） |
| `QuickJSRunner` | `quickjs-emscripten`，内存 + 超时上限 | 真沙箱，可跑不可信租户模板 | ~1 MB wasm（不排期） |

落地路线（2026-12-08 修订）：**只做 `InlineRunner`**；`WorkerRunner` 与 `QuickJSRunner` 保留在接口上（`isolation` 字段），不排期 —— 理由见下方实测修正。

> **实测修正（M0 抽样 8 个官方模板后）**：`template5` 的 4 个 `formatter` 全部直接操作 `document`
> （`document.createElement("script")` 动态加载 datamatrix / bwip-js，再用 `bwipjs.toCanvas` 画条码）。
> 也就是说「formatter 是纯函数」这个前提在真实模板里**不成立**。
> 因此 `WorkerRunner` 不能作为默认档，只能作为「模板显式声明为纯函数」时的可选档；
> 默认必须是 `InlineRunner`，遇到 DOM 依赖时降级而不是报错。
>
> **结论（2026-12-08）**：既然可选档没有任何真实用户，`WorkerRunner` 直接不做（C2 已裁）。
> 需要它的场景（模板来自不可信租户）目前不存在；真出现时按 `CodeRunner` 接口补一个实现即可，
> 引擎侧一行不用改 —— 这正是当初把 `compile` 抽成接口的目的。

**唯一的真实代价：`formatter` 从同步变异步。** 用"预取-回填"化解，渲染器保持同步：

```ts
// pass 0：遍历一次模板，收集全部代码调用点（含实参快照）
const sites = collectCodeSites(template, data);        // [{ id, hash, args }]

// 一次往返：整次渲染 1 次，不是每元素 1 次
const fns     = await runner.compile(uniqueSources(sites));
const results = await runner.invoke(fns, sites);       // Map<siteId, result>

// pass 1：同步渲染，formatter 退化为查表
const pages = layoutAndRender(template, data, resolveFrom(results));
```

性质：
- 往返次数 = 1 次 / 渲染（若将来接 worker，约 1~3 ms），与元素数量无关；
- `formatter` 被强制成纯函数 → 可单测、可缓存、可 diff；
- 同 `(hash, args)` 命中缓存时零开销，重复打印同一张单据基本不增加成本。

**两个必须提前验证的约束：**

1. **`styler` 的第 3 个参数是真实 jQuery 元素**——`stylerCss()` 里是 `n(value, this.options, t, templateData)`，`t` 是 DOM。约定"只返回 CSS 对象、不用第 3 参"的 styler 可直接进 worker；用了的必须留在 `InlineRunner`。迁移前用正则扫一遍存量模板 `styler` 的形参引用情况。
2. **CSP**。严格 CSP（无 `unsafe-eval`）会让 `InlineRunner` 与 `WorkerRunner` 同时失效（blob worker 继承文档 CSP）。有这条约束时只有 quickjs（`wasm-unsafe-eval`）可行——所以 `CodeRunner` 必须是可替换接口，而不是写死 `new Function`。

**三个零成本收益（与选哪档无关，可立刻做）：**
- 现在的 `eval(s)` 是**直接 eval**，能读到外层闭包（`n` / `t` / `e` / `this`）；换 `new Function` 后对这 15 处语义完全等价，但闭包被切断。
- 现在**每次渲染都重新编译**（`getData()` → `getFormatter()`，无缓存），设计器拖动时每帧都在 `eval`。按 source 缓存是白拿的性能。
- 现在编译失败走 `catch { console.log(t) }`，**静默降级成打印原始值**——写错一个字符，单据照样打出来、只是格式不对。把校验挪到**设计器保存时**并定位到具体元素，比"去掉 eval"更值钱。

---

## 4. 布局与分页引擎（规格化，可单测）

### 4.1 输入输出

```ts
interface LayoutInput {
  template: LegacyTemplate;   // 旧模板 JSON 的形状，就是文档模型（见 §9）
  data: Record<string, unknown>;
  mode: 'design' | 'print';
}
interface LayoutOutput {
  pages: PageModel[];
}
interface PageModel {
  index: number;
  width: number; height: number;        // pt
  contentTop: number; contentBottom: number;   // = paperHeader / paperFooter
  blocks: PlacedBlock[];                // 绝对定位，已带最终 html
  paperNumber?: { left: number; top: number; text: string };
  watermark?: WatermarkModel;
}
interface PlacedBlock { key: string; x: number; y: number; w: number; h: number; html: string; }
```

### 4.2 算法（替代 hiprint 的 `PrintReferenceElement` 隐式状态）

```
for each panel（按 index 顺序）:
  pages = [newPage()]
  cursorY = page.contentTop
  for each element（按 zIndex, top, left 排序，fixed 类单独收集）:
    r = def.render(ctx)                        // 纯函数，返回 html + 可选 height
    h = r.height ?? measure(r.html, w)          // 量测：隐藏容器 + getBoundingClientRect
    if !element.fixed && cursorY + h > page.contentBottom:
        if def.canBreak && h > page.contentBottom - page.contentTop:
            // 跨页元素：自己切分
            { fragments, cursor } = def.paginate({ availableHeight, cursor })
            ...
        else:
            cursorY = pushNewPage(); cursorY = page.contentTop
    place(element, x, cursorY, w, h)
    cursorY += h + gap?                          // 不叠 gap，绝对定位语义
  // 页收尾
  for each page: 页码 + 页眉页脚 + 水印
  // 奇偶补白 / lastPaperFooter 溢出补页
```

**与旧引擎的差异（也是改良点）**：
- 旧引擎用 `referenceElement` 链在元素间隐式传递"当前排到哪"，多列布局时容易错页；新引擎用**显式游标 + 列索引**。
- 旧引擎"边渲染边累加行高"决定表格分页；新引擎**先测量、再切分**（两阶段），表格可先算出行高数组，分页结果可预测、可断言。
- 页码续排状态挂在 `LayoutOutput` 上，不再用 `window.hinnn._paperList` 全局缓存。

### 4.3 表格分页的两阶段实现

```
1. buildRows(table def, data) → rows[]                     // 含分组行、小计行、脚注行
2. measureRows(rows, columns) → heights[]                  // 一次性量测，可缓存
3. distribute(heights, usableHeight) → pageRanges[]         // 纯数学，可单测
4. renderPage(range) → html                                 // 每页重复 thead
```
第 3 步是**纯数组计算**，不碰 DOM —— 这是旧引擎最大的可测性缺口，也是合并单元格跨页唯一能处理好的地方。

### 4.4 测量：三层能力，能量就不要猜

分页的每一步都建立在「这个内容有多少高」上。旧引擎全靠真实 DOM 顺带量出来（所以不可测），
纯数学估算又会在页边界上系统性偏移（所以不准）。折中的做法是把测量拆成三层能力，
由调用方注入，元素只声明"我需要量什么"：

| 能力 | 接口 | 浏览器实现 | Node 备用算法 | 用在 |
|---|---|---|---|---|
| 单行文本宽度 | `TextMeasurer.width` | `CanvasMeasurer`（canvas.measureText） | `ApproxMeasurer`（按字符类别估） | 折行决策 |
| 任意 HTML 高度 | `HtmlMeasurer.height` | `DomHtmlMeasurer`（离屏容器 + `getBoundingClientRect`） | `TextHtmlMeasurer`（剥标签后折行累加） | `renderFormatter` / 组头组尾 |
| 表格逐行高度 | `HtmlMeasurer.rowHeights` | 同上，量 `tbody > tr` | 无（退回行估算） | 表格分页 |
| 默认行高比例 | `LINE_RATIO = 9.75/9` | 与 print-lock.css 一致，不量 | 同一个常量 | 表格 / 文本 / 长文本 / `HtmlMeasurer.height` |

两条必须守住的细节，都是踩过的坑：

1. **量的是最终要输出的那版 HTML**。给一个"剥掉 `height` 的版本"去量，`height:100%` 一类的内容会塌成一行，
   量出个假值 —— 而 td 的 `height` 在表格布局里本来就是最小值，量出来正是 `max(声明, 内容)`。
2. **常量必须来自「真实输出的那个媒体」**。行高、默认字号都曾被写成拍脑袋的倍数/固定值
   （1.35、8pt、12pt）：8pt 是自己编的；12pt 是照 **screen** 下的继承值反推的 ——
   而用户拿到的纸面是 **print** 媒体下的 9pt / 9.75pt / `td{height:18pt}`。
   现在默认值统一取 `LINE_RATIO` 与 9pt，且 `npm run golden:*` 整套检查都跑在 print 下。
   注意反面教训：后来试过「量 `normal` 的自然行高」，量出 12.8pt，比旧引擎的 9.75pt 还偏 ——
   **别用「量出来的」替代「旧引擎写死的」，两者规则不同。**

---

## 5. 两个输出通道

| 通道 | 实现 | 要点 |
|---|---|---|
| **浏览器打印** | `pages[] → 单个 HTML（含 `@page{size:...;margin:0}` + `page-break-after`）→ iframe.srcdoc → print()` | 不再依赖页面里挂 `print-lock.css`；CSS 由库自带并内联 |
| **PDF（光栅，已实现）** | `pages[] → html2canvas → JPEG → jsPDF`，逐页光栅化 | 与屏幕像素一致；文字不可选中。已做画布上限防护与大文档自动降采样 |

> **socket 静默打印（`electron-hiprint`）不做** —— 当前项目没有用到这个流程。
> 如果将来需要，实现方式是 `pages[] → HTML 字符串 → socket.emit('news', { html, templateId, printer })`，
> 协议与旧版一致、客户端不用改；`pages[]` 里已经是自包含 HTML，不需要为此改动引擎。

> PDF 矢量输出（pdf-lib 直绘）暂缓：需要元素契约新增 `drawToPdf` 能力，属于增强项，不阻塞使用。

---

## 6. 设计器架构

### 6.1 交互与撤销：命令模式（替代整份 JSON 快照）

```ts
interface Command {
  label: string;
  do(doc: LegacyTemplate): void;
  undo(doc: LegacyTemplate): void;
  /** 连续拖动时合并为一条历史（500ms 内同类命令） */
  merge?(next: Command): Command | null;
}
// MoveElements / ResizeElement / RotateElement / AddElement / DeleteElements
// SetOption / PasteElements / AlignElements / SetColumns / AddPanel
```

- 旧版每拖动一次存一份完整 JSON（上限 50 份），大模板内存与 GC 压力明显；命令模式只存 diff。
- 撤销栈对**属性面板连续输入**可合并，避免"改一个字后退一步"的糟糕体验。

### 6.2 画布

- 保持 **DOM + 绝对定位 + pt**（保真度最高，且与浏览器打印同源，所见即所得）。
- 标尺、吸附线、选框全部用独立 overlay 层，**不污染元素 DOM**（旧版把 `.resize-panel`、`.del-btn` 塞进元素内部，导致 HTML 快照与 diff 困难）。
- 缩放用 `transform: scale()` 只作用于画布容器，坐标换算集中在一个 `viewport` 对象里。

### 6.3 组件库（左侧面板）

- 由注册表**自动生成**：`registry.list().groupBy('group')` → 分组 → 拖拽项。
- 旧版要求应用自己写 `<a class="ep-draggable-item" tid="...">` 并调 `buildByHtml($('.ep-draggable-item'))`——新架构下应用**一行都不用写**。

---

## 7. 目录结构

```
packages/
  core/                 # 零依赖：模型、布局、分页、注册表、schema、命令栈
    src/model.ts        # LegacyTemplate / LegacyPanel / LegacyPrintElement + getField（不做转换，见 §9）
    src/layout/         # LayoutEngine, measure, distribute
    src/registry/       # defineElement(), registry
    src/schema/         # SchemaNode 类型 + 校验
    src/format/         # 具名格式化器注册表（替代 eval）
  elements/             # 内置元素插件（每个一个文件，全部走 defineElement）
    src/text.ts  long-text.ts  image.ts  table/  barcode.ts  qrcode.ts
    src/line.ts  shape.ts  html.ts  watermark.ts
  render-html/          # PageModel[] → HTML + print CSS
  render-pdf/           # PageModel[] → 矢量 PDF（pdf-lib）
  render-image/         # PageModel[] → PNG（可选）
  transport/            # browser-print（socket-print 不做，见 §5）
  designer/             # 设计器内核（框架无关 DOM）+ 命令栈 + 属性面板渲染器
  adapter-vue3/         # <HpDesigner> <HpPreview> useHiprint()
  adapter-vue2/         # 同上（如需兼容存量项目）
  adapter-react/        # 同上
  legacy-json/          # 旧模板 JSON ↔ 新模型（双向）
  playground/           # 垂直切片 demo + 自定义组件示例
```

依赖方向严格单向：`core ← elements ← render-* ← transport ← designer ← adapter-*`。`core` 不依赖任何框架、任何第三方库。

---

## 8. 自定义组件完整示例（目标：20 行以内可跑）

```ts
// 一个"合同印章"组件：图片 + 旋转 + 透明度 + 可显示文字
import { defineElement } from '@hp/core';

export const seal = defineElement<{ src: string; opacity: number; caption: string }>({
  type: 'seal',
  name: '印章',
  group: '自定义',
  sizing: 'aspect-lock',

  defaultOptions: { width: 120, height: 120, opacity: 0.85, caption: '', src: '' },

  schema: [
    { kind: 'group', title: '基础', children: [
      { kind: 'field', key: 'src',     label: '印章图片', control: { type: 'text' } },
      { kind: 'field', key: 'caption', label: '附加文字', control: { type: 'text' } },
    ]},
    { kind: 'group', title: '样式', children: [
      { kind: 'field', key: 'opacity', label: '透明度', control: { type: 'number', min: 0, max: 1, step: 0.05 } },
      { kind: 'field', key: 'rotate',  label: '旋转',   control: { type: 'number', min: -180, max: 180, suffix: '%' } },
    ]},
  ],

  render(ctx) {
    const { options: o, runtime } = ctx;
    return {
      html: `
        <div style="width:100%;height:100%;opacity:${o.opacity};
                    display:flex;align-items:center;justify-content:center">
          <img src="${runtime.escape(o.src)}" style="width:100%;height:100%;object-fit:contain">
          ${o.caption ? `<span style="position:absolute;bottom:0;font-size:9pt">${runtime.escape(o.caption)}</span>` : ''}
        </div>`,
      height: o.height,          // 已知高度，跳过量测
    };
  },
});
```

注册后：左侧面板自动出现「自定义 / 印章」、可拖入画布、可缩放旋转、属性面板自动渲染 4 个字段、打印 / PDF 全部可用。**没有改一行库代码，没有 eval，没有控件类。**

---

## 9. 兼容层：**不做转换**，旧模板 JSON 就是文档模型

> 这一章原本设计的是「旧 JSON ↔ 新 `TemplateModel` 双向适配器」。**实现时没有采用**，
> 实际做法是把旧 JSON 的形状直接作为输入类型（`packages/core/src/model.ts` 的
> `LegacyTemplate` / `LegacyPanel` / `LegacyPrintElement`），因此**不存在新旧 JSON 之分**，
> 也没有 `toLegacy` / `fromLegacy`。

### 为什么不做转换

| 方案 | 代价 | 收益 |
|---|---|---|
| 引入新模型 + 双向适配器 | 每个字段两处定义、两处校验；转换层本身是 bug 温床（漏字段、默认值不一致）；**两套真相** | 内部模型更干净 |
| **直接用旧 JSON（实际采用）** | 模型里带着历史字段（`dataMode`、`printElementType.title` 等） | 8 个官方模板**一字不改**即可渲染；兼容性风险立即归零；字段映射错了会立刻在 golden 里暴露 |

判定依据很直接：**渲染器是唯一的消费者，而它本来就要理解旧字段的语义**（`fixed`、`paperHeader`、
`tableFooterRepeat`、`groupFields` 挂在 `printElementType` 上……）。中间再加一层模型，
只是把「理解旧字段」这件事做两遍。

### 各字段的实际处理

| 旧字段 | 处理 | 位置 |
|---|---|---|
| `panels[].width/height`（**mm**） | 读入时 `mmToPt` 转 pt，**不改写原值** | `layout.ts` |
| `panels[].paperHeader/paperFooter`（pt） | 原样使用 | `layout.ts` |
| `printElements[].options.*`（pt） | 原样使用 | 各元素 `render` |
| `printElementType.type` | 原样作为注册表的 key，**不做重命名** | `registry.get(type)` |
| `printElementType.columns`（二维数组） | 原样读，多行表头直接由二维结构驱动 | `table.ts` |
| `printElementType.groupFields` | **从这里读**（旧引擎就是这么写的，放 `options` 不生效） | `table.ts` |
| `options.formatter` 等代码型属性 | 字符串原样保留，执行走 `CodeRunner`（§3.1） | `code.ts` |
| `options.paperNumberFormat` | 占位符字符串 `${paperNo}` / `${paperCount}`，**不 eval** | `decorations.ts` |
| `options.transform`（旋转角度） | 旧模板兼容读取，输出 `transform: rotate(Ndeg)`；新模板统一写 `options.rotate`（设计器不再产出 transform） | `layout` / `render-html` |
| `dataMode` | 不处理（对渲染无影响） | — |

### 什么情况下才需要转换层

只有一种：**设计器的文档模型不是旧 JSON**。那时才需要 `toLegacy(model)` 把编辑结果写回旧格式。

设计器还没做（M2），所以这是一个**待定决策**，而不是待办任务。建议：

- **推荐**：设计器直接以旧 JSON 为文档模型（属性面板由 `defineElement.schema` 驱动，改动写回 `options`）。
  零转换、零信息丢失，保存即 `JSON.stringify(doc)`。
- 备选：若将来确实要引入干净模型（例如要支持旧格式表达不了的特性），再补双向适配，
  并且必须用「读入 → 写出 → 再读入」的往返一致性测试兜住。

### 兼容策略分级（保留）

1. 只读兼容（已完成）：能打开、能打印所有存量模板。
2. 写回兼容（**暂不需要**）：只有引入新模型时才有意义。
3. 完全等价（不做）：不追求与旧引擎像素一致，允许 0.5~1pt 差异，用黄金样本加人工抽检把关。

---

## 10. 里程碑（垂直切片优先，13 周量级）

| 阶段 | 内容 | 验收标准 |
|---|---|---|
| **M0** 1 周 | monorepo + `core` 契约 + `defineElement` + 单个 `text` 元素 + `render-html` 跑通 | `data → HTML` 端到端可打印 |
| **M1** 2 周 | 布局引擎 + 分页（文本跨页、按行分页、表头重复、页码、多面板） | 纯函数级单测覆盖分页；黄金样本 HTML 结构 diff 通过率 > 90% |
| **M2** 3 周 | 设计器基本流程：拖拽入画布 / 选中 / 拖动 / 缩放 / 吸附 / schema 属性面板 / 撤销重做 / JSON 读写 | **自定义组件（印章）端到端可用**——这是本项目的验收点 |
| **M3** 1 周 | 输出通道：iframe 打印 + 光栅 PDF（socket 静默打印不做，见 §5） | 浏览器打印成功；PDF 页数与页面数严格一致 |
| **M4** 3 周 | 内置元素补齐：table 高级（合并/分组/小计/一行多组）、图片、条码、二维码、线/形、HTML、水印 | 旧模板样本 100% 可渲染 |
| **M5** 2 周 | 迁移与灰度：埋点与告警、插件开发指南、灰度开关、存量模板回归（legacy adapter 与 `WorkerRunner` 已裁，见 PLAN） | 存量模板抽样 50 个无阻断问题 |

> 真实工期对单人是 **3.5~4 个月**（M4 的表格边界条件最容易失控）。若只能压到 8 周，就砍 M4 到"常用 6 种元素"，其余用 `html` 元素顶上。

---

## 11. 风险与对冲

| 风险 | 概率 | 对冲 |
|---|---|---|
| 表格分页边界条件失控 | 高 | 两阶段算法 + 把 CHANGELOG 里每条 fix 转成 fixture 用例（60 KB changelog 是免费的用例库） |
| 两套引擎输出不一致导致迁移阻塞 | 高 | 黄金样本库（Phase 0 必做）+ 只承诺结构等价不承诺像素等价 |
| 设计器交互细节做不全（吸附/多选/标尺） | 中 | M2 只做"能用的 6 个交互"，其余按用户反馈补；先有垂直切片再谈完备 |
| 自定义组件的 HTML 无法矢量化 PDF | 中 | PDF 分级降级（矢量优先，HTML 转成图片顶上），并在插件文档里标注 |
| 工期被"补齐 11 种元素"拖垮 | 高 | 内置元素与自定义组件**用同一套契约**，先把 `html` 元素做扎实作为通用备选 |

---

## 12. 与旧 API 的映射（迁移速查）

| 旧 | 新 |
|---|---|
| `hiprint.init({providers:[new P()]})` | `registry.register(...)` 或 `createEngine({ elements })` |
| `new hiprint.PrintTemplate({template})` | `layoutTemplate(json, data)` / `renderTemplate(json, data)` |
| `tpl.design('#el', {grid:true})` | `mountDesigner(el, { template, showGrid: true })` |
| `tpl.getHtml(data, opts)` | `renderHTML(template, data, opts)` |
| `tpl.print(data)` | `printViaBrowser(pages)` |
| `tpl.print2(data, {printer})` | **不实现**（socket 静默打印不做，见 §5） |
| `tpl.toPdf(data)` | `renderPDF(pages)` |
| `tpl.getJson()` | `JSON.stringify(doc)`（文档模型就是旧 JSON，无需转换） |
| `tpl.on('printSuccess')` | `printViaBrowser()` 返回 Promise |
| `hiprint.PrintElementTypeManager.buildByHtml($('.x'))` | 不需要，组件库自动生成 |
| `window.hiprint / hiwebSocket` | `engine` 实例（可多实例并存） |

---

## 13. 下一步（建议立即做的一件事）

**先做 M0 的"契约验证"**：不写设计器、不写表格，只做
`defineElement(seal) → layout → renderHTML → 浏览器打印` 这一条 30 行的流程。

如果这条流程在半天内能跑通，说明这套接口能用，值得投 M1/M2；
如果跑不通（比如量测、单位、打印 CSS 有硬阻碍），**在花 3 个月之前就该发现**。

这是整个方案里成本最低、信息量最大的一步。
