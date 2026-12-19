import { describe, expect, it } from 'vitest';
import {
  InlineRunner,
  compileSync,
  codeExample,
  layoutTemplate,
  mmToPt,
  ptToMm,
  defaultRegistry,
  type Template,
} from '@hp/core';
import '@hp/elements';
import { renderTemplate } from '@hp/render-html';

const tpl = (elements: Template['panels'][0]['printElements']): Template => ({
  panels: [{ index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: elements }],
});

describe('单位换算', () => {
  it('A4 高度 297mm = 841.89pt', () => {
    expect(mmToPt(297)).toBeCloseTo(841.89, 2);
  });
  it('往返换算无累积误差', () => {
    expect(ptToMm(mmToPt(123.45))).toBeCloseTo(123.45, 6);
  });
});

describe('代码型属性（formatter / styler）', () => {
  it('编译函数源码，且切断闭包', () => {
    const { fn } = compileSync('function (v) { return v * 2 }');
    expect(fn!(21)).toBe(42);
  });

  it('语法错误不静默，返回 error', () => {
    const res = compileSync('function ( {');
    expect(res.error).toMatch(/编译失败/);
  });

  it('按源码缓存，重复编译只算一次', async () => {
    const runner = new InlineRunner();
    const src = 'function (v) { return "x" + v }';
    const a = await runner.compile([src]);
    const b = await runner.compile([src]);
    expect(runner.size).toBe(1);
    expect(a[0]!(1)).toBe('x1');
    expect(b[0]).toBe(a[0]);
  });

  it('formatter 在渲染前被预取求值，render 只拿结果', async () => {
    const t = tpl([
      {
        options: { left: 10, top: 10, width: 100, height: 20, field: 'n', formatter: 'function (v) { return "合计：" + (v * 2) }' },
        printElementType: { type: 'text' },
      },
    ]);
    const res = await renderTemplate(t, { n: 21 });
    expect(res.html).toContain('合计：42');
    expect(res.codeErrors).toHaveLength(0);
  });

  it('formatter 抛错时记录到具体元素，渲染继续降级为原始值', async () => {
    const t = tpl([
      {
        options: { left: 10, top: 10, width: 100, height: 20, field: 'n', formatter: 'function () { throw new Error("boom") }' },
        printElementType: { type: 'text' },
      },
    ]);
    const res = await renderTemplate(t, { n: 7 });
    expect(res.codeErrors[0]?.key).toBe('0:0');
    expect(res.codeErrors[0]?.error).toContain('boom');
    expect(res.html).toContain('7');
  });

  it('每个代码属性都有示例函数，且都能编译通过', () => {
    const keys = [
      'formatter', 'styler', 'footerFormatter', 'gridColumnsFooterFormatter',
      'groupFormatter', 'groupFooterFormatter', 'groupFieldsFormatter', 'rowStyler',
      'rowsColumnsMerge', 'formatter2', 'styler2', 'stylerHeader',
      'renderFormatter', 'tableSummaryFormatter',
    ];
    for (const key of keys) {
      const example = codeExample(key);
      expect(example, `${key} 缺少示例`).toBeTruthy();
      expect(compileSync(example).error, `${key} 示例无法编译`).toBeUndefined();
    }
  });

  it('示例函数是透明的：formatter 原样返回、styler 空样式、接管型返回中性值', () => {
    const sentinel = { keep: 'me' };
    // formatter 类：返回传入的值（等价没有函数）
    expect(compileSync(codeExample('formatter'))!.fn!(sentinel, {}, {})).toBe(sentinel);
    expect(compileSync(codeExample('formatter2'))!.fn!(sentinel, {}, 0, {})).toBe(sentinel);
    // styler 类：空对象（渲染层视为无样式）
    for (const key of ['styler', 'styler2', 'stylerHeader', 'rowStyler']) {
      expect(compileSync(codeExample(key))!.fn!({}, {}, 0, {}), `${key} 应返回空样式`).toEqual({});
    }
    // 接管型：空串让渲染走默认路径
    for (const key of ['renderFormatter', 'footerFormatter', 'gridColumnsFooterFormatter', 'groupFormatter', 'groupFooterFormatter', 'tableSummaryFormatter']) {
      expect(compileSync(codeExample(key))!.fn!({}, [], {}, [], 0), `${key} 应返回空串`).toBe('');
    }
    // 数组/span 型：中性默认
    expect(compileSync(codeExample('groupFieldsFormatter'))!.fn!([], {})).toEqual([]);
    expect(compileSync(codeExample('rowsColumnsMerge'))!.fn!({}, {}, 0, 0, [], {})).toEqual([1, 1]);
  });

  /**
   * 示例代码的参数名/顺序必须与渲染侧真实调用一致，否则用户照着改函数体就取错值。
   * 真实签名（planGroups）：groupFieldsFormatter(rows, options, printData)、
   * groupFormatter/groupFooterFormatter(colTotal, tableData, printData, groupData, options)。
   */
  it('分组函数示例签名与渲染侧真实调用一致', () => {
    expect(compileSync(codeExample('groupFieldsFormatter'))!.fn!.length).toBe(3);
    for (const key of ['groupFormatter', 'groupFooterFormatter'] as const) {
      const fn = compileSync(codeExample(key))!.fn!;
      expect(fn.length).toBe(5);
    }
    // 用真名调用：第 4 参是 groupData、第 5 参是 options，照签名写就能取到
    const probe = 'function(colTotal, tableData, printData, groupData, options){ return groupData.dept + ":" + options.tag }';
    const fn = compileSync(probe)!.fn!;
    expect(fn(3, [], {}, { dept: '研发' }, { tag: 'x' })).toBe('研发:x');
  });

  it('填入 formatter/styler 示例后渲染结果与不填完全一致', async () => {
    const el = (extra: Record<string, unknown>) => ({
      options: { left: 10, top: 10, width: 100, height: 20, field: 'n', color: '#123456', ...extra },
      printElementType: { type: 'text' },
    });
    const plain = await renderTemplate(tpl([el({})]), { n: '原样文本' });
    const withExample = await renderTemplate(tpl([
      el({ formatter: codeExample('formatter'), styler: codeExample('styler') }),
    ]), { n: '原样文本' });
    expect(withExample.codeErrors).toHaveLength(0);
    expect(withExample.html).toBe(plain.html);
  });

  it('styler 返回的 CSS 被拼进元素样式', async () => {
    const t = tpl([
      {
        options: {
          left: 10,
          top: 10,
          width: 100,
          height: 20,
          field: 'n',
          styler: 'function () { return { color: "#c00", fontWeight: "bold" } }',
        },
        printElementType: { type: 'text' },
      },
    ]);
    const res = await renderTemplate(t, { n: 1 });
    expect(res.html).toContain('color:#c00');
    expect(res.html).toContain('font-weight:bold');
  });
});

