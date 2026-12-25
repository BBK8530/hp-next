/**
 * 渲染层比对的**已知差异登记表**。
 *
 * 和 `diff.mts` 里的 `INTENTIONAL`（约定差异）、`LEGACY_UNSUPPORTED`
 * （参照实现渲染不了）是同一类东西：把「已经知道、暂时不修」的差异写清楚，
 * 让闸门只对**新出现的**差异报警。
 *
 * 为什么要登记而不是把阈值整体放宽：放宽阈值等于对所有样本放弃检查；
 * 登记是逐样本、带上限、带原因的 —— 一旦哪个样本比登记时更差（`pixel` 超上限
 * 或 `content` 超上限），闸门照样失败。
 *
 * 每条必须有 `why`：说明该差异的具体原因。
 *
 * 数值标准：
 *   - `pixel`：不一致像素占比上限（百分比，如 8 表示 8%）
 *   - `content`：文字内容对不上的页数上限（0 = 这页的字必须一个不多一个不少）
 *
 * 取值方法：**本轮实测 + 1.5 个百分点余量**（`content` 用实测值 —— 文字是硬指标，
 * 字符集合与位置无关、换机器也不会变，所以不留余量）。每轮改动后如果实测值下降，
 * 上限要跟着收紧，否则闸门会慢慢失效。
 *
 * 更新记录：
 *   - 2026-12-08 首次建立（基线在 screen 媒体下，表格 12pt）
 *   - 2026-12-08 二次重定：判据整体切到 print 媒体，表格/文本/长文本默认值改为纸面的
 *     9pt / 9.75pt / 行高 18pt。**这一轮把「字号算法」这个系统性偏差消掉了**：
 *     template7 的文字差异从 9 页降到 0 页、template1 从 4 页降到 3 页，多数样本的
 *     像素差异同步下降。剩下的都是具体实现差异，不再是「两套字号」。
 *   - 2026-12-08 三次重定：加入 6 份模拟业务样本（`tools/golden/mk-business.mjs`）。
 *     这批样本覆盖的**五处差异**（多行表头 rowspan 丢列 / rowStyler 参数顺序 /
 *     tfoot 少 18pt / 空表跳过 autoCompletion / 并排元素高度串味）修完后，
 *     全表实测普降：all-elements 4.5→3.16、template1 11.7→11.64、
 *     template7 4.37→4.36、biz-inspection 19%→3.05。
 *     同时补上两处**纸面内容缺失**：长文本/文本的「标题：」前缀（参照实现
 *     `getTitle() = options.title || printElementType.title`，模板里通常只写后者）、
 *     表格声明了 `tableBodyRowHeight` 时行高被内容顶高的偏差（参照实现是强写 td 高度）。
 */
