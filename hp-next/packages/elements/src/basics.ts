import { defineElement, escapeHtml, type RenderContext, type SchemaNode } from '@hp/core';

const n = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

export const imageElement = defineElement({
  type: 'image',
  name: '图片',
  group: '基础',
  defaultOptions: { fit: 'contain' },
  schema: [
    // 对齐旧设计器 3 Tab：基础 / 样式 / 高级（hiprint.config.js image.tabs）
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'field', label: '绑定字段', control: { type: 'field-picker' } },
            { kind: 'field', key: 'src', label: '图片地址', control: { type: 'text', placeholder: 'https:// 或 base64' } },
            {
              kind: 'field', key: 'fit', label: '填充方式',
              control: {
                type: 'select', options: [
                  { label: '完整显示', value: 'contain' },
                  { label: '铺满裁切', value: 'cover' },
                  { label: '拉伸', value: 'fill' },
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
            { kind: 'field', key: 'borderRadius', label: '圆角', control: { type: 'number', suffix: 'pt', min: 0, max: 100, step: 0.5 } },
            { kind: 'field', key: 'zIndex', label: '层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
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
    const src = String(ctx.options.src ?? '');
    if (!src) {
      return { html: `<div style="width:100%;height:100%;border:1px dashed #bbb;color:#999;font-size:8pt;display:flex;align-items:center;justify-content:center">无图片</div>` };
    }
    const fit = String(ctx.options.fit ?? 'contain');
    // 旧引擎 borderRadius 是图片圆角（pt）
    const radius = n(ctx.options.borderRadius, 0);
    const round = radius > 0 ? `border-radius:${radius}pt;` : '';
    return {
      html: `<img src="${escapeHtml(src)}" style="width:100%;height:100%;object-fit:${fit};${round}${ctx.style}" alt="" />`,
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
    // 对齐旧设计器 3 Tab：基础 / 样式 / 高级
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
            {
              kind: 'field', key: 'borderWidth', label: '线宽',
              control: { type: 'number', suffix: 'pt', min: 0.1, max: 10, step: 0.25 },
            },
            {
              kind: 'field', key: 'borderStyle', label: '线型',
              control: {
                type: 'select', options: [
                  { label: '实线', value: 'solid' },
                  { label: '虚线', value: 'dashed' },
                  { label: '点线', value: 'dotted' },
                ],
              },
            },
            { kind: 'field', key: 'borderColor', label: '颜色', control: { type: 'color' } },
            { kind: 'field', key: 'zIndex', label: '层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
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
    // 旧引擎把线画在元素垂直中点，这里保持一致
    return {
      html: `<div style="width:100%;height:100%;box-sizing:border-box;${border(String(o.borderStyle ?? 'solid'), n(o.borderWidth, 0.75), String(o.borderColor ?? '#000'), 'top')};transform:translateY(50%);${ctx.style}"></div>`,
    };
  },
});

export const vlineElement = defineElement({
  type: 'vline',
  name: '竖线',
  group: '基础',
  defaultOptions: { borderStyle: 'solid', borderWidth: 0.75, borderColor: '#000000' },
  schema: [
    // 对齐旧设计器 3 Tab：基础 / 样式 / 高级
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
            {
              kind: 'field', key: 'borderWidth', label: '线宽',
              control: { type: 'number', suffix: 'pt', min: 0.1, max: 10, step: 0.25 },
            },
            {
              kind: 'field', key: 'borderStyle', label: '线型',
              control: {
                type: 'select', options: [
                  { label: '实线', value: 'solid' },
                  { label: '虚线', value: 'dashed' },
                  { label: '点线', value: 'dotted' },
                ],
              },
            },
            { kind: 'field', key: 'borderColor', label: '颜色', control: { type: 'color' } },
            { kind: 'field', key: 'zIndex', label: '层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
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
      html: `<div style="width:100%;height:100%;box-sizing:border-box;${border(String(o.borderStyle ?? 'solid'), n(o.borderWidth, 0.75), String(o.borderColor ?? '#000'), 'left')};transform:translateX(50%);${ctx.style}"></div>`,
    };
  },
});


export const rectElement = defineElement({
  type: 'rect',
  name: '矩形',
  group: '基础',
  defaultOptions: { borderStyle: 'solid', borderWidth: 1, borderColor: '#000000' },
  schema: [
    // 对齐旧设计器 3 Tab：基础 / 样式 / 高级（hiprint.config.js rect/oval.tabs）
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
            {
              kind: 'field', key: 'borderWidth', label: '边框宽度',
              control: { type: 'number', suffix: 'pt', min: 0.1, max: 10, step: 0.25 },
            },
            {
              kind: 'field', key: 'borderStyle', label: '线型',
              control: {
                type: 'select', options: [
                  { label: '实线', value: 'solid' },
                  { label: '虚线', value: 'dashed' },
                  { label: '点线', value: 'dotted' },
                ],
              },
            },
            { kind: 'field', key: 'borderColor', label: '边框颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '填充颜色', control: { type: 'color' } },
            { kind: 'field', key: 'zIndex', label: '层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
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
  defaultOptions: { borderStyle: 'solid', borderWidth: 1, borderColor: '#000000' },
  schema: [
    // 对齐旧设计器 3 Tab：基础 / 样式 / 高级（hiprint.config.js rect/oval.tabs）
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
            {
              kind: 'field', key: 'borderWidth', label: '边框宽度',
              control: { type: 'number', suffix: 'pt', min: 0.1, max: 10, step: 0.25 },
            },
            {
              kind: 'field', key: 'borderStyle', label: '线型',
              control: {
                type: 'select', options: [
                  { label: '实线', value: 'solid' },
                  { label: '虚线', value: 'dashed' },
                  { label: '点线', value: 'dotted' },
                ],
              },
            },
            { kind: 'field', key: 'borderColor', label: '边框颜色', control: { type: 'color' } },
            { kind: 'field', key: 'backgroundColor', label: '填充颜色', control: { type: 'color' } },
            { kind: 'field', key: 'zIndex', label: '层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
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
 * html 元素：万能兜底。
 * value 来自 field 或 formatter —— formatter 返回的字符串/DOM 节点在 layout 阶段已经归一化，
 * 这里按「受信任 HTML」直接插入（旧引擎行为一致）。
 */
export const htmlElement = defineElement({
  type: 'html',
  name: 'HTML',
  group: '基础',
  schema: [
    // 对齐旧设计器 3 Tab：基础 / 样式 / 高级（hiprint.config.js rect/oval.tabs）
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
                type: 'select', options: [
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
            { kind: 'field', key: 'zIndex', label: '层级', control: { type: 'number', min: 0, max: 999, step: 1 } },
          ],
        },
        {
          title: '高级',
          children: [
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
              kind: 'field', key: 'formatter', label: 'HTML 生成函数',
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
