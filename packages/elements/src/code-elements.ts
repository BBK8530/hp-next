import { defineElement, elementTitle, type RenderContext } from '@hp/core';
import { isAutoWidth, renderCodeView } from './code-view.js';
import {
  barTextModeOptions,
  barWidthOptions,
  fontSizeOptions,
  fontWeightOptions,
  letterSpacingOptions,
  lineHeightOptions,
  qrCodeLevelOptions,
  textAlignOptions,
} from './legacy-controls.js';

/**
 * 条码 / 二维码类型的档位表，与参照设计器逐项对齐。
 *
 * value 就是 bwip-js 的 bcid（已实测 4.11.4 全部支持）。分组只影响面板展示：
 * 顶层「默认」项不在任何 group 里，渲染时会作为裸 <option> 排在最前。
 * 注意这里刻意保留参照的分类口径：2D 码（Data Matrix / PDF417 / Aztec 等）
 * 归在二维码类型，一维码与 GS1 复合码归在条码类型。
 */
const BARCODE_TYPE_OPTIONS = [
      { label: '默认(Code 128)', value: '' },
      { label: 'EAN-13', value: 'ean13' },
      { label: 'EAN-8', value: 'ean8' },
      { label: 'UPC-A', value: 'upca' },
      { label: 'UPC-E', value: 'upce' },
      { label: 'ISBN', value: 'isbn' },
      { label: 'ISMN', value: 'ismn' },
      { label: 'ISSN', value: 'issn' },
      { label: 'Code 39', value: 'code39' },
      { label: 'Code 39 Extended', value: 'code39ext' },
      { label: 'Code 93', value: 'code93' },
      { label: 'Code 93 Extended', value: 'code93ext' },
      { label: 'Code 128', value: 'code128' },
      { label: 'Interleaved 2 of 5 (ITF)', value: 'interleaved2of5' },
      { label: 'EAN-14', value: 'ean14' },
      { label: 'GS1-128', value: 'gs1-128' },
      { label: 'ITF-14', value: 'itf14' },
      { label: 'SSCC-18', value: 'sscc18' },
      { label: '扩展式 GS1 DataBar', value: 'databarexpanded' },
      { label: '层排扩展式 GS1 DataBar', value: 'databarexpandedstacked' },
      { label: '限定式 GS1 DataBar', value: 'databarlimited' },
      { label: '全向式 GS1 DataBar', value: 'databaromni' },
      { label: '层排式 GS1 DataBar', value: 'databarstacked' },
      { label: '全向层排式 GS1 DataBar', value: 'databarstackedomni' },
      { label: '截短式 GS1 DataBar', value: 'databartruncated' },
      { label: 'GS1 北美优惠券码', value: 'gs1northamericancoupon' },
      { label: 'AusPost 4 State Customer Code', value: 'auspost' },
      { label: 'Deutsche Post Identcode', value: 'identcode' },
      { label: 'Deutsche Post Leitcode', value: 'leitcode' },
      { label: 'Japan Post 4 State Customer Code', value: 'japanpost' },
      { label: 'Royal TNT Post', value: 'kix' },
      { label: 'Royal Mail 4 State Customer Code', value: 'royalmail' },
      { label: 'Royal Mail Mailmark', value: 'mailmark' },
      { label: 'MaxiCode', value: 'maxicode' },
      { label: 'USPS FIM symbols', value: 'symbol' },
      { label: 'USPS Intelligent Mail', value: 'onecode' },
      { label: 'USPS PLANET', value: 'planet' },
      { label: 'USPS POSTNET', value: 'postnet' },
      { label: 'Italian Pharmacode', value: 'code32' },
      { label: 'Pharmaceutical Binary Code', value: 'pharmacode' },
      { label: 'Pharmazentralnummer (PZN)', value: 'pzn' },
      { label: 'Two-track Pharmacode', value: 'pharmacode2' },
      { label: 'HIBC Aztec Code', value: 'hibcazteccode' },
      { label: 'HIBC Codablock F', value: 'hibccodablockf' },
      { label: 'HIBC Code 128', value: 'hibccode128' },
      { label: 'HIBC Code 39', value: 'hibccode39' },
      { label: 'Code 11', value: 'code11' },
      { label: 'Code 16K', value: 'code16k' },
      { label: 'Code 2 of 5', value: 'code2of5' },
      { label: 'Code 49', value: 'code49' },
      { label: 'Code One', value: 'codeone' },
      { label: 'Codabar', value: 'rationalizedCodabar' },
      { label: 'Codablock F', value: 'codablockf' },
      { label: 'BC412', value: 'bc412' },
      { label: 'COOP 2 of 5', value: 'coop2of5' },
      { label: 'Channel Code', value: 'channelcode' },
      { label: 'Datalogic 2 of 5', value: 'datalogic2of5' },
      { label: 'DotCode', value: 'dotcode' },
      { label: 'IATA 2 of 5', value: 'iata2of5' },
      { label: 'MSI Plessey', value: 'msi' },
      { label: 'Matrix 2 of 5', value: 'matrix2of5' },
      { label: 'Plessey UK', value: 'plessey' },
      { label: 'PosiCode', value: 'posicode' },
      { label: 'Telepen', value: 'telepen' },
      { label: 'Telepen Numeric', value: 'telepennumeric' },
      { label: '复合 EAN-13', value: 'ean13composite' },
      { label: '复合 EAN-8', value: 'ean8composite' },
      { label: '复合 UPC-A', value: 'upcacomposite' },
      { label: '复合 UPC-E', value: 'upcecomposite' },
      { label: '层排扩展式复合 GS1 DataBar', value: 'databarexpandedstackedcomposite' },
      { label: '扩展式复合 GS1 DataBar', value: 'databarexpandedcomposite' },
      { label: '限定式复合 GS1 DataBar', value: 'databarlimitedcomposite' },
      { label: '全向式复合 GS1 DataBar', value: 'databaromnicomposite' },
      { label: '层排式复合 GS1 DataBar', value: 'databarstackedcomposite' },
      { label: '全向层排式复合 GS1 DataBar', value: 'databarstackedomnicomposite' },
      { label: '截短式复合 GS1 DataBar', value: 'databartruncatedcomposite' },
      { label: '复合 GS1-128', value: 'gs1-128composite' },
      { label: 'EAN-2 (2 位附加码)', value: 'ean2' },
      { label: 'EAN-5 (5 位附加码)', value: 'ean5' },
      { label: 'GS1 复合 2D 组件', value: 'gs1-cc' },
      { label: 'Raw', value: 'raw' },
      { label: 'Custom 4 state symbology', value: 'daft' },
      { label: 'Flattermarken', value: 'flattermarken' },
];

