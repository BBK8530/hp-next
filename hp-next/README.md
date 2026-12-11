# hp-next

全新开发的打印模板设计器工程。当前进度：**S（黄金样本库）+ M0（契约验证）+ M1（布局分页内核）+ M2（13 类元素 + 设计器）已完成**；
M2 收尾中（属性面板的保存前校验、设计器开关）；M4 矢量 PDF 已完成（默认内嵌字形、静默下载），代码型属性未做。

## 提交前必跑

```bash
npm run verify     # = typecheck + 全部单测 + golden:check + props:check
```

`npm test` 固定串行（`vitest run --no-file-parallelism`）：并行跑文件时若写 ssr 缓存失败，
vitest 会**静默漏跑整个测试文件**、仍然报「全绿」。串行跑稳定是 9 个文件 / 274 个用例。

`golden:check` 是硬闸门：**坐标误差必须为 0、且每个样本页数必须相同**，否则退出码 1。接 CI 或 pre-commit 都可以直接用。

判据是「同一份输入、两套代码当场各算一遍」：

- `golden:check`（默认）—— 同一次运行里，**参照实现和 hp-next 引擎都在同一块无头 Chrome 里现跑**，
  两者吃同一份 `fixtures/templates/*.json`，比几何 + 比页数。换机器、换时间都不改变结论。
- `golden:check:offline` —— 没有 Chrome 时的兜底：改读 `fixtures/golden/<id>/full.html`。
  这个模式的参照物是「某台机器某一天生成的文件」，一旦那份文件也是本工程自己生成的，
  一致率天然 100%，校验直接失效 —— 所以它不是默认路径（它也不校验页数：没有 DOM 时 hp-next 引擎只能估算行高）。

**为什么 hp-next 引擎必须也进浏览器**：判据里包含「测量维度」本身。参照实现的表格行高是真实 DOM 量出来的；
hp-next 引擎若在 Node 里按字符估算，两边比的就不只是代码，还夹着「估算模型 vs 真实排版」——
同一台机器上会稳定地参照 4 页 / 本工程 3 页，看起来像分页算法不对，其实只是量法不同。
放进同一块 Chrome 后，字体、px→pt 换算、排版引擎全都相同，页数与坐标才只反映代码差异。

因此 `fixtures/golden/` 里的 `full.html` 是**缓存，不是判据**：过期、或在别的机器（别的字体）上生成，
都不影响一致性结论，只在人工对照时有用。

### 一次性准备参照实现（LGPL，不入库）

```bash
git clone https://github.com/CcSimple/vue-plugin-hiprint.git ../hiprint-src
cd ../hiprint-src && npm install --omit=dev
cd - && npm run golden:bundle    # -> tools/golden/vendor/hiprint.legacy.js
```

`golden:bundle` 会按需自动执行（产物缺失时）；hp-next 引擎的浏览器包 `vendor/hp.golden.js` 同样按需构建
（源码改过会自动重建）。Chrome 由 `CHROME_PATH` 指定，未设置时按平台猜常见路径。
所有基于 `puppeteer-core` 的脚本统一走 `tools/chrome-path.mjs` 的 `findChrome()`，Windows / macOS / Linux 均可自动探测，
个别环境可显式指定：`CHROME_PATH="/path/to/chrome" node tools/designer-layout.mjs`。

设计器交互端到端（先 `npm run dev`，再跑；`DESIGNER_URL` 可覆盖目标地址）：
`node tools/designer-layout.mjs`（页面管理器收起/展开、工具栏窄屏换行）、
`node tools/designer-multipage.mjs`（多页增删与撤销、切页）。两者默认连 `http://localhost:5178/designer.html`。

## 快速开始

```bash
cd hp-next
npm install

npm run fixtures         # 官方 demo 模板 -> fixtures/templates/
npm run golden:diff      # 同机双跑：几何 + 分页 + 渲染层（约 1 分钟）
npm run golden:diff -- --diff-png       # 顺带把差异图写到 .tmp/golden-diff/
npm run golden:diff -- --no-visual      # 只比几何，跳过截图（快一半）
npm test                 # 283 个单测（纯 Node 环境，9 个文件）
npm run dev              # http://localhost:5178/ 导航首页（见下）
npm run compare          # 设计器对比工作台：本工程 vs 参照实现，同步切换测试数据（见下）
```

## 入口导航页

根路径 `/` 是统一导航页，汇总四个入口：

| 入口 | 路径 | 说明 |
| --- | --- | --- |
| playground | `/playground.html` | 切 fixture / 渲染 / 打印 / 光栅或矢量 PDF / 注入印章组件 |
| 设计器 | `/designer.html?fixture=<id>` | hp-next ESM 实现 |
| 对比工作台 | `/compare/index.html?fixture=<id>` | 两套设计器并排对比 |
| 参照设计器 | `/compare/legacy-designer.html?fixture=<id>` | 离线参照实现（0.0.62 UMD） |
| 使用指南 | `/docs/usage.html` | 面向使用者：渲染 / 打印 / 设计模板 / 导出 PDF |
| 开发上手 | `/docs/development.html` | 面向开发者：架构 / 新增元素 / 验证 / 部署 |

两份文档在 `docs/` 下（`usage.html` / `development.html`，共享 `docs.css`），既可在仓库直接打开，
也已纳入生产构建，部署后在导航页「文档」区和任一文档顶栏都能互相跳转。

生产构建会把这些 HTML 都打进 `dist/`，并把 `fixtures/templates/` 与 `compare/legacy/`
原样拷入，保证线上路径与开发时一致。

## 设计器对比工作台（`npm run compare`）

一条命令把**设计器**和**参照设计器**并排拉起来，用同一份测试数据肉眼对比。

```bash
npm run compare
# 打开 http://127.0.0.1:5188/compare/index.html （脚本会尝试自动开浏览器）
# PORT=xxxx npm run compare  自定义端口
# NO_OPEN=1 npm run compare  不自动开浏览器
```

页面结构：

- **顶部**：测试数据下拉（22 份 fixture）、上/下一个、布局切换（并排 / 仅 hp-next / 仅参照版）、
  「单独打开 hp-next / 参照版」链接；切换下拉时两个设计器**同时整页重载**到同一模板。
- **左栏**：设计器 `/designer.html?fixture=<id>` —— Vite 编译的 ESM，`@hp/designer`。
- **右栏**：参照设计器 `/compare/legacy-designer.html?fixture=<id>` —— 真正的参照实现，
  不是截图、不是模拟：离线内置的 UMD 构建（0.0.62）+ 其全部运行时依赖，
  走 `PrintTemplate().design()`，有组件库、拖拽、标尺、属性面板。

两个设计器放在**不同 iframe**（同源），因此参照实现写入的 `window.$` / `window.jQuery` /
`window.hiprint` 和 hp-next 互不污染，CSS 也天然隔离。顶部状态灯显示各自的加载/就绪状态。

`?fixture=<id>` 是可分享的入口：两个设计器和对比页都认这个参数，刷新后停在同一模板。

### 参照设计器的资源来源（都离线内置，无需互联网）

| 资源 | 位置 | 说明 |
| --- | --- | --- |
| UMD 主包 + 依赖 | `compare/legacy/vendor/` | jquery 3.8 / JsBarcode / bwip-js / nzh / minicolors / socket.io / canvg / jspdf |
| 设计器样式 + 字体 | `compare/legacy/css/`、`fonts/` | hiprint.css / bootstrap.min.css / print-lock.css + glyphicons |
| 引擎配置 | `compare/legacy/hiprint.config.js` | `HIPRINT_CONFIG`，与 golden harness 同一份 |
| 测试数据索引 | `fixtures/templates/_all.json` | 由 `tools/compare-index.mjs` 生成，`npm run compare` 每次自动刷新 |

**两个必须记住的坑**（都已固化在上面资源里，别改错）：

1. 必须用**官方 UMD 构建** `vue-plugin-hiprint.js`，不能用 `golden/vendor/hiprint.legacy.js`——
   后者是 esbuild 为渲染裁剪过的 IIFE，拖拽插件 `$.fn.hidraggable` 没挂到全局，`design()` 会崩。
2. 必须配 **jQuery 3.x**（这里用 3.8.0），不能用仓库 root 的 jQuery 4.x——
   jQuery 4 移除了 `$.trim()`，参照实现 `hiprintparser.parseOptions` 会报 `c.trim is not a function`。

