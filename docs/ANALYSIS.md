# vue-plugin-hiprint 重构前调研报告

> 调研对象：`CcSimple/vue-plugin-hiprint@0.0.62`（源码已克隆到 `../hiprint-src`，含未压缩的 `hiprint.bundle.js`）
> 调研方式：README / apiDoc / CHANGELOG 通读 + bundle 全量代码走读（webpack 模块级）+ demo 集成方式比对
> 结论依据：所有数字均来自仓库实测，不含推测

---

## 1. 结论速览

1. **"vue-plugin-hiprint" 其实只有 ~90 行是自己的**（`src/index.js`）。真正的引擎是 `src/hiprint/hiprint.bundle.js`：
   562 KB / 11,442 行，来自 hinnn.com 的 **hiprint 2.5.4**（LGPL 或商业授权），并被 fork 者打了大量补丁。
2. 所以"重写插件"= **重写引擎**。而引擎可以拆成三块独立能力：**设计器（Designer）/ 渲染排版内核（Renderer）/ 三种输出通道（Output）**。
   三块的代价差一个数量级，必须分开决策。
3. 引擎的**唯一稳定契约是模板 JSON**（`{ panels: [...] }`），它同时被 `electron-hiprint` 客户端、`node-hiprint-pdf`、`node-hiprint-transit` 依赖。
   只要 JSON 不变，渲染内核完全可以换掉而不影响存量模板和打印客户端。
4. 现代工程化的痛点**全部集中在"外壳"而不是"内核"**：全局 jQuery 外部依赖、`window.hiprint`/`window.hiwebSocket` 全局污染、
   webpack 专属的 `require.context('../i18n')`、零 TS 类型、UMD 单文件、无 SSR。这些 2~3 周就能清掉，收益立刻可见。
5. 内核的痛点才是真难题：**分页算法**（文本跨页、表格按行高分页 + 表头表脚重复 + 分组小计）、**表格引擎**（多级表头、合并单元格、一行多组）、
   以及 `eval` 16 处（模板 JSON 里存的是**函数字符串**，服务端下发模板即存储型 XSS/RCE 面）。
6. **建议路线：A（外壳重写 + 防腐层）→ 用旧 bundle 当 oracle 建黄金样本库 → 再决定是否进 B（自研渲染内核）**。
   除非你的目标是"彻底摆脱 LGPL 并自持 IP"，否则不建议一步到 C（全量自研）。

---

## 2. 它到底是什么：分层结构

```
┌─────────────────────────────────────────────────────────────┐
│ 应用层（你自己的 Vue/React 页面：左侧拖拽面板、工具栏、预览弹窗） │  ← 插件不提供
├─────────────────────────────────────────────────────────────┤
│ 外壳层 src/index.js (90 行)                                  │
│   hiPrintPlugin.install → $hiPrint / $print / $print2         │
│   autoConnect / disAutoConnect → window.hiwebSocket           │
├─────────────────────────────────────────────────────────────┤
│ 配置层 src/hiprint/hiprint.config.js (46 KB)                  │
│   window.HIPRINT_CONFIG：每种元素的属性面板 tab/option/默认值   │
│ 样式层 hiprint.css (22.5 KB) + print-lock.css (7.3 KB)        │
├─────────────────────────────────────────────────────────────┤
│ 引擎层 hiprint.bundle.js (562 KB / 11,442 行)                 │
│  ┌──────────────┬──────────────┬──────────────┬────────────┐ │
│  │ PrintTemplate│ PrintPanel   │ Element×11   │ hiwebSocket│ │
│  │ 设计器/渲染   │ 纸张/分页     │ 元素渲染      │ 静默打印    │ │
│  └──────────────┴──────────────┴──────────────┴────────────┘ │
├─────────────────────────────────────────────────────────────┤
│ 依赖层 jQuery(外部) jsbarcode bwip-js qrcode.js jspdf canvg   │
│        dom-to-image-more nzh socket.io-client minicolors      │
└─────────────────────────────────────────────────────────────┘
```

---

## 3. 功能清单（按能力域）