describe('元素插件契约', () => {
  it('印章组件：不继承任何内部类即可渲染', async () => {
    const t = tpl([
      {
        options: { left: 380, top: 640, width: 120, height: 120, text: '示例科技有限公司', bottomText: '合同专用章' },
        printElementType: { type: 'seal' },
      },
    ]);
    const res = await renderTemplate(t, {});
    expect(res.html).toContain('<svg');
    expect(res.html).toContain('示例科技有限公司');
    expect(res.html).toContain('合同专用章');
  });

  it('未注册类型降级为占位块并给出警告，不抛异常', async () => {
    const t = tpl([{ options: { left: 0, top: 0, width: 50, height: 20 }, printElementType: { type: 'not-exist' } }]);
    const res = await renderTemplate(t, {});
    expect(res.warnings.some((w) => w.includes('未注册'))).toBe(true);
    expect(res.html).toContain('未支持：not-exist');
  });

  it('注册表里 text / seal 都在', () => {
    const types = defaultRegistry.list().map((d) => d.type);
    expect(types).toContain('text');
    expect(types).toContain('seal');
  });
});

describe('布局与输出', () => {
  it('panel 的 mm 尺寸转成 pt，元素坐标保持 pt', async () => {
    const t = tpl([{ options: { left: 30, top: 40, width: 100, height: 20, title: 'A' }, printElementType: { type: 'text' } }]);
    const res = await renderTemplate(t, {});
    expect(res.pages).toHaveLength(1);
    expect(res.pages[0]!.width).toBeCloseTo(595.28, 2);
    expect(res.pages[0]!.height).toBeCloseTo(841.89, 2);
    expect(res.html).toContain('left:30pt;top:40pt;width:100pt;height:20pt');
  });

  it('一个面板一页，输出 .hp-page 数量一致', async () => {
    const t: Template = {
      panels: [
        { index: 0, width: 210, height: 297, printElements: [] },
        { index: 1, width: 210, height: 297, printElements: [] },
      ],
    };
    const res = await renderTemplate(t, {});
    expect((res.html.match(/class="hp-page"/g) ?? []).length).toBe(2);
  });
});

describe('styler 参数位置（旧签名 value, options, $el, templateData）', () => {
  it('第 4 参是 templateData，第 3 参是 undefined（纯函数拿不到活 DOM）', async () => {
    const t = tpl([
      {
        options: {
          left: 0,
          top: 0,
          width: 100,
          height: 20,
          field: 'n',
          styler: 'function (v, o, el, d) { return { color: d.color, opacity: el === undefined ? 0.5 : 0.9 } }',
        },
        printElementType: { type: 'text' },
      },
    ]);
    const res = await renderTemplate(t, { n: 1, color: '#123456' });
    expect(res.html).toContain('color:#123456');
    expect(res.html).toContain('opacity:0.5');
  });
});