相关文件：

```
compare/
  index.html                 对比工作台（下拉同步 / 布局切换 / 单独打开）
  legacy-designer.html       参照设计器宿主页（UMD 初始化 + 组件库 + design()）
  legacy/{vendor,css,fonts}/ 参照实现离线资源
tools/
  compare-serve.mjs          一键启动（Vite createServer，同源服务新旧两版）
  compare-index.mjs          生成 fixtures/templates/_all.json
```

## 目录

```
index.html         入口导航页（根路径 /）
playground.html    playground 渲染页
designer.html      设计器宿主页
packages/
  core/         单位 · 模板模型 · defineElement · CodeRunner · measure · paginate · layout
  elements/     text / seal / longText / table / pageNumber / image / line / rect / oval / html
  render-html/  pages -> HTML · iframe 打印
  playground/   切 fixture / 渲染 / 打印 / 注入印章组件
fixtures/
  templates/    22 份输入（15 个官方 demo + all-elements + 6 份模拟业务样本；two-tables 用到了参照实现不支持的 pageNumber）
  golden/       参照实现缓存快照（full.html / meta.json / 截图），非判据
tools/
  extract-fixtures.mjs
  golden/build-legacy.mjs   参照实现源码 -> vendor/hiprint.legacy.js
  golden/build-new.mjs      hp-next 引擎 -> vendor/hp.golden.js（同一块浏览器里跑）
  golden/golden-entry.ts    hp-next 引擎的浏览器入口（CanvasMeasurer + DomHtmlMeasurer）
  golden/legacy-runner.mjs  同机双跑：起服务 + 无头 Chrome，同时供给两个引擎
  golden/visual-diff.mjs    渲染层比对：逐页文本字符集合 + 逐页像素
  golden/visual-known.mjs   渲染层已知差异登记表（每条必须写 why）
  golden/diff.mts           几何 + 页数 + 渲染层（默认 --live，--from-snapshot 离线）
  golden/snapshot.mjs       生成缓存快照
  golden/mk-business.mjs    生成 6 份模拟业务模板（见「模拟业务样本」）
  golden/_coverage.mjs      诊断：参照实现声明过的属性里，哪些样本从没用过
  props/catalog.mts         递归 schema -> 属性清单（每个元素 × 每个可改属性）
  props/audit.mts           静态审计：面板能改、渲染源码从不读的「死属性」
  props/matrix.mts          逐属性扰动 + 真实 DOM/计算样式/截图比对（见「属性矩阵」）
  compare-serve.mjs         一键启动设计器对比工作台（见上）
  compare-index.mjs         生成对比页共享的测试数据索引 _all.json
compare/                    设计器对比工作台（本工程 ESM vs 参照 UMD，iframe 并排）
  index.html / legacy-designer.html / legacy/（离线资源）
```

## 模拟业务样本（S1 的替代物）

真的存量模板在内网、导不出来。所以 S1 改成**按证据模拟**，每个样本都必须同时满足两条：

1. **对着一条参照实现 CHANGELOG 里的真实 bug**（1756 行的 CHANGELOG 就是需求清单）；
2. **对着一个历史样本从未覆盖的属性**——由 `_coverage.mjs` 算出来：参照实现 `hiprint.config.js`
   一共声明 119 个属性，17 份官方样本只用到 69 个，**50 个一次都没出现过**
   （`columns` 二维表头 0 次、`maxRows`、`autoCompletion`、五个 `tableSummary*` 子属性、
   三态页脚、`gridColumnsDirection`、`leftOffset`…）。

```bash
node tools/golden/_coverage.mjs        # 看还差哪些属性没人用过
node tools/golden/mk-business.mjs      # 重新生成 fixtures/templates/biz-*.json（幂等，种子固定）
```

| 样本 | 对着的 CHANGELOG 条目 | 覆盖的空洞 |
|---|---|---|
| biz-delivery-note | 多行表头 / 汇总行错位 | `colspan`+`rowspan` 两行表头、`tableSummary`、`tableFooterRepeat:'last'`、`upperCase` |
| biz-payslip | 每页固定行数、末页补空行 | `maxRows`、`autoCompletion`、`tableTextType:'sequence'` |
| biz-inspection | 页脚在第一页/奇偶页不同 | `firstPaperFooter`/`oddPaperFooter`/`evenPaperFooter`、`rowStyler`、`leftSpaceRemoved` |
| biz-waybill | 多面板页码错、表格列条码 | `paperNumberContinue`、列级 `tableTextType:'barcode'`+`showCodeTitle`、`barAutoWidth`、水印 |
| biz-work-order | 旋转文字、A4/A5 混排 | `transform:90`、`rect` 边框、跨尺寸面板 |
| biz-edge-dirty | 空白表格卡死、脏数据 | 0 行 + `autoCompletion`、null/空串/字符串数字/负数、`gridColumnsDirection`、`gridColumnsFooterFormatter` |

这批样本挖出的 7 个真 bug 记在下面的「模拟样本挖出的真 bug」一节。边界也要写清楚：
**模拟能覆盖的是「属性组合 + 已知 bug 复发」，覆盖不了真实模板里的尺寸直觉**
（比如客户信息块和表格之间留多少、字号怎么搭），所以 S1 只能算「有据可依的替代」，不是等价物。


## 几何一致率（`npm run golden:diff`）

偏差分三类严格统计：**坐标误差**（hp-next 引擎自己的问题，必须为 0）、**阻塞偏差**（上游依赖了未实现的代码型属性，高度天然对不上，单列不计入）、**有意修正**（参照实现缺陷，明确不复刻；每项必须写清「为什么参照实现的是错的」，且只允许命中单个字段，避免用它掩盖整块错位）。

当前（`--live` 同机双跑，离线参照实现）：**可测样本 100.0%，可比 93 个元素，坐标误差 0，
分页一致率 100%（21/21 个样本页数完全相同）**。

| 样本 | 可比较 | 坐标误差 | 阻塞偏差 | 一致率 | 页数 | 文字差页 | 像素差 | 备注 |
|---|---|---|---|---|---|---|---|---|
| all-elements | 8 | 0 | 0 | **100%** | 1/1 | 1 | 3.16% | 有 1 个未实现元素（html 内的 datamatrix） |
| biz-delivery-note | 9 | 0 | 0 | **100%** | 2/2 | 0 | 4.90% | 两行表头 + 汇总行 + 金额大写 |
| biz-edge-dirty | 4 | 0 | 0 | **100%** | 1/1 | 1 | 4.11% | 0 行表 + 脏数据；差异见登记表 |
| biz-inspection | 7 | 0 | 0 | **100%** | 2/2 | 0 | 3.05% | 三态页脚 + rowStyler |
| biz-payslip | 2 | 0 | 0 | **100%** | 4/4 | 0 | 3.38% | maxRows 12 + 补空行 |
| biz-waybill | 1 | 0 | 0 | **100%** | 4/4 | 2 | 18.62% | 条码图案本身（见登记表） |
| biz-work-order | 8 | 0 | 0 | **100%** | 2/2 | 0 | 4.18% | A4+A5 混排 + 旋转文字 |
| box-demo | 6 | 0 | 0 | **100%** | 1/1 | 0 | 2.43% | — |
| codes-demo | 18 | 0 | 0 | **100%** | 1/1 | 1 | 12.29% | 1 处有意修正：barAutoWidth 单位换算 |
| deco-demo | 4 | 0 | 0 | **100%** | 1/1 | 0 | 3.40% | — |
| grid-demo / group-demo | 1 / 1 | 0 | 0 | **100%** | 1/1 | 0 | 1.68% / 6.00% | — |
| template1 | 20 | 0 | 0 | **100%** | 3/3 | 3 | 11.64% | 跨页表格 + 跨页长文本 |
| template2 | 0 | 0 | 0 | n/a（全为表格） | 1/1 | 0 | 32.16% | 20 行条码表，行高 53.33px（参照 53.31px） |
| template4 | 4 | 0 | 2 | **100%** | 1/1 | 0 | 6.51% | 高度阻塞于 `renderFormatter`（量测口径差 1.59pt，已用浏览器 DOM 量测） |
| template5 | 3 | 0 | 0 | **100%** | 1/1 | 0 | 2.02% | — |
| template7 | 0 | 0 | 0 | n/a（全为表格） | 8/8 | 0 | 4.39% | 每页 35 行，文字差异 0 页 |
| template3/6/8 | 0 | 0 | 0 | n/a | 1/1 | 0 | 3.68 / 0.19 / 5.70% | — |
| two-tables | — | — | — | 参照实现无法渲染 | — | — | — | `pageNumber` 元素不在参照实现类型派发里（已在 `LEGACY_UNSUPPORTED` 声明） |

