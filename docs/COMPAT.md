# 旧引擎属性核对表

> 来源：`hiprint-src/src/hiprint/hiprint.config.js`（124 个 option，权威清单）
> ＋ `hiprint.bundle.js` 里的实际调用点（语义）
> ＋ `hiprint-src/apiDoc.md`、`README.md`（用法说明）
>
> 官网 `hiprint.io` 在当前离线环境抓不到，但仓库里就是文档的源文件，比网页更全。
>
> 状态标记：✅ 已实现 ／ ⚠️ 部分实现 ／ ❌ 未实现 ／ 🎨 设计器专用（渲染无关）

---

## 一、面板级（15 项）

| 属性 | 状态 | 说明 |
|---|---|---|
| `paperNumberDisabled` | ✅ | 关闭自动页码 |
| `paperNumberContinue` | ✅ | 多面板跨面板续编（默认 true） |
| `paperNumberFormat` | ✅ | `${paperNo}` / `${paperCount}` |
| `paperNumberLeft` / `paperNumberTop` | ✅ | 默认 `(width-30, height-22)` |
| `watermarkOptions` | ✅ | 面板级水印，矢量 SVG 平铺 |
| `fontFamily` | ✅ | 元素 → 面板两级继承（元素没设时写 `inherit`） |
| `firstPaperFooter` | ✅ | 首页页脚高度，影响首页可用高度 |
| `oddPaperFooter` | ✅ | 奇数页页脚（旧引擎按全局页索引 `%2==0`） |
| `evenPaperFooter` | ✅ | 偶数页页脚 |
| `lastPaperFooter` | 🎨 | 旧引擎 `getPaperFooter()` 里**从未被使用**（死属性），不用实现 |
| `leftOffset` / `topOffset` | ✅ | 整体偏移；页码不随之偏移（与旧引擎结构一致） |
| `orient` | 🎨 | 纸张方向，设计器切换 paperType 时用 |
| `panelPaperRule` / `panelPageRule` | 🎨 | 面板纸张/分页规则，设计器用 |
| `panelLayoutOptions` | 🎨 | 多面板排列方式，设计器用 |

**旧引擎页脚规则**（`getPaperFooter`，`e = 面板索引 + 页内索引`）：

```
e === 0      → firstPaperFooter ?? oddPaperFooter ?? paperFooter
e % 2 === 0  → oddPaperFooter   ?? paperFooter        // 全局第 1/3/5… 页
e % 2 === 1  → evenPaperFooter  ?? paperFooter        // 全局第 2/4/6… 页
```

命名反直觉但逻辑自洽：索引 0 是第 1 页，索引偶数 = 奇数页。

---

## 二、元素通用属性

