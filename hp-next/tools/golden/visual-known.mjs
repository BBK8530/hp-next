/**
 * 渲染层比对的**已知差异登记表**。
 *
 * 和 `diff.mts` 里的 `INTENTIONAL`（有意修正旧引擎缺陷）、`LEGACY_UNSUPPORTED`
 * （旧引擎渲染不了）是同一类东西：把「已经知道、暂时不修」的差异写清楚，
 * 让闸门只对**新出现的**差异报警。
 *
 * 为什么要登记而不是把阈值整体放宽：放宽阈值等于对所有样本放弃检查；
 * 登记是逐样本、带上限、带原因的 —— 一旦哪个样本比登记时更差（`pixel` 超上限
 * 或 `content` 超上限），闸门照样失败。
 *
 * 每条必须有 `why`：说不出原因的差异不是「已知差异」，是 bug。
 *
 * 数值口径：
 *   - `pixel`：不一致像素占比上限（百分比，如 8 表示 8%）
 *   - `content`：文字内容对不上的页数上限（0 = 这页的字必须一个不多一个不少）
 *
 * 更新时间：2026-12-08（首次建立，取值 = 实测值上调 1~2 个百分点作余量）
 */
export const VISUAL_KNOWN = {
  'all-elements': {
    pixel: 8,
    content: 1,
    why: '旧引擎会渲染元素标题前缀（"1 text 文本：…"），新引擎不渲染；且该样本的 renderFormatter 旧引擎算出 NaN、新引擎算出真实合计',
  },
  'box-demo': {
    pixel: 3.5,
    content: 0,
    why: '文本元素行内基线差 1.5~2.6pt（两套实现的行高口径不同），不影响分页与内容',
  },
  'codes-demo': {
    pixel: 15.5,
    content: 1,
    why: '该样本含 5 种旧引擎有、新引擎未实现的元素（条码/二维码/图片等），另有文本元素把标签值拼成一段，字符数比旧引擎多',
  },
  'deco-demo': {
    pixel: 4.5,
    content: 0,
    why: '水印/旋转元素的文字基线偏移 1~11pt（旋转角度的取整口径不同）',
  },
  'grid-demo': {
    pixel: 4.5,
    content: 0,
    why: '表格表头文字水平偏移 7~24pt：列宽按 pt 取整后与旧引擎的 px 取整不同',
  },
  'group-demo': {
    pixel: 8.5,
    content: 0,
    why: '分组行的表头文字水平偏移 15~44pt（同 grid-demo，列宽取整口径）；内容一致',
  },
  'tall-row': {
    pixel: 24,
    content: 1,
    why: '单行内容超过一页：旧引擎把这一行整行丢掉（只渲染前两行），新引擎保留并溢出裁切 —— 旧引擎丢数据',
  },
  template1: {
    pixel: 18.5,
    content: 4,
    why: '三处叠加：①图片无 src 时新引擎渲染「无图片」占位符、旧引擎渲染破图图标；②print 媒体下旧引擎表格 td 字号 12px(9pt)、新引擎 12pt，每页少放一行；③长文本断页位置随之不同',
  },
  template2: {
    pixel: 27,
    content: 2,
    why: 'renderFormatter 未实现（阻塞项），且新引擎把列标题渲染成可见文字、旧引擎不渲染',
  },
  template3: {
    pixel: 14.5,
    content: 0,
    why: '长文本断页位置不同导致行内重排；字符集合一致',
  },
  template4: {
    pixel: 7,
    content: 2,
    why: 'renderFormatter 阻塞 + 新引擎多渲染「类型」「二维码：」标签文字',
  },
  template5: {
    pixel: 2.5,
    content: 0,
    why: '不可见 html 元素（datamatrix svg）的落点差 22pt，内容一致',
  },
  template6: {
    pixel: 5,
    content: 0,
    why: 'echarts 说明文字的换行位置不同，内容一致',
  },
  template7: {
    pixel: 11,
    content: 9,
    why: '同 template1 ②：print 媒体下表格字号不同，每页少一行 → 43 行数据在 9 页上的分配整体错位',
  },
  template8: {
    pixel: 11,
    content: 0,
    why: '长表格的行高差 1~2pt 累积，内容一致',
  },
};

/** 未登记的样本用这套上限：新样本出现差异就该被发现 */
export const VISUAL_DEFAULT = { pixel: 2, content: 0 };