`fixed: true` 的元素几何误差完全为 0，说明 mm/pt 换算精确。

### 分页一致率与 G1 决策门

G1 门的口径是「分页一致率 > 90%」，现在做到 **100%**，且已收紧为硬指标（`--live` 下页数不同即退出码 1）。
收紧的理由很实际：故意把实测行高丢掉、退回估算后，只有 `template7` 一个样本变成参照 9 / 本工程 8，
一致率 93.3% —— **按 90% 的门这道回归会被放过**。

#### 先定一件事：判据跑在哪个媒体下

参照实现的 `print-lock.css` 是 `<link media="print">`，**screen 下一条都不生效**：
表格继承 `body` 的 16px（= 12pt）、`td` padding 1px、行高由字体（normal）决定。
打印时整套才生效：

```css
.hiprint-printElement-table          { font-size: 9pt; line-height: 9.75pt }
.hiprint-printElement-tableTarget,
.hiprint-printElement-tableTarget tr,
.hiprint-printElement-tableTarget td { padding: 0 4pt }
.hiprint-printElement-tableTarget td { height: 18pt }
```

也就是说参照实现「屏幕上看到的」和「纸上打出来的」是两套排版。之前判据在 **screen** 下跑，
分页一致率 100% 是真的，但它对齐的是**草稿**：纸上每页其实少放一行。

现在整个会话（参照实现求 HTML、hp-next 引擎测量、逐页截图）统一跑在 **print** 下，hp-next 引擎的默认值
也按纸面重定 —— 9pt 字号、9.75pt 行高、左右 4pt / 上下 0pt 内边距、每行最小高 18pt。
直接收益：

| 样本 | 切 print 前 | 切 print + 重定默认值后 |
|---|---|---|
| template1 | 参照 4 页 / 本工程 3 页 | 参照 3 / 本工程 3，文字差异 4 页 → 3 页 |
| template7 | 参照 9 页 / 本工程 8 页 | 参照 8 / 本工程 8，文字差异 9 页 → 0 页 |
| template2 | 每行高 30pt（参照 40pt） | 每行高 53.33px（参照 53.31px） |

#### 统一测量维度挖出的四个真问题（都不是分页算法）

1. **表格行高是算的，不是量的**。估算是 `行数 × lineHeight + cellExtra`，遇到 `renderFormatter`
   这种「内容自己带高度」的格子会严重低估，一页被塞进 40 行后整表溢出页外。
   现在 `build()` 里把**最终要输出的那版 HTML** 丢进 DOM，逐行读 `tr` 的实际高度回填 ——
   td 的 `height` 在表格布局里是最小值，量出来就是 `max(声明高度, 内容高度)`，与真实排版一致。
   注意不能给一个「剥掉 height 的版本」去量：`height:100%` 一类的内容会塌成一行，量出个假值。
2. **行高不能靠「量自然行高」**。`line-height: normal` 对 9pt 量出 12.8pt，而 print-lock.css 显式写了
   9.75pt —— 差 3pt/行。现在统一用 `LINE_RATIO = 9.75 / 9`，测量盒与真实单元格同一个口径。
3. **字号默认值必须按纸面取 9pt**。这是最容易搞反的一条：参照实现 screen 下继承 12pt、
   print 下 9pt，我们早期照 screen 取了 12pt（长文本一度还是 9pt，后来改成 12pt），
   于是「屏幕对得上、纸面每页少一行」。现在表格 / 文本 / 长文本一律 9pt。
4. **测量盒自己的行高比例也是硬编码**。`DomHtmlMeasurer.height()` 里写死 `fontSize × 1.35`
   （真实是 1.083），`renderFormatter` 的单元格每行虚高 2.4pt，24 行就差 58pt —— template4
   因此多出一页。改成同一个 `LINE_RATIO` 后页数立刻对齐。

这四条也解释了为什么「几何一致率 100%」不等于「输出正确」：坐标由模板声明值决定，
而分页由**量出来的高度**决定，后者原先根本没被校验过。

### 渲染层比对（DOM 文本 + 像素）

几何只证明「元素落在声明的位置」，证明不了「框里画的是同一个东西」。所以再加两层，
同样跑在**同一块 Chrome、同一次运行**里（换机器换字体会让绝对像素变，但两边一起变）：

| 层 | 判据 | 能抓住什么 |
|---|---|---|
| 文本内容 | 逐页比**字符集合**（一个不多一个不少） | 少渲染一行、截断、占位符多出来 |
| 像素 | 逐页截图，不一致像素占比 ≤ 各样本上限 | 边框、颜色、对齐、条码图案、溢出裁切 |

实现上有四个坑，都是实测踩出来的：

1. **整个会话必须跑在 `print` 媒体下**。参照实现的 `print-lock.css` 是 `media="print"` 的，
   screen 下不生效，截出来是一堆无样式的裸 div，几何/页数也跟着按 12pt 算 ——
   那不是用户看到的纸面。媒体类型是全局状态，所以不在每个函数里临时切换，而是在
   `openLegacy()` 里一次性定死，`shootPages` 的 `finally` 也还原成 `print`（实测切回
   screen 会让下一个样本从 4/4 变参照 3 / 本工程 4）。
2. **按页截图，不按整篇**。hp-next 引擎 `.hp-page` 有 `margin-bottom:12px` 的预览留缝，
   整篇截图会让第二页起整体下移，差异率被这种容器习惯污染成 18%。
3. **文本按字符集合比，不按行/不按顺序**。换行位置由字体度量决定，两套实现差 0.1pt 就换行不同：
   按行比，878 段的样本能报出 1017 处「差异」，全是假的；按拼接顺序比，一个单元格换行变了
   整段顺序就错位。字符集合能忽略切分与顺序，只回答「内容对不上」。
4. **文本位置只作诊断**。落点偏差 > 1pt 的段落数会打印出来，但不参与判定 —— 那是排版口径差异，
   由像素层度量。

上限不写死在代码里，而是**逐样本登记**在 `tools/golden/visual-known.mjs`（含 `why`）：
当前实现与参照实现在若干处确知不同（见下表），一律当失败只会让闸门失去意义；
登记后闸门只对**新样本**和**超出登记的样本**报警。未登记的样本默认上限是 2% 像素 + 0 页文字差异。
上限取「本轮实测 + 1.5 个百分点」，**实测下降就要跟着收紧**，否则闸门会慢慢失效。

差异归因的时候通常要看两边的原始 HTML（字符集合差异只报「多了哪几个字」，不告诉你为什么）：

```bash
HP_DUMP_HTML=1 npx vite-node tools/golden/diff.mts --only=biz-waybill   # 写 .tmp/html/<id>.{old,new}.html
HP_TEXT_CHARS=400 npx vite-node tools/golden/diff.mts --only=biz-waybill # 多打印几个差异字符（默认 40）
```

渲染层比对前后两轮抓到的真差异（详见 `visual-known.mjs` 的 `why`）：

| 现象 | 性质 |
|---|---|
| 页码 `paperNumberLeft: 0` 被当成「放左上角」 | **hp-next 引擎 bug，已修** —— 参照实现写的是 `a \|\| 默认值`，0 表示未设置 |
| 表格每页比参照实现少放一行（template1 参照 4 / 本工程 3、template7 参照 9 / 本工程 8） | **已修** —— 判据切到 print + 默认值按纸面重定（9pt / 9.75pt / 行高 18pt） |
| `tableHeaderRepeat: "none"` 被当成「默认」→ 多渲染一行 18pt 表头 | **hp-next 引擎 bug，已修** —— 参照实现 `'none'` = 有数据就完全不显示表头 |
| 条码列行高 30pt，参照实现是 40pt（`margin: 5pt` 上下没算） | **已修** —— 每行矮 10pt，template2 的 20 行就整体上移 200pt |
| 图片无 `src` 时渲染「无图片」占位符，参照实现是破图图标 | 行为差异，未修 |
| 长文本/文本的「标题：」前缀（含 `printElementType.title` 兜底） | **已修** —— 6 份模拟样本全部命中 |
| 声明了 `tableBodyRowHeight` 时行高被单元格内容顶高 | **已修** —— 参照实现是填完后强写 td 高度 |
| 条码明文的 DOM 形态（参照实现画成路径、我们用 `<text>`） | 有意保留：观感一致，可选中/可检索 |
| 超高单行：参照实现整行丢弃，hp-next 引擎保留并溢出裁切 | 参照实现丢数据，倾向保留新实现 |
| 元素标题前缀（`1 text 文本：…`）、列标题被渲染成可见文字 | 行为差异，未修 |
| 条码图案本身（条宽取整、码值文字位置） | 渲染库差异，未修 —— template2 剩余 32% 像素差全在这里 |