const BARCODE_TYPE_GROUPS = [
    { label: '商品条码', values: ['ean13', 'ean8', 'upca', 'upce', 'isbn', 'ismn', 'issn'] },
    { label: '条形码', values: ['code39', 'code39ext', 'code93', 'code93ext', 'code128', 'interleaved2of5'] },
    { label: '物流', values: ['ean14', 'gs1-128', 'itf14', 'sscc18'] },
    { label: 'GS1 DataBar', values: ['databarexpanded', 'databarexpandedstacked', 'databarlimited', 'databaromni', 'databarstacked', 'databarstackedomni', 'databartruncated', 'gs1northamericancoupon'] },
    { label: '邮政和快递编码', values: ['auspost', 'identcode', 'leitcode', 'japanpost', 'kix', 'royalmail', 'mailmark', 'maxicode', 'symbol', 'onecode', 'planet', 'postnet'] },
    { label: '医疗产品编码', values: ['code32', 'pharmacode', 'pzn', 'pharmacode2', 'hibcazteccode', 'hibccodablockf', 'hibccode128', 'hibccode39'] },
    { label: '不常用编码', values: ['code11', 'code16k', 'code2of5', 'code49', 'codeone', 'rationalizedCodabar', 'codablockf', 'bc412', 'coop2of5', 'channelcode', 'datalogic2of5', 'dotcode', 'iata2of5', 'msi', 'matrix2of5', 'plessey', 'posicode', 'telepen', 'telepennumeric'] },
    { label: 'GS1 复合编码', values: ['ean13composite', 'ean8composite', 'upcacomposite', 'upcecomposite', 'databarexpandedstackedcomposite', 'databarexpandedcomposite', 'databarlimitedcomposite', 'databaromnicomposite', 'databarstackedcomposite', 'databarstackedomnicomposite', 'databartruncatedcomposite', 'gs1-128composite'] },
    { label: '附加组件', values: ['ean2', 'ean5', 'gs1-cc'] },
    { label: '实验编码', values: ['raw', 'daft', 'flattermarken'] },
];

