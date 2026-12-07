# hp-next

hiprint 重写工程。当前进度：**S（黄金样本库）+ M0（契约验证）+ M1（布局分页内核）已完成**。

## 提交前必跑

```bash
npm run verify     # = typecheck + 全部单测 + golden:check
```

`golden:check` 是硬闸门：**坐标误差必须为 0，且黄金快照齐全**，否则退出码 1。
接 CI 或 pre-commit 都可以直接用。

> 约定：`fixtures/golden/**/full.html` 是一致率的唯一判据。
> 不要顺手 `git add -A` 更新它；只有确认「旧引擎行为确实如此、我的变更合理」时，
> 才跑 `npm run golden:snapshot`，并把 fixture 改动与新的 golden **放在同一次提交**里。
> 否则 diff 会变成「自己和自己比」，一致率永远 100%，也就失去意义。

## 快速开始

```bash
cd hp-next
npm install

npm run fixtures         # 官方 demo 模板 -> fixtures/templates/
npm run golden:snapshot  # 旧引擎出黄金快照 -> fixtures/golden/
npm run golden:diff      # 新引擎 vs 旧引擎几何一致率
npm test                 # 27 个单测（纯 Node 环境）
npm run dev              # http://localhost:5178 playground
```

## 目录

```
packages/
  core/         单位 · 模板模型 · defineElement · CodeRunner · measure · paginate · layout
  elements/     text / seal / longText / table / pageNumber / image / line / rect / oval / html
  render-html/  pages -> HTML · iframe 打印
  playground/   切 fixture / 渲染 / 打印 / 注入印章组件
fixtures/
  templates/    9 份输入（8 个官方 + all-elements）
  golden/       旧引擎产出：full.html + screenshot.png + meta.json + _diff.json
tools/
  extract-fixtures.mjs / golden/snapshot.mjs / golden/diff.mts / verify*.mjs
```

## 几何一致率（`npm run golden:diff`）

偏差分两类严格统计：**坐标误差**（新引擎自己的问题，必须为 0）与 **阻塞偏差**（上游依赖了未实现的代码型属性，高度天然对不上，单列不计入）。

| 样本 | 可比较 | 坐标误差 | 阻塞偏差 | 一致率 | 阻塞特性 |
|---|---|---|---|---|---|
| all-elements | 8 | 0 | 0 | **100%** | — |
| template1 | 20 | 0 | 0 | **100%** | — |
| template5 | 3 | 0 | 0 | **100%** | — |
| template4 | 4 | 0 | 2 | 100%（高度阻塞） | `renderFormatter` |
| template2/3/7 | 0 | 0 | 0 | n/a（全为表格） | `renderFormatter`/`rowsColumnsMerge` |
| template6/8 | 0 | 0 | 0 | n/a（全为长文本） | — |

**可测样本一致率 100.0%**（可比 32 个元素，坐标误差 **0**）。`fixed: true` 的元素几何误差完全为 0，说明 mm/pt 换算精确。

## M0 / M1 已达成