## M0 / M1 已达成

| 验收项 | 结果 |
|---|---|
| `defineElement` 契约 | ✅ 印章 = 1 对象 + 1 render + 6 schema 字段，零继承 |
| 渲染可在 Node 跑 | ✅ 27 个单测全在 node 环境，无 DOM |
| 单位 | ✅ A4 297mm = 841.89pt，往返无误差 |
| 代码型属性 | ✅ `new Function` + 源码级缓存；错误定位到 `元素key.prop`，不静默 |
| 文本跨页 | ✅ 折行交给 measurer，切页为纯函数 `paginateLines` |
| 表格分页 | ✅ 两阶段（测量 → `distributeHeights`），表头按页重复，行不丢 |
| 自动高度补偿 | ✅ 静态元素累加「实际−声明」高度差；**不做重叠避让**（参照实现允许文字叠在图片/线条上） |
| 续页从页眉开始 | ✅ 跨页元素的续段从 `paperHeader` 起排，首页从声明 top 起排（参照实现实测 template1 表格第 2 页 top=49.5） |
| 元素分区 | ✅ `header`（页眉带）/`footer`（页脚带）/`fixed`/`each`（页码）/`body`（正文流），按几何与 `fixed` 判定 |
| 跨页元素之后的锚定 | ✅ 后续整块贴住它末页的下沿（template1 实测 +69.25 = 424.25 − 355） |
| 表格行高对齐 | ✅ 显式 `line-height` + 亚像素余量，实测「声明 722pt / 实际 721.99pt」，末行不再出血 |
| 自动序号列 | ✅ **仅第一列**且无 `field` 时填行号，跨页连续（template3 的「备注」列同样无 field，参照实现留空 —— 已按实测对齐） |
| 多行表头 | ✅ 二维 `columns` 渲染多行 `thead`，支持 colspan/rowspan，数据列取最后一行 |
| `renderFormatter` | ✅ 列级自定义 HTML，走 `ctx.compile`（预取阶段已编译），高度用 `DomHtmlMeasurer` 量 |
| `rowsColumnsMerge` | ✅ `(row, col, colIndex, rowIndex, tableData, printData) => [rowSpan, colSpan]`，0 = 被合并 |
| 合并块分页 | ✅ 块原子不拆页；块高于一页时降级按行切，并在页边界截断 rowspan + 补续接单元格 |
| 存量模板行高选项 | ✅ `tableBodyRowHeight` / `tableHeaderRowHeight` 作为最小行高生效 |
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
| 元素覆盖 | 13/13（`text` / `image` / `longText` / `html` / `table` / `seal` / `pageNumber` / `hline` / `vline` / `rect` / `oval` / `barcode` / `qrcode`） |

## 反推出的参照实现行为（已实测确认）

1. **`fixed: true` = 绝对定位**；否则元素参与纵向「自动高度补偿」：
   `y = 声明 top + Σ(前序自动高度元素的 实际-声明 高度差)`。
   template4 的偏差就是这个量（+342.75），all-elements 加 `fixed` 后一致率变 100%。
2. **表格列宽可能是 0 或缺失**（多行表头的合并列尤其常见），此时必须均分，
   否则按比例缩放会把所有文字挤成竖排 —— 这个 bug 直接把 300 行表格从 7 页顶到 28 页。
3. `PrintTemplate.getHtml()` 返回 **jQuery 对象**，取 `[0].outerHTML` 才是字符串。
4. **template5 的 4 个 formatter 直接操作 `document`**（动态加载 datamatrix/bwip-js），
   所以 `WorkerRunner` 不能做默认档，默认必须是 `InlineRunner`。据此 `WorkerRunner` 已确定不做（PLAN C2 已裁），
   `CodeRunner` 只保留 `InlineRunner` 一档实现。

## 属性面板：控件形态与参照实现对齐

参照实现的数值型属性几乎都是**固定档位下拉**（`<select>`），hp-next 引擎早期一律用自由
`number` 输入框，配置手感差异很大（最典型：字号参照版是 6pt/6.75pt/…/21.75pt 的下拉，
hp-next是一个可任意输入的框）。现已把这类属性统一改成与参照实现一致的下拉：

| 属性 | 控件 | 档位 |
| --- | --- | --- |
| `fontSize` / `tableHeaderFontSize` | select | 默认 + 6pt ~ 21.75pt（步长 0.75） |
| `lineHeight` / `tableBodyRowHeight` / `tableHeaderRowHeight` | select | 默认 + 6pt ~ 36pt（步长 0.75） |
| `letterSpacing` | select | 默认 + 0.75pt ~ 12pt |
| `borderWidth` | select | 默认 + 0.75pt ~ 6.75pt |
| `contentPadding*` | select | 默认 + 0.75pt ~ 21.75pt |
| `tableHeaderBorder` / `tableBodyRowBorder` / `tableFooterBorder` | select | 默认 + 8 档边框枚举 |
| `tableHeaderCellBorder` / `tableBodyCellBorder` / `tableFooterCellBorder` | select | 默认 + 有/无边框 |

档位集中定义在 `packages/elements/src/legacy-controls.ts`，逐字抄自参照实现各 optionItem
的 `createTarget`，是唯一的档位事实来源。涉及 text / longText / barcode / qrcode /
pageNumber / table 六种元素。

**选项内容对齐**（控件形态对齐后的第二轮）：不止控件类型，`select` 的**选项值/标签**
也逐项对齐参照实现。新增的共享档位：`fontWeight` / `tableHeaderFontWeight`（默认 / 更细 /
粗体 / 粗体+ / 100~900，共 13 档）、`textAlign`、`barWidth`、`barTextMode`、
`qrCodeLevel`、`fit`、`borderStyle`、`gridColumns`、`textBorder`；表格边框标签改为参照版
的「有边框 / 无边框 / 左边框 …」；`tableFooterRepeat` 补上参照版四态（默认/不显示/每页显示/
最后显示，`no` 档渲染本就支持，此前面板漏给）；`tableBorder` 删掉hp-next 引擎自造且渲染无效的
`hborder`，`no-border` 改回参照版值 `noBorder`。

**有意保留的选项差异**（不是遗漏，强行对齐会破坏hp-next）：`barcodeType` / `qrcodeType`
支持 DataMatrix、PDF417 等参照版没有的码制；`unShowInPage` 多奇偶页；`upperCase` 多 8 档
中文金额大写；`longTextIndent` 用「缩进两字符」语义；`rowOverflow` 是hp-next分页策略；
`lineHeight` 的 13.5pt 档标签hp-next写「13.5pt」（参照版写成「13pt」是笔误）。

逐项比对方式：解析两版 `select`/optionItem 的选项值集合做交叉校验。对齐前 34 项差异，
对齐后只剩上述 7 项有意差异。

配套改了 select 控件的两个边界行为（`packages/designer/src/property-panel.ts`）：

- 空值项（`value=""`）提交 `undefined`，让渲染回到元素默认值 —— 对齐参照实现 `getValue`。
- 当前值不在档位里（模板手写了 `fontSize=19` 这类非档位值）时，动态插入一个
  `N（自定义）` 选项保住原值，否则下拉会落回第一项、一改就丢 —— 对齐参照实现 `setValue` 的 prepend。

**有意保留的差异**（不是遗漏）：`color` 等用 color picker（比参照版 `input:text` 好用）、
`field` 用 field-picker、`columns` 用专门的列编辑器；布尔项继续用 checkbox（比二态下拉直观）；
`lHeight` / `borderRadius` 无固定档位仍用数字输入。

验证：浏览器里选中 text 元素后，hp-next「字号」下拉的选项与参照实现逐项一致（默认 + 6…21.75pt），
typecheck / 283 单测 / golden / 属性矩阵全部无回归。

