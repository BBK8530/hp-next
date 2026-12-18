# 字体可用性与跨平台方案（字体下拉 / 渲染 / PDF）

> 状态：方案储备，暂不实施。
> 触发问题：字体下拉里目前只有「宋体（SimSun）」「微软雅黑（Microsoft YaHei）」等 Windows 常见字体，用户电脑（尤其 macOS / Linux）可能没有安装，导致下拉里选了但显示的不是那个字体、预览与导出不一致。

## 1. 现状

### 1.1 模板里字体怎么存、怎么渲染

- 模板在元素 `options.fontFamily`（或面板 `fontFamily`）里直接存一个 CSS 字体名，如 `"SimSun"`、`"Microsoft YaHei"`。
- `packages/core/src/layout.ts` 的 `elementBoxStyleOf` 直接输出 `font-family:<原值>`，**没有补回退字体栈**；未设置时写 `font-family:inherit`，继承 `.hp-page` 上的面板字体（见 `packages/render-html/src/index.ts` 的 `renderPage`）。
- 测量也使用同一个字体名：`buildCtx` 把 `ownFont || panelFontFamily` 交给 `TextMeasurer` / `DomHtmlMeasurer`（`ctx.font = ... <fontFamily>`），字体不同会改变字宽、折行与行高，进而改变分页。
- 所以「字体缺失」不只是看起来不同，还可能让 DOM 测量高度、分页结果与设计稿/别人机器上的结果不一致。

### 1.2 设计器里的字体入口

- 元素属性面板 `packages/designer/src/property-panel.ts` 的 `case 'font'`：下拉固定为「默认 / 宋体 SimSun / 微软雅黑 Microsoft YaHei」，支持宿主通过 `createDesigner({ fontList })` 或 `setFontList()` 覆盖；模板里已有但不在候选中的值会补一项。
- 页面设置里的「字体」是另一套硬编码的 `selectRow`（同样只有默认 / 宋体 / 微软雅黑），没有复用 `fontList`。
- 目前没有任何 `@font-face` / webfont 加载逻辑；模板的 `extendCss` 理论上可写 `@font-face`，但没有字体资源、加载等待与失败兜底。

### 1.3 导出链路与字体的关系

| 链路 | 字体来源 | 跨机器风险 |
|---|---|---|
| 浏览器打印 | 当前机器本地字体 + 页面里已加载的 webfont | 机器缺字体则回退替代 |
| 光栅 PDF（`render-html/src/pdf.ts`，html2canvas 逐页光栅） | 当前机器浏览器字体；一旦光栅化字形就固化进图片 | 生成时缺字体 → 错误字形被固化；文字不可选中 |
| 矢量 PDF（`render-html/src/pdf-vector.ts` 默认系统字体模式） | 只写 BaseFont 名（`SimSun` / `MicrosoftYaHei` / `SimHei` 等，经 `toPdfBaseFont` 映射）+ `UniGB-UCS2-H`，**不嵌入字形** | 阅读器/打印机没有对应字体时替换，跨平台不一致 |
| 矢量 PDF 嵌入模式（`embedGlyphs: true`） | 需调用方提供 `fontSubset` 与 `glyphMap` | 仓库目前没有生成子集的实现，设计器调用未启用 |
| 服务端/无头渲染 | 运行环境的系统字体 | 容器没装中文字体时可能出方块或回退 |

### 1.4 字体检测 API 的坑（已实测）

在本机 Chrome 实测：

- `document.fonts.check('16px "NoSuchFontXYZ123"')` 返回 `true` —— 对**未通过 `@font-face` 注册的本地字体**，`check()` 不可靠，不能用来判断系统字体是否安装。
- 用 canvas `measureText` 对比同一段文字在目标字体与通用 `serif` / `sans-serif` 下的宽度，可以粗略判断本地字体是否存在（缺失时会与某个通用族宽度完全一致）；但不同字体度量接近时可能误判。
- `window.queryLocalFonts()`（Local Font Access API）只在部分 Chromium 桌面浏览器、安全上下文 + 用户授权下可用，Safari/Firefox 不支持；无头环境下不可用。

## 2. 可选方案与取舍