### 3.1 设计器（Designer）
| 能力 | 实现位置 | 说明 |
|---|---|---|
| 拖拽生成元素 | `PrintElementTypeManager.buildByHtml()` + `hidraggable` | 左侧面板是**你自己写的 DOM**（`tid` 属性对齐 provider），插件只负责把 DOM 变成可拖拽源 |
| 画布/纸张 | `PrintPanel.design()` → `designPaper` | 绝对定位画布，`pt` 为单位；`mm` 只用于纸张尺寸 |
| 拖动/缩放/旋转 | `hidraggable` / `hireizeable` / `RotateHandler` | 自带吸附（`adsorbMin:3pt`）、坐标提示、尺寸框、吸附线 |
| 多选/框选/对齐/间距 | `BasePrintTemplate.setElsAlign/setElsSpace/selectByRect` | 有 `setElsAlign`、`setElsSpace(dis, isHor)` 等 API |
| 属性面板 | `ut`(PrintElementOptionSetting) + ~130 个 option-item 类 | 由 config 的 `tabs/options` 驱动，但每个选项都是**手写 jQuery 类**（`createTarget/css/getValue/setValue`） |
| 撤销/重做 | `historyList`(上限 50) + `hinnn.event` | 基于 JSON 快照，`onDataChanged(type, json)` 回调 |
| 复制粘贴/快捷键 | `copyJson` + `hiprintTemplateDataShortcutKey_<id>` | 事件名带 templateId，但事件总线是全局的 |
| 多面板（多页模板） | `dt`(PrintPaginationCreator) + `.hiprint-printPagination` 容器 | 分页 tab 在应用侧 DOM 里 |
| 表格列编辑器 | `TableExcelHelper` + 列拖拽/右键菜单 | 列宽拖拽、插入/删除行列、合并单元格、列显隐 |
| 标尺/参考线 | `createRuler()` + `LineOfPosition` | 有横向/纵向标尺，可开关 |
| 缩放 | `zoom(scale)` | `transform: scale()`，已知 origin 计算有兼容坑 |
| 快捷文本设计器 | `qtDesigner`（新特性） | 字段名自动拼 `_序号` 的快捷模式 |

> 注意：**工具栏（打印/预览/清空/导出）不在插件内**，由应用自建。这降低了重写范围。

### 3.2 渲染排版内核（Renderer）
| 能力 | 说明 |
|---|---|
| `getHtml(data, options)` | 模板 JSON + 数据 → 绝对定位 HTML 字符串（jQuery 对象） |
| `getSimpleHtml / getSimpleHtmlAsync` | 同步/分批（避免大 HTML 阻塞 socket） |
| `getJointHtml` | 多面板 + 嵌套模板合并成一棵树 |
| 分页 | 元素按 `top` 排序后逐个落版；返回 `PaperHtmlResult[]`，用 `PrintReferenceElement` 记录 `beginPrintPaperIndex / endPrintPaperIndex / bottomInLastPaper` 决定后续元素从哪一页开始 |
| 文本跨页 | 长文本元素自己计算行数并拆成多个 `target`（DOM 量测） |
| 表格分页 | 按行高逐行累加，跨页时重复 `thead`、可选 `tfoot`，最后页允许 `lastPaperFooter` |
| 表头/表脚/页码 | `paperHeader` / `paperFooter` / `firstPaperFooter` / `evenPaperFooter` / `oddPaperFooter` / `lastPaperFooter`；页码格式**用 eval 模板字符串**生成 |
| 奇偶页规则 | `panelPaperRule: 'odd' \| 'even'` 时自动补空白页 |
| 序号续排 | 全局 `hinnn._paperList` 缓存跨面板页码（多实例会串页） |
| 水印 | `watermark.js`（`watermarkOptions`） |
| 表单/编码 | 条形码 `jsbarcode` + `bwip-js`，二维码 `qrcode.js`（输出 SVG，打印不失真） |
| 数字转中文/金额 | `nzh`（`upperCase` 选项） |

