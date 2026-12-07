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
| 画布与页面 | 12 | 2 | 1 | 9 | 0 |
| 元素交互 | 15 | 7 | 1 | 7 | 0 |
| 属性面板 | 8 | 5 | 1 | 1 | 1 |
| 组件库 | 5 | 4 | 0 | 1 | 0 |
| 数据与 API | 11 | 3 | 1 | 6 | 1 |
| 设计器开关与配置 | 9 | 2 | 0 | 7 | 0 |
| **合计** | **60** | **23** | **4** | **31** | **2** |

> 另有 2 条架构级"明确不做"（手柄塞进元素 DOM、整份 JSON 快照）写在第三节末尾的注释里，
> 它们是对原版**实现方式**的替换，不占功能点行。

第一版交付的是一条**垂直切片**：13 种内置元素全部可拖入/双击新增、选中、移动、
8 向缩放、吸附、schema 属性编辑、删除、撤销重做、保存 JSON、接回打印/PDF。
覆盖的是"高频核心路径"，下表把剩下的功能面讲清楚。

---

## 二、画布与页面（12 项）

| 功能点 | 原版出处 | 状态 | 新实现 / 说明 |
|---|---|---|---|
| DOM + 绝对定位 + pt 画布 | bundle `8596` `hiprint-printPaper` | ✅ | `canvas.ts` 用 `.hp-page` + `.hp-el`，pt 定位，与打印同源 |
| 缩放（±按钮 + 百分比显示） | demo `27-38`, `820` `zoom()` | ✅ | 工具栏 ±、0.25~3 倍、`setZoom()` |
| 分页预览（多页画布） | bundle `8631` `createPaperNumber` | 🔶 | `setPanel(index)` 可切面板，但**无多页同屏/页序缩略** UI |
| 网格背景 | demo `577` `design({grid:true})`，CSS `283` | ❌ | `createDesigner` 无 `grid` 选项；可加 CSS 背景网格 |
| 标尺（Ruler） | bundle `8703` `createRuler()` | ❌ | 见优化项 O2 |
| 纸张预设（A3/A4/A5/B3/B4/B5） | demo `5-10` `paperTypes` | ❌ | 模板里的纸张尺寸是既定的，设计器不提供切换 UI |
| 自定义纸张宽高 | demo `11-25` `setPaper(w,h)` | ❌ | 见优化项 O2 |
| 旋转纸张 | demo `39`, `826` `rotatePaper()` | ❌ | 见优化项 O2 |
| 页眉线 / 页脚线 | bundle `8597/8605` `createHeaderLine/createFooterLine` | ❌ | 属于打印布局元素，设计态不显示（见第五节决策） |
| 页码双击编辑 | bundle `8631` `dblclick.hiprint` | ❌ | 页码是独立元素，双击走属性面板 |
| 清空画布 | demo `43-54` `clearPaper()` → `hiprintTemplate.clear()` | ❌ | 见优化项 O3 |
| 水印（设计态/打印态） | bundle `8631` `createWaterMark` | ❌ | 与渲染层水印独立，暂不在设计器画布复现 |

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
| 元素旋转（手柄） | bundle `7506-7508` `r` resizebtn + `967` `onRotate` | 🔶 | 属性面板有 rotate 数字输入；**无画布旋转手柄** |
| 方向键微调 | bundle `1437-1486`，步长 `movingDistance:1.5pt` | ❌ | 见优化项 O4 |
| 多选（Ctrl/⌘ 点选） | bundle `1416-1420` ctrlKey 多选 | ❌ | 见优化项 O5 |
| 框选（橡皮筋） | bundle `5441` `multipleSelectByXY` | ❌ | 见 O5 |
| 对齐（左/中/右/上/中/下） | demo `168-185`, bundle `11103` `setElsAlign` | ❌ | 见 O5 |
| 分散（横向/纵向） | demo `186-191` `distributeHor/Ver` | ❌ | 见 O5 |
| 间距（水平/垂直 10pt） | demo `163-166`, bundle `11182` `setElsSpace` | ❌ | 见 O5 |
| 复制 / 粘贴 | bundle `1324` Ctrl+C, `9869` Ctrl+V | ❌ | 见优化项 O6 |

⛔ **明确不做（架构决策，不是遗漏）**：
- 把 `.resize-panel` / `.del-btn` 塞进元素 DOM（原版做法，导致 HTML 快照与 diff 困难）→ 我们用 overlay 层。
- 每次拖动存整份 JSON 快照（原版上限 50 份）→ 我们用命令 diff。

## 四、属性面板（8 项）