| 属性 | text | image | longText | table | 线/形 | barcode | qrcode | 说明 |
|---|---|---|---|---|---|---|---|---|
| `title` | ✅ | — | ✅ | — | — | ✅ | ✅ | 标题 |
| `field` | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ | 绑定字段 |
| `testData` | ✅ | — | — | — | — | ✅ | ✅ | 无 field 时的取值回落 |
| `hideTitle` | ✅ | — | ✅ | — | — | ✅ | ✅ | 有值时隐藏标题前缀 |
| `fixed` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 绝对定位（不参与流） |
| `fontSize` | ✅ | — | ✅ | ✅ | — | — | — | 字号 |
| `fontFamily` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 元素没设时写 `inherit`，继承面板 `fontFamily` |
| `fontWeight` | ✅ | — | ✅ | ✅ | — | — | — | 表格正文用元素值，表头走 `tableHeaderFontWeight`（默认 700） |
| `letterSpacing` | ✅ | — | ✅ | — | — | — | — | 字间距（pt），测量与输出用同一个值 |
| `color` | ✅ | — | ✅ | ⚠️ | — | ✅ | ✅ | 表格只用于正文（表头颜色旧引擎无对应属性） |
| `backgroundColor` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 元素背景色 |
| `textDecoration` | ✅ | — | ✅ | — | — | — | — | underline / overline / line-through |
| `textAlign` | ✅ | — | ✅ | — | — | ✅ | ✅ | 水平对齐 |
| `textContentVerticalAlign` | ✅ | — | — | — | — | — | — | 垂直对齐 |
| `textContentWrap` | ✅ | — | — | — | — | — | — | nowrap / clip / ellipsis |
| `lineHeight` | ✅ | — | ✅ | — | — | — | — | 行高 |
| `lHeight` | — | — | ✅ | ✅ | — | — | — | 最低高度：longText 只抬高排版占位（后续元素落点），元素盒高仍由内容自然撑开、不写 min-height；表格作用于末页的占用高度 |
| `transform` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 旋转 |
| `zIndex` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 层级（默认按 JSON 顺序叠放） |
| `borderLeft/Top/Right/Bottom` | ✅ | ✅ | ✅ | — | — | ✅ | ✅ | 四边独立边框（值为 solid/dashed/dotted） |
| `borderWidth` / `borderColor` | ✅ | ✅ | ✅ | — | ✅ | ✅ | ✅ | 边框宽/色（下拉 0.75–6.75pt，步长 0.75；线/形元素标签为「线宽 / 颜色」） |
| `borderStyle` | — | — | — | — | ✅ | — | — | 线/形元素的线型；旧引擎只在 hline/vline/rect/oval 上提供 |
| `contentPaddingLeft/Top/Right/Bottom` | ✅ | ✅ | ✅ | — | — | ✅ | ✅ | 四向内边距 |
| `borderRadius` | — | ✅ | — | — | — | — | — | 图片圆角 |
| `textType` | ✅ | — | — | — | — | — | — | text 元素画条码/二维码 |
| `barcodeMode` / `barcodeType` | ✅ | — | — | — | — | ✅ | — | 条码码制。两处属性名不同（text 用 `barcodeMode`、控件用 `barcodeType`），都读；text 面板写参照大写 value（`CODE128A`/`UPC`/`ITF`…），`norm()` 归一后查别名表，旧模板小写也兼容（`UPC（A）` 全角括号已加别名） |
| `barTextMode` | ✅ | — | — | — | — | ✅ | — | `text`=明文另起一行（默认），`svg`=画进符号里 |
| `barWidth` | ✅ | — | — | — | — | ✅ | — | 条宽 1~4，映射 bwip `scale` |
| `barAutoWidth` | ✅ | — | — | — | — | ✅ | — | 符号比框宽时撑开元素。**只认字符串 `"true"`**（面板写字符串不写 boolean，与参照 getValue 一致；渲染侧 `v===true\|\|v==='true'` 两种都兼容） |
| `barColor` | ✅ | — | — | — | — | ✅ | ✅ | 码颜色；text 元素未设时回落 `color` |
| `qrCodeLevel` | ✅ | — | — | — | — | — | ✅ | 纠错等级。**映射顺序是 M/L/H/Q**，不是 L/M/Q/H |
| `upperCase` | ✅ | — | — | — | — | — | — | 数字转中文/大写/金额，8 档（0-7） |
| `includeText` | ✅ | — | — | — | — | ✅ | — | 我们早期加的别名，等价于 `!hideTitle` |
| `longTextIndent` | — | — | ✅ | — | — | — | — | 段首缩进（参照 text-indent 语义）：每段首输出 `<span class="long-text-indent" style="margin-left:Npt">`，段内由浏览器自然折行；档位 6~36pt（step 0.75）写 number |
| `leftSpaceRemoved` | — | — | ✅ | — | — | — | — | 默认移除段首空白，显式 false 才保留 |
| `src` / `fit` | — | ✅ | — | — | — | — | — | 图片地址 / 填充方式（默认不设 `object-fit`，等同 `fill` 拉伸填满，与参照一致） |
| `formatter` / `styler` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 代码型属性 |
| `axis` | — | — | — | — | 🎨 | — | — | 线的方向，由元素类型决定 |
| `pageBreak` | 🎨 | 🎨 | 🎨 | 🎨 | 🎨 | 🎨 | 🎨 | 设计器里的强制分页标记 |
| `showInPage` / `unShowInPage` | 🎨 | 🎨 | 🎨 | 🎨 | 🎨 | 🎨 | 🎨 | 只在指定页显示，设计器用 |
| `dataType` | 🎨 | — | — | — | — | — | — | 数据类型，设计器提示用 |

