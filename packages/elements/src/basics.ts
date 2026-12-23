import { defineElement, escapeHtml, type RenderContext, type SchemaNode } from '@hp/core';
import { borderStyleOptions, borderWidthOptions, fitOptions } from './legacy-controls.js';

const n = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

export const imageElement = defineElement({
  type: 'image',
  name: '图片',
  group: '基础',
  // 参照图片默认不设 object-fit（即 fill 拉伸填满）；显式设 fit 才写 object-fit
  defaultOptions: {},
  schema: [
    // 3 Tab：基础 / 样式 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'field', label: '字段名', control: { type: 'field-picker' } },
            { kind: 'field', key: 'src', label: '图片地址', control: { type: 'text', placeholder: 'https:// 或 base64' }, row: true },
            { kind: 'field', key: 'fit', label: '图片缩放', control: { type: 'select', options: fitOptions } },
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
            { kind: 'field', key: 'borderRadius', label: '边框圆角', control: { type: 'number', suffix: 'pt', min: 0, max: 100, step: 0.5 } },
            { kind: 'field', key: 'zIndex', label: '元素层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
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
              control: { type: 'code', lang: 'js', signature: '(value, options, data) => string' },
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
    /**
     * 图片地址支持静态 src 与字段绑定两条路：绑了字段就用字段值，没绑就用 src。
     * formatter 对两种情况都生效，是同步取值的最后一道处理。
     *
     * `resolveImageSrc` 异步解析出的地址优先级最高（已取代原始地址，不再重复套 formatter）；
     * 钩子未配置或解析失败时，自动改用下面的同步方式。
     */
    let src = ctx.resolvedImageSrc ?? '';
    if (!src) {
      const bound = typeof o.field === 'string' && o.field.trim() !== '';
      src = bound ? String(ctx.value ?? '') : String(o.src ?? '');
      if (!bound) {
        // 绑了字段时，layout 的预取阶段已经把 formatter 应用过一次，这里不能再套一遍
        const fn = typeof o.formatter === 'string' ? ctx.compile?.(o.formatter) : undefined;
        if (fn) {
          try {
            src = String(fn(o.src ?? '', o, ctx.data) ?? src);
          } catch {
            /* 格式化失败就退回原始 src，不阻断打印 */
          }
        }
      }
    }
    if (!src) {
      return { html: `<div style="width:100%;height:100%;border:1px dashed #bbb;color:#999;font-size:8pt;display:flex;align-items:center;justify-content:center">无图片</div>` };
    }
    const fit = String(o.fit ?? '');
    // 参照仅在 options.fit 存在时写 object-fit，默认留空由浏览器按 fill 处理
    const fitCss = fit ? `object-fit:${fit};` : '';
    // borderRadius 是图片圆角（pt）
    const radius = n(o.borderRadius, 0);
    const round = radius > 0 ? `border-radius:${radius}pt;` : '';
    return {
      html: `<img src="${escapeHtml(src)}" style="width:100%;height:100%;${fitCss}${round}${ctx.style}" alt="" />`,
    };
  },
});

function border(style: string, width: number, color: string, side: string) {
  return `border-${side}:${width}pt ${style} ${color}`;
}

export const lineElement = defineElement({
  type: 'hline',
  name: '横线',
  group: '基础',
  defaultOptions: { borderStyle: 'solid', borderWidth: 0.75, borderColor: '#000000' },
  schema: [
    // 3 Tab：基础 / 样式 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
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
            {
              kind: 'field', key: 'borderWidth', label: '线宽',
              control: { type: 'select', options: borderWidthOptions },
            },
            { kind: 'field', key: 'borderStyle', label: '样式', control: { type: 'select', options: borderStyleOptions } },
            { kind: 'field', key: 'borderColor', label: '颜色', control: { type: 'color' } },
            { kind: 'field', key: 'zIndex', label: '元素层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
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
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const o = ctx.options;
    // 参照：横线画在元素框上边缘（border-top），不做中点偏移
    return {
      html: `<div style="width:100%;height:100%;box-sizing:border-box;${border(String(o.borderStyle ?? 'solid'), n(o.borderWidth, 0.75), String(o.borderColor ?? '#000'), 'top')};${ctx.style}"></div>`,
    };
  },
});

export const vlineElement = defineElement({
  type: 'vline',
  name: '竖线',
  group: '基础',
  defaultOptions: { borderStyle: 'solid', borderWidth: 0.75, borderColor: '#000000' },
  schema: [
    // 3 Tab：基础 / 样式 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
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
            {
              kind: 'field', key: 'borderWidth', label: '线宽',
              control: { type: 'select', options: borderWidthOptions },
            },
            { kind: 'field', key: 'borderStyle', label: '样式', control: { type: 'select', options: borderStyleOptions } },
            { kind: 'field', key: 'borderColor', label: '颜色', control: { type: 'color' } },
            { kind: 'field', key: 'zIndex', label: '元素层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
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
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const o = ctx.options;
    return {
      html: `<div style="width:100%;height:100%;box-sizing:border-box;${border(String(o.borderStyle ?? 'solid'), n(o.borderWidth, 0.75), String(o.borderColor ?? '#000'), 'left')};${ctx.style}"></div>`,
    };
  },
});


export const rectElement = defineElement({
  type: 'rect',
  name: '矩形',
  group: '基础',
  // 参照 rect/oval 默认不写 borderWidth（undefined），渲染交给 CSS 默认；
  // 本引擎渲染时用 n(...,1) 补默认值，保持视觉一致，只是模板 JSON 不再显式写该键
  defaultOptions: { borderStyle: 'solid', borderColor: '#000000' },
  schema: [
    // 3 Tab：基础 / 样式 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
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
            {
              kind: 'field', key: 'borderWidth', label: '线宽',
              control: { type: 'select', options: borderWidthOptions },
            },
            { kind: 'field', key: 'borderStyle', label: '样式', control: { type: 'select', options: borderStyleOptions } },
            { kind: 'field', key: 'borderColor', label: '颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '背景颜色', control: { type: 'color' } },
            { kind: 'field', key: 'zIndex', label: '元素层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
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
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const o = ctx.options;
    const bw = n(o.borderWidth, 1);
    const bs = String(o.borderStyle ?? 'solid');
    const bc = String(o.borderColor ?? '#000');
    return {
      html: `<div style="width:100%;height:100%;box-sizing:border-box;border:${bw}pt ${bs} ${bc};${ctx.style}"></div>`,
    };
  },
});

export const ovalElement = defineElement({
  type: 'oval',
  name: '椭圆',
  group: '基础',
  // 参照 rect/oval 默认不写 borderWidth（undefined），渲染交给 CSS 默认；
  // 本引擎渲染时用 n(...,1) 补默认值，保持视觉一致，只是模板 JSON 不再显式写该键
  defaultOptions: { borderStyle: 'solid', borderColor: '#000000' },
  schema: [
    // 3 Tab：基础 / 样式 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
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
            {
              kind: 'field', key: 'borderWidth', label: '线宽',
              control: { type: 'select', options: borderWidthOptions },
            },
            { kind: 'field', key: 'borderStyle', label: '样式', control: { type: 'select', options: borderStyleOptions } },
            { kind: 'field', key: 'borderColor', label: '颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '背景颜色', control: { type: 'color' } },
            { kind: 'field', key: 'zIndex', label: '元素层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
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
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const o = ctx.options;
    const bw = n(o.borderWidth, 1);
    const bs = String(o.borderStyle ?? 'solid');
    const bc = String(o.borderColor ?? '#000');
    return {
      html: `<div style="width:100%;height:100%;box-sizing:border-box;border:${bw}pt ${bs} ${bc};border-radius:50%;${ctx.style}"></div>`,
    };
  },
});

/**
 * html 元素：什么都能装的备选。
 * value 来自 field 或 formatter —— formatter 返回的字符串/DOM 节点在 layout 阶段已经归一化，
 * 这里按「受信任 HTML」直接插入。
 */
export const htmlElement = defineElement({
  type: 'html',
  name: 'HTML',
  group: '基础',
  schema: [
    // 3 Tab：基础 / 样式 / 高级
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            // 绑定字段后 formatter 的 value 参数拿到该字段值；画布用 testData 预览。
            { kind: 'field', key: 'field', label: '字段名', control: { type: 'field-picker' } },
            { kind: 'field', key: 'testData', label: '测试数据', control: { type: 'text', placeholder: '仅字段名称存在时有效' }, row: true },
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
              kind: 'field', key: 'fixed', label: '位置固定',
              control: {
                type: 'select', valueType: 'boolean', options: [
                  { label: '默认', value: '' },
                  { label: '否', value: 'false' },
                  { label: '是', value: 'true' },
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
        {
          title: '样式',
          children: [
            { kind: 'field', key: 'zIndex', label: '元素层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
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
              control: { type: 'code', lang: 'js', signature: '(value, options, data) => string' },
            },
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const raw = ctx.value;
    const html = raw === undefined || raw === null ? '' : String(raw);
    return { html: `<div style="width:100%;height:100%;overflow:hidden;${ctx.style}">${html}</div>` };
  },
});