const QRCODE_TYPE_OPTIONS = [
      { label: '默认(qrcode)', value: '' },
      { label: 'QR Code', value: 'qrcode' },
      { label: 'Micro QR Code', value: 'microqrcode' },
      { label: 'Swiss QR Code', value: 'swissqrcode' },
      { label: 'Rectangular Micro QR Code', value: 'rectangularmicroqrcode' },
      { label: 'Aztec Code', value: 'azteccode' },
      { label: 'Aztec Runes', value: 'aztecrune' },
      { label: 'Compact Aztec Code', value: 'azteccodecompact' },
      { label: 'Data Matrix', value: 'datamatrix' },
      { label: 'Data Matrix Rectangular', value: 'datamatrixrectangular' },
      { label: '汉信码', value: 'hanxin' },
      { label: 'GS1 Data Matrix', value: 'gs1datamatrix' },
      { label: 'GS1 Data Matrix Rectangular', value: 'gs1datamatrixrectangular' },
      { label: 'GS1 QR Code', value: 'gs1qrcode' },
      { label: 'HIBC Data Matrix', value: 'hibcdatamatrix' },
      { label: 'HIBC Data Matrix Rectangular', value: 'hibcdatamatrixrectangular' },
      { label: 'HIBC MicroPDF417', value: 'hibcmicropdf417' },
      { label: 'HIBC PDF417', value: 'hibcpdf417' },
      { label: 'HIBC QR Code', value: 'hibcqrcode' },
];

const num = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

const valueText = (ctx: RenderContext) => {
  /**
   * 码值的优先级用 `||` 而不是 `??`。
   *
   * 取值为 `text: text || options.testData || options.title` —— 空串会**穿过去**
   * 取下一个。用 `??` 时空串是"有值"，title 永远不生效：面板里改「标题」看不出
   * 任何变化（矩阵测出来的正是这一条）。
   */
  const raw = ctx.value || ctx.options.testData || ctx.options.title;
  return raw === undefined || raw === null ? '' : String(raw);
};

/**
 * 明文是否显示。
 *
 * 判据是 `!hideTitle` —— 默认显示明文，只有显式 `hideTitle: true` 才隐藏。
 * `includeText` 是等价别名：显式 false 同样隐藏。
 */
function hiddenOf(o: Record<string, unknown>): boolean {
  if (o.hideTitle !== undefined && o.hideTitle !== null) return !!o.hideTitle;
  return o.includeText === false;
}

