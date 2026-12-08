# 设计器功能对照表：原版 hiprint vs `@hp/designer`

> 目的：把原版 hiprint 设计器的功能面逐项摊开，标注新设计器当前状态与后续优化项，
> 让排期基于源码事实而不是印象。
>
> 原版证据来源（行号基于本仓库快照）：
> - `hiprint-src/src/demo/design/index.vue` —— 官方 demo 的工具栏与所有 API 演示
> - `hiprint-src/src/hiprint/hiprint.bundle.js` —— 设计器内核（`hidraggable` 插件、
>   `BasePrintElement` 的交互方法、`PrintTemplate` 的对齐/选中 API）
> - `hiprint-src/src/hiprint/css/print-lock.css` —— 设计态样式（手柄、辅助线、网格）
> - `hiprint-src/src/hiprint/hiprint.config.js` —— 全局配置项
>
> 新实现证据：`hp-next/packages/designer/src/*`、`tools/designer-elements.mjs`。
>
> 状态标记：**✅ 已做** / **🔶 部分** / **❌ 未做** / **⛔ 明确不做**（有意为之的架构决策）

---

## 一、总览

| 维度 | 原版功能点数 | 已做 ✅ | 部分 🔶 | 未做 ❌ | 明确不做 ⛔ |
|---|---|---|---|---|---|
| 画布与页面 | 12 | 12 | 0 | 0 | 0 |
| 元素交互 | 15 | 15 | 0 | 0 | 0 |
| 属性面板 | 8 | 7 | 0 | 0 | 1 |
| 组件库 | 5 | 5 | 0 | 0 | 0 |
| 数据与 API | 11 | 10 | 0 | 0 | 1 |
| 设计器开关与配置 | 9 | 5 | 0 | 4 | 0 |
| **合计** | **60** | **54** | **0** | **4** | **2** |

> 状态为 2026-12-08 补齐逐元素 draggable 与越界开关后的结果（此前多页预览/页面装饰为 52✅/0🔶/6❌/2⛔，
> 2026-12-07 补齐 O1~O10 后为 48✅/1🔶/9❌/2⛔）。
> 另有 2 条架构级"明确不做"（手柄塞进元素 DOM、整份 JSON 快照）写在第三节末尾的注释里，
> 它们是对原版**实现方式**的替换，不占功能点行。
>
> 剩余 4 个 ❌ 均为**明确不做的低优先级设计器开关**：i18n、手柄显隐、QT 唯一 field 模式、
> 外部容器选择器（价值低/需独立工程）。

第一版交付的是一条**垂直切片**：13 种内置元素全部可拖入/双击新增、选中、移动、
8 向缩放、吸附、schema 属性编辑、删除、撤销重做、保存 JSON、接回打印/PDF。
随后按本表补齐了 O1~O10（多选对齐、纸张、导入清空、键盘微调、旋转手柄、复制粘贴、
公共 API、折叠面板、setConfig、图片回调），功能点从 23 项✅提升到 48 项✅。
下表记录的是**完整功能面与最终状态**。

---

## 二、画布与页面（12 项）