### 3.3 输出通道（Output）
| 通道 | 入口 | 实现 | 限制 |
|---|---|---|---|
| 浏览器打印 | `print()` / `$print()` | `jquery.hiwprint.js`：创建 `#hiwprint_iframe`（srcdoc），把 `print-lock.css` 的 `<link>` 复制进 iframe，等图片加载（最多 10×500ms）后 `iframe.contentWindow.print()` | 无法感知用户点"打印/取消"；依赖页面里存在 `link[media=print][href*=print-lock]` |
| 静默打印 | `print2()` / `$print2()` | XHR 抓取 `print-lock.css` 内联 → `html = css + outerHTML` → `socket.emit('news', {...opts, id, html, templateId})` | 未连客户端时 `alert()`；CSS 抓取受同源/CORS 限制；大 HTML 用 `printByFragments` 分片（50 KB/片，10ms 间隔） |
| PDF | `toPdf()` | `getHtml` → 临时容器 → `dom-to-image-more.toCanvas` → `jsPDF.addImage` | **位图**，非矢量；`scale:2` 仍会糊；`rowspan` 曾是 bug |

### 3.4 设备/客户端能力（hiwebSocket）
`hiprint.init({host, token})` 或 `hiwebSocket.setHost()` → `socket.io-client@4`，`transports:['websocket']`，`auth:{token}`。

- 发送：`news`、`printByFragments`、`refreshPrinterList`、`getClients`、`getClientInfo`、`getPaperSizeInfo`、`address`、`ippPrint`、`ippRequest`
- 接收：`success` / `error`（按 `templateId` 回调）、`printerList`、`clients`、`clientInfo`、`paperSizeInfo`、`address`、`ippPrinterConnected`、`ippPrinterCallback`、`ippRequestCallback`
- 客户端扩展（未封装）：`render-jpeg` / `render-jpeg-success` / `render-jpeg-error`（返回 jpeg/pdf buffer）
- 打印参数原样透传给客户端：`printer, copies, landscape, pageSize, margins, scaleFactor, pagesPerSheet, collate, pageRanges, duplexMode, dpi, color, printBackground, silent, header, footer, client`

---

## 4. 核心依赖矩阵

| 依赖 | 用途 | 是否可替换 | 备注 |
|---|---|---|---|
| **jQuery 3.6** | 全引擎基础（342 处 `$()`） | 只能随内核一起换 | **npm 包里是 external**：UMD 构建要求 `window.jQuery` 存在 |
| jsbarcode 3.11 | 一维码 | 可（bwip-js 全包） | |
| bwip-js 4.x | 一维码/二维码/PDF417 等 | 可 | |
| qrcode.js（内置 33 KB） | 二维码 SVG | 可（qrcode-generator） | 支持 logo 叠加 |
| jspdf 2.5 | PDF 容器 | 可（pdf-lib） | |
| canvg 3.x | SVG → canvas（PDF 用） | 可 | |
| dom-to-image-more 3.7 | DOM → canvas（PDF 用） | 可（html2canvas / 服务端渲染） | 0.0.62 才替换掉 html2canvas |
| nzh | 数字→中文大写 | 可 | |
| socket.io-client 4.5 | 静默打印 | 协议兼容即可 | v4 与官网老客户端不兼容 |
| @claviska/jquery-minicolors | 颜色选择器 | 可 | 仅设计器属性面板用 |
| lodash | 仅 demo 模板用，**引擎不用** | 可移除 | |

---

## 5. 关键契约：模板 JSON