## 图片元素：选文件 + 压缩 + 外部回填

图片元素的 `src` 属性现在是「地址输入框 + 选择图片…按钮」。点按钮弹系统文件框，
填什么地址由两条通道决定，写入都走 `SetOptionCommand`（可撤销）：

**默认（零配置）**：选中本地图片后在浏览器内用 canvas 等比压缩成 base64 dataURL
写回 `src`。默认最长边 1600px、JPEG 质量 0.82；PNG/WebP 输出 PNG 保留透明；
不放大、JPEG 铺白底。参数可在 `createDesigner({ imageCompressOptions })` 覆盖。
压缩工具是纯函数 + 浏览器函数分离：`fitImageSize` / `outputMimeOf` 可在 Node 单测，
`compressImageFile` 只在调用时碰 DOM。

**外部接管**（上传到对象存储 / 内网图床 / 自定义压缩时）：传 `onImageChoose`，
设计器只负责拿到 `File`，地址由外部回填。回调上下文 `ImagePickContext` 给出三条路：

```ts
createDesigner({
  container,
  onImageChoose: async (ctx) => {
    // ctx.file 用户选中的原始文件；ctx.element 当前图片元素；ctx.currentSrc 原地址
    // 方式 1（最常用）：return 地址，支持 Promise（异步上传）
    const url = await uploadToOss(ctx.file);
    return url;

    // 方式 2：异步多次回填，调用 ctx.setUrl(url)（如分片上传、回调式 API）
    // upload(ctx.file, (url) => ctx.setUrl(url)); return; // 不 return 即走这条

    // 方式 3：复用内置压缩（先用 base64 预览，再决定是否上传）
    // const base64 = await ctx.toDataUrl({ maxEdge: 1200, quality: 0.7 });
    // return base64;
  },
});
```

回填优先级：`return 非空字符串` > `ctx.setUrl(url)` > 都不给（视为取消，不改 src）。
`ctx.toDataUrl(options)` 把内置压缩暴露给外部，不必重复实现 canvas。异步回填期间若用户
已切换选中元素，过期结果不会写回。压缩/上传失败走 `designer.onError`。

对比参照实现：参照版 `onImageChooseClick` 把控件实例交给外部、外部自己 `setValue` 回填，
签名原始且无类型；hp-next把选文件留在设计器内，只把「File -> URL」这一段交给外部，
两条回填通道都类型明确、可撤销。

## 设计态画布：绑定字段 / testdata 取值对齐参照实现

参照实现 `PrintTemplate.design()` **不接收打印数据**：画布上每个元素各自 `getData()`，
走无参分支 `options.testData || printElementType.getData() || ''`，从不读真实 printData；
表格单独走 `TablePrintElement.getData()`，把 `options.testData`（JSON 字符串）解析成行数组，
缺省 `[{}]`。所以设计态看到的是「测试数据占位」，真实数据只在打印/预览时填入。

hp-next 引擎入口此前把真实 `printData` 传进画布，画布上绑定字段的元素显示真实值
（template1「姓名：黄磊」），而参照版显示「姓名：古力娜扎」，肉眼对比不一致。

改动只在设计态渲染（`packages/designer/src/render.ts` 的 `designDataOf`）：
- 绑定 field 的元素，用**自身 testData** 覆盖该 field 的值；无 testData 写空串（同样不读真实数据）。
- 表格的 testData 按 JSON 解析成行数组（`[{}]` 兜底）。
- field 支持 `a.b` 点路径（与 `getField` 读取对称的 `setField` 写入）。
- formatter / styler 的 data 参数也改用这份设计态数据。
- **打印渲染路径（`renderTemplate` / `layout`）完全不动**，仍用真实 printData。

改 testData 属性走正常写回链路（SetOptionCommand → doc.onChange → canvas.render）后画布即时反映新值，
无需额外逻辑。真实浏览器对比 + 单测（新增 7 项）均验证：文本/表格/嵌套字段/即时更新与参照实现一致，
真实值不再出现在设计画布。

## 设计器：表格列增删（右键菜单）

入口与参照实现一致：**画布上右键表格单元格 → 「向左方插入列 / 向右方插入列 / 删除列」**
（`hiprint.legacy.js` 的 `initContext` / `insertColumn` / `deleteColums`）。早期版本曾以"不做右键菜单"
为由把入口放在属性面板「列」Tab 的「+ 添加列」按钮，现已推翻——右键菜单是主入口，属性面板按钮
保留为补充入口，两者共用同一套逻辑。

右键命中（`designer/src/canvas.ts` 的 `columnIndexAt`）：优先取 `th[data-col]`（叶子表头行才有该
属性）；右键落在数据格 `td` 上时，用鼠标 X 落在同表叶子行各 `th` 的水平范围反推列；都未命中
（合并表头/空白）则禁用菜单项。菜单 DOM 挂 `body` 避免被画布 overflow 裁剪，点击外部或 Esc 关闭。

对齐参照实现的语义（纯函数 `insertTableColumn` / `deleteTableColumn`，`property-panel.ts` 导出）：

- **插入位置**：`side='right'` 插到第 N 列右侧（默认）、`side='left'` 插到左侧；无选中追加末尾；
- **新列结构**：`title` / `field` 留空、`checked: true`、`width` 继承参考列（都没有则参照实现默认 100）；
- **删除列**：删指定叶子列，选中退到相邻列；只剩一列时拒绝（对齐参照实现菜单禁用条件）；
- **嵌套表头**：增删只作用于叶子行，外层表头（colspan/rowspan）形状不变；
- **可撤销**：走 `SetColumnsCommand` 整体替换 `options.columns`，加完自动选中新列接着编辑。

验证：designer 单测覆盖左/右插入、删除、宽度继承、边界（单列拒绝/越界）、嵌套表头、撤销；
另有真实浏览器脚本在表头 `th` 和数据格 `td` 上右键，断言菜单弹出、向左/向右插入使叶子列 4→5、
删除回 4、撤销回 5（验完即删的一次性脚本，不作为长期测试保留）。

## 表格的默认字号与内边距（别自己编，也别忘了媒体）

存量模板里**普遍不写** `fontSize` / `cellPadding`（8 个官方模板一个都没设），参照实现靠 CSS 生效。
但这些 CSS 挂在 `<link media="print">` 上，所以**两套值**：

```css
/* screen（草稿，什么样式都没套上） */
body { font-size: 16px }                       /* = 12pt，表格继承 */
td   { padding: 1px }

/* print（纸面，print-lock.css 生效） */
.hiprint-printElement-table          { font-size: 9pt; line-height: 9.75pt }
...-tableTarget, tr, td              { padding: 0 4pt }
...-tableTarget td                   { height: 18pt }
```

默认值取**纸面**那一套：`fontSize: 9` / `cellPadding`（未声明时上下 0、左右 4pt）/
行高 `9 × 9.75/9 = 9.75pt` / 每行最小高 18pt。行高算出来是 `max(18, 行数 × 9.75)`，
与参照实现实测逐行一致（template2：参照 53.31px / 本工程 53.33px）。

> 教训一：我最初凭手感写了 `fontSize: 8` / `cellPadding: 2`，字小了 33%、行高只有 15.6pt，
> 所有存量模板的表格都比原来更密。**默认值必须从参照实现的 CSS/实测反推，不能凭手感。**
>
> 教训二（更贵）：后来按 screen 的 12pt 反推，屏幕对上了、**纸面每页少一行**。
> 判据必须和「用户真正拿到的输出」同一个媒体，否则对齐的是一个用户看不到的状态。
>
> 教训三：我当时把 snapshot 里的 `papers` 字段当成了页数，误记成「参照实现 16 页 / 37pt 行高」，
> 实际是 8 页 / 18pt —— 错误的结论一旦写进文档，会持续误导后续判断。

## 已知差距（都是代码型属性的锅，全部在 M4）

