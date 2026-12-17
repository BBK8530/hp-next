# hp-next

基于 TypeScript 的打印模板设计引擎与可视化设计器，适用于业务单据、标签、票据等打印场景：用统一的模板 JSON 描述纸张、元素与数据绑定，在浏览器内完成模板设计、实时预览、分页渲染、浏览器打印，以及 PDF（光栅 / 文字可选中矢量）导出。

- **纯前端**：排版、分页、条码生成与 PDF 导出均在浏览器或 Node 内完成，不依赖服务端排版服务。
- **模板即数据**：直接读写 `panels → printElements → options / printElementType` 结构的 JSON，方便与存量模板互通。
- **schema 驱动**：元素通过 `defineElement({ ... })` 注册，一份 schema 同时描述属性面板控件与渲染行为，新增元素无需改动设计器。
- **可验证**：内置单元测试、版面一致性检查、属性扰动矩阵与设计器端到端脚本。

## 项目状态

本项目仍处于开发阶段，尚未在生产环境实测。当前验证主要基于单元测试、示例模板（取自官方 demo 与自造边界样本）以及自动化对照；真实业务模板、实际打印设备和批量 PDF 导出等场景还需在接入后验证，接口、属性与内部实现后续也可能调整。

## 来源与参考

本工程是一套独立实现的打印模板引擎与设计器（非 fork），目标是延续既有打印模板生态的使用习惯，同时满足可扩展、可测试的工程需求。实现过程中参考了 `CcSimple/vue-plugin-hiprint` 0.0.62（其内核为 hiprint 2.5.4）的公开实现与文档：

- **模板契约与属性语义**：沿用 `panels → printElements → options / printElementType` 的 JSON 结构和 element option 命名，使存量模板可直接导入，也兼容按该 JSON 工作的 `electron-hiprint` 等客户端；属性清单与默认值对照 `hiprint.config.js`、`apiDoc.md` 及 `hiprint.bundle.js` 中的实际调用点逐项核对，核对结果见 `docs/COMPAT.md`。
- **界面与交互习惯**：设计器的工具栏、页面设置项和交互方式参考了官方 demo（`src/demo/design/index.vue`）与打印样式（`print-lock.css`），示例模板取自官方 demo；参照实现源码不随仓库分发，本地调试时克隆到仓库同级的 `../hiprint-src`。
- **行为对照基准**：`compare/` 内置一份离线参照设计器，直接使用 `vue-plugin-hiprint` 等第三方构建产物，未作修改，按各自原始许可使用；`tools/golden/` 会把同一份模板和数据分别交给参照设计器与本工程渲染，逐页比较元素位置、页数、文字和截图（命令行里的 `golden` 即此脚本目录名）。已经接受的差异和容差见 `docs/PLAN.md` 和 `tools/golden/visual-known.mjs`。
- **第三方库**：条码 / 二维码编码使用 `bwip-js`，PDF 解析与视觉校验使用 `pdfjs-dist`、`@napi-rs/canvas`，构建、测试与浏览器驱动使用 Vite、Vitest、puppeteer-core，均遵循各自的开源许可。

### 为什么选择重写

原有方案已在大量业务场景中验证，模板格式和分页行为也积累了很多细节，这一点在重写时被尽量保留。选择另起一套实现，主要出于下面几个具体原因，而不是否定原有方案：

1. **扩展方式受限**：原实现的元素类型、渲染逻辑和属性面板控件分别固化在内部类与手写控件里，新增一类元素或一个属性往往要改库内部代码，或者退而用“通用元素 + formatter 拼 HTML”加自定义控件来模拟；分页、量测和设计态渲染也没有公开的介入点。本工程用 `defineElement({ ... })` 把元素 schema、属性面板控件和渲染函数收在一个对象里，新增元素或属性不改设计器与内核即可生效，分页和输出链路也全部走同一套契约。
2. **部分已知问题长期未修复**：参照项目社区反馈中的一些分页、表格跨页、样式和导出问题存在时间较长，上游的版本更新与修复节奏也偏慢，业务侧遇到阻塞时较难在可控时间内解决。独立实现后，问题的排查、修复和回归都在本仓库内闭环，不受上游排期影响。
3. **类型化与工程化**：全部使用 TypeScript 与 ESM，按 `core / elements / designer / render-html` 分包；布局与分页是不依赖 DOM 的纯计算，可以在浏览器和 Node 中复用，便于写单测、做属性扰动矩阵和自动化检查。
4. **隔离函数执行**：模板中的 formatter / styler 等函数字符串改由受控编译器执行并给出错误定位，避免直接 `eval`，也让设计器与渲染器解耦。
5. **保持模板兼容**：不改变模板 JSON 契约，降低存量模板迁移和打印客户端适配的成本，并用新旧版本自动比对与属性矩阵，把兼容性变成每次改动都能复跑的检查，而不是一次性的人工比对。

