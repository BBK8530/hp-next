import { defineElement, elementTitle, escapeHtml, LINE_RATIO, type RenderContext } from '@hp/core';
import { isAutoWidth, renderCodeView } from './code-view.js';
import { applyUpperCase } from './uppercase.js';
import {
  barTextModeOptions,
  barWidthOptions,
  borderWidthOptions,
  fitOptions,
  paddingOptions,
  fontSizeOptions,
  fontWeightOptions,
  letterSpacingOptions,
  lineHeightOptions,
  qrCodeLevelOptions,
  textAlignOptions,
  textBorderOptions,
} from './legacy-controls.js';

const n = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

/** 参照的 dateFormat 记号：yyyy/yy、MM/M、dd/d、HH/H、mm/m、ss/s */
function formatDateTime(value: unknown, format?: string): string {
  const text = value === undefined || value === null ? '' : String(value);
  if (!text) return text;
  const d = value instanceof Date ? value : new Date(text);
  if (Number.isNaN(d.getTime())) return text;
  const pad = (v: number) => String(v).padStart(2, '0');
  const parts: Record<string, string> = {
    yyyy: String(d.getFullYear()),
    yy: pad(d.getFullYear() % 100),
    MM: pad(d.getMonth() + 1),
    dd: pad(d.getDate()),
    HH: pad(d.getHours()),
    mm: pad(d.getMinutes()),
    ss: pad(d.getSeconds()),
    M: String(d.getMonth() + 1),
    d: String(d.getDate()),
    H: String(d.getHours()),
    m: String(d.getMinutes()),
    s: String(d.getSeconds()),
  };
  const f = format && format.trim() ? format : 'yyyy-MM-dd HH:mm:ss';
  return f.replace(/yyyy|yy|MM|dd|HH|mm|ss|M|d|H|m|s/g, (token) => parts[token] ?? token);
}