export const VISUAL_KNOWN = {
  'all-elements': {
    pixel: 4.5,
    content: 1,
    why: '参照实现会渲染元素标题前缀（"1 text 文本：…"），本工程不渲染；且该样本的 renderFormatter 参照实现算出 NaN、本工程算出真实合计 —— 那一页的字符集合必然不同',
  },
  'biz-delivery-note': {
    pixel: 6.5,
    content: 0,
    why: '两行表头（colspan+rowspan）、tableSummary 汇总行、tableFooterRepeat:"last"、upperCase 金额大写全部对齐；剩余像素差来自表格分隔线与单元格文字的水平取整（亚像素），文字逐页一致',
  },
  'biz-edge-dirty': {
    pixel: 5.5,
    content: 1,
    why: 'gridColumnsFooterFormatter 的脚注值不同：参照实现在「一行三组横排填充」这条路径上，第 4 个参数传进去的不是行对象（按组分块的结构），模板里 `r.qty` 一律取到 undefined，合计恒为 0；本工程传本页的行数组，算出 22。参照实现的传参形状与本工程不同',
  },
  'biz-inspection': {
    pixel: 4.5,
    content: 0,
    why: '三态页脚（firstPaperFooter/oddPaperFooter/evenPaperFooter）+ rowStyler + 长文本倒页全部对齐；剩余像素差来自表头字号 10pt 下单元格文字的水平取整',
  },
  'biz-payslip': {
    pixel: 5,
    content: 0,
    why: 'maxRows:12 + autoCompletion + tableTextType:"sequence" 的 45 行跨 4 页分配与参照实现一致，文字逐页一致；剩余像素差为分隔线亚像素',
  },
  'biz-waybill': {
    pixel: 17.5,
    content: 4,
    why: '条码元素（barTextMode:"svg" + barAutoWidth）与表格条码列的图案本身：参照实现的 bwip-js 把明文画成路径（DOM 里没有文字节点），我们用 <text> 画，4 页每页都多出一份码值（含表格列码值插在正文字符序列里），于是文字比对 4 页对不上；加上条宽取整不同，整块符号占满标签，像素差被放大到 15.63%',
  },
  'biz-work-order': {
    pixel: 5.5,
    content: 0,
    why: 'A4 + A5 混排、transform:90 旋转文字、rect 边框全部对齐；剩余像素差来自旋转文字的基线取整',
  },
  'box-demo': {
    pixel: 3.5,
    content: 0,
    why: '文本元素基线差 1.5~2.6pt：参照实现靠 line-height 撑行盒、本工程用 flex 居中，同样 9.75pt 行高下基线仍差一点；不影响分页与内容',
  },
  'codes-demo': {
    pixel: 13.5,
    content: 1,
    why: '整页都是码：① 条码明文的落法不同（参照实现画进 bwip 的 SVG 路径，我们用 <text>），有些码值我们多渲染一处；② 该样本的二维码参照实现取不到值就不出「标题:码值」，我们取到了（回落 testData/title），于是多出一段；③ barAutoWidth 见 diff.mts 的 INTENTIONAL（参照实现单位换算错，只撑到 80pt）',
  },
  'deco-demo': {
    pixel: 4.5,
    content: 0,
    why: '水印/旋转元素的文字基线偏移 1~11pt（旋转角度的取整方式不同）',
  },
  'grid-demo': {
    pixel: 3,
    content: 0,
    why: '表格表头文字水平偏移 7~24pt：列宽按 pt 取整后与参照实现的 px 取整不同',
  },
  'group-demo': {
    pixel: 7.5,
    content: 0,
    why: '分组行的表头文字水平偏移 15~44pt（同 grid-demo，列宽取整方式）；内容一致',
  },
  'tall-row': {
    pixel: 28,
    content: 1,
    why: '单行内容超过一页：参照实现把这一行整行丢掉（只渲染前两行），本工程保留并溢出裁切 —— 参照实现丢数据，这一页的字数必然对不上（旧 30 字 / 新 3791 字）',
  },
  'two-tables': {
    pixel: 6.6,
    content: 0,
    why: '38 行数据在 3 页上的分配、列宽、分页、文字内容全部与参照实现一致；剩余像素差来自单元格文字的水平亚像素取整（列宽按 pt 取整后与参照实现的 px 取整不同），每个单元格文字都有约 1px 横向偏移但无重叠',
  },
  template1: {
    pixel: 13,
    content: 3,
    why: '图片无 src 时本工程渲染「无图片」占位符、参照实现渲染破图图标；长文本的断页位置随之略有不同（表格字号已对齐，不再是差异来源）',
  },
  template2: {
    pixel: 33.5,
    content: 0,
    why: '整页都是条码列：行高已对齐（参照 53.31px / 本工程 53.33px），差异来自条码图案本身（bwip-js 与参照实现的条宽取整、码值文字位置不同）；字符集合一致',
  },
  template3: {
    pixel: 5,
    content: 0,
    why: '长文本断页位置不同导致行内重排；字符集合一致',
  },
  template4: {
    pixel: 8,
    content: 0,
    why: 'renderFormatter 阻塞（参照实现算出 NaN）+ 本工程多渲染「类型」等标签文字；表格已按 tableHeaderRepeat:"none" 不再出表头，页数与参照实现一致',
  },
  template5: {
    pixel: 3.5,
    content: 0,
    why: '不可见 html 元素（datamatrix svg）的落点差 22pt，内容一致',
  },
  template6: {
    pixel: 2,
    content: 0,
    why: 'echarts 说明文字的换行位置不同，内容一致',
  },
  template7: {
    pixel: 5.5,
    content: 0,
    why: '43 行数据在 8 页上的分配与参照实现完全一致（字号对齐后文字差异为 0 页）；剩余像素差来自表格分隔线的亚像素取整与单元格文字的水平取整',
  },
  template8: {
    pixel: 7,
    content: 0,
    why: '长表格的行高亚像素差 0.02pt/行累积到 40 行后形成可见偏移，内容一致',
  },
};

/** 未登记的样本用这套上限：新样本出现差异就该被发现 */
export const VISUAL_DEFAULT = { pixel: 2, content: 0 };