| 验收项 | 结果 |
|---|---|
| `defineElement` 契约 | ✅ 印章 = 1 对象 + 1 render + 6 schema 字段，零继承 |
| 渲染可在 Node 跑 | ✅ 27 个单测全在 node 环境，无 DOM |
| 单位 | ✅ A4 297mm = 841.89pt，往返无误差 |
| 代码型属性 | ✅ `new Function` + 源码级缓存；错误定位到 `元素key.prop`，不静默 |
| 文本跨页 | ✅ 折行交给 measurer，切页为纯函数 `paginateLines` |
| 表格分页 | ✅ 两阶段（测量 → `distributeHeights`），表头按页重复，行不丢 |
| 自动高度补偿 | ✅ 静态元素累加「实际−声明」高度差；**不做重叠避让**（旧引擎允许文字叠在图片/线条上） |
| 续页从页眉开始 | ✅ 跨页元素的续段从 `paperHeader` 起排，首页从声明 top 起排（旧引擎实测 template1 表格第 2 页 top=49.5） |
| 元素分区 | ✅ `header`（页眉带）/`footer`（页脚带）/`fixed`/`each`（页码）/`body`（正文流），按几何与 `fixed` 判定 |
| 跨页元素之后的锚定 | ✅ 后续整块贴住它末页的下沿（template1 实测 +69.25 = 424.25 − 355） |
| 表格行高对齐 | ✅ 显式 `line-height` + 亚像素余量，实测「声明 722pt / 实际 721.99pt」，末行不再出血 |
| 自动序号列 | ✅ **仅第一列**且无 `field` 时填行号，跨页连续（template3 的「备注」列同样无 field，旧引擎留空 —— 已按实测对齐） |
| 多行表头 | ✅ 二维 `columns` 渲染多行 `thead`，支持 colspan/rowspan，数据列取最后一行 |
| `renderFormatter` | ✅ 列级自定义 HTML，走 `ctx.compile`（预取阶段已编译），高度用 `DomHtmlMeasurer` 量 |
| `rowsColumnsMerge` | ✅ `(row, col, colIndex, rowIndex, tableData, printData) => [rowSpan, colSpan]`，0 = 被合并 |
| 合并块分页 | ✅ 块原子不拆页；块高于一页时降级按行切，并在页边界截断 rowspan + 补续接单元格 |
| 旧模板行高选项 | ✅ `tableBodyRowHeight` / `tableHeaderRowHeight` 作为最小行高生效 |
| 列级代码属性 | ✅ `formatter2`（改值）、`styler2`（单元格样式）、`stylerHeader`（表头样式）、`rowStyler`（行样式） |
| 表格汇总行 | ✅ `tableSummary`（count/sum/avg/min/max/text）、`tableSummaryTitle`、`tableSummaryNumFormat`、`tableSummaryFormatter` |
| 表尾三态 | ✅ `tableFooterRepeat`：`'no'` 不出 / `'last'` 仅末页且统计全量 / 默认每页小计 |
| 表格脚函数 | ✅ `footerFormatter(options, rows, data, pageData, pageIndex)`，按页回调 |
| 表格分组 | ✅ `groupFields` / `groupFieldsFormatter` / `groupFormatter` / `groupFooterFormatter` / `groupSequenceContinue` |
| 面板自动页码 | ✅ `paperNumberLeft/Top/Disabled/Format/Continue`，默认右下角 `(width-30, height-22)`、9pt |
| 水印 | ✅ 面板级 `watermarkOptions`，**矢量 SVG 平铺**（不用 canvas，Node 可生成） |
| 元素旋转 | ✅ `options.transform` → `transform: rotate(Ndeg)`，不影响布局盒与分页 |
| 文本标题语义 | ✅ 有值时是前缀（`hideTitle` 可关）；无值时标题即内容（`hideTitle` 不生效） |
| 列内容类型 | ✅ `tableTextType`：`sequence`（行号）、`text`、`image`、`barcode`、`qrcode` |
| 条码 / 二维码 | ✅ 独立元素 `barcode` / `qrcode`，以及 text 元素的 `textType`；统一输出**矢量 SVG**（bwip-js，Node 可跑） |
| 页码 | ✅ 引擎回填 `pageNumber/totalPages`，无全局状态，多实例不串 |
| 打印 | ✅ iframe 独立文档 |
| 元素覆盖 | 10/13（缺 barcode、qrcode；table 无合并/分组） |

## 反推出的旧引擎行为（已实测确认）

1. **`fixed: true` = 绝对定位**；否则元素参与纵向「自动高度补偿」：
   `y = 声明 top + Σ(前序自动高度元素的 实际-声明 高度差)`。
   template4 的偏差就是这个量（+342.75），all-elements 加 `fixed` 后一致率变 100%。
2. **表格列宽可能是 0 或缺失**（多行表头的合并列尤其常见），此时必须均分，
   否则按比例缩放会把所有文字挤成竖排 —— 这个 bug 直接把 300 行表格从 7 页顶到 28 页。
3. `PrintTemplate.getHtml()` 返回 **jQuery 对象**，取 `[0].outerHTML` 才是字符串。
4. **template5 的 4 个 formatter 直接操作 `document`**（动态加载 datamatrix/bwip-js），
   所以 `WorkerRunner` 不能做默认档，默认必须是 `InlineRunner`。