| 功能点 | 原版出处 | 状态 | 新实现 / 说明 |
|---|---|---|---|
| DOM + 绝对定位 + pt 画布 | bundle `8596` `hiprint-printPaper` | ✅ | `canvas.ts` 用 `.hp-page` + `.hp-el`，pt 定位，与打印同源 |
| 缩放（±按钮 + 百分比显示） | demo `27-38`, `820` `zoom()` | ✅ | 工具栏 ±、0.25~3 倍、`setZoom()` |
| 分页预览（多页画布） | bundle `8631` `createPaperNumber` | ✅ | 多页缩略条同屏显示所有面板，点缩略图切页；`＋新增页/×删页` 走命令栈，可撤销；缩略条可收起成一行（192px→37px，保留页码摘要与新增页按钮） |
| 网格背景 | demo `577` `design({grid:true})`，CSS `283` | ✅ | `setGuides({grid})` / 工具栏"网格"，纯 overlay CSS 背景 |
| 标尺（Ruler） | bundle `8703` `createRuler()` | ✅ | `setGuides({ruler})` / 工具栏"标尺"，mm 刻度在页面上方/左侧，不遮挡画布 |
| 纸张预设（A3/A4/A5/B3/B4/B5） | demo `5-10` `paperTypes` | ✅ | 工具栏纸张下拉 + `applyPaperPreset()`（`PAPER_PRESETS`） |
| 自定义纸张宽高 | demo `11-25` `setPaper(w,h)` | ✅ | `setPaper(w,h)` 写 `panels[0]`（`SetPaperCommand`，可撤销） |
| 旋转纸张 | demo `39`, bundle `10033` `rotatePaper()` | ✅ | `rotatePaper()` 交换宽高 + 切换 `panel.rotate`，**元素坐标不动**；原版打印/PDF 也不消费 rotate，我们按同样语义透传 |
| 页眉线 / 页脚线 | bundle `8597/8605` `createHeaderLine/createFooterLine` + `8653` `dragHeadLineOrFootLine` | ✅ | 设计态按 `paperHeader/paperFooter` 显示虚线辅助线，**可垂直拖动回写**（axis:'v'/moveUnit:'pt'，页眉钳 `[0,footer-10]`、页脚钳 `≥header+10`，走命令栈可撤销）；不进模板元素、不进打印 DOM |
| 页码双击编辑 | bundle `8631` `dblclick.hiprint` | ✅ | 自动页码占位：单击打开页面设置，双击切换隐藏；页面设置可编辑格式/位置/是否跨页连续 |
| 清空画布 | demo `43-54` `clearPaper()` → `hiprintTemplate.clear()` | ✅ | 工具栏"清空" + `clear()`，走 `ReplaceDocumentCommand` 可撤销 |
| 水印（设计态/打印态） | bundle `8631` `createWaterMark` | ✅ | 打印/渲染层已有；设计态复用 `watermarkHtml()` 显示同一图层，页面设置可编辑内容/角度/平铺/颜色/时间戳 |

## 三、元素交互（15 项）

| 功能点 | 原版出处 | 状态 | 新实现 / 说明 |
|---|---|---|---|
| 拖入新增 | demo `204-206` `ep-draggable-item` | ✅ | `Palette` 拖入 + 双击；`registry.list()` 自动生成 |
| 单击选中 | bundle `1498` `multipleSelect` | ✅ | `canvas.ts` mousedown 选中 |
| 移动 | bundle `6876` `hidraggable` + axis | ✅ | 拖动 + X/Y 精确输入；命令栈落盘 |
| 8 向缩放 | bundle `7495-7518` 8 个 `resizebtn` | ✅ | overlay 层 8 手柄（`nw/n/ne/e/se/s/sw/w`），最小 8pt |
| 吸附对齐线 | bundle `1227-1300` `createLineOfPosition` 四边辅助线 | ✅ | `viewport.ts` `snapRect()`，overlay 红线（与元素、画布边界对齐） |
| 删除（按钮 + 键） | bundle `7511` `.del-btn`, `1423-1435` Backspace/Delete | ✅ | 属性面板删除按钮 + Delete/Backspace；输入框内不触发 |
| 撤销 / 重做 | demo `564` `history:true`, bundle `9854` Ctrl+Z/Y | ✅ | 命令模式 + 连续操作合并，比原版整份 JSON 快照更省内存 |
| 元素旋转（手柄） | bundle `7506-7508` `r` resizebtn + `967` `onRotate` | ✅ | overlay 第 9 个 `r` 圆形手柄，`RotateCommand` 连续 merge；与属性面板 rotate 双向同步 |
| 方向键微调 | bundle `1437-1486`，步长 `movingDistance:1.5pt` | ✅ | 1.5pt / Shift 15pt，`MultiMoveCommand` merge；输入框内不触发 |
| 多选（Ctrl/⌘ 点选） | bundle `1416-1420` ctrlKey 多选 | ✅ | Ctrl/⌘ 点选切换集合成员；`selection: ElementHandle[]` + 批量属性面板 |
| 框选（橡皮筋） | bundle `5441` `multipleSelectByXY` | ✅ | 画布空白拖拽画框，与矩形相交的元素选中；支持加选 |
| 对齐（左/中/右/上/中/下） | demo `168-185`, bundle `11103` `setElsAlign` | ✅ | 工具栏 6 按钮，`alignRects()` 以选区包围盒为基准，结果钳制在纸张内 |
| 分散（横向/纵向） | demo `186-191` `distributeHor/Ver` | ✅ | `distributeRects()` 按中心点均分首尾空间 |
| 间距（水平/垂直 10pt） | demo `163-166`, bundle `11182` `setElsSpace` | ✅ | `spaceRects()` 以最左/上元素为锚依次 +10pt |
| 复制 / 粘贴 | bundle `1324` Ctrl+C, `9869` Ctrl+V | ✅ | Ctrl+C/V，`CopyElementsCommand` 深拷贝 + +10pt 偏移，撤销干净 |