| 差距 | 证据 | 归属 |
|---|---|---|
| `renderFormatter` 的量测 | 主判据 `--live` 已在浏览器侧用真实 DOM 量高；`--from-snapshot` 离线模式降级为估算。template4 仍有 1.59pt 阻塞偏差，属于量测口径收敛问题，不是工具运行位置问题 | 量测口径收敛 |
| ~~JSON 格式转换~~ | **不需要**：存量模板 JSON 直接作为文档模型（`LegacyTemplate`），输入输出同一份格式，没有 `toLegacy`。只有设计器改用别的模型时才需要 | 已裁掉 |
| ~~行高模型不同~~ | **已对齐（按纸面）**：参照实现的默认值来自 `print-lock.css` 在 **print 媒体**下的四条声明（9pt 字号、9.75pt 行高、`padding: 0 4pt`、`td { height: 18pt }`），模板里普遍不写 `fontSize` / `cellPadding`。我们先后错过两次：默认 8pt / 2pt 是**自己编的**、默认 12pt / 0.75pt 是**照 screen 草稿反推的**。现在按纸面取 9pt，行高 `max(18, 行数 × 9.75)`，实测逐行吻合：template2 参照 53.31px / 本工程 53.33px、template1 参照 3 页 / 本工程 3 页、template7 参照 8 页 / 本工程 8 页且文字差异 0 页 | ✅ 已完成 |
| ~~template2 参照实现丢行~~ | **已不成立**：40 行数据、参照实现 40 个 `<tr>`、页数 1/1、文字 0 页差异。早期在 screen 判据下曾看到「参照 20 行 / 本工程 40 行」，切到 print 并把行高按纸面重定后再也复现不出来 —— 当时是我们的行高口径不对，不是参照实现丢行。真正会丢行的是 `tall-row`（单行高于一页，参照实现整行丢掉） | 撤销 |
| ~~barcode / qrcode~~ | 已实现（矢量 SVG）；`Code128/39/93/EAN13/EAN8/UPCA/ITF14/DataMatrix/PDF417/QR/MicroQR` | ✅ 已完成 |
| ~~未做像素 diff~~ | **已做**：逐页截图 + 逐页文本字符集合（`tools/golden/visual-diff.mjs`），上限逐样本登记在 `visual-known.mjs`，每条必须写 `why` | ✅ 已完成 |
| 文字在框内的纵向基线 | 元素外框几何误差为 0，但同一条文字行的落点比参照实现低 2~8pt（诊断项 `moved`，不计入判定）：参照实现靠 `line-height` 撑行盒、我们靠 flex 居中，字号越大差得越多 | M3 视觉打磨 |
| 条码明文的 DOM 形态 | 参照实现的 bwip-js 把明文画成**路径**（DOM 里没有文字节点），我们用 `<text>`：观感一致，但文字比对会多出一份码值（biz-waybill / codes-demo / template2 的差异都含这一项） | 有意保留（可选中、可检索） |
| PDF 矢量输出 | ✅ `renderVectorPdf` / `downloadVectorPdf`：文字可选中/搜索、静默下载、默认内嵌字形子集；不重写排版，靠 DOM 抄录 | 已完成 |

## 模拟样本挖出的真 bug（7 个 bug + 2 个默认值错误）

17 份官方样本抓不到、6 份模拟样本一上来就抓到的东西。全部是**输出差异**，不是性能或代码风格：

| # | 现象 | 根因 | 证据 |
|---|---|---|---|
| 1 | `rowspan:2` 的列整列消失，挂在它上面的 `tableSummary` 一起失效 | `slots` 只取**最后一行**表头当数据列；参照实现是「colspan 拆副本 → rowspan 往下一层原位插入 → field 自上而下继承」三步 | biz-delivery-note 表体少 3 格、整表矮 18.74pt，后面所有元素跟着差 18.74pt |
| 2 | `rowStyler` 在存量模板里不生效、在我们这边乱生效 | 参照实现签名是 `rowStyler(rowData, options)`，我们传了「行下标」；`o.xxx ? {...} : {}` 这类写法两边结果完全不同 | biz-inspection 整页背景差 19% 像素 |
| 3 | 每张表比参照实现矮一截 | tfoot 的 `<td>` 没写 `height`：参照实现靠 `print-lock.css` 的 `td { height: 18pt }` 兜底，我们漏了这条；同时汇总行预留高度用了 `lineHeight+cellExtra`（9.75pt）而不是 18pt | 每表差 10pt，两页累计后文字整体上移 |
| 4 | 0 行表格不出「补空行」 | 空表分支提前 return 了只有表头的一版，`autoCompletion` / 汇总 / tfoot 全跳过 | biz-edge-dirty Δy=60.73pt |
| 5 | 并排元素（左客户信息 / 右单号日期）把高度差串到隔壁 | 高度补偿用了一个全局 `delta`；参照实现按「每个元素自己的声明框」算，并排时不累加 | biz-delivery-note 每次 6.75→18.74→8.19→0.74 才算干净 |
| 6 | 纸面上丢了「长文本：」「自定义文本：」前缀 | 标题取值只读 `options.title`，参照实现是 `options.title \|\| printElementType.title`；模板里往往只有后者 | 6 份模拟样本全部命中；官方样本只有 template1（`长文：浙江在线…`） |
| 7 | 声明了 `tableBodyRowHeight` 的表格一页少放一行 | 参照实现填完单元格后**强写** `td { height: Npt }`，内容再高也不撑开；我们取 `max(声明值, 内容高)`，44pt 被条码列的 50pt 顶掉 | biz-waybill：参照 5 行 / 本工程 4 行，页数都是 4，只有「第几行落在哪页」错 |
| 8 | 表头底色比参照实现浅 | 默认值 `#f5f5f5` 是猜的；`print-lock.css` 里 `thead { background: #e8e8e8 }` | biz-inspection 表头整块色差 |
| 9 | 表格外框缺失 | 参照实现的 `<table>` 带 `border: 1px solid`（`-border-all` 类），我们只画了单元格线 | 每表 0.75pt，多表页面累积成可见位移 |

教训有两条，都跟「凭印象定默认值」有关：

- **默认值只能从参照实现自己的样式表里读**（第 8、9 条）：`#f5f5f5`、`0.75pt` 这类数字看着合理，
  但只要不是从 `print-lock.css` 抄来的，就一定有一批样本对不上。
- **「看得见的结构」未必在最后一层**（第 1 条）：只看最后一行表头，正好把真实单据里最常见的
  `rowspan` 布局排除在外；17 份官方样本里 `colspan/rowspan` 出现 0 次，所以这个洞一直没被 golden 抓到。

## 属性矩阵：逐个属性验证「面板能改 = 渲染认」

设计器面板由 schema 驱动：schema 声明了控件，用户就能改。但**「能改」不等于「改完渲染认」**——
属性声明了、渲染端没读，面板照样给控件，用户点完毫无反应，而且单元测试也测不出来
（单测只覆盖写过的路径，没写过的路径天然绿）。这一节要解决的正是「随手编辑几个属性没生效」。

### 判据：三层，从弱到强

对每个「元素 × 属性」，把默认值换成一个合法扰动值，用 **同一份模板跑两遍真实渲染**，
再比三样东西（任一变化即判该属性「生效」）：

| 层 | 看什么 | 能抓到什么 |
|---|---|---|
| `dom` | 元素子树、`data-*`、HTML 长度、内联样式 | 结构 / 内联样式变化 |
| `style` | 浏览器 `getComputedStyle`（30+ 属性） | 写进 HTML 但被 CSS 覆盖的情况 |
| `visual` | 逐页整页 PNG 的 SHA1 | 指纹没动、但绘制层确实变了的情况 |

再加一维**分页证据**：被测元素落在第几页（`data-page`）、渲染成几段。这是 `fixed` /
`pageBreak` / `showInPage` 这类属性的唯一可见证据——它们在单页上无论取什么值都一模一样。

三层 + 分页全不动 = 该属性对这个元素**完全无效**，这是唯一的 FAIL 判据。
每个属性只做「改一个值」的 A/B，基线是同元素默认值，所以失败项的含义很明确：
「把默认值改成一个合法值，输出一点没动」。截图左=默认值、右=改动后，直接进 HTML 报告。

### 怎么让每个属性都有东西可作用

属性的可观测量取决于场景：「字号 9→24」在空文本上看不出来，所以每个元素都带真实内容进场
（长文本真的带四个前导空格，否则 `leftSpaceRemoved` 无从体现）；码类先切到条码/二维码模式再测条宽；
表格带 8 行 3 列 + 汇总列；分组 / 跨页 / 合并各有 `byKey` 专用场景。

分页类属性用**双元素模板**：占位元素（很长的长文本）在前撑出多页，被测元素在后用
`data-hp-i` 精确定位——否则多页模板里同类元素混在一起，两组指纹永远比不出差异。
`paperFooter` 压小到 300，因为分页容量由页脚决定，跟元素 `height` 无关。