/** 条形码元素：输出矢量 SVG，可进 PDF、跨印刷设备不失真 */
export const barcodeElement = defineElement({
  type: 'barcode',
  name: '条形码',
  group: '基础',
  defaultOptions: { barcodeType: '' },
  schema: [
    // 3 Tab：基础 / 样式 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'title', label: '标题', control: { type: 'text' }, row: true },
            { kind: 'field', key: 'field', label: '字段名', control: { type: 'field-picker' } },
            { kind: 'field', key: 'testData', label: '测试数据', control: { type: 'text', placeholder: '仅字段名称存在时有效' }, row: true },
            {
              kind: 'field', key: 'barcodeType', label: '条码类型',
              control: {
                type: 'select', options: BARCODE_TYPE_OPTIONS, groups: BARCODE_TYPE_GROUPS,
              },
            },
            { kind: 'field', key: 'barWidth', label: '条码宽度', control: { type: 'select', options: barWidthOptions } },
            {
              // 参照 getValue 返回字符串 "true"/"false"（t || void 0），不是 boolean。
              // 不设 valueType，让面板写字符串，旧引擎（=== "true"）才能识别。
              kind: 'field', key: 'barAutoWidth', label: '条码自动增宽',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '自动', value: 'true' },
                  { label: '不自动', value: 'false' },
                ],
              },
            },
            {
              kind: 'field', key: 'hideTitle', label: '标题显示隐藏',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '显示', value: 'false' },
                  { label: '隐藏', value: 'true' },
                ],
              },
            },
            // 明文模式只在明文显示时才有意义，紧跟在「标题显示隐藏」下面
            { kind: 'field', key: 'barTextMode', label: '条码文本模式', control: { type: 'select', options: barTextModeOptions }, when: (o) => !hiddenOf(o) },
            {
              kind: 'field', key: 'fixed', label: '位置固定',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '否', value: 'false' },
                  { label: '是', value: 'true' },
                ],
              },
            },
          ],
        },
        {
          title: '样式',
          children: [
            // 按相关性分组：条码本身 → 明文文字 → 颜色 → 对齐 → 层级与旋转
            { kind: 'field', key: 'barColor', label: '条码颜色', control: { type: 'color' } },
            { kind: 'field', key: 'fontFamily', label: '字体', control: { type: 'font' } },
            { kind: 'field', key: 'fontSize', label: '字体大小', control: { type: 'select', options: fontSizeOptions } },
            { kind: 'field', key: 'fontWeight', label: '字体粗细', control: { type: 'select', options: fontWeightOptions } },
            { kind: 'field', key: 'letterSpacing', label: '字间距', control: { type: 'select', options: letterSpacingOptions } },
            { kind: 'field', key: 'lineHeight', label: '字体行高', control: { type: 'select', options: lineHeightOptions } },
            { kind: 'field', key: 'color', label: '字体颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '背景颜色', control: { type: 'color' } },
            { kind: 'field', key: 'textAlign', label: '左右对齐', control: { type: 'select', options: textAlignOptions } },
            // 上下对齐作用于码图与明文整体在元素框内的位置，由 renderCodeView 统一渲染
            {
              kind: 'field', key: 'textContentVerticalAlign', label: '上下对齐',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '垂直居中', value: 'middle' },
                  { label: '底部', value: 'bottom' },
                ],
              },
            },
            { kind: 'field', key: 'zIndex', label: '元素层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
            { kind: 'field', key: 'rotate', label: '旋转', control: { type: 'number', suffix: 'deg', step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
            {
              kind: 'field', key: 'pageBreak', label: '强制分页',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '是', value: 'true' },
                ],
              },
            },
            {
              kind: 'field', key: 'axis', label: '拖动方向',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '横向', value: 'h' },
                  { label: '竖向', value: 'v' },
                ],
              },
            },
            {
              kind: 'field', key: 'formatter', label: '格式化函数',
              control: { type: 'code', lang: 'js', signature: '(value, options, data) => any' },
            },
            {
              kind: 'field', key: 'styler', label: '样式函数',
              control: { type: 'code', lang: 'js', signature: '(value, options, data) => CSSProperties' },
            },
            {
              kind: 'field', key: 'showInPage', label: '显示规则',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '始终隐藏', value: 'none' },
                  { label: '首页', value: 'first' },
                  { label: '奇数页', value: 'odd' },
                  { label: '偶数页', value: 'even' },
                  { label: '尾页', value: 'last' },
                ],
              },
            },
            {
              kind: 'field', key: 'unShowInPage', label: '隐藏规则',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '首页', value: 'first' },
                  { label: '奇数页', value: 'odd' },
                  { label: '偶数页', value: 'even' },
                  { label: '尾页', value: 'last' },
                ],
              },
            },
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const o = ctx.options;
    const view = renderCodeView({
      text: valueText(ctx),
      kind: 'barcode',
      // 空串=「默认」（参照默认项 value=""），回落 code128
      symbology: String(o.barcodeType || 'code128'),
      scale: num(o.barWidth, 1),
      barcolor: o.barColor === undefined ? undefined : String(o.barColor),
      hideTitle: hiddenOf(o),
      barTextMode: o.barTextMode === undefined ? undefined : String(o.barTextMode),
      autoWidth: isAutoWidth(o.barAutoWidth),
      width: ctx.width,
      height: ctx.height,
      fontSize: num(o.fontSize, 10),
      lineHeight: num(o.lineHeight, 0),
      textAlign: String(o.textAlign ?? 'center'),
      fontWeight: o.fontWeight as string | number | undefined,
      letterSpacing: num(o.letterSpacing, 0),
      plainColor: o.color === undefined ? undefined : String(o.color),
      textVerticalAlign: o.textContentVerticalAlign === undefined ? undefined : String(o.textContentVerticalAlign),
      style: ctx.style,
    });
    return { html: view.html, ...(view.width ? { width: view.width as typeof ctx.width } : {}) };
  },
});