⛔ **明确不做（架构决策，不是遗漏）**：
- 把 `.resize-panel` / `.del-btn` 塞进元素 DOM（原版做法，导致 HTML 快照与 diff 困难）→ 我们用 overlay 层。
- 每次拖动存整份 JSON 快照（原版上限 50 份）→ 我们用命令 diff。

## 四、属性面板（8 项）

| 功能点 | 原版出处 | 状态 | 新实现 / 说明 |
|---|---|---|---|
| schema 驱动字段 | config `hiprint.config.js` 各 `options` 段 | ✅ | 由 `defineElement.schema` 生成，13 种元素全覆盖（见 `designer-elements.mjs`） |
| 12 种控件类型 | config 各类 option 类 | ✅ | text/textarea/code/number/select/color/switch/font/field-picker/columns-editor/column-props |
| Tab 分页（基础/样式/列/高级） | bundle `10407` `prop-tabs`，table.tabs | ✅ | `SchemaNode {kind:'tabs'}`；表格按旧配置 4 Tab 布局，布局字段并入基础 Tab |
| 列编辑器（复选/排序/删列） | bundle `4513` `columns` 控件（checkbox list + hidraggable） | ✅ | `columns-editor` 控件：勾选显示、拖拽排序、点列名进列属性；嵌套表头写回叶子行 |
| 列属性面板（23 项） | bundle `6093` 点 thead td → `customOptionsInput` | ✅ | 点画布表头 `th[data-col]` 或列列表 → 列 Tab 显示 `COLUMN_PROPS_SCHEMA` 23 项，含 `title#field` 语法 |
| 位置尺寸组 | config 通用项 | ✅ | 公共布局字段（左/上/宽/高/旋转），有 Tab 时并入基础 Tab（对齐旧引擎 coordinate/widthHeight） |
| 条件显示 `when` | config `hidden` 逻辑 | ✅ | `SchemaNode.when` 支持 |
| 代码属性校验（保存时） | bundle `232` 记载的 eval 静默降级缺陷 | ✅ | `compileSync` 校验，错误定位到字段，不合法不写回（针对原版缺陷的改进） |
| 分组折叠 | config `groups` | ✅ | group 标题 `▾/▸` 点击展开/收起 |
| 动态改写配置 | demo `582-753` `hiprint.setConfig()` 隐藏/重写/新增选项 | ✅ | `setConfig(type, override)` + `applySchemaOverride()` 支持 hide/replace/add，即时重绘面板 |
| 自定义控件类注入 | bundle 手写控件类体系 | ⛔ | 架构决策：插件只写 schema 数据，不注入控件类（否则无法零依赖/Node 端跑） |

