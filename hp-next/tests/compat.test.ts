import { describe, it, expect } from 'vitest';
import { hpNext, PrintTemplate } from '@hp/compat';
import type { LegacyTemplate } from '@hp/core';

const simpleTemplate: LegacyTemplate = {
  panels: [
    {
      width: 100,
      height: 100,
      printElements: [
        {
          printElementType: { type: 'text', title: '文本' },
          options: { left: 10, top: 10, width: 60, height: 15, title: '你好' },
        },
      ],
    },
  ],
};

describe('兼容层 · 代码模式核心链路', () => {
  it('init() 可以无参调用，保持既有调用链形态', () => {
    expect(hpNext.init()).toBeUndefined();
  });

  it('PrintTemplate 构造后能拿到原模板 JSON，不经过转换层', () => {
    const tpl = new PrintTemplate({ template: simpleTemplate });
    expect(tpl.getJson()).toBe(simpleTemplate);
  });

  it('getHtml() 渲染出可打印页面，包含模板文字', async () => {
    const tpl = new PrintTemplate({ template: simpleTemplate, data: {} });
    const html = await tpl.getHtml();
    expect(html).toContain('hp-page');
    expect(html).toContain('你好');
  });

  it('layout() 返回分页几何，页面尺寸来自面板 mm', async () => {
    const tpl = new PrintTemplate({ template: simpleTemplate });
    const result = await tpl.layout();
    expect(result.pages.length).toBeGreaterThan(0);
    expect(result.pages[0]!.width).toBeCloseTo(100 / 25.4 * 72, 4);
  });

  it('print()/getPdf() 在 Node 下明确报错，不静默产空', async () => {
    const tpl = new PrintTemplate({ template: simpleTemplate });
    // 这些方法要求浏览器 document；Node 下由底层函数抛错，
    // 兼容层不吞掉错误，调用方能立即知道环境不对。
    await expect(tpl.getPdf()).rejects.toThrow();
    await expect(tpl.print()).rejects.toThrow();
  });

  it('无模板构造给出空面板集合，渲染不抛错', async () => {
    const tpl = new PrintTemplate();
    expect(tpl.getJson()).toEqual({ panels: [] });
    const result = await tpl.layout();
    expect(result.pages).toEqual([]);
  });
});