### 重跑

```bash
npm run props:catalog                          # schema 变了才需要：重建属性清单
npm run props:matrix                           # 全量，写 .tmp/props/report.{json,html}
npm run props:check                            # 同上，但有 FAIL 就退出码 1（verify 用这条）
npm run props:matrix -- --only=table           # 只看某类元素
npm run props:matrix -- --key=fontSize         # 只看某个属性
```

schema 属性之外还有一组**外框几何专项**：`left/top/width/height/transform` 不在任何元素的
schema 里（它们是模板层的元素定位，由 `layoutTemplate` 统一写进 `PlacedElement`），所以
schema 循环扫不到。矩阵对每类元素单独构造模板逐项改这 5 个值，用 `bbox`（geometry 层）和
`computedStyle.transform`（style 层）判定——这就是"布局类"真正被验证的地方。截图裁剪会跟着
元素漂移，但判据根本不看截图内容，所以不受影响。

`height` 有两项按设计跳过：`longText`/`table` 是 breakable 元素，高度由内容决定
（渲染返回 `res.height`），声明的 `height` 只是分页容量上限，改它不会改变最终盒高——
与参照实现一致，不是 bug。页码元素（repeat='each'）曾因 layout 没给分支写 `data-hp-i` 而
定位不到、5 项全被误判"无效"；现已补齐，与正文流元素一致。

`columns` 是复合控件（`columns-editor`），值是二维表头 `ColDef[][]`。它曾被自动跳过：
`variantsFor` 没有该控件类型的 case，且外层去重用 `String()` 比较——`String([{...}])` 恒为
`"[object Object]"`，任何列数组都会判成同一个值。现已补上专用分支（JSON 深比较去重），
对基线 3 列做 4 种合法扰动：改首列标题、删列、加序号列（`tableTextType=sequence`，不依赖数据
字段）、末列改绑字段，四种都在 text/inner/dom 层留下证据并判生效。

当前基线：**260 项生效、0 项无效、17 项跳过、0 出错**（其中外框几何专项 63 项生效，
2 项 breakable height 按设计跳过）。

**跳过的 17 项**（都有逐条理由写进报告，且都不是渲染 bug）：`testData`×5（只在无打印数据时
兜底，渲染期永远有 printData，与参照实现一致）、`axis`×9（设计器拖拽方向约束，不进渲染）、
外框几何的 `longText.height`/`table.height`×2（见上）、
`__columnProps`（列编辑器内部哨兵，不是真实模板字段）。
注意：外框几何早期在 SKIP 里挂过 `left/top/...` 几条，但那些是**死配置**（key 不在 schema，
永远命不中）；现在由几何专项真正覆盖，SKIP 里已删除。`columns` 原先也因控件类型未覆盖被跳过，
现已按上段补测。

报告在 `.tmp/props/report.html`（含前后截图对比，外框几何项标注在「外框几何」tab），
机器可读结果在 `report.json`。审计「面板能改、渲染源码从不读」的死属性用
`vite-node tools/props/audit.mts`。

### 本轮矩阵挖出的真 bug

这些全是**面板给了控件、改了没反应**的属性，单元测试和 golden 样本都漏掉了：

| # | 属性 | 现象 | 根因 |
|---|---|---|---|
| 1 | 各元素 `fixed` | 勾了「位置固定」纸面毫无变化 | 属性完全没实现；补上后还要兼容设计器存的 `String(fixed)==='true'` |
| 2 | `pageBreak` | 「强制分页」是摆设 | 同上，分页算法里缺这一支 |
| 3 | `showInPage`/`unShowInPage` | 显示/隐藏规则无效 | 同上，未移植参照实现 `showInPage` 的逐页判定 |
| 4 | 图片 `field`/`formatter` | 只能手填 URL，绑字段/格式化都不动 | 只读 `options.src`，没走参照实现「绑字段取字段值、否则取 src、formatter 最后一道」的取值顺序 |
| 5 | 码类 `title`/明文字体 | 改标题/字重/字间距/颜色无反应 | 取值用 `??` 而非 `||`（空串穿不过去）；明文样式没传给 bwip 之外的 `<text>` |
| 6 | 表格分组函数 | 面板设了 group 函数，表格毫无反应 | 分组配置写在 `printElementType` 上，渲染只读 `options`；且 `printElementType` 上的函数源码没进编译表 |
| 7 | 表格 `styler`/`rowsColumnsMerge`/`rowOverflow` | 样式函数、合并、溢出开关无效 | styler 没落到表格根节点；合并与溢出的场景/签名不对 |
| 8 | 码类 `textContentVerticalAlign` | 控件存在但永远无效 | 参照实现交给 bwip 自己决定明文位置，本就不生效——直接删掉这个误导控件 |

教训：**schema 里声明一个属性只需一行，让它真正生效却要在取值、编译、布局、渲染四处都接上**。
任何一处漏接，用户看到的都是「改了没反应」。属性矩阵把这件事变成可重跑的硬闸门。

## 分页与落页模型（`layout.ts`）

参照实现这套规则没有文档，全部是从它自己的 3 页输出里逐元素反推出来的（template1）：

| 分区 | 判定 | 行为 |
|---|---|---|
| `header` 页眉带 | `top + height ≤ paperHeader` | 每页在声明位置重复 |
| `footer` 页脚带 | `top ≥ paperFooter` | 每页在声明位置重复 |
| `fixed` | `options.fixed === true` | 每页在声明位置重复 |
| `each` | `repeat: 'each'` | 每页单独渲染（页码） |
| `body` 正文流 | 其余 | 串成一条纵向流，跨页元素占多页 |

正文流的两个平移来源（共用 `delta`）：

- **静态元素**：`delta += 实际高度 − 声明高度`。template4 的表格声明 126pt、实际 468.75pt，
  后续元素整体 +342.75 就是这么来的。**刻意不做重叠避让** —— 参照实现允许作者把文字叠在
  图片或线条上（template1 里 hline 压 text 4pt、vline 压 text 62pt 都是设计意图），
  强行避让会把它们推开 45~69pt，反而错（踩过）。
- **跨页元素**：它的高度由分页结果决定，声明值没有意义，所以把后续整块锚定到它**末页的下沿**。
  template1 实测 +69.25 = 表格末页下沿 424.25 − 后续块最小 top 355。

掉落与告警：元素装不进当前页时整块掉到下一页；装不进任何一页时明确告警，不静默溢出。

验证：`npx vite-node tools/overlap-check.mts` 输出每个样本的页数、重叠数、**越界数**。
当前 22 个样本**越界全为 0**；重叠只剩「设计上就该压着」的那几处：template1 的 4 处线压文字、
template4 的 2 处、two-tables 的 1 处、biz-work-order 的 rect 边框压文字/长文本 2 处、
biz-delivery-note 的 hline 压长文本/文本 2 处（都是 2pt 的分隔线擦边）。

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

这三样在参照实现里都不是「元素」，而是纸张（panel）的属性，所以放在 layout 的收尾阶段处理。

### 自动页码

```ts
panel: {
  paperNumberLeft: 40, paperNumberTop: 800,          // 默认 (width-30, height-22)
  paperNumberFormat: '第 ${paperNo} 页 / 共 ${paperCount} 页',  // 默认 ${paperNo}-${paperCount}
  paperNumberContinue: false,                        // 默认 true：多面板跨面板续编
  paperNumberDisabled: false,
}
```

参照实现用 `eval("`" + fmt + "`")` 求值；我们改成**纯字符串替换**（`${paperNo}` / `${paperCount}`，也兼容裸写），
正常模板结果完全一致，但不再执行任何代码。

> 注意：这不是模板元素。模板里显式放的 `pageNumber` 元素仍然独立存在，两者可以同时用。

### 水印

```ts
panel.watermarkOptions = {
  content: '内部资料 请勿外传',
  fillStyle: 'rgba(200, 60, 60, 0.25)',
  fontSize: '16px', rotate: 30,
  width: 220, height: 160,      // 平铺单元（px，与参照实现 canvas 一致）
  timestamp: true, format: 'YYYY-MM-DD HH:mm',
}
```

参照实现用 canvas 画一张图再 `background-repeat`；我们用**等价的 SVG data URI**：