## 五、组件库（5 项）

| 功能点 | 原版出处 | 状态 | 新实现 / 说明 |
|---|---|---|---|
| 拖拽项列表 | demo `199-206` `ep-draggable-item` + `buildByHtml` | ✅ | `registry.list()` 自动生成，应用零配置 |
| 按 group 分组 | config `group` 字段 | ✅ | 组件库按 `def.group` 分组 |
| 拖入落点即新增 | bundle `5688` `hidroppable` | ✅ | 落点 pt 坐标做半 pt 对齐 + 边界修正 |
| 自定义字体列表 | demo `551-562` `fontList` / `setFontList` | ✅ | `fontList` 选项 + `setFontList()`，font 控件用 `datalist` 候选 |
| 双击组件新增 | —（原版无） | ✅ | 我们的便利入口，也为端到端验收提供可靠触发方式 |

## 六、数据与 API（11 项）

| 功能点 | 原版出处 | 状态 | 新实现 / 说明 |
|---|---|---|---|
| 导出模板 JSON | demo `1135` `getJson()` | ✅ | `toJSON()` + 保存按钮下载 |
| 导入模板 JSON | demo `1127` `update(JSON.parse(...))` | ✅ | `importTemplate(json)` 带 `panels` 校验，坏 JSON 走 `onError`，整份可撤销 |
| 获取选中元素 | demo `781` `getSelectEls()` | ✅ | `Designer.getSelected()` / `getSelectedAll()` 返回元素引用 |
| 按 field 选中 | demo `1145` `selectElementsByField()` | ✅ | `selectByField(field)` 精确选中所有命中元素 |
| 批量更新属性 | demo `1152/1155` `updateOption(key,val)` | ✅ | `updateOption(key,val)` + 多选批量属性面板，走 `MultiSetOptionCommand` |
| 数据变更回调 | demo `567` `onDataChanged(type,json)` | ✅ | `onDataChanged(type, json)`，`doc.emit()` 时触发 |
| 更新错误回调 | demo `571` `onUpdateError(e)` | ✅ | `onError(e)`，导入坏 JSON / 配置错误时触发 |
| 打印 / 分批打印 | demo `68-79` | ✅ | `onPreview` 回调接回 `renderTemplate` + `printViaBrowser`（分批打印在 transport 层） |
| PDF 导出 | demo `83-100` | ✅ | 接回 `downloadPdf`（当前光栅，矢量 PDF 属后续工程项） |
| IPP 网络打印 | demo `103-115` | ⛔ | 明确不做 socket/IPP 静默打印（见 COMPAT 决策） |
| 图片选择回调 | demo `531-550` `onImageChooseClick` | ✅ | `createDesigner({onImageChoose})`，src 字段旁"选择…"按钮，宿主返回 URL 写回 |

## 七、设计器开关与配置（9 项）

| 功能点 | 原版出处 | 状态 | 新实现 / 说明 |
|---|---|---|---|
| 撤销开关 `history` | demo `564` | ✅ | 默认启用（无开关；命令栈始终在） |
| 缩放范围 | demo `29-31` min/max/step | ✅ | 0.25~3，step 0.1 |
| 语言 / i18n | demo `520` `lang` | ❌ | 界面文案硬编码中文，无 i18n 层 |
| 移动步长 `movingDistance` | config `4` = 1.5pt | ✅ | 方向键 1.5pt / Shift 15pt 内置（未做成可配置选项） |
| 手柄显隐 `showPoints` | bundle `7514` `options.showPoints` | ❌ | 8 手柄固定显示 |
| 元素可拖动 `draggable` | demo/bundle `787/1413` | ✅ | `options.draggable`（默认 true），属性面板「允许拖动」开关；false 时拖动/微调/对齐跳过该元素，resize 仍可用（`hidraggable` 与 `hireizeable` 原版语义） |
| 越界允许 `willOutOfBounds` | demo `565` | ✅ | 模板级开关（默认 true 允许越界），工具栏复选框 + `setWillOutOfBounds()`；false 时越界更新整体拒绝（`settleRect`，对齐 `updateSizeAndPositionOptions`），可撤销 |
| QT 唯一 field 模式 `qtDesigner` | demo `566` | ❌ | 见优化项 O7 |
| 配置容器 / 分页容器选择器 | demo `574-575` | ❌ | 我们用一个 root 容器自包含，无需外部 selector |