/** 二维码元素 */
export const qrcodeElement = defineElement({
  type: 'qrcode',
  name: '二维码',
  group: '基础',
  defaultOptions: { qrcodeType: '' },
  schema: [
    // 3 Tab：基础 / 样式 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'title', label: '标题', control: { type: 'text' }, row: true },
            { kind: 'field', key: 'field', label: '字段名', control: { type: 'field-picker' } },
            { kind: 'field', key: 'testData', label: '测试数据', control: { type: 'text', placeholder: '仅字段名称存在时有效' }, row: true },
            {
              kind: 'field', key: 'qrcodeType', label: '二维码类型',
              control: {
                type: 'select', options: QRCODE_TYPE_OPTIONS,
              },
            },
            { kind: 'field', key: 'qrCodeLevel', label: '二维码容错率', control: { type: 'select', options: qrCodeLevelOptions } },
            {
              kind: 'field', key: 'hideTitle', label: '标题显示隐藏',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '显示', value: 'false' },
                  { label: '隐藏', value: 'true' },
                ],
              },
            },
            {
              kind: 'field', key: 'fixed', label: '位置固定',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '否', value: 'false' },
                  { label: '是', value: 'true' },
                ],
              },
            },
          ],
        },
        {
          title: '样式',
          children: [
            // 按相关性分组：二维码本身 → 明文文字 → 颜色 → 对齐 → 层级与旋转
            { kind: 'field', key: 'barColor', label: '条码颜色', control: { type: 'color' } },
            { kind: 'field', key: 'fontFamily', label: '字体', control: { type: 'font' } },
            { kind: 'field', key: 'fontSize', label: '字体大小', control: { type: 'select', options: fontSizeOptions } },
            { kind: 'field', key: 'fontWeight', label: '字体粗细', control: { type: 'select', options: fontWeightOptions } },
            { kind: 'field', key: 'letterSpacing', label: '字间距', control: { type: 'select', options: letterSpacingOptions } },
            { kind: 'field', key: 'lineHeight', label: '字体行高', control: { type: 'select', options: lineHeightOptions } },
            { kind: 'field', key: 'color', label: '字体颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '背景颜色', control: { type: 'color' } },
            { kind: 'field', key: 'textAlign', label: '左右对齐', control: { type: 'select', options: textAlignOptions } },
            // 上下对齐作用于码图与明文整体在元素框内的位置，由 renderCodeView 统一渲染
            {
              kind: 'field', key: 'textContentVerticalAlign', label: '上下对齐',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '垂直居中', value: 'middle' },
                  { label: '底部', value: 'bottom' },
                ],
              },
            },
            { kind: 'field', key: 'zIndex', label: '元素层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
            { kind: 'field', key: 'rotate', label: '旋转', control: { type: 'number', suffix: 'deg', step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
            {
              kind: 'field', key: 'pageBreak', label: '强制分页',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '是', value: 'true' },
                ],
              },
            },
            {
              kind: 'field', key: 'axis', label: '拖动方向',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '横向', value: 'h' },
                  { label: '竖向', value: 'v' },
                ],
              },
            },
            {
              kind: 'field', key: 'formatter', label: '格式化函数',
              control: { type: 'code', lang: 'js', signature: '(value, options, data) => any' },
            },
            {
              kind: 'field', key: 'styler', label: '样式函数',
              control: { type: 'code', lang: 'js', signature: '(value, options, data) => CSSProperties' },
            },
            {
              kind: 'field', key: 'showInPage', label: '显示规则',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '始终隐藏', value: 'none' },
                  { label: '首页', value: 'first' },
                  { label: '奇数页', value: 'odd' },
                  { label: '偶数页', value: 'even' },
                  { label: '尾页', value: 'last' },
                ],
              },
            },
            {
              kind: 'field', key: 'unShowInPage', label: '隐藏规则',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '首页', value: 'first' },
                  { label: '奇数页', value: 'odd' },
                  { label: '偶数页', value: 'even' },
                  { label: '尾页', value: 'last' },
                ],
              },
            },
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const o = ctx.options;
    const view = renderCodeView({
      text: valueText(ctx),
      kind: 'qrcode',
      // 空串=「默认」（参照默认项 value=""），回落 qrcode
      symbology: String(o.qrcodeType || 'qrcode'),
      barcolor: o.barColor === undefined ? undefined : String(o.barColor),
      level: o.qrCodeLevel,
      hideTitle: hiddenOf(o),
      /**
       * 明文行「标题:码值」。
       *
       * 标题拼接为 `titleText = title ? title + (text ? ':' : '') : ''`，用半角冒号。
       * 标题同样走 `options.title || printElementType.title`，模板里通常只有后者。
       * 码图约定使用半角冒号。
       */
      label: elementTitle(ctx) && !hiddenOf(o) ? `${elementTitle(ctx)}:` : '',
      width: ctx.width,
      height: ctx.height,
      fontSize: num(o.fontSize, 10),
      lineHeight: num(o.lineHeight, 0),
      textAlign: String(o.textAlign ?? 'center'),
      fontWeight: o.fontWeight as string | number | undefined,
      letterSpacing: num(o.letterSpacing, 0),
      plainColor: o.color === undefined ? undefined : String(o.color),
      textVerticalAlign: o.textContentVerticalAlign === undefined ? undefined : String(o.textContentVerticalAlign),
      style: ctx.style,
    });
    return { html: view.html };
  },
});