- 矢量：光栅 PDF 与放大打印都不虚；
- 无 DOM 依赖：Node 里就能生成，可单测；
- `rgba()` 拆成 `fill` + `fill-opacity`（SVG 里更稳）；
- 旋转角度取反（与 canvas 的 `ctx.rotate(-R)` 一致）。

### 元素旋转

`options.transform`（度）→ 元素容器上的 `transform: rotate(Ndeg)`。**只影响绘制**，
不改变布局盒、不影响分页与坐标（与参照实现一致）。

### 顺带修掉的一个显示缺陷

`hideTitle` 之前被我们当成「无条件隐藏标题」，结果**纯标题元素整块变空白**。
实测参照实现的规则是：

| 情形 | 标题的角色 | `hideTitle` |
|---|---|---|
| 有值（字段有内容） | 前缀「标题：」 | 可关掉 |
| 无值 | **就是内容本身** | **不生效** |

证据：template4「企业名称」`hideTitle=true` → 只输出「XXXX有限公司」；
「订单备注」`hideTitle=true` 且无字段 → 仍输出「订单备注」。

## 表格分组

```ts
// 参照实现要求 groupFields 挂在 printElementType 上（见下方「坑」）
printElementType: { type: 'table', groupFields: ['dept'] },
options: {
  groupFormatter:       'function(colTotal, tableData, printData, groupData){ return groupData.dept }',
  groupFooterFormatter: 'function(colTotal, tableData, printData, groupData){ /* 小计 */ }',
  groupSequenceContinue: true,   // 序号跨组连续；默认每组从 1 重新开始
}
```

- `groupData = { ...分组字段值, rows: 组内行 }`，与参照实现一致。
- 分组后 **`rowsColumnsMerge` 的 `tableData` 是组内行、`rowIndex` 是组内下标**（`groupSequenceContinue` 时才是全局下标）。
- 返回 `<tr>…</tr>` 时按整行原样输出，否则包一层 `colspan=总列数` 的 `td`。
- 分组头与下一行绑定（`keepWithNext`），不会孤零零留在页底。
- **与参照实现的差异（有意）**：参照实现的组头/组尾 `td` **没有 colspan**，文字会被挤进第一列的宽度里；
  我们按 `colspan=总列数` 输出。这是参照实现的缺陷，不做兼容。

### 一个真实的坑：分组配置分两处

实测参照实现（`createTableRow` / `getGroupFieldsFormatter`）：

| 配置 | 必须放在 | 放错位置的后果 |
|---|---|---|
| `groupFields` | **`printElementType`** | 只放 `options` → 完全不分组，静默按普通表格输出 |
| `groupFormatter` / `groupFooterFormatter` | **`options`** | 只放 `printElementType` → 字符串没被编译，直接 `TypeError: xxx is not a function` |

我们的实现两处都读（`typeOptions` 与 `options` 合并，`options` 优先），所以怎么写都能工作。

## 表格汇总行（tfoot）

默认 `tableSummaryScope: 'page'` —— **按页小计**，与参照实现一致。依据：template1 参照输出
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
- 验证：`node tools/pdf-check.mjs`（拦截下载，校验 `%PDF` 文件头与页数）。

### 矢量 PDF（`renderVectorPdf` / `downloadVectorPdf`，静默下载）

不经过系统打印对话框，直接生成**文字可选中/可搜索**的矢量 PDF，无需服务端：

```ts
import { renderVectorPdf, downloadVectorPdf } from '@hp/render-html';

await downloadVectorPdf(html, { widthPt: 595.28, heightPt: 841.89 }, {
  filename: 'a-vector.pdf', css: lastCss,
});
```

实现要点（详见 `packages/render-html/src/pdf-vector.ts`）：

- **不重写排版**：把 `renderTemplate` 的 HTML 挂到离屏 DOM，用 `Range.getClientRects()`
  抄录文字精确坐标、元素的边框/背景、SVG 条码/二维码 path、图片，再拼成 PDF 内容流。
  排版精度与 golden 的判据同源（同一块浏览器、同一套字体）。
- **自己拼 PDF 对象**：jsPDF 的 `addFont()` 会把 TTF 写进 `/FontFile2`（内嵌字形），
  无法干净关掉；这里只用到 PDF 基础操作符（BT/Tj、re、m/l），可控且稳定。
- **默认内嵌轻量子集字形**：早期版本默认不嵌字形（只写 `/BaseFont` + `/ToUnicode`），
  实测**画面上中文整片消失**——Identity-H 下按出现顺序分配的 CID 无法映射到系统字形。
  文本提取看着正常，所以只验 `getTextContent()` 的测试完全发现不了。现在默认会自动
  加载构建期生成的 `font-subset.generated.ts`（思源黑体 SIL OFL，现约 926 字 / 495KB，
  base64 约 660KB），PDF 约 1MB/3 页，任何机器显示一致。新增模板字库之外的新字时跑
  `npm run font:subset -- --text "额外字符"` 重新生成并提交。
- **CID 必须等于真实 GID**：`CIDFontType2` + `/CIDToGIDMap /Identity` 下，CID 直接当作
  TTF 的 glyph id 查表。子集化会重排 GID（实测「姓」=10、「名」=9），所以子集生成时
  用 fontkit 导出 `FONT_SUBSET_GLYPHS`，`allocateCids()` 按它分配 CID。漏掉这一步的
  版本画面是**随机 ASCII 符号**（同样文本提取正常）。`tests/vector-pdf.test.ts`
  直接断言映射表与字体 cmap 一致，防止回归。
- `embedGlyphs: false` 保留为显式选项，但除非你有自己的 BaseFont/CMap 方案，否则
  中文不会显示；不传 `fontSubset` 时默认自动带上内置子集。自定义子集必须同时传
  `glyphMap`，否则直接抛错（避免静默产出乱的 PDF）。
- **如何验证「视觉正确」而不只是「文本可提取」**：`getTextContent()` 只验证 ToUnicode，
  必须把 PDF 真正渲染成图片。回归时用 `pdfjs-dist` + `@napi-rs/canvas` 逐页渲染，
  对照同名 HTML 截图；PDF 全页只有表格线、文字消失，或文字变成随机符号，都属于失败。
- **条码 / 二维码 / 图片都支持**：
  - 条码、二维码是矢量 SVG（`<path>`/`<rect>`/`stroke-width`），抄录成 PDF 矢量路径，
    放大不糊、颜色（如红/蓝条码）保留。`codes-demo` 实测 3 条码 + 2 二维码 +
    表格内嵌码全部正常。曾因 `Y = ... (vb.height || sr.height - y)` 的 `||` 优先级
    bug 把所有 SVG 点压成同一 y（条码只剩横杠、二维码消失），已修。
  - 图片统一经 canvas 转 JPEG 再以 `DCTDecode` 嵌入。`data:image/svg+xml` / PNG / WebP
    不能原样塞进 JPEG 流（pdfjs 报 `SOI not found`、图片整块丢失），已修。`all-elements`
    实测 SVG base64 图片正常显示。
- **可重跑视觉检查**：`npm run pdf:visual`（需 5188 服务在跑）会自动生成默认 PDF、
  用 pdfjs 逐页渲染到 `.tmp/pdf-visual/<模板>/page-*.png`，并断言：①每页非空白
  ②字形解析无错 ③**文字 y 坐标与离屏 DOM 一致**（锚点误差 >15pt 失败）
  ④**SVG 路径未被压平**（单个路径的垂直跨度数量）⑤**图片流是合法 JPEG**（首字节 ffd8）
  ⑥跨行单元格横线被裁剪（`clipHorizontalLines` 单测）。
  第③④⑤项专门防「文本/锚点/墨迹都正常但画面错」的图形类 bug。
  指定模板：`PDF_FIXTURE=biz-delivery-note npm run pdf:visual`。
  实测 template1（3 页）、biz-delivery-note（2 页）、codes-demo、all-elements 都通过。
- Playground 与设计器预览都有「PDF（矢量·可选中）」按钮可直接对比。

## 怎么验证渲染没出血

`node tools/final-check.mjs` 会量三件事：页数、末行底边与纸张底边的间距、跨页序号是否连续。
当前 template7 的结果：7 页、末行底边 779.75pt / 纸高 841.89pt（留白 62.13pt）、第 2 页序号从 46 开始。

`node tools/rowdiag.mjs` 逐单元格检查「行数 / 宽度 / 是否被裁剪」，用于排查文字被挤成竖排一类的问题。