## 表格的默认字号与内边距（别自己编）

旧模板里**普遍不写** `fontSize` / `cellPadding`（8 个官方模板一个都没设），旧引擎靠 CSS 生效：

```css
body { font-size: 16px }                 /* = 12pt，表格继承 */
.hiprint-printElement-tableTarget td { padding: 1px; height: 18pt }
```

所以默认值必须是 `fontSize: 12` / `cellPadding: 0.75`，行高自然落到
`12 × 1.35 + (0.75 × 2 + 边框 0.5 + 亚像素余量 0.3) ≈ 18.5pt`，与旧引擎的 18pt 吻合。

> 教训：我最初凭手感写了 `fontSize: 8` / `cellPadding: 2`，字小了 33%、行高只有 15.6pt，
> 所有旧模板的表格都比原来更密。**默认值必须从旧引擎的 CSS/实测反推，不能凭手感。**
> 另外我当时把 snapshot 里的 `papers` 字段当成了页数，误记成「旧引擎 16 页 / 37pt 行高」，
> 实际是 8 页 / 18pt —— 错误的结论一旦写进文档，会持续误导后续判断。

## 已知差距（都是代码型属性的锅，全部在 M4）

| 差距 | 证据 | 归属 |
|---|---|---|
| `renderFormatter` 的 Node 侧量测 | 已实现并可在浏览器正确量高；Node（diff 工具）没有 DOM，只能降级为单行高度，故 template4 仍标阻塞 | 需把 diff 改成浏览器侧执行 |
| ~~新旧 JSON 转换~~ | **不需要**：旧模板 JSON 直接作为文档模型（`LegacyTemplate`），输入输出同一份格式，没有 `toLegacy`。只有设计器改用别的模型时才需要 | 已裁掉 |
| ~~行高模型不同~~ | **已对齐**：旧引擎的默认行高来自 `print-lock.css`（`body` 16px = 12pt 字号、`td` padding 1px、`td { height: 18pt }`），而模板里普遍不写 `fontSize` / `cellPadding`。我们之前默认 8pt / 2pt 是**自己编的**，行高只有 15.6pt。改成 12pt / 0.75pt 后自然高度 18.5pt，实测：template1 首页 25 行（旧 25）、template7 8 页 38 行/页（旧 8 页 38 行）、template3 13 行（旧 13） | ✅ 已完成 |
| template2 旧引擎丢行 | 数据 40 行，旧引擎只输出 **20 行**（1 页）；我们输出全部 40 行（2 页）。与 `tall-row` 同源：旧引擎在多页表格场景会静默丢数据 | 不复刻 |
| ~~barcode / qrcode~~ | 已实现（矢量 SVG）；`Code128/39/93/EAN13/EAN8/UPCA/ITF14/DataMatrix/PDF417/QR/MicroQR` | ✅ 已完成 |
| PDF 矢量输出 | 当前是光栅：文字不可选中/搜索，放大发虚。矢量方案需要元素契约新增 `drawToPdf` 能力，作为增强项排期 | 增强 |
| 未做像素 diff | 只能证明几何一致，不能证明观感一致；需等表格行高模型对齐后再上 | M1 之后 |

## 分页与落页模型（`layout.ts`）

旧引擎这套规则没有文档，全部是从它自己的 3 页输出里逐元素反推出来的（template1）：

| 分区 | 判定 | 行为 |
|---|---|---|
| `header` 页眉带 | `top + height ≤ paperHeader` | 每页在声明位置重复 |
| `footer` 页脚带 | `top ≥ paperFooter` | 每页在声明位置重复 |
| `fixed` | `options.fixed === true` | 每页在声明位置重复 |
| `each` | `repeat: 'each'` | 每页单独渲染（页码） |
| `body` 正文流 | 其余 | 串成一条纵向流，跨页元素占多页 |

正文流的两个平移来源（共用 `delta`）：

- **静态元素**：`delta += 实际高度 − 声明高度`。template4 的表格声明 126pt、实际 468.75pt，
  后续元素整体 +342.75 就是这么来的。**刻意不做重叠避让** —— 旧引擎允许作者把文字叠在
  图片或线条上（template1 里 hline 压 text 4pt、vline 压 text 62pt 都是设计意图），
  强行避让会把它们推开 45~69pt，反而错（踩过）。