---

## 三、表格专属（39 项）

| 属性 | 状态 | 说明 |
|---|---|---|
| `columns` | ✅ | 二维列定义（多行表头） |
| `tableHeaderRepeat` | ✅ | 每页重复表头 |
| `tableFooterRepeat` | ✅ | `'no'` / `'last'` / 默认（每页小计） |
| `tableHeaderRowHeight` | ✅ | 表头行高（最小高度） |
| `tableBodyRowHeight` | ✅ | 正文行高（最小高度） |
| `rowStyler` / `footerFormatter` | ✅ | 行样式 / 表格脚函数 |
| `rowsColumnsMerge` | ✅ | 合并函数 |
| `rowsColumnsMergeClean` | ✅ | 跨页续接的合并格是否清空文字（默认保留） |
| `groupFields`（在 `printElementType` 上） | ✅ | 分组字段 |
| `groupFieldsFormatter` / `groupFormatter` / `groupFooterFormatter` | ✅ | 分组函数 |
| `groupSequenceContinue` | ✅ | 序号跨组连续 |
| `tableSummary` 系列（6 个） | ✅ | 汇总行 |
| `tableBodyRowBorder` / `tableBodyCellBorder` | ✅ | 行管横线、单元格管竖线（8 种取值 / 有无） |
| `tableHeaderBorder` / `tableHeaderCellBorder` | ✅ | 同上，独立控制 |
| `tableFooterBorder` / `tableFooterCellBorder` | ✅ | 同上，独立控制 |
| `tableBorder` | 🎨 | **死属性**：只有控件，`css()` 方法都没实现，渲染路径不引用 |
| `tableHeaderBackground` | ✅ | 表头背景，默认 `#f5f5f5` |
| `tableHeaderFontSize` / `tableHeaderFontWeight` | ✅ | 表头字号/字重，默认继承正文 + 700 |
| `autoCompletion` | ✅ | 自动补全：行数不足时补空行撑满可用高度，受 `maxRows` 约束 |
| `maxRows` | ✅ | 每页最大行数：分页上限 + 补行上限 |
| `gridColumns` | ✅ | 一行多组 2/3/4：每组独立小表并排；有合并时退化为单组并告警 |
| `gridColumnsGutter` | ✅ | 多组之间的间距（组间 2×gutter） |
| `gridColumnsDirection` | ✅ | 空=顺序填充（先填满一列），horizontal=横排 |
| `gridColumnsFooterFormatter` | ✅ | 每页调用一次 `(options, rows, printData, pageRows)`，输出挂在多组容器后（单组也会挂） |
| `lHeight` | ✅ | 末页表格的占用高度不低于该值 |
| `coordinate` / `widthHeight` / `optionsGroup` | 🎨 | 设计器控件（坐标/宽高输入、选项分组） |

---

## 四、表格列级（tableColumn）

| 属性 | 状态 | 说明 |
|---|---|---|
| `title` / `field` / `width` / `checked` | ✅ | 基础 |
| `colspan` / `rowspan` | ✅ | 多行表头合并 |
| `align` | ✅ | 水平对齐 |
| `halign` / `vAlign` | ✅ | `halign` 优先于 `align` 且只作用于表头；`vAlign` 表头与正文都生效 |
| `tableTextType` | ✅ | sequence / text / image / barcode / qrcode |
| `tableColumnHeight` | ✅ | 条码列撑高 |
| `tableBarcodeMode` / `tableQRCodeLevel` | ✅ | 列级码制 / 纠错等级（默认 CODE128A，映射到 bwip 自动子集） |
| `showCodeTitle` | ✅ | 条码/二维码下方显示码值（走独立 div，不是画进符号） |
| `paddingLeft` / `paddingRight` | ✅ | 覆盖全局 `cellPadding`，表头与正文都生效 |
| `borderStyle`（列名核对） | 🎨 | 旧引擎只在 hline/vline/rect/oval 上提供，**不是列级属性**；线/形元素已实现 |
| `tableSummary` 系列（6 个） | ✅ | 汇总 |
| `renderFormatter` / `formatter2` / `styler2` / `stylerHeader` | ✅ | 列级代码属性 |
| `barcodeType` / `qrcodeType` | ✅ | 码制 |
| `barColor` | ✅ | 条码/二维码颜色 |
| `upperCase` | ✅ | 数字转中文大写（列级），档位 `0-7`，作用于表尾聚合数值（count/sum/avg/min/max 的 numFormat 之后），标题不加转换 |

