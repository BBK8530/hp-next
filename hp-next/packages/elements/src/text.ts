import { defineElement, elementTitle, escapeHtml, LINE_RATIO, type RenderContext } from '@hp/core';
import { isAutoWidth, renderCodeView } from './code-view.js';
import { applyUpperCase } from './uppercase.js';
import {
  borderWidthOptions,
  paddingOptions,
  fontSizeOptions,
  letterSpacingOptions,
  lineHeightOptions,
} from './legacy-controls.js';

const n = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

/**
 * 文本元素。
 *
 * 注意 formatter 已经在 layout 的「预取」阶段求值完毕，所以 render 里的 ctx.value
 * 已经是格式化后的结果 —— render 保持纯函数，不碰代码执行。
 */
export const textElement = defineElement({
  type: 'text',
  name: '文本',
  group: '基础',
  defaultOptions: {
    /**
     * 9pt：print-lock.css 里 `.hiprint-printElement-text { font-size: 9pt }`。
     * screen 下那条 CSS 不生效，旧引擎会继承 body 的 16px（=12pt）—— 那是草稿，
     * 不是纸面。默认值按纸面定（详见 table.ts 里 build() 的同一段说明）。
     */
    fontSize: 9,
    fontWeight: '400',
    textAlign: 'left',
    color: '#000000',
    textContentVerticalAlign: 'middle',
  },
  schema: [
    // 对齐旧设计器 4 Tab：基础 / 样式 / 边框 / 高级（hiprint.config.js text.tabs）
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            // 文本元素的「文字内容」：未绑定字段时 title 就是显示的静态文字；
            // 绑定字段后 title 退化为前缀（如「订单编号：」）。旧引擎这里就是 textarea（「请输入标题」）。
            { kind: 'field', key: 'title', label: '文字内容', control: { type: 'textarea', placeholder: '未绑定字段时，这里就是显示的文字；绑定字段后作为前缀' } },
            { kind: 'field', key: 'field', label: '绑定字段', control: { type: 'field-picker' } },
            { kind: 'field', key: 'testData', label: '测试数据', control: { type: 'text', placeholder: '仅字段名称存在时有效' } },
            {
              kind: 'field', key: 'hideTitle', label: '标题显示',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '显示', value: 'false' },
                  { label: '隐藏', value: 'true' },
                ],
              },
            },
            {
              kind: 'field', key: 'fixed', label: '位置固定',
              control: {
                type: 'select', options: [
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
            { kind: 'field', key: 'fontFamily', label: '字体', control: { type: 'font' } },
            { kind: 'field', key: 'fontSize', label: '字号', control: { type: 'select', options: fontSizeOptions } },
            {
              kind: 'field', key: 'fontWeight', label: '字重',
              control: {
                type: 'select', options: [
                  { label: '常规', value: '400' },
                  { label: '中粗', value: '600' },
                  { label: '加粗', value: '700' },
                ],
              },
            },
            { kind: 'field', key: 'letterSpacing', label: '字间距', control: { type: 'select', options: letterSpacingOptions } },
            { kind: 'field', key: 'color', label: '颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '背景色', control: { type: 'color' } },
            {
              kind: 'field', key: 'textDecoration', label: '修饰线',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '下划线', value: 'underline' },
                  { label: '删除线', value: 'line-through' },
                  { label: '上划线', value: 'overline' },
                ],
              },
            },
            {
              kind: 'field', key: 'textAlign', label: '左右对齐',
              control: {
                type: 'select', options: [
                  { label: '左', value: 'left' },
                  { label: '中', value: 'center' },
                  { label: '右', value: 'right' },
                  { label: '两端', value: 'justify' },
                ],
              },
            },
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
            {
              kind: 'field', key: 'textContentWrap', label: '文本换行',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '不换行', value: 'nowrap' },
                  { label: '不换行&隐藏', value: 'clip' },
                  { label: '不换行&省略', value: 'ellipsis' },
                ],
              },
            },
            {
              kind: 'field', key: 'lineHeight', label: '行高',
              control: { type: 'select', options: lineHeightOptions },
            },
            { kind: 'field', key: 'zIndex', label: '层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
          ],
        },
        {
          title: '边框',
          children: [
            {
              kind: 'field', key: 'borderLeft', label: '左边框',
              control: {
                type: 'select', options: [
                  { label: '否', value: '' },
                  { label: '实线', value: 'solid' },
                  { label: '虚线', value: 'dotted' },
                  { label: '点线', value: 'dashed' },
                ],
              },
            },
            {
              kind: 'field', key: 'borderTop', label: '上边框',
              control: {
                type: 'select', options: [
                  { label: '否', value: '' },
                  { label: '实线', value: 'solid' },
                  { label: '虚线', value: 'dotted' },
                  { label: '点线', value: 'dashed' },
                ],
              },
            },
            {
              kind: 'field', key: 'borderRight', label: '右边框',
              control: {
                type: 'select', options: [
                  { label: '否', value: '' },
                  { label: '实线', value: 'solid' },
                  { label: '虚线', value: 'dotted' },
                  { label: '点线', value: 'dashed' },
                ],
              },
            },
            {
              kind: 'field', key: 'borderBottom', label: '下边框',
              control: {
                type: 'select', options: [
                  { label: '否', value: '' },
                  { label: '实线', value: 'solid' },
                  { label: '虚线', value: 'dotted' },
                  { label: '点线', value: 'dashed' },
                ],
              },
            },
            { kind: 'field', key: 'borderWidth', label: '边框宽度', control: { type: 'select', options: borderWidthOptions } },
            { kind: 'field', key: 'borderColor', label: '边框颜色', control: { type: 'color' } },
            { kind: 'field', key: 'contentPaddingLeft', label: '左内边距', control: { type: 'select', options: paddingOptions } },
            { kind: 'field', key: 'contentPaddingTop', label: '上内边距', control: { type: 'select', options: paddingOptions } },
            { kind: 'field', key: 'contentPaddingRight', label: '右内边距', control: { type: 'select', options: paddingOptions } },
            { kind: 'field', key: 'contentPaddingBottom', label: '下内边距', control: { type: 'select', options: paddingOptions } },
          ],
        },
        {
          title: '高级',
          children: [
            {
              kind: 'field', key: 'textType', label: '内容类型',
              control: {
                type: 'select', options: [
                  { label: '文本', value: 'text' },
                  { label: '条形码', value: 'barcode' },
                  { label: '二维码', value: 'qrcode' },
                ],
              },
            },
            {
              kind: 'field', key: 'barcodeMode', label: '条码格式',
              control: {
                type: 'select', options: [
                  { label: 'Code128', value: 'code128' },
                  { label: 'Code128A', value: 'code128a' },
                  { label: 'Code128B', value: 'code128b' },
                  { label: 'Code128C', value: 'code128c' },
                  { label: 'Code39', value: 'code39' },
                  { label: 'EAN-13', value: 'ean13' },
                  { label: 'EAN-8', value: 'ean8' },
                  { label: 'EAN-5', value: 'ean5' },
                  { label: 'EAN-2', value: 'ean2' },
                  { label: 'UPC-A', value: 'upc' },
                  { label: 'ITF', value: 'itf' },
                  { label: 'ITF-14', value: 'itf14' },
                  { label: 'MSI', value: 'msi' },
                  { label: 'Pharmacode', value: 'pharmacode' },
                ],
              },
              when: (o) => String(o.textType ?? 'text') === 'barcode',
            },
            {
              kind: 'field', key: 'barWidth', label: '条宽',
              control: {
                type: 'select', options: [
                  { label: '1', value: 1 },
                  { label: '2', value: 2 },
                  { label: '3', value: 3 },
                  { label: '4', value: 4 },
                ],
              },
              when: (o) => String(o.textType ?? 'text') === 'barcode',
            },
            {
              kind: 'field', key: 'barTextMode', label: '明文位置',
              control: {
                type: 'select', options: [
                  { label: '单独文本', value: 'text' },
                  { label: '画进条码', value: 'svg' },
                ],
              },
              when: (o) => String(o.textType ?? 'text') === 'barcode',
            },
            {
              kind: 'field', key: 'barAutoWidth', label: '自动增宽',
              control: { type: 'switch' },
              when: (o) => String(o.textType ?? 'text') === 'barcode',
            },
            {
              kind: 'field', key: 'qrCodeLevel', label: '容错率',
              control: {
                type: 'select', options: [
                  { label: '7% L', value: 1 },
                  { label: '15% M', value: 0 },
                  { label: '25% Q', value: 3 },
                  { label: '30% H', value: 2 },
                ],
              },
              when: (o) => String(o.textType ?? 'text') === 'qrcode',
            },
            {
              kind: 'field', key: 'barColor', label: '码颜色',
              control: { type: 'color' },
              when: (o) => String(o.textType ?? 'text') !== 'text',
            },
            {
              kind: 'field', key: 'upperCase', label: '转中文大写',
              control: {
                type: 'select', options: [
                  { label: '小写 十点八', value: '0' },
                  { label: '小写 一十点八', value: '1' },
                  { label: '大写 拾点捌', value: '2' },
                  { label: '大写 壹拾点捌', value: '3' },
                  { label: '金额 人民币拾元捌角', value: '4' },
                  { label: '金额 人民币壹拾元捌角', value: '5' },
                  { label: '金额 人民币壹拾元捌角零分', value: '6' },
                  { label: '金额 壹拾元捌角零分', value: '7' },
                ],
              },
              when: (o) => String(o.textType ?? 'text') === 'text',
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
              kind: 'field', key: 'pageBreak', label: '强制分页',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '是', value: 'true' },
                ],
              },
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
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const o = ctx.options;
    const raw = ctx.value;

    /**
     * 旧引擎允许 text 元素通过 textType 直接画条码/二维码（template1、template4 都是这种写法）。
     *
     * 这条路走的是 JsBarcode / QRCode.js，属性名与独立的 barcode / qrcode 控件不同：
     *   格式 → `barcodeMode`（默认 CODE128），不是 `barcodeType`
     *   颜色 → `color`（barColor 是控件专用的），未设时用 #000
     *   明文 → `barTextMode === 'text'`（默认）时另起一行 div，`hideTitle` 控制显不显示
     * 这些细节都来自 `updateTargetText()`，由 renderCodeView 统一收口。
     */
    const textType = String(o.textType ?? 'text');
    if (textType === 'barcode' || textType === 'qrcode') {
      // 没有绑定 field 时，码值常写在 title / testData 上（template1 正是如此）
      const source = raw ?? o.testData ?? o.title;
      const value = source === undefined || source === null ? '' : String(source);
      const view = renderCodeView({
        text: value,
        kind: textType === 'qrcode' ? 'qrcode' : 'barcode',
        symbology: String(o.barcodeType ?? o.barcodeMode ?? o.qrcodeType ?? (textType === 'qrcode' ? 'qrcode' : 'code128')),
        scale: n(o.barWidth, 1),
        barcolor: String(o.barColor ?? o.color ?? '#000000'),
        level: o.qrCodeLevel,
        hideTitle: !!o.hideTitle,
        barTextMode: o.barTextMode === undefined ? undefined : String(o.barTextMode),
        /**
         * **这条路径没有标题前缀**。旧引擎 `updateTargetText` 在 textType=barcode/qrcode 时
         * 只把码值塞进 `.hibarcode_displayValue` / `.hiqrcode_displayValue`，
         * 标题一个字都不打（对比独立的 qrcode 控件：那边才有「标题:码值」）。
         * 我们原来给这里也加了「标题：」，于是字符集合凭空多出一段。
         */
        label: '',
        autoWidth: isAutoWidth(o.barAutoWidth),
        width: ctx.width,
        height: ctx.height,
        fontSize: n(o.fontSize, 9),
        lineHeight: n(o.lineHeight, 0),
        textAlign: String(o.textAlign ?? 'center'),
        // 明文样式：面板给了控件就要生效（旧引擎交给 bwip，这三个其实不生效）
        fontWeight: o.fontWeight as string | number | undefined,
        letterSpacing: n(o.letterSpacing, 0),
        plainColor: o.color === undefined ? undefined : String(o.color),
        style: ctx.style,
      });
      return { html: view.html, ...(view.width ? { width: view.width as typeof ctx.width } : {}) };
    }

    const rawValue = raw === undefined || raw === null ? '' : String(raw);
    // upperCase：数字转中文大写/金额（0-7 档），对 formatter 之后的文本生效
    const value = String(applyUpperCase(o.upperCase, rawValue) ?? '');
    // 标题可能是元素自己的，也可能只在 printElementType 上（旧模板的常态）
    const title = elementTitle(ctx).replace(/[\r\n\t]/g, '');
    const bound = typeof o.field === 'string' && o.field.trim() !== '';

    /**
     * 标题的两种角色（旧引擎 `updateTargetText` 逐行对照）：
     *
     * ```js
     * p = this.getField()
     *   ? (getHideTitle() ? "" : (e ? e + "：" : "")) + toUpperCase(upperCase, 值)
     *   : toUpperCase(upperCase, 标题)
     * ```
     *
     *   - **绑了字段**：标题是前缀「标题：」，`hideTitle` 可关掉；正文是字段值。
     *     判据是「有没有绑字段」，**不是「值空不空」** —— 值空时旧引擎照样打「标题：」。
     *   - **没绑字段**：标题**就是内容**，`hideTitle` 不起作用
     *     （template4「订单备注」hideTitle=true 仍输出「订单备注」；
     *       之前我们把它整块隐藏了，纯标题元素会变成空白）。
     *
     * 我们原来用的是 `hasValue`（值非空）去判断，于是 biz-delivery-note 里
     * 客户名称为空的那一联，旧引擎打「客户：」我们打「客户」—— 差一个冒号。
     */
    const text = bound ? value : title;
    const showTitle = bound && !!title && !o.hideTitle;
    const vAlign = String(o.textContentVerticalAlign ?? 'middle');

    /**
     * `lineHeight` 的单位是 **pt**，不是倍数 —— 旧引擎的控件是
     * `t.css("line-height", e + "pt")`，下拉框取值 6pt…36pt（template4 写的是 18）。
     * 早期版本把它当倍数用，`lineHeight: 18` 会变成 18 倍行高，多行文本直接炸开。
     *
     * 未设置时按 print-lock.css 的 9.75pt / 9pt 比例兜底：旧引擎在 print 下显式写了
     * `line-height: 9.75pt`，而浏览器的 `normal` 对 9pt 是 12.8pt —— 差 3pt 会把
     * 居中/底部对齐的文字整体推偏。
     */
    const fontSize = n(o.fontSize, 9);
    const lh = n(o.lineHeight, 0) || fontSize * LINE_RATIO;
    // 字间距同样是 pt（旧引擎 `t.css("letter-spacing", e + "pt")`，0.75pt 步进）
    const ls = n(o.letterSpacing, 0);
    const style = [
      `font-size:${fontSize}pt`,
      `font-weight:${o.fontWeight ?? 400}`,
      `text-align:${o.textAlign ?? 'left'}`,
      `line-height:${lh}pt`,
      ls > 0 ? `letter-spacing:${ls}pt` : '',
      `color:${o.color ?? '#000000'}`,
      `display:flex`,
      `align-items:${vAlign === 'middle' ? 'center' : vAlign === 'bottom' ? 'flex-end' : 'flex-start'}`,
      `justify-content:${o.textAlign === 'center' ? 'center' : o.textAlign === 'right' ? 'flex-end' : 'flex-start'}`,
      ctx.style,
    ]
      .filter(Boolean)
      .join(';');

    const titleHtml = showTitle ? `<span class="hp-text-title">${escapeHtml(title)}：</span>` : '';
    return {
      html: `<div class="hp-text" style="width:100%;height:100%;overflow:hidden;${style}"><span>${titleHtml}${escapeHtml(text)}</span></div>`,
    };
  },
});