- **跨页元素**：它的高度由分页结果决定，声明值没有意义，所以把后续整块锚定到它**末页的下沿**。
  template1 实测 +69.25 = 表格末页下沿 424.25 − 后续块最小 top 355。

掉落与告警：元素装不进当前页时整块掉到下一页；装不进任何一页时明确告警，不静默溢出。

验证：`npx vite-node tools/overlap-check.mts` 输出每个样本的页数、重叠数、**越界数**。
当前 10 个样本越界全为 0；template1 的 4 处重叠都是「线压文字」的设计意图。

## 超高行的处理策略

由 `rowOverflow` 控制，默认 `split`。

| 情形 | 行为 |
|---|---|
| 行高于**当前页剩余空间**，但装得下整页 | 整行移到下一页，上一页留白。不拆行 |
| 行高于**整页可用高度** | `split`：按单元格文本行拆成多段，跨页续排，**内容零丢失**，不加续接标记 |
| 同上但含 `renderFormatter` 单元格 | 无法按行切，自动退化为 `warn`：整行独占一页、溢出并告警 |
| 合并块高于整页 | 退化按行切，页边界截断 `rowspan` 并补续接单元格 |

拆分算法：`maxLines = floor((可用高度 - 单元格上下内边距与边框) / 行高)`，每段取每格的前 `maxLines` 行，
段高必然 ≤ 可用高度，因此**不会有一行被裁**。

实测（`tools/tall-verify.mjs`，3750 字备注）：

```
page1 表格 47.5pt   page2 表格 680.1pt（备注 2623 字）   page3 328.3pt（续接 1127 字 + 正常行 D）
2623 + 1127 = 3750  ← 与原文完全一致，clippedByPage 全部为 false
```

> 续接段只保留「本身还有内容」的列（序号、名称为空）。这是“不加标记”的最小语义；
> 若业务上需要每段都重复关键列（如名称），加一个 `repeatKeyColumns` 选项即可，默认关闭。

## 面板级装饰：页码 / 水印 / 旋转

这三样在旧引擎里都不是「元素」，而是纸张（panel）的属性，所以放在 layout 的收尾阶段处理。

### 自动页码

```ts
panel: {
  paperNumberLeft: 40, paperNumberTop: 800,          // 默认 (width-30, height-22)
  paperNumberFormat: '第 ${paperNo} 页 / 共 ${paperCount} 页',  // 默认 ${paperNo}-${paperCount}
  paperNumberContinue: false,                        // 默认 true：多面板跨面板续编
  paperNumberDisabled: false,
}
```

旧引擎用 `eval("`" + fmt + "`")` 求值；我们改成**纯字符串替换**（`${paperNo}` / `${paperCount}`，也兼容裸写），
正常模板结果完全一致，但不再执行任何代码。

> 注意：这不是模板元素。模板里显式放的 `pageNumber` 元素仍然独立存在，两者可以同时用。

### 水印

```ts
panel.watermarkOptions = {
  content: '内部资料 请勿外传',
  fillStyle: 'rgba(200, 60, 60, 0.25)',
  fontSize: '16px', rotate: 30,
  width: 220, height: 160,      // 平铺单元（px，与旧引擎 canvas 一致）
  timestamp: true, format: 'YYYY-MM-DD HH:mm',
}
```

旧引擎用 canvas 画一张图再 `background-repeat`；我们用**等价的 SVG data URI**：

- 矢量：光栅 PDF 与放大打印都不虚；
- 无 DOM 依赖：Node 里就能生成，可单测；
- `rgba()` 拆成 `fill` + `fill-opacity`（SVG 里更稳）；
- 旋转角度取反（与 canvas 的 `ctx.rotate(-R)` 一致）。

### 元素旋转

`options.transform`（度）→ 元素容器上的 `transform: rotate(Ndeg)`。**只影响绘制**，
不改变布局盒、不影响分页与坐标（与旧引擎一致）。

### 顺带修掉的一个显示缺陷