```jsonc
{
  "panels": [{
    "index": 0,
    "width": 210, "height": 297,        // mm（纸张）
    "paperType": "A4",                  // 与 width/height 二选一
    "paperHeader": 49.5,                // pt（内容区上边界）
    "paperFooter": 780,                 // pt（内容区下边界，A4≈841.9pt）
    "paperNumberLeft": 0, "paperNumberTop": 0,
    "paperNumberDisabled": false, "paperNumberContinue": true,
    "paperNumberFormat": "第paperNo页/共paperCount页",
    "panelPaperRule": "odd",            // 奇偶页补白
    "firstPaperFooter": 0, "evenPaperFooter": 0,
    "oddPaperFooter": 0, "lastPaperFooter": 0,
    "topOffset": 0, "leftOffset": 0, "orient": 1, "scale": 1,
    "watermarkOptions": {},
    "printElements": [{
      "options": {
        "left": 175.5, "top": 10.5, "width": 259, "height": 27,   // pt
        "title": "HiPrint自定义模块打印插件",
        "field": "", "testData": "",
        "fontSize": 19, "fontWeight": "600", "textAlign": "center",
        "lineHeight": 26, "color": "#000", "backgroundColor": "",
        "borderStyle": "none", "borderWidth": 0.75,
        "rotate": 0, "zIndex": 0,
        "fixed": false, "hideTitle": false, "pageBreak": false,
        "showInPage": "block", "axis": "", "transform": "",
        "formatter": "function(data, options){ return data.name }",  // ← 函数字符串
        "styler": "function(data){ return {color:'red'} }"           // ← 函数字符串
      },
      "printElementType": { "title": "自定义文本", "tid": "defaultModule.text", "type": "text" }
    }]
  }]
}
```

**必须知道的坑**：
1. **单位混用**：面板 `width/height` 是 `mm`，元素几何与 `paperFooter` 是 `pt`。1pt = dpi/72 px，dpi 靠隐藏 div 实测。
2. `dataMode: 1` → `getJson()` 保留完整 `printElementType`；其他 → `getJsonTid()` 只留 `tid`（模板更小但**依赖 provider 一致**）。
3. 表格的 `printElementType.columns` 是**二维嵌套数组**（`[[{title,field,width,rowspan,colspan}, ...], [...]]`），并携带
   `groupFields / groupFooterFormatter / tableSummary* / editable / isEnableMergeCell` 等 10+ 开关。
4. `formatter / styler / footerFormatter / gridColumnsFooterFormatter / rowsColumnsMerge` 都是**函数源码字符串**，加载时 `eval`。

---

## 6. 实现细节（重写最需要照抄/最需要改良的部分）

### 6.1 渲染管线
```
PrintTemplate.getHtml(data)
  └─ for each panel → PrintPanel.getHtml(data, options, paperList)
       ├─ orderPrintElements()                        按 top/left 排序
       ├─ 初始页 createNewPage(0)
       ├─ for each 非 fixed / 非 header-footer 元素：
       │    ├─ 计算起始 y = referenceElement.bottomInLastPaper
       │    ├─ 若 y > paperFooter → 先塞一个空页，y 回卷到 paperHeader
       │    ├─ el.getHtml(page, data) → PaperHtmlResult[]（可能跨多页）
       │    ├─ 每多一页就 createNewPage() 并 append
       │    └─ 更新 referenceElement
       ├─ 尾页溢出 → 补 lastPaperFooter 页
       ├─ 奇偶规则 → 补空白页
       ├─ 每页 updatePaperNumber(i, total) + fillPaperHeaderAndFooter()
       └─ 若开启连续页码 → 用全局 hinnn._paperList 重排全模板页码
```

### 6.2 表格分页（最复杂，约占内核 1/3 代码）
- `TableExcelHelper.reconsitutionTableColumnTree()` 把二维表头还原成带 `rowspan/colspan` 的树；
- `createTableHead()` 逐层生成 `<thead>` + `<colgroup>`（列宽按 `width` 求和后同步回 options）；
- `createTableRow()` 支持 `groupFields` 分组、`groupFormatter` / `groupFooterFormatter`；
- `createTableFooter()` 支持 `tableSummary: count|sum|avg|min|max|text`、`tableFooterRepeat: last|no`、`upperCase`；
- 分页时按行 DOM 高度累加，遇 `paperFooter` 切页，重复 thead（`tableHeaderRepeat: first|none|every`）；
- 0.0.62 新增「一行多组」填充方式（顺序/横排），说明这块仍在演进、边界条件多。