/** dataType 的格式化：只在声明了类型时改变值，其他情况原样输出 */
function formatDataType(value: unknown, spec: unknown): unknown {
  if (!spec || typeof spec !== 'object') return value;
  const { dataType, format } = spec as Record<string, unknown>;
  if (dataType === 'datetime') return formatDateTime(value, typeof format === 'string' ? format : undefined);
  if (dataType === 'boolean') {
    const pair = String(format ?? 'true:false').split(':');
    const yes = pair[0] || 'true';
    const no = pair.length > 1 ? pair[1] : 'false';
    const v = String(value ?? '').toLowerCase();
    if (v === 'true' || v === '1' || v === 'yes') return yes;
    if (v === 'false' || v === '0' || v === 'no') return no;
    return value;
  }
  return value;
}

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
     * 9pt：文本字号的默认值。
     * 渲染写死 inline 字号，默认值取该声明值。
     */
    fontSize: 9,
    fontWeight: '400',
    textAlign: 'left',
    color: '#000000',
    // 上下对齐不设默认值：与参照一致，新建文本默认顶部对齐；要居中/底部由用户显式选
  },
  schema: [
    // 4 Tab：基础 / 样式 / 边框 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            // 文本元素的「标题」：未绑定字段时 title 就是显示的静态文字；
            // 绑定字段后 title 退化为前缀（如「订单编号：」），这里用 textarea。
            { kind: 'field', key: 'title', label: '标题', control: { type: 'textarea', placeholder: '请输入标题' } },
            { kind: 'field', key: 'field', label: '字段名', control: { type: 'field-picker' } },
            { kind: 'field', key: 'testData', label: '测试数据', control: { type: 'text', placeholder: '仅字段名称存在时有效' }, row: true },
            // 位置坐标/宽高大小在此显式声明，compat 注入会按 key 去重，不会再追加到末尾。
            { kind: 'custom', key: 'coordinate', label: '位置坐标', component: { kind: 'coordinate' } },
            { kind: 'custom', key: 'widthHeight', label: '宽高大小', component: { kind: 'widthHeight' } },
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
            // 按相关性分组：数据类型 → 字体组 → 颜色组 → 对齐组 → 排版（修饰/换行）→ 层级与旋转
            { kind: 'custom', key: 'dataType', label: '数据类型', component: { kind: 'dataType' } },
            { kind: 'field', key: 'fontFamily', label: '字体', control: { type: 'font' } },
            { kind: 'field', key: 'fontSize', label: '字体大小', control: { type: 'select', options: fontSizeOptions } },
            { kind: 'field', key: 'fontWeight', label: '字体粗细', control: { type: 'select', options: fontWeightOptions } },
            { kind: 'field', key: 'letterSpacing', label: '字间距', control: { type: 'select', options: letterSpacingOptions } },
            {
              kind: 'field', key: 'lineHeight', label: '字体行高',
              control: { type: 'select', options: lineHeightOptions },
            },
            {
              kind: 'field', key: 'textDecoration', label: '文本修饰',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '下划线', value: 'underline' },
                  { label: '上划线', value: 'overline' },
                  { label: '穿梭线', value: 'line-through' },
                ],
              },
            },
            { kind: 'field', key: 'color', label: '字体颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '背景颜色', control: { type: 'color' } },
            { kind: 'field', key: 'textAlign', label: '左右对齐', control: { type: 'select', options: textAlignOptions } },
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
            { kind: 'field', key: 'zIndex', label: '元素层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
            // 显式声明旋转，避免 compat 注入顺序变化影响面板排列
            { kind: 'field', key: 'rotate', label: '旋转', control: { type: 'number', suffix: 'deg', step: 1 } },
          ],
        },
        {
          title: '边框',
          children: [
            // 参照里「边框设置」是本 Tab 的分组标题，下面才是具体边框项
            { kind: 'custom', key: 'optionsGroup', label: '边框设置', component: { kind: 'optionsGroup' } },
            {
              kind: 'field', key: 'borderLeft', label: '左边框',
              control: { type: 'select', options: textBorderOptions },
            },
            {
              kind: 'field', key: 'borderTop', label: '上边框',
              control: { type: 'select', options: textBorderOptions },
            },
            {
              kind: 'field', key: 'borderRight', label: '右边框',
              control: { type: 'select', options: textBorderOptions },
            },
            {
              kind: 'field', key: 'borderBottom', label: '下边框',
              control: { type: 'select', options: textBorderOptions },
            },
            { kind: 'field', key: 'borderWidth', label: '边框大小', control: { type: 'select', options: borderWidthOptions } },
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
              kind: 'field', key: 'textType', label: '打印类型',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '文本', value: 'text' },
                  { label: '条形码', value: 'barcode' },
                  { label: '二维码', value: 'qrcode' },
                ],
              },
            },
            {
              // 写出参照大写 value（CODE128A/UPC/ITF…），旧引擎直接可读；
              // 本引擎 codeSvg 的 norm() 会把大写归一为小写再查别名表，两种写法都兼容。
              kind: 'field', key: 'barcodeMode', label: '条形码格式',
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: 'CODE128A', value: 'CODE128A' },
                  { label: 'CODE128B', value: 'CODE128B' },
                  { label: 'CODE128C', value: 'CODE128C' },
                  { label: 'CODE39', value: 'CODE39' },
                  { label: 'EAN-13', value: 'EAN13' },
                  { label: 'EAN-8', value: 'EAN8' },
                  { label: 'EAN-5', value: 'EAN5' },
                  { label: 'EAN-2', value: 'EAN2' },
                  { label: 'UPC（A）', value: 'UPC' },
                  { label: 'ITF', value: 'ITF' },
                  { label: 'ITF-14', value: 'ITF14' },
                  { label: 'MSI', value: 'MSI' },
                  { label: 'MSI10', value: 'MSI10' },
                  { label: 'MSI11', value: 'MSI11' },
                  { label: 'MSI1010', value: 'MSI1010' },
                  { label: 'MSI1110', value: 'MSI1110' },
                  { label: 'Pharmacode', value: 'Pharmacode' },
                ],
              },
            },
            { kind: 'field', key: 'barTextMode', label: '条码文本模式', control: { type: 'select', options: barTextModeOptions } },
            { kind: 'field', key: 'barWidth', label: '条码宽度', control: { type: 'select', options: barWidthOptions } },
            {
              kind: 'field', key: 'barAutoWidth', label: '条码自动增宽',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '自动', value: 'true' },
                  { label: '不自动', value: 'false' },
                ],
              },
            },
            { kind: 'field', key: 'qrCodeLevel', label: '二维码容错率', control: { type: 'select', options: qrCodeLevelOptions } },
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
            {
              kind: 'field', key: 'upperCase', label: '转大小写', row: true,
              control: {
                type: 'select', options: [
                  { label: '默认', value: '' },
                  { label: '「小写」十点八', value: '0' },
                  { label: '「小写」一十点八', value: '1' },
                  { label: '「大写」拾点捌', value: '2' },
                  { label: '「大写」壹拾点捌', value: '3' },
                  { label: '「金额」人民币拾元捌角', value: '4' },
                  { label: '「金额」人民币壹拾元捌角', value: '5' },
                  { label: '「金额」人民币壹拾元捌角零分', value: '6' },
                  { label: '「金额」壹拾元捌角零分', value: '7' },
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
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const o = ctx.options;
    const raw = formatDataType(ctx.value, o.dataType);

    /**
     * text 元素可通过 textType 直接画条码/二维码。
     *
     * 这条路走的是 JsBarcode / QRCode.js，属性名与独立的 barcode / qrcode 控件不同：
     *   格式 → `barcodeMode`（默认 CODE128），不是 `barcodeType`
     *   颜色 → `color`（文本颜色，码色与明文同色），未设时用 #000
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
        // 按打印格式分流：条码设置不能漏进二维码，否则码型仍是 code128，
        // 二维码分支会拿条码 bcid 去生成，输出扁长条码或直接失败。
        symbology:
          textType === 'qrcode'
            ? String(o.qrcodeType ?? 'qrcode')
            : String(o.barcodeType ?? o.barcodeMode ?? 'code128'),
        scale: n(o.barWidth, 1),
        barcolor: String(o.color ?? '#000000'),
        level: o.qrCodeLevel,
        hideTitle: !!o.hideTitle,
        barTextMode: o.barTextMode === undefined ? undefined : String(o.barTextMode),
        /**
         * **这条路径没有标题前缀**。`updateTargetText` 在 textType=barcode/qrcode 时
         * 只把码值塞进 `.hibarcode_displayValue` / `.hiqrcode_displayValue`，
         * 标题一个字都不打；独立的 qrcode 控件才会输出「标题:码值」。
         */
        label: '',
        autoWidth: isAutoWidth(o.barAutoWidth),
        width: ctx.width,
        height: ctx.height,
        fontSize: n(o.fontSize, 9),
        lineHeight: n(o.lineHeight, 0),
        textAlign: String(o.textAlign ?? 'center'),
        // 明文样式：面板给了控件就要生效（bwip 只认字体大小，不受这三个影响）
        fontWeight: o.fontWeight as string | number | undefined,
        letterSpacing: n(o.letterSpacing, 0),
        plainColor: o.color === undefined ? undefined : String(o.color),
        textVerticalAlign: o.textContentVerticalAlign === undefined ? undefined : String(o.textContentVerticalAlign),
        style: ctx.style,
      });
      return { html: view.html, ...(view.width ? { width: view.width as typeof ctx.width } : {}) };
    }

    const rawValue = raw === undefined || raw === null ? '' : String(raw);
    // upperCase：数字转中文大写/金额（0-7 档），对 formatter 之后的文本生效
    const value = String(applyUpperCase(o.upperCase, rawValue) ?? '');
    // 标题可能是元素自己的，也可能只在 printElementType 上
    const title = elementTitle(ctx).replace(/[\r\n\t]/g, '');
    const bound = typeof o.field === 'string' && o.field.trim() !== '';

    /**
     * 标题的两种角色：
     *   - 绑了字段：标题是前缀「标题：」，`hideTitle` 可关掉；正文是字段值。
     *     判据是有没有绑字段，值空时照样打「标题：」。
     *   - 没绑字段：标题就是内容，`hideTitle` 不起作用
     *     （「订单备注」即使 hideTitle 仍输出，隐藏会变成空白）。
     * 两种情况都会按 upperCase 做大小写转换。
     */
    const text = bound ? value : title;
    const showTitle = bound && !!title && !o.hideTitle;
    // 空值/缺失都不加垂直对齐样式（顶部），与参照一致；middle/bottom 才居中/底部
    const vAlign = String(o.textContentVerticalAlign ?? '');

    /**
     * `lineHeight` 的单位是 **pt**，不是倍数，下拉框取值 6pt…36pt。
     * 未设置时按 9.75pt / 9pt 比例计算。
     */
    const fontSize = n(o.fontSize, 9);
    const lh = n(o.lineHeight, 0) || fontSize * LINE_RATIO;
    // 字间距同样是 pt，0.75pt 步进
    const ls = n(o.letterSpacing, 0);
    /**
     * 两端对齐：参照实现给 text-align:justify 同时补 text-align-last 与
     * text-justify（最后一行也拉满）。本工程容器是 display:flex，内部 span 默认
     * shrink-to-fit，text-align 对它不产生视觉作用——所以 justify 时让 span
     * flex:1 占满整行，两端空白才会被拉开；其它档位保持原结构不变。
     */
    const isJustify = String(o.textAlign ?? '') === 'justify';

    /**
     * text-decoration 必须落在真正包住文字的 span 上。
     *
     * 外层 .hp-el-text 虽然有这条声明（elementBoxStyleOf → boxStyleOf），但本工程
     * 文本容器是 display:flex，span 作为 flex item 会被 blockify，CSS 文字装饰
     * 不向 flex item 传播——结果是参照有上/下划线、本工程整条消失。
     * 这里直接按 options 给 span 补上（span 自身的装饰会画到它和它的内联子元素）。
     */
    const deco = String(o.textDecoration ?? '').trim();
    const decoDecls = deco ? [`text-decoration:${deco}`] : [];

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
      // join 用分号连接，这里必须是单条声明，不能带尾分号（否则与 ctx.style 粘连）
      isJustify ? 'text-align-last:justify' : '',
      isJustify ? 'text-justify:distribute-all-lines' : '',
      ctx.style,
    ]
      .filter(Boolean)
      .join(';');

    const titleHtml = showTitle ? `<span class="hp-text-title">${escapeHtml(title)}：</span>` : '';
    const spanCss = [isJustify ? 'flex:1;width:100%' : '', ...decoDecls].filter(Boolean).join(';');
    const spanStyle = spanCss ? ` style="${spanCss}"` : '';
    /**
     * 内容容器打印态不裁剪：行高变大、文字超出声明高度时，参照让文字自然溢出
     * 继续显示，本工程此前固定 overflow:hidden 会把超出的行裁掉。设计态仍裁剪，
     * 让元素盒高度约束可见（编辑时不会溢出干扰拖拽）。text-decoration 档位始终
     * 保持 visible，装饰线才不会被切。
     */
    const overflow = deco || !ctx.design ? 'visible' : 'hidden';
    return {
      html: `<div class="hp-text" style="width:100%;height:100%;overflow:${overflow};${style}"><span${spanStyle}>${titleHtml}${escapeHtml(text)}</span></div>`,
    };
  },
});