`hideTitle` 之前被我们当成「无条件隐藏标题」，结果**纯标题元素整块变空白**。
实测旧引擎的规则是：

| 情形 | 标题的角色 | `hideTitle` |
|---|---|---|
| 有值（字段有内容） | 前缀「标题：」 | 可关掉 |
| 无值 | **就是内容本身** | **不生效** |

证据：template4「企业名称」`hideTitle=true` → 只输出「XXXX有限公司」；
「订单备注」`hideTitle=true` 且无字段 → 仍输出「订单备注」。

## 表格分组

```ts
// 旧引擎要求 groupFields 挂在 printElementType 上（见下方「坑」）
printElementType: { type: 'table', groupFields: ['dept'] },
options: {
  groupFormatter:       'function(colTotal, tableData, printData, groupData){ return groupData.dept }',
  groupFooterFormatter: 'function(colTotal, tableData, printData, groupData){ /* 小计 */ }',
  groupSequenceContinue: true,   // 序号跨组连续；默认每组从 1 重新开始
}
```

- `groupData = { ...分组字段值, rows: 组内行 }`，与旧引擎一致。
- 分组后 **`rowsColumnsMerge` 的 `tableData` 是组内行、`rowIndex` 是组内下标**（`groupSequenceContinue` 时才是全局下标）。
- 返回 `<tr>…</tr>` 时按整行原样输出，否则包一层 `colspan=总列数` 的 `td`。
- 分组头与下一行绑定（`keepWithNext`），不会孤零零留在页底。
- **与旧引擎的差异（有意）**：旧引擎的组头/组尾 `td` **没有 colspan**，文字会被挤进第一列的宽度里；
  我们按 `colspan=总列数` 输出。这是旧引擎的缺陷，不做兼容。

### 一个真实的坑：分组配置分两处

实测旧引擎（`createTableRow` / `getGroupFieldsFormatter`）：

| 配置 | 必须放在 | 放错位置的后果 |
|---|---|---|
| `groupFields` | **`printElementType`** | 只放 `options` → 完全不分组，静默按普通表格输出 |
| `groupFormatter` / `groupFooterFormatter` | **`options`** | 只放 `printElementType` → 字符串没被编译，直接 `TypeError: xxx is not a function` |

我们的实现两处都读（`typeOptions` 与 `options` 合并，`options` 优先），所以怎么写都能工作。

## 表格汇总行（tfoot）

默认 `tableSummaryScope: 'page'` —— **按页小计**，与旧引擎一致。依据：template1 旧输出
「合计:9300.00」+「合计:6760.00」= 16060，恰为全量合计，「计数:25」+「计数:18」= 43，恰为总行数。

```ts
columns: [[
  { title: '姓名', field: 'name', width: 120, tableSummary: 'count' },
  { title: '数量', field: 'count', width: 120, tableSummary: 'sum', tableSummaryNumFormat: 2 },
]]
// 想要整份文档只出一个总计：
options: { tableSummaryScope: 'all' }
```

## PDF 输出

```ts
import { renderPdf, downloadPdf } from '@hp/render-html';

await downloadPdf(html, { widthPt: 595.28, heightPt: 841.89 }, { filename: 'a.pdf', scale: 2 });
```

- **默认实现是光栅**：每页 html2canvas → JPEG → jsPDF，和屏幕像素一致，但文字不可选中。
- `scale`：2 ≈ 192dpi（约 200KB/页），3 ≈ 288dpi（约 400KB/页）。
- 矢量 PDF 作为增强项：需要元素契约新增 `drawToPdf`，尚未排期。
- 验证：`node tools/pdf-check.mjs`（拦截下载，校验 `%PDF` 文件头与页数）。

## 怎么验证渲染没出血

`node tools/final-check.mjs` 会量三件事：页数、末行底边与纸张底边的间距、跨页序号是否连续。
当前 template7 的结果：7 页、末行底边 779.75pt / 纸高 841.89pt（留白 62.13pt）、第 2 页序号从 46 开始。

`node tools/rowdiag.mjs` 逐单元格检查「行数 / 宽度 / 是否被裁剪」，用于排查文字被挤成竖排一类的问题。