---

## 五、分级与建议

### A 级 — 影响分页/布局正确性（优先补）

| 属性 | 影响 |
|---|---|
| ~~`firstPaperFooter` / `oddPaperFooter` / `evenPaperFooter`~~ | ✅ 已实现（分页契约新增 `continuationHeightAt`） |
| ~~`leftOffset` / `topOffset`~~ | ✅ 已实现 |
| ~~`lHeight`~~ | ✅ longText 已实现 |
| ~~`autoCompletion`~~ | ✅ 已实现 |
| ~~`maxRows`~~ | ✅ 已实现 |
| ~~`gridColumns`~~ | ✅ 已实现 |
| ~~`gridColumnsGutter`~~ | ✅ 已实现（组间 2×gutter，最外侧负 margin 抵消） |
| ~~`gridColumnsDirection`~~ | ✅ 已实现（默认「顺序填充」，`horizontal` 为横排） |

### B 级 — 影响视觉，不影响结构

元素：~~`backgroundColor`~~、~~`textDecoration`~~、~~`textContentWrap`~~、~~四边 `border*`~~、~~`contentPadding*`~~、
~~`borderRadius`~~、~~`longTextIndent`~~、~~`leftSpaceRemoved`~~、~~`zIndex`~~ —— 以上均已实现；
B 级视觉属性已全部补齐（条码细项 8 项 + 字间距）。

表格：~~`tableHeaderBorder` / `tableHeaderCellBorder` / `tableBodyRowBorder` / `tableBodyCellBorder` /
`tableFooterBorder` / `tableFooterCellBorder` / `tableHeaderBackground` / `tableHeaderFontSize` /
`tableHeaderFontWeight`~~、~~`rowsColumnsMergeClean`~~、~~列级 `halign` / `vAlign` / `paddingLeft` / `paddingRight`~~、
~~`gridColumnsFooterFormatter`~~、~~`lHeight`~~ —— 渲染层属性已全部实现。

（`borderStyle` 经源码核对是线/形控件属性，不是列级属性；线/形元素早已实现，见第二节。）

### C 级 — 设计器专用

**M2 第一版已实现（`@hp/designer`，vertical slice）**：拖入/双击组件库新增、单选、
移动、8 向缩放、吸附对齐线、schema 驱动属性面板、删除、撤销重做（命令模式 + 连续操作合并）、
缩放、保存 JSON、接回现有预览/打印/PDF。

- 画布复用 `def.render` + `elementBoxTag`，与打印同源（所见即所得），不调用 `layoutTemplate`。
- 文档模型就是 `LegacyTemplate` JSON 本身，无转换层；命令持有元素对象引用，增删不漂移。
- 组件库由 `registry.list()` 分组生成，属性面板由元素 `schema` 生成 —— 新增元素只写
  `defineElement(...)`，设计器零改动（印章组件端到端验收通过）。
- 验收入口：`designer.html`；端到端脚本 `tools/designer-check.mjs`（11 项全绿）。
- **全元素类型覆盖验收**：`tools/designer-elements.mjs` 遍历注册表全部 13 种元素，
  逐一验证组件库出现、双击新增、设计态渲染正常、不出现占位提示、属性面板有专属 schema 字段、
  改 X 写回模板并撤销恢复（16 项全绿）。发现并修复：`vline` / `rect` / `oval`
  原缺 `schema`（属性面板只剩公共布局组，无法改线宽/颜色）—— 已在 `basics.ts`
  补齐边框三件套，`rect` / `oval` 另补旧引擎的 `backgroundColor` 填充色；
  `tests/designer.test.ts` 新增元数据契约测试防回归。