### 6.3 属性面板（可大幅压缩的部分）
- `HIPRINT_CONFIG` 有 **约 550 条 `name:` 声明**（option 条目 + tab 名，`name + hidden` 结构），分 13 组：`panel / text / image / longText / table / hline / vline / rect / oval / html / tableColumn / barcode / qrcode`；
- 每个 option 由一个**手写类**实现（`this.name = 'xxx'` + `css()/createTarget()/getValue()/setValue()/destroy()`），共 **~130 个**；
- 也就是说 11,442 行里约 **4,000+ 行是"每个属性一个 jQuery 控件"的样板**。重写时用 **schema 驱动表单**（`type: select|number|color|font|switch`），这部分能压到 1/10。

### 6.4 代码度量
| 指标 | 数值 |
|---|---|
| bundle 体积 / 行数 | 562,347 B / 11,442 行 |
| webpack 模块数 | 24（含 concatenate 合并） |
| `PrintTemplate` 公开方法 | 63 |
| option-item 控件类 | ~130 |
| `i18n.__()` 调用点 | 450 |
| `$()` 调用点 | 342 |
| `eval()` | 16（模板函数字符串 6 处 + 页码格式 1 处 + 其余动态表达式） |
| i18n 语种 × 词条 | 9 × ~255（除 cn 外均标注为机翻） |
| npm dist 解包体积 | 987,762 B / 6 文件 |

### 6.5 全局状态（多实例污染的根源）
`window.hiprint`、`window.hiwebSocket`、`window.HIPRINT_CONFIG`、`window.autoConnect`、`window.hinnn`、
`hinnn.event`（全局事件总线）、`hinnn._paperList`（跨模板页码）、`$('.hiprint-pagination li')`（全局选择器）。

---

## 7. 现有痛点与"死结"

| # | 问题 | 影响 | 能否在外壳层解决 |
|---|---|---|---|
| 1 | 依赖全局 jQuery（external） | Vite/ESM/多版本 jQuery 冲突 | ✅ 打成 internal |
| 2 | 全局状态 + 全局事件总线 | 同页多模板/多实例串页、串回调 | ⚠️ 只能靠隔离容器规避 |
| 3 | `require.context('../i18n')` | 只能 webpack 构建；Vite 无法直接重建 bundle | ✅ 重写 i18n 加载 |
| 4 | 无类型定义 | 接入成本高、易错 | ✅ 写 .d.ts |
| 5 | 单文件 562 KB（含 130 个控件类） | 首屏体积 | ⚠️ 需拆包，但 bundle 是黑盒 |
| 6 | `eval` + 模板内函数字符串 | **服务端下发模板 = 存储型 XSS/RCE** | ❌ 内核问题 |
| 7 | 分页/表格边界 bug 频出（CHANGELOG 大量 fix） | 票据类业务对版式极敏感 | ❌ 内核问题 |
| 8 | `toPdf` 位图化 | 打印质量、文件体积 | ⚠️ 可自行实现替代 |
| 9 | 强依赖 `link[href*=print-lock]` | 换构建/CDN 就报错 | ✅ 改为显式传入 CSS |
| 10 | LGPL + 闭源 bundle | 商业分发合规风险 | ❌ 授权问题 |

---

## 8. 合规边界（重要，非法律意见）

- bundle 头部明确：`jQuery Hiprint 2.5.4 ... Licensed under the LGPL or commercial licenses`。
- **LGPL 允许**：以独立 JS 库形式引用（动态链接语义），不要求你的业务代码开源；**不允许**：修改后再闭源分发（修改部分须以 LGPL 公开）。
- 仓库自身是 MIT，但它**打包了 LGPL 代码**——这是该项目的历史遗留争议点（README 里作者自己也写了"对开源协议理解有限"）。
- 因此三条安全路径：
  1. **保持 bundle 为独立文件、不做二进制修改**（只包外壳）→ 合规风险最低；
  2. **购买 hiprint 商业授权**（hinnn.com）后再做任何深度改造；
  3. **干净房间重写**：只依据"可观测行为 + 公开 JSON 契约"实现，不复制其源码 → 法律上最干净，但要严格做代码隔离与文档留痕。
