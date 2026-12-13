import { defineElement, escapeHtml, type RenderContext } from '@hp/core';

let seq = 0;

const n = (v: unknown, d: number) => {
  const x = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : d;
};

/** 五角星顶点，用于印章中心 */
function starPath(cx: number, cy: number, outer: number, inner: number) {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (Math.PI / 5) * i - Math.PI / 2;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`);
  }
  return `M${pts.join('L')}Z`;
}

/**
 * 印章组件 —— 本项目的验收锚点。
 *
 * 它是「自定义组件」这个原始痛点的最小证明：整个实现就是下面这个对象，
 * 没有继承任何内部类、没有属性面板控件类、没有 registerItems、没有 eval。
 * 注册后它就应该自动出现在组件库里、可拖入画布、属性面板自动渲染 4 个字段。
 */
export const sealElement = defineElement({
  type: 'seal',
  name: '电子印章',
  group: '自定义',
  defaultOptions: {
    text: '示例科技有限公司',
    color: '#c81e1e',
    star: true,
    bottomText: '合同专用章',
    opacity: 0.92,
  },
  schema: [
    // 与其它元素统一的 Tab 呈现
    {
      kind: 'tabs',
      children: [
        {
          title: '基础',
          children: [
            { kind: 'field', key: 'text', label: '环形文字', control: { type: 'text', maxLength: 24 }, row: true },
            { kind: 'field', key: 'bottomText', label: '横排文字', control: { type: 'text' }, row: true },
            { kind: 'field', key: 'star', label: '显示五角星', control: { type: 'switch' } },
          ],
        },
        {
          title: '样式',
          children: [
            { kind: 'field', key: 'color', label: '印泥颜色', control: { type: 'color' } },
            { kind: 'field', key: 'opacity', label: '不透明度', control: { type: 'number', min: 0, max: 1, step: 0.01 } },
            { kind: 'field', key: 'rotation', label: '旋转', control: { type: 'number', suffix: 'deg', step: 1 } },
          ],
        },
      ],
    },
  ],
  render(ctx: RenderContext) {
    const o = ctx.options;
    const color = String(o.color ?? '#c81e1e');
    const text = String(o.text ?? '');
    const bottom = String(o.bottomText ?? '');
    const opacity = n(o.opacity, 0.92);
    const rotation = n(o.rotation, 0);
    const arcId = `hp-seal-arc-${++seq}`;

    // 环形文字：沿上半圆弧排布，落在内外圈之间。
    // 弧线是文字基线，中文的字身会向外伸出约 0.86 个字号；按外圈内沿
    // (r=45.7) 留 1pt 余量反推字号上限，再按弧长平分字数，长名称自动缩小。
    const arcRadius = 37;
    const arcLength = Math.PI * arcRadius;
    const fontSize = Math.max(4, Math.min(9, Math.floor((arcLength * 0.9) / Math.max(1, text.length + 1))));
    const arcPath = `M ${50 - arcRadius} 50 A ${arcRadius} ${arcRadius} 0 0 1 ${50 + arcRadius} 50`;

    const star = o.star === false ? '' : `<path d="${starPath(50, 52, 13, 5.2)}" fill="${color}"/>`;
    const bottomText = bottom
      ? `<text x="50" y="74" text-anchor="middle" font-size="7.5" font-weight="600" fill="${color}" font-family="SimSun, serif">${escapeHtml(bottom)}</text>`
      : '';

    return {
      html: `<div style="width:100%;height:100%;opacity:${opacity};transform:rotate(${rotation}deg);${ctx.style}">
  <svg viewBox="0 0 100 100" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
    <circle cx="50" cy="50" r="47" fill="none" stroke="${color}" stroke-width="2.6"/>
    <circle cx="50" cy="50" r="33" fill="none" stroke="${color}" stroke-width="0.8"/>
    <defs><path id="${arcId}" d="${arcPath}" fill="none"/></defs>
    <text font-size="${fontSize}" font-weight="700" fill="${color}" font-family="SimSun, serif" letter-spacing="1">
      <textPath href="#${arcId}" startOffset="50%" text-anchor="middle">${escapeHtml(text)}</textPath>
    </text>
    ${star}
    ${bottomText}
  </svg>
</div>`,
    };
  },
});