**对照表 O1~O10 已补齐**（详见 `DESIGNER-COMPARISON.md`）：
- O1 多选（Ctrl/⌘ 点选 + 框选）+ 6 向对齐 + 2 向分散 + 2 向间距 + 批量属性面板：
  `align.ts` 纯算法 + `MultiMoveCommand` 批量落盘，对齐结果钳制在纸张内。
- O2 纸张预设 A3~B5 + 自定义宽高 + 旋转纸张（几何映射重排元素）+ 网格/标尺开关（纯 overlay）。
- O3 模板 JSON 导入（带校验，坏 JSON 走 `onError`）+ 清空画布，均走命令栈可撤销。
- O4 方向键微调 1.5pt / Shift 15pt + Ctrl+A/C/V。
- O5 旋转手柄（overlay 第 9 手柄 + `RotateCommand`）；O6 复制粘贴（深拷贝 + +10pt）。
- O7 公共 API：`getSelected` / `selectAll` / `selectByField` / `updateOption` / `onDataChanged` / `onError`。
- O8 属性面板分组折叠 + 字体列表（`datalist`）；O9 `setConfig` schema 改写（hide/replace/add）；
  O10 图片选择回调 `onImageChoose`。
- 验证：236 单测全绿、`tools/designer-enhanced.mjs` 21 项端到端全绿、golden 坐标误差 0。
- 功能点覆盖率从 23✅/60 提升到 48✅/60（详见对照表总览）。

**仍未做（本轮明确不做）**：右键菜单、多面板切换 UI、i18n、逐元素 `draggable` 锁定、
`willOutOfBounds` 开关、QT 唯一 field 模式、外部容器选择器、页眉页脚线、页码双击、水印；
`coordinate` / `widthHeight` / `optionsGroup` 等更细的设计器专用控件。
**O11 矢量 PDF 评估不做**：当前光栅 PDF 够用，矢量 PDF 需 DOM→PDF 绘图指令翻译 + 中文字体子集嵌入，
属渲染层独立工程，与设计器交互无关。

**仍属设计器专用、渲染无关**：`pageBreak`、`showInPage`、`unShowInPage`、`axis`、`fixed`、
`testData` —— 已进各元素「基础/高级」Tab（对齐旧版 prop-tabs），值存模板 JSON；
渲染层暂不消费（后续按需接入）。
未暴露：`dataType`（复合控件，存量模板 0 使用）、`orient`、`panelPaperRule`、`panelPageRule`、
`panelLayoutOptions`。

---

## 六、已知不复刻的旧引擎缺陷

| 缺陷 | 证据 |
|---|---|
| 组头/组尾 `td` 没有 `colspan` | 文字被挤进第一列宽度 |
| 多页表格丢行 | template2 数据 40 行只输出 20 行；`tall-row` 超高行整行丢弃 |
| `lastPaperFooter` 是死属性 | `getPaperFooter()` 从未引用 |
| `tableBorder` 是死属性 | 只有控件类，没有 `css()` 实现，渲染路径不引用 |
| `barAutoWidth` 撑宽不足 | JsBarcode 输出的 svg viewBox 宽 101（条码自然宽度就是 101pt），旧引擎却按 `px.toPt(101*1.05)` 算成 79.5 → 只撑到 80pt，条码仍被压缩 21%。新引擎按 pt 撑到 101pt |
| `barWidth` 只放大条宽 | bwip 的 `scale` 会同时放大宽高，直接透传会让 `barWidth: 2` 的条码高度也翻倍。新引擎按 scale 反算 height，只放大条宽 |
| 预览不带 `extendCss` | 旧引擎只在打印/导出时通过 `styleHandler` 注入模板 CSS，屏幕预览不带 —— template4 的 `.products{display:flex}` 预览时失效，卡片塌成一行行。新引擎始终注入，预览=打印 |
| `includetext` 的明文贴条线 | bwip 的文本紧贴条码底部（间隙 0.3pt），缩放到元素框后数字顶部会顶到条线上。新引擎自己往 SVG 插 `<text>`，条码本体高度不变、文本另占一行 |
| `text` 元素的 `lineHeight` 曾被当倍数 | 我们早期的 bug（非旧引擎）：旧引擎单位是 pt（下拉框 6~36pt），`lineHeight: 18` 一度被渲染成 18 倍行高 |