| 功能点 | 原版出处 | 状态 | 新实现 / 说明 |
|---|---|---|---|
| schema 驱动字段 | config `hiprint.config.js` 各 `options` 段 | ✅ | 由 `defineElement.schema` 生成，13 种元素全覆盖（见 `designer-elements.mjs`） |
| 10 种控件类型 | config 各类 option 类 | ✅ | text/textarea/code/number/select/color/switch/font/field-picker/columns-editor |
| 位置尺寸组 | config 通用项 | ✅ | 公共布局组（左/上/宽/高/旋转） |
| 条件显示 `when` | config `hidden` 逻辑 | ✅ | `SchemaNode.when` 支持 |
| 代码属性校验（保存时） | bundle `232` 记载的 eval 静默降级缺陷 | ✅ | `compileSync` 校验，错误定位到字段，不合法不写回（针对原版缺陷的改进） |
| 分组折叠 | config `groups` | 🔶 | schema group 渲染为分区标题，但**不可折叠** |
| 动态改写配置 | demo `582-753` `hiprint.setConfig()` 隐藏/重写/新增选项 | ❌ | 见优化项 O7 |
| 自定义控件类注入 | bundle 手写控件类体系 | ⛔ | 架构决策：插件只写 schema 数据，不注入控件类（否则无法零依赖/Node 端跑） |

## 五、组件库（5 项）

| 功能点 | 原版出处 | 状态 | 新实现 / 说明 |
|---|---|---|---|
| 拖拽项列表 | demo `199-206` `ep-draggable-item` + `buildByHtml` | ✅ | `registry.list()` 自动生成，应用零配置 |
| 按 group 分组 | config `group` 字段 | ✅ | 组件库按 `def.group` 分组 |
| 拖入落点即新增 | bundle `5688` `hidroppable` | ✅ | 落点 pt 坐标做半 pt 对齐 + 边界修正 |
| 自定义字体列表 | demo `551-562` `fontList` / `setFontList` | ❌ | 见优化项 O7 |
| 双击组件新增 | —（原版无） | ✅ | 我们的便利入口，也为端到端验收提供可靠触发方式 |

## 六、数据与 API（11 项）

| 功能点 | 原版出处 | 状态 | 新实现 / 说明 |
|---|---|---|---|
| 导出模板 JSON | demo `1135` `getJson()` | ✅ | `toJSON()` + 保存按钮下载 |
| 导入模板 JSON | demo `1127` `update(JSON.parse(...))` | ❌ | 见优化项 O3 |
| 获取选中元素 | demo `781` `getSelectEls()` | 🔶 | `canvas.selected` 内部可用，但**未暴露到 Designer 公共 API** |
| 按 field 选中 | demo `1145` `selectElementsByField()` | ❌ | 见优化项 O7 |
| 批量更新属性 | demo `1152/1155` `updateOption(key,val)` | ❌ | 见 O5（多选后批量改） |
| 数据变更回调 | demo `567` `onDataChanged(type,json)` | ❌ | 见优化项 O7 |
| 更新错误回调 | demo `571` `onUpdateError(e)` | ❌ | 见 O7 |
| 打印 / 分批打印 | demo `68-79` | ✅ | `onPreview` 回调接回 `renderTemplate` + `printViaBrowser`（分批打印在 transport 层） |
| PDF 导出 | demo `83-100` | ✅ | 接回 `downloadPdf`（当前光栅，矢量 PDF 属后续工程项） |
| IPP 网络打印 | demo `103-115` | ⛔ | 明确不做 socket/IPP 静默打印（见 COMPAT 决策） |
| 图片选择回调 | demo `531-550` `onImageChooseClick` | ❌ | 图片 src 目前靠手填 URL/base64 |

## 七、设计器开关与配置（9 项）

| 功能点 | 原版出处 | 状态 | 新实现 / 说明 |
|---|---|---|---|
| 撤销开关 `history` | demo `564` | ✅ | 默认启用（无开关；命令栈始终在） |
| 缩放范围 | demo `29-31` min/max/step | ✅ | 0.25~3，step 0.1 |
| 语言 / i18n | demo `520` `lang` | ❌ | 界面文案硬编码中文，无 i18n 层 |
| 移动步长 `movingDistance` | config `4` = 1.5pt | ❌ | 键盘微调未做，故无此配置（见 O4） |
| 手柄显隐 `showPoints` | bundle `7514` `options.showPoints` | ❌ | 8 手柄固定显示 |
| 元素可拖动 `draggable` | demo/bundle `787/1413` | ❌ | 缺省都可拖动；无逐元素锁定 |
| 越界允许 `willOutOfBounds` | demo `565` | ❌ | 当前移动有边界钳制（`clamp`），语义相反 |
| QT 唯一 field 模式 `qtDesigner` | demo `566` | ❌ | 见优化项 O7 |
| 配置容器 / 分页容器选择器 | demo `574-575` | ❌ | 我们用一个 root 容器自包含，无需外部 selector |