## 主要能力

### 排版与渲染内核

- **内置元素**（13 类）：文本、长文本、图片、HTML、表格、印章、页码、横线、竖线、矩形、椭圆、条形码、二维码。
- **布局与分页**：页眉带 / 页脚带 / 固定元素 / 每页元素 / 正文流分区；跨页长文本与表格；自动高度补偿；支持纸张旋转与尺寸预设。
- **表格**：多行表头（`colspan` / `rowspan`）、表头跨页重复、列级条码 / 二维码 / 图片 / 序号、汇总行（`tfoot`）、分组、行合并、超高行拆分策略；表尾三态。
- **数据绑定**：`field` 支持 `a.b` 点路径；字段字典支持中文名与 key 映射；`testData` 作为设计态占位数据，不与真实打印数据混淆。
- **格式化函数**：单元格格式化 / 渲染 / 样式函数、表头样式、行样式、分组与汇总函数，编译缓存并定位错误。
- **面板级装饰**：自动页码格式与续编、SVG 矢量平铺水印、元素旋转。

### 设计器

- **画布交互**：组件库拖入、单选 / 多选 / 框选、拖动吸附、方向约束、缩放手柄、旋转、键盘微调。
- **编辑效率**：撤销 / 重做（命令栈）、对齐 / 分散 / 等距、网格与标尺、允许越界开关、缩放。
- **属性面板**：按元素 schema 自动生成基础 / 样式 / 边框 / 高级 Tab；支持多行文本、下拉、数字、颜色、开关、字段选择、列编辑器、图片选择、代码编辑等控件。
- **表格专项**：选中表头单元格编辑列属性、合并表头双击原地编辑、表头右键插入 / 删除行列与对齐、列宽拖拽、列列表显隐与排序。
- **页面与模板**：多页缩略图管理、按页配置纸张 / 页码 / 水印、复制页配置、查看模板 JSON（可折叠）、导入 / 保存 JSON。
- **图片选择**：内置选文件并压缩为 base64，也支持通过 `onImageChoose` 回填外部上传结果。

### 输出与导出

- `renderTemplate()` 生成页面 HTML + CSS，可直接用于预览或打印。
- 浏览器打印：通过独立的 iframe 文档输出。
- 光栅 PDF：逐页渲染为图片写入 PDF。
- 矢量 PDF：文字可选中 / 可搜索，使用系统字体 + UniGB-UCS2-H 标准中文编码（不内嵌字体，不受固定字符集限制），支持条码、二维码、图片与 SVG 路径，按 DOM 精确抄录位置。

## 工程结构

```
index.html             入口导航页
designer.html          设计器宿主页（编辑 / 渲染 / 打印 / PDF）
packages/
  core/                单位、模板模型、defineElement、代码执行器、测量、分页、布局
  elements/            13 类元素的 schema 与渲染实现
  designer/            画布交互、命令栈、属性面板、列编辑、JSON 查看
  render-html/         HTML 渲染、iframe 打印、光栅 / 矢量 PDF
  playground/          设计器宿主页启动脚本（designer-main.ts）
api/
  status.js            手动测试用例状态接口（Vercel Serverless + Upstash Redis）
docs/                  使用指南、开发指南、属性与测试用例等文档页，以及迁移分析 Markdown
fixtures/templates/    示例模板与打印数据
tests/                 单元测试（Vitest）
tools/                 版面检查、属性矩阵、PDF 视觉校验与设计器 e2e 脚本
compare/               参照设计器与 legacy 基准资源（开发调试用）
```

## 快速开始

```bash
npm install
npm run dev        # http://localhost:5178/
```