- ⚠️ 直接把 bundle 反编译/改写成 TS 再闭源发布，是**风险最高**的做法，不建议。

---

## 9. 重构方案（4 选 1）

### 方案 A：外壳重写 + 防腐层（内核不动）
**做什么**
- 用 TS 重写外壳：`hiprint-core`（无框架）+ `adapter-vue2` / `adapter-vue3` / `adapter-react`；
- 把 jQuery、jsbarcode、bwip-js、socket.io、jspdf 全部 **internal bundle**（消灭 `window.jQuery` 要求）；
- 用 `import.meta.glob` / 静态表替换 `require.context`，i18n 改成可注入；
- 输出 ESM + CJS + UMD，配完整 `.d.ts`（63 个方法 + 模板 JSON 类型）；
- 提供 `createHiprint()` 工厂：实例级 event bus / socket / 配置，替代 `window.*`；
- 用 vite 构建，体积拆包（设计器 chunk / 打印 chunk / 编码器 chunk）。

**代价**：2~3 周（1 人）。
**效果**：接入体验现代化，多实例可用，但**内核 bug 与体积、LGPL 关系不变**。
**风险**：低。行为 100% 不变，可灰度。

### 方案 B：保留设计器 + 自研渲染内核（双轨）
**做什么**
- 设计器继续用 bundle（只做 A 的外壳改造）；
- 自研 `@your/renderer`：模板 JSON + data → **纯 DOM（无 jQuery）**，实现同样的分页算法；
- 输出层自研：`renderHTML()` / `renderPDF()`（pdf-lib 矢量，或服务端 headless） / `renderImage()`；
- `print/print2/getHtml/toPdf` 全部走新内核，`design()` 仍走旧内核做预览；
- 建立**黄金样本回归**：用旧引擎对现有模板批量生成 HTML 快照，新内核逐像素/逐节点 diff。

**代价**：6~10 周（分页 + 表格引擎是主体），需要 1 名熟悉排版的前端 + 大量真实模板做回归。
**效果**：渲染代码干净、可单测、可 Node 端跑、PDF 矢量、体积降 60%，且**这块 IP 归你**。
**风险**：中高。**两套渲染器必须输出一致**是最大成本；表格边界条件多，容易在"奇怪模板"上翻车。

### 方案 C：全量自研（设计器 + 渲染 + 输出）
**做什么**：在 B 基础上，自研画布与交互（拖拽/缩放/吸附/多选/撤销/表格列编辑/属性面板 schema 驱动/标尺）。
**代价**：3~6 个月（1~2 人）才能达到 80% 可用；表格列编辑器单独就是 3~4 周。
**效果**：完全自主，可换 React/Vue/Canvas 渲染，可上移动端，彻底脱离 LGPL。
**风险**：高。80% 功能=20% 价值，最后 20%（分页边界、合并单元格、奇偶页、序号续排）占 80% 工时。

### 方案 D：换生态（买/换库）
- 开源：`pdfmake`（矢量但没有拖拽设计器）、`@react-pdf`、`print-js`（只能打印，无设计器）；
- 商业：葡萄城 ActiveReportsJS / 帆软 / sv-print 商业版（`sv-print.ibujian.cn` 是同一作者的增强版，功能更全）；
- **代价**：集成 1~3 周，但模板 JSON **不兼容**，存量模板要重做或写转换器；商业授权按年付费。
- **适用**：不想长期养一支排版团队，且能接受"数据迁移成本 + 年费"。

### 对比

| 维度 | A 外壳 | B 双轨 | C 全量 | D 换生态 |
|---|---|---|---|---|
| 工期（1 人） | 2~3 周 | 6~10 周 | 3~6 月 | 1~3 周 |
| 存量模板兼容 | 100% | 需回归验证 | 需重做 | 不兼容 |
| 解决 jQuery/体积 | ✅ | ✅ | ✅ | ✅ |
| 解决分页 bug | ❌ | ✅ | ✅ | ✅ |
| 摆脱 LGPL | ❌ | ⚠️ 部分（设计器仍是） | ✅ | ✅ |
| IP 自主 | ❌ | ⚠️ 渲染层 | ✅ | ❌ |
| 主要风险 | 无 | 两套渲染不一致 | 工期与边界条件 | 迁移成本/年费 |