| 方案 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| A. 字体别名 + 跨平台回退栈（必做） | 逻辑字体名解析为 CSS 字体栈，按平台列等价字体 | 改动小、立即消除方块/白选；模板向后兼容 | 不同平台字形/字宽仍有细微差异，跨平台像素级一致做不到 |
| B. 内置/托管开源中文字体（推荐主线） | 引入 OFL 字体（如 Noto Sans SC / Noto Serif SC），woff2 分片按需加载；设计器和渲染页共用 | 所有平台字形完全一致；开源可分发；可进 PDF 嵌入链路 | 字体体积/首屏加载；需等待 `document.fonts` 就绪再测量和出 PDF；需托管与缓存 |
| C. 模板内嵌字体文件 | 模板 JSON 带 base64/资源引用 | 模板自包含、离线可还原 | JSON 膨胀；授权限制（微软雅黑/宋体不可随模板分发）；管理复杂，不推荐默认开启 |
| D. 仅 PDF 嵌入子集 | 导出时按用到的字符裁剪字体并内嵌 | PDF 视觉与可搜索性都可保证 | 只解决 PDF，不解决设计器预览和浏览器打印；需 Node/服务端或 WASM 子集工具 |
| E. 不做，只提示缺失 | 字体下拉标出「本机可能没有」，让用户自己换 | 成本最低 | 用户仍需自己理解与替换，模板仍不可移植 |

### 字体栈例子（方案 A）

```css
/* 逻辑名：宋体 */
"SimSun", "Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", "Noto Serif SC", serif
/* 逻辑名：微软雅黑 / 黑体 */
"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Source Han Sans SC", "Noto Sans SC", "WenQuanYi Micro Hei", sans-serif
/* 逻辑名：楷体 */
"KaiTi", "Kaiti SC", "STKaiti", "Noto Serif CJK SC", serif
/* 逻辑名：仿宋 */
"FangSong", "STFangsong", "Noto Serif CJK SC", serif
```

各平台对应关系备忘：

- Windows：SimSun（宋体）、Microsoft YaHei（微软雅黑）、SimHei（黑体）、KaiTi（楷体）、FangSong（仿宋）。
- macOS：Songti SC（宋体-简）、PingFang SC（苹方）、Hiragino Sans GB（冬青黑体）；没有 SimSun / Microsoft YaHei。
- Linux：Noto Sans CJK SC / Noto Serif CJK SC、文泉驿（WenQuanYi Micro Hei），取决于发行版安装的字体包。
- 印刷/交付给客户：优先使用可分发字体，不建议依赖对方系统恰好装有微软雅黑/宋体。

## 3. 推荐方案（两层）

### 第一层：统一字体解析器 + 回退栈（P0）

在 `packages/core` 增加统一的字体解析模块（例如 `fonts.ts`），提供：

- 字体定义：`{ key, label, stack, source: 'system' | 'bundled' | 'host' }`；
- 入参兼容现有模板：模板里存的 `SimSun`、`Microsoft YaHei`、`宋体`、`微软雅黑` 等都能归一到对应逻辑字体并展开为完整 stack；未知字符串原样透传；
- 所有出口用同一个解析结果：
  - `elementBoxStyleOf` 输出解析后的 `font-family` 栈；
  - 面板字体在 `renderPage` 输出解析后的栈；
  - `buildCtx` 量宽传解析后的栈（canvas `ctx.font` 与 DOM 样式都支持逗号分隔的字体栈）；
  - `pdf-vector` 的 `toPdfBaseFont` 继续识别每个族名（把栈拆首项或按别名匹配）。
- 设计器字体下拉统一走同一份字体列表：
  - 页面设置的字体下拉（目前硬编码）改为复用 `fontList`；
  - `fontList` 支持字符串（兼容）或 `{ key, label, stack }` 对象，宿主可注册自家字体；
  - 下拉项展示 `label（key）` 或实际解析栈的提示；如果本机没命中首选字体，在字段下方给一行轻提示（如「本机未安装微软雅黑，将用苹方显示，行高可能略有差异」）。
- 本机检测只作为**提示**，不作为渲染依据：用 `measureText` 宽度对比实现 `hasLocalFont(name)`，或对内置 webfont 用 `document.fonts.check`（仅对已注册 `@font-face` 有效）。

这一层解决「选了宋体但 Mac 上没字 / 变成默认字体」的最直接问题，且不需要新增字体文件。

### 第二层：内置开源字体 + 加载协调（P1）

- 选用 OFL 许可字体，建议先内置 1 黑 1 宋（如 Noto Sans SC / Noto Serif SC，或思源黑体/思源宋体），woff2 格式、按 `unicode-range` 分片（Google Fonts 风格），自托管到站点静态资源或产品 CDN。
- 字体列表可把「开源内置」作为独立分组，例如「思源黑体（内置）」「思源宋体（内置）」，并保留系统字体项。
- 加载时序是重点：
  - 设计器初始化、模板切换、调用 `renderTemplate` 前，确保用到的内置字体已 `document.fonts.load(...)` 完成，再执行测量/分页，避免先用回退字体量高、字体到位后页面跳动或分页不一致；
  - 打印/导出 PDF 前同样 `await document.fonts.ready`；
  - 字体加载失败要有明确提示并退回系统字体栈，不能卡死渲染。