---

## 八、优化项（按优先级）

> 优先级依据：**高频 × 依赖少 × 能形成完整子能力**。P0 是"补齐第一版明显缺口"，
> P1 是"从能用走向好用"，P2 是"生态与工程化"。

### P0 —— 建议紧接着做

| 编号 | 优化项 | 涉及功能点 | 落地要点 |
|---|---|---|---|
| **O1** | 多选 + 对齐分布 | 多选、框选、6 向对齐、2 向分散、2 向间距、批量改属性 | 新增 `SelectCommand` 多选态；`AlignCommand` / `DistributeCommand` / `SpaceCommand` 用元素引用批量 Move；工具栏加对齐图标组。**原版在这些上是刚需高频**，且复用现有 MoveCommand 语义 |
| **O2** | 纸张工具（预设 + 自定义 + 旋转 + 网格/标尺开关） | 纸张预设、自定义宽高、旋转纸张、网格、标尺 | `setPaper(w,h)` 写 `panels[0].width/height`；rotate 交换宽高并给所有元素加 90° transform；标尺/网格纯 overlay CSS，不动元素 DOM |
| **O3** | 模板 JSON 导入 / 清空画布 | 导入 JSON、清空画布 | 都走命令栈：`ReplaceDocumentCommand`（整份替换）与 `ClearCommand`；导入前用现有校验器拒绝坏 JSON，避免静默失败 |
| **O4** | 键盘微调（方向键 1.5pt + Shift 加速） | 方向键微调、`movingDistance` | 在 `index.ts` 的 `onKey` 里补方向键分支，一次一条 MoveCommand 并 merge；输入框内不触发 |

### P1 —— 好用性增强

| 编号 | 优化项 | 涉及功能点 | 落地要点 |
|---|---|---|---|
| **O5** | 旋转手柄 | 元素旋转手柄、手柄显隐 | overlay 层加第 9 个 `r` 手柄，复用 `ctx.options.rotate`；与属性面板 rotate 双向同步 |
| **O6** | 复制 / 粘贴 / 复制偏移 | Ctrl+C/V | 深拷贝元素对象，新 key 重新分配；粘贴位置 +10pt 偏移；`AddElementCommand` 复用，撤销干净 |
| **O7** | 公共 API 补齐 | 选中元素、按 field 选中、批量 updateOption、onDataChanged/onUpdateError | `Designer` 接口加 `getSelected()/selectByField()/updateOption()/onDataChanged/onError`；`doc.emit()` 时带变更类型 |
| **O8** | 属性面板分组可折叠 + 自定义字体列表 | 分组折叠、fontList | group 标题加展开/收起；`font` 控件接 `fontList` 候选 |

### P2 —— 生态与工程化

| 编号 | 优化项 | 涉及功能点 | 落地要点 |
|---|---|---|---|
| **O9** | 配置动态改写 `setConfig()` | 动态改写配置、QT 模式、i18n | 需要给 schema 加运行时 override 层；QT 模式是"同 field 元素唯一"约束，属独立小功能 |
| **O10** | 图片选择器回调 | `onImageChooseClick` | `createDesigner` 加 `onImageChoose?: (target) => void`，把 refresh 能力暴露给宿主 |
| **O11** | 矢量 PDF | PDF 导出（质量升级） | 当前光栅，属渲染层工程项，不属设计器交互缺口 |

---

## 九、几条关键判断

1. **第一版不是"缩水版原版"，而是刻意先做垂直切片**。原版 60 个功能点里做了 27 个，
   但覆盖的是每个元素类型都能走通的完整闭环；剩下的大多是"横向铺开"的交互增强。
2. **我们主动改进了原版三个缺陷**（手柄塞进元素 DOM、整份 JSON 快照、formatter eval 静默降级），
   这三项在表里标为"明确不做"，不是能力缺失。
3. **P0 的四项里，O1 多选对齐是最大缺口**——原版 demo 专门给了一整栏（8 个按钮），
   而且它把"选中"从单点变成批量，直接决定后续批量改属性、批量删除是否成立。
4. **标尺、页眉页脚线、水印这些"看得见"的东西，优先级其实低**：它们不改模板数据，
   纯视觉辅助，随时可加；而命令栈/API 这类"看不见"的基础一旦后期补，成本更高。

---

## 十、验收锚点（不变）

无论加多少功能，判定标准始终是架构文档第 20 行那条：

> 新增一个自定义组件，**只能写一个对象 + 一个渲染函数**，不改任何库代码，
> 设计器拖拽 / 属性面板 / 分页 / 打印 / PDF 全部自动可用。

`tools/designer-elements.mjs`（13 种元素全覆盖）与印章 `defineElement` 端到端验收持续守住这条线。