常用命令：

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动开发服务器（Vite，端口 5178） |
| `npm run build` | 构建生产产物到 `dist/` |
| `npm run preview` | 本地预览构建产物（端口 4173） |
| `npm run build:lib` | 构建组件库产物 |
| `npm test` | 运行全部单元测试（Vitest，固定串行） |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm run verify` | 提交前总检：类型检查 + 单测 + 版面一致性 + 属性矩阵 |
| `npm run compare` | 启动参照设计器（端口 5188） |
| `npm run golden:diff` / `golden:check` | 版面、分页与渲染层一致性检查 |
| `npm run props:matrix` / `props:check` | 逐属性扰动验证「面板能改 = 渲染生效」 |
| `npm run pdf:visual` | 矢量 PDF 逐页渲染视觉校验 |
| `npm run deco:check` | 水印 / 旋转 / 装饰相关端到端检查 |
| `npm run compat:check` | 浏览器兼容性检查（页面入口 + 预览 + PDF 导出，最低 Chrome 97） |

## 入口导航

根路径 `/` 是统一导航页，汇总以下入口：

| 入口 | 路径 | 说明 |
| --- | --- | --- |
| 设计器 | `/designer.html?fixture=<id>` | 模板编辑、预览、打印、PDF 导出 |
| 参照设计器 | `/compare/legacy-designer.html?fixture=<id>` | 离线内置的行为基准实现 |
| 使用指南 | `/docs/usage.html` | 面向使用者：渲染、打印、设计模板、导出 PDF |
| 属性速查手册 | `/docs/property-handbook.html` | 面向模板配置：按中文描述、效果或元素查属性 |
| 开发上手 | `/docs/development.html` | 面向开发者：架构、新增元素、验证、部署 |
| 手动测试用例 | `/docs/manual-test-cases.html` | 按模块整理的测试清单，可标记通过 / 失败 |
| 其他文档 | `/docs/replacement-checklist.html`<br>`/docs/property-compare.html`<br>`/docs/property-deps.html` | 能力清单、属性对照与属性依赖说明 |

`?fixture=<id>` 可指定加载 `fixtures/templates/` 下的示例模板，设计器与参照设计器均识别该参数。

## 质量保障

- **单元测试**：`npm test` 使用 Vitest 在 Node 环境运行（固定 `--no-file-parallelism`，避免并行缓存导致的漏跑）。
- **版面一致性**：`npm run golden:check` 在同一块无头 Chrome 中对同一份输入比较几何坐标、页数与渲染层（逐页文本字符集合 + 像素差异）；需要本机有 Chrome，可用 `CHROME_PATH` 指定路径。
- **属性矩阵**：`npm run props:matrix` 对每个「元素 × 属性」做扰动并真实渲染，确认属性既能在面板修改、渲染端也确实生效。
- **设计器 e2e**：`tools/designer-*.mjs` 使用 `puppeteer-core` 驱动真实浏览器，覆盖布局、多页、表格操作、属性面板、JSON 查看等交互（先运行 `npm run dev`）。
- **浏览器兼容**：最低支持 Chrome 97，站点与库的构建目标均为 `chrome97`。`npm run compat:check` 覆盖全部页面入口、组件拖入与撤销、预览渲染、光栅 / 矢量 PDF 导出；默认连开发服务，`COMPAT_BASE=http://127.0.0.1:4173` 可验证生产构建，`CHROME_PATH` 指向 Chrome 97 即可做下限回归。
- **PDF 视觉校验**：`npm run pdf:visual` 将生成的矢量 PDF 逐页渲染成图片，检查文字、图形与图片是否完整。

更详细的原理、判据与已知差异说明见 `docs/development.html`。

## 文档

`docs/` 下的页面既可在仓库中直接打开，也会随生产构建一起输出；顶部导航可互相跳转。

- `docs/usage.html` — 使用指南
- `docs/development.html` — 开发上手
- `docs/manual-test-cases.html` — 手动测试用例
- `docs/replacement-checklist.html` — 能力清单
- `docs/property-compare.html` — 属性对照
- `docs/property-deps.html` — 属性依赖
- `docs/code-values.md` — 条码 / 二维码码型与可用数据值对照
- `docs/ANALYSIS.md` — 旧实现调研报告
- `docs/ARCHITECTURE.md` — 自研架构设计
- `docs/COMPAT.md` — 旧引擎属性核对表
- `docs/DESIGNER-COMPARISON.md` — 设计器功能对照表
- `docs/PLAN.md` — 改造计划表

## 技术栈

TypeScript、Vite、Vitest、puppeteer-core（端到端脚本）、bwip-js（条形码 / 二维码）、pdfjs-dist + @napi-rs/canvas（PDF 视觉校验）。

## 发布 npm 包

`npm run build:lib` 产出可发布库到 `dist-lib/`，发布名 `hp-next-print`，版本取根 `package.json` 的 `version`。发布元数据、包说明与许可文件由 `tools/finalize-lib.mjs` 生成和拷贝；确认无误后在 `dist-lib/` 内执行 `npm publish`。

## 许可

MIT，见 [LICENSE](./LICENSE)。仓库中 `compare/legacy/` 下的参照实现及第三方构建产物按各自原始许可使用，不适用本工程的 MIT 许可。