---

## 八、优化项（按优先级）

> 优先级依据：**高频 × 依赖少 × 能形成完整子能力**。P0 是"补齐第一版明显缺口"，
> P1 是"从能用走向好用"，P2 是"生态与工程化"。
>
> **实施状态（2026-12-08）**：O1~O10 全部完成并提交；O11 经评估不在设计器层落地，
> 理由见下表。验证：274 单测全绿、`tools/designer-enhanced.mjs` 22 项端到端全绿、
> 多页/页面装饰/拖拽开关/页眉页脚线拖动/布局五套端到端全绿、golden 可比样本坐标误差 0。

### P0 —— ✅ 已完成

| 编号 | 优化项 | 涉及功能点 | 落地实现 | 状态 |
|---|---|---|---|---|
| **O1** | 多选 + 对齐分布 | 多选、框选、6 向对齐、2 向分散、2 向间距、批量改属性 | `DesignerCanvas` 多选态（`selection: ElementHandle[]`）；Ctrl/⌘ 点选 + 橡皮筋框选；`align.ts` 纯算法（`boundsOf`/`alignRects`/`distributeRects`/`spaceRects`）；`MultiMoveCommand` 批量落盘，对齐/分布后钳制在纸张内；工具栏 10 个按钮 + 批量属性面板 | ✅ |
| **O2** | 纸张工具（预设 + 自定义 + 旋转 + 网格/标尺开关） | 纸张预设、自定义宽高、旋转纸张、网格、标尺 | `PAPER_PRESETS`（A3~B5）+ `setPaper()`；`SetPaperCommand`/`RotatePaperCommand`（对齐原版：交换宽高 + `rotate` 字段，元素不动，可撤销）；网格/标尺纯 overlay CSS + mm 刻度在页面外，不动元素 DOM | ✅ |
| **O3** | 模板 JSON 导入 / 清空画布 | 导入 JSON、清空画布 | `ReplaceDocumentCommand` 整份替换（保持 panels 数组引用稳定）；`importTemplate()` 带 `panels` 数组校验，坏 JSON 走 `onError` 回调不静默；清空可撤销 | ✅ |
| **O4** | 键盘微调（方向键 1.5pt + Shift 加速） | 方向键微调、`movingDistance` | `onKey` 方向键分支，1.5pt / Shift 15pt；`MultiMoveCommand` merge 合成一条；输入框/contenteditable 内不触发；Ctrl+A/C/V 同批补齐 | ✅ |

### P1 —— ✅ 已完成

| 编号 | 优化项 | 涉及功能点 | 落地实现 | 状态 |
|---|---|---|---|---|
| **O5** | 旋转手柄 | 元素旋转手柄、手柄显隐 | overlay 第 9 个 `r` 圆形手柄，以元素中心算角度；`RotateCommand` 连续旋转 merge；与属性面板 rotate 双向同步；多选中只给主选中显示手柄 | ✅ |
| **O6** | 复制 / 粘贴 / 复制偏移 | Ctrl+C/V | `CopyElementsCommand` 深拷贝 + +10pt 偏移；redo 复用同一批对象保证撤销干净；Ctrl+C/V 快捷键 | ✅ |
| **O7** | 公共 API 补齐 | 选中元素、按 field 选中、批量 updateOption、onDataChanged/onUpdateError | `Designer` 接口加 `getSelected()/selectAll()/selectByField()/updateOption()/onDataChanged/onError`；`doc.emit()` 回调带变更类型与 JSON | ✅ |
| **O8** | 属性面板分组可折叠 + 自定义字体列表 | 分组折叠、fontList | group 标题 `▾/▸` 点击折叠；`font` 控件接 `fontList` 的 `datalist` 候选；`setFontList()` 运行时替换 | ✅ |