---

## 10. 推荐路线（A → B，分阶段）

**Phase 0（1 周，必须先做）**：建"黄金样本库"
- 收集 20~50 个真实模板 JSON + 数据，覆盖：长文本跨页、表格跨页带表头、合并单元格、分组小计、多面板、奇偶页、连续页码、条码/二维码/图片；
- 用现有 bundle 批量 `getHtml()` 存 HTML 快照 + 截图；后续任何改动都跑 diff。**这是所有后续工作的安全网。**

**Phase 1（2~3 周）**：方案 A —— 外壳重写，行为不变，接入体验现代化。

**Phase 2（评估点）**：拿 Phase 0 的样本统计"旧引擎在你业务模板上的实际缺陷数"。
- 若缺陷集中在少数几个版式 → 用 `styleHandler` / 自定义 `formatter` 打补丁，**停在 A**；
- 若缺陷普遍且影响交付 → 进 B。

**Phase 3（6~10 周）**：方案 B 的渲染内核，按"文本 → 图片/线框 → 表格（含分组/小计/分页表头）→ 多面板 → 页码"顺序推进，每步都对样本库验收。

**不建议**：直接从 C 起步。表格引擎的边界条件（合并单元格跨页、行高不确定、一行多组换行）会吃掉全部预算。

---

## 11. 若走 B：必须提前定的技术决策

1. **布局模型**：保持"绝对定位 + pt"不动（保真度最高），不要换成流式布局。
2. **量测策略**：分页依赖真实 DOM 高度。方案：隐藏测量容器 + `getBoundingClientRect`（保真但慢），或 Canvas `measureText` + 自算行高（快但中英混排/字距会有偏差）。建议**首版用 DOM 量测**，性能问题后置。
3. **单位系统**：`pt` 为唯一内部单位，`mm` 只在纸张边界换算；dpi 探测改为 `window.devicePixelRatio × 96` 的确定性公式并允许覆写。
4. **表格引擎**：先做"测量→切页"两阶段（先算出所有行高再分配页），比旧引擎的"边渲染边累加"更可控、更易测。
5. **函数字符串**：**不要保留 `eval`**。改为注册表（`formatters: { name: fn }`）+ 模板里只存 `name`；对存量模板做一次自动迁移（把 `function(...)` 字符串转成注册项），并对未注册项降级为纯文本 + 告警。
6. **事件**：实例级 `Emitter`，禁止 `hinnn.event` 式全局总线；`paperNumber` 续排状态挂在实例上。
7. **PDF**：优先矢量（`pdf-lib` 直绘）或服务端 `node-hiprint-pdf` 思路，避免 `dom-to-image` 位图。
8. **静默打印协议**：**完全沿用** `news` + `templateId` + `html` + 分片协议，保证与 `electron-hiprint` / `node-hiprint-transit` 互通（这是生态锁点，改了就要自己维护客户端）。

---

## 12. 附：可复用资产清单

| 资产 | 能否直接复用 |
|---|---|
| `print-lock.css` | ✅ 直接复用（版式基础，等价于契约） |
| `hiprint.css` | ✅ 设计器样式，方案 A/B 直接复用 |
| `hiprint.config.js`（553 条 option 声明） | ✅ 可转成 schema（去掉 `hidden` 语义需重定义） |
| i18n 9 语言包 | ✅ 直接复用（255 条 × 9） |
| `default-etyps-provider.js` | ✅ 可作为 provider 规范的参考实现 |
| `apiDoc.md` | ✅ 客户端/中转协议权威文档 |
| CHANGELOG 60 KB | ✅ **最有价值的隐性资产**：每条 fix 都是一个已知边界条件，可作为方案 B 的测试用例源 |

---

*本文档基于 `hiprint-src`（commit HEAD of main）实测，代码位置可直接搜索关键词定位。*