- 许可注意：微软雅黑、宋体、黑体等 Windows 字体不可随产品分发；可分发字体需在代码注释与文档里记录来源与授权（OFL 需随附许可证文本）。阿里普惠体、鸿蒙字体等使用前逐一确认授权条款。

### 第三层：PDF 字体保真（P2）

- **光栅 PDF**：只要在字体就绪后生成即可把正确字形固化进图片；缺字体时同样会固化错误字形，所以字体加载必须前置。
- **矢量 PDF**：
  - 当前默认系统字体模式（`embedGlyphs: false`）不嵌字形，依赖阅读器本机字体，跨平台无法保证；
  - 要保证交付一致，需要走 `embedGlyphs: true`：补齐 `fontSubset` + `glyphMap` 的生成能力（Node 侧可用 fontkit 做子集划分与宽度表；浏览器侧可评估 harfbuzzjs/opentype.js，或由服务端生成 PDF）；
  - 若短期内不做子集化，可明确产品口径：矢量 PDF 用于「文字可选中/搜索」，版式保真以光栅 PDF 或字体就绪后的打印为准，并在导出时提示该差异。
- **服务端渲染**：容器镜像里显式安装与 webfont 同版本的 Noto CJK 字体包（如 `fonts-noto-cjk`），固定版本，避免「本机能跑、服务器丢字」。

## 4. 模板存储格式建议

- 模板继续存单一字体标识（推荐存逻辑 key，如 `SimSun` / `Microsoft YaHei` / `NotoSansSC`），不要直接存整段平台字体栈——解析放到渲染时，平台差异和后续换字体只改一处；现有模板里已经存了字体名的保持兼容。
- `fontFamily` 为空 = `inherit`（走面板字体）语义不变。
- 不建议把字体文件写进模板 JSON；如需模板自带字体，单独作为资源 id 引用，并校验授权。

## 5. 落地拆分与改动点

| 阶段 | 内容 | 主要涉及文件 |
|---|---|---|
| P0 | 字体定义表 + 解析器（别名、回退栈、兼容旧值） | 新增 `packages/core/src/fonts.ts`；`core/src/layout.ts`（`elementBoxStyleOf`、`buildCtx`、面板字体） |
| P0 | 设计器字体下拉统一、页面设置复用、本机缺失提示 | `packages/designer/src/property-panel.ts`（`case 'font'`、页面设置字体行）、`designer/src/index.ts`（`fontList` 类型扩展） |
| P0 | 导出/PDF 使用解析后的字体栈 | `render-html/src/index.ts`、`render-html/src/pdf-vector.ts` |
| P1 | 内置开源字体（woff2 分片）+ `@font-face` + 预加载/就绪等待 | 设计器样式与 `renderHTML` CSS、`renderTemplate` 的字体等待；`extendCss` 也可复用 |
| P1 | 字体加载失败提示、分组下拉、内置字体标记 | `designer/src/property-panel.ts`、宿主页面 |
| P2 | 矢量 PDF 子集嵌入或明确保真口径；服务端字体安装清单 | `render-html/src/pdf-vector.ts`、部署脚本/镜像 |

## 6. 验收清单

- 同一模板在 Windows / macOS / Linux 上：字体下拉能看出字体来源与可用性；不出现繁体/日文字形替代或方块。
- 字体缺失提示出现且不阻断渲染；切换字体后测量高度、行高、分页一致（不会先按回退字体排、字体加载完又变）。
- 既有模板（`fontFamily: "SimSun"` / `"Microsoft YaHei"`）无需迁移即可获得回退栈；新模板可选内置开源字体。
- 光栅 PDF 与预览一致；矢量 PDF 在无对应系统字体的机器上打开也不缺字（启用嵌入后），或导出时明确告知限制。
- 字体体积与首屏：内置字体按需分片加载，不阻塞设计器打开；离线/字体请求失败有降级。
- 许可合规：所用字体授权与 LICENSE 文件入库，不下发 Windows 专有字体。

## 7. 后续决策点

1. 内置字体最终选型（Noto / 思源 / 其他开源字体）与托管位置（本地静态 / CDN），以及是否要支持用户上传企业自定义字体。
2. `fontList` 对外 API 是否升级为对象数组（保持旧字符串数组兼容）。
3. 矢量 PDF 是否投入做字体子集嵌入，或产品层改成主推光栅 PDF 保证视觉一致。
4. 模板是否需要携带「设计时使用字体」元数据，用于打开时提示替换字体。