### P2 —— 生态与工程化（1 完成 / 1 完成 / 1 评估不做）

| 编号 | 优化项 | 涉及功能点 | 落地实现 | 状态 |
|---|---|---|---|---|
| **O9** | 配置动态改写 `setConfig()` | 动态改写配置、QT 模式、i18n | `config.ts` 的 `applySchemaOverride()` 纯函数（hide/replace/add，递归命中 group，不改入参）；`Designer.setConfig(type, override|null)` 原地改写并即时重绘属性面板。**QT 唯一 field 模式与 i18n 未做**——前者是独立约束功能，后者需整套文案层，均不在本轮范围 | ✅（核心） |
| **O10** | 图片选择器回调 | `onImageChooseClick` | `createDesigner({ onImageChoose })`；图片元素 `src` 字段旁加"选择…"按钮，宿主返回 URL（支持 Promise）写回 src 并进命令栈 | ✅ |
| **O11** | 矢量 PDF | PDF 导出（质量升级） | **评估结论：不在设计器层落地**。当前 `downloadPdf` 走 html2canvas 光栅；矢量 PDF 需把 DOM/CSS 排版翻译成 PDF 绘图指令 + 中文字体子集嵌入（数 MB 字形数据），属渲染层独立工程，与"设计器交互缺口"无关。对照表保留此项作为渲染层路线图的输入 | ⛔（评估不做） |

---

## 九、几条关键判断

1. **先垂直切片、再横向铺开，顺序是对的**。第一版只做 23 项但覆盖每个元素的完整闭环；
   补齐 O1~O10 后达到 48 项，全程没有为任何单个功能改过元素注册表或渲染内核。
2. **我们主动改进了原版三个缺陷**（手柄塞进元素 DOM、整份 JSON 快照、formatter eval 静默降级），
   这三项在表里标为"明确不做"，不是能力缺失。
3. **多选对齐是补齐里收益最大的一项**——原版 demo 专门给了一整栏（8 个按钮）。落地时用
   `align.ts` 纯算法 + `MultiMoveCommand` 批量命中的方式，让对齐/分布/间距/键盘微调/批量改属性
   共用一条撤销路径，避免了原版每类操作各写一套命令的维护成本。
4. **逐元素 draggable / 越界开关按原版语义补齐**，而不是"差不多就行"：
   - `draggable=false` 只禁止移动（拖/微调/对齐分布），resize 仍可用 —— 对齐原版
     `hireizeable` 仅用 draggable 隐藏删除按钮、不禁用 resize 手柄的实现。
   - `willOutOfBounds=false` 是**整次更新被拒绝**（回到原位），不是钳制到边界 —— 对齐原版
     `updateSizeAndPositionOptions` 的四条 `return`；默认值也纠正为 `true`（允许越界）。
5. **剩下的 4 个 ❌ 刻意不做**：i18n/QT/手柄显隐/外部容器选择器，都是低价值开关。
   标尺、网格、页眉页脚线、水印均按"纯 overlay 不改模板"的原则补齐，验证了这个判断。

---

## 十、验收锚点（不变）

无论加多少功能，判定标准始终是架构文档第 20 行那条：

> 新增一个自定义组件，**只能写一个对象 + 一个渲染函数**，不改任何库代码，
> 设计器拖拽 / 属性面板 / 分页 / 打印 / PDF 全部自动可用。

`tools/designer-elements.mjs`（13 种元素全覆盖）与印章 `defineElement` 端到端验收持续守住这条线。
