import { describe, expect, it, vi } from 'vitest';
import { layoutTemplate, type ResolveImageSrcContext, type Template } from '@hp/core';
import '@hp/elements';
import { renderTemplate } from '@hp/render-html';

const panel = (els: Template['panels'][0]['printElements']) =>
  ({ panels: [{ index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 780, printElements: els }] }) as Template;

const imageEl = (options: Record<string, unknown>) => ({
  options: { left: 20, top: 20, width: 100, height: 60, ...options },
  printElementType: { type: 'image' },
});

const imgSrcOf = (res: Awaited<ReturnType<typeof layoutTemplate>>) =>
  res.pages[0]!.elements.flatMap((e) => {
    const m = e.html.match(/<img src="([^"]*)"/);
    return m ? [m[1]!] : [];
  });

describe('图片地址异步解析（resolveImageSrc）', () => {
  it('静态 src 走异步钩子，上下文带原始元素与 options', async () => {
    const resolveImageSrc = vi.fn(async (raw: string, ctx: ResolveImageSrcContext) => {
      expect(ctx.bound).toBe(false);
      expect(ctx.panelIndex).toBe(0);
      expect(ctx.key).toBe('0:0');
      expect(ctx.element.options.src).toBe('res-1');
      return `https://cdn.example/${raw}.png?sign=abc`;
    });
    const res = await layoutTemplate(panel([imageEl({ src: 'res-1' })]), {}, { resolveImageSrc });
    expect(resolveImageSrc).toHaveBeenCalledTimes(1);
    expect(imgSrcOf(res)).toEqual(['https://cdn.example/res-1.png?sign=abc']);
    expect(res.warnings).toEqual([]);
  });

  it('字段绑定：先同步 formatter 再异步解析，且解析结果不再二次套 formatter', async () => {
    const resolveImageSrc = vi.fn(async (raw: string, ctx: ResolveImageSrcContext) => {
      expect(ctx.bound).toBe(true);
      return `signed:${raw}`;
    });
    const res = await layoutTemplate(
      panel([imageEl({ field: 'pic', formatter: 'function(v){ return "id-" + v; }' })]),
      { pic: '42' },
      { resolveImageSrc },
    );
    expect(resolveImageSrc).toHaveBeenCalledTimes(1);
    expect(resolveImageSrc.mock.calls[0]![0]).toBe('id-42');
    expect(imgSrcOf(res)).toEqual(['signed:id-42']);
  });

  it('非图片元素不触发钩子；相同 raw 去重并回填给所有引用元素', async () => {
    const resolveImageSrc = vi.fn(async (raw: string) => `https://cdn/${raw}`);
    const res = await layoutTemplate(
      panel([
        imageEl({ src: 'same', top: 10 }),
        { options: { left: 10, top: 80, width: 100, height: 20, text: '纯文本' }, printElementType: { type: 'text' } },
        imageEl({ src: 'same', top: 100 }),
        imageEl({ src: 'other', top: 160 }),
      ]),
      {},
      { resolveImageSrc },
    );
    expect(resolveImageSrc).toHaveBeenCalledTimes(2);
    expect(imgSrcOf(res)).toEqual(['https://cdn/same', 'https://cdn/same', 'https://cdn/other']);
  });

  it('钩子返回空值或抛错时回退原始地址并记入 warnings，不阻断渲染', async () => {
    const resolveImageSrc = vi.fn(async (raw: string) => {
      if (raw === 'empty') return undefined;
      throw new Error('签名服务不可用');
    });
    const res = await layoutTemplate(
      panel([imageEl({ src: 'empty' }), imageEl({ src: 'boom', top: 80 })]),
      {},
      { resolveImageSrc },
    );
    expect(imgSrcOf(res)).toEqual(['empty', 'boom']);
    expect(res.warnings.some((w) => w.includes('"empty" 异步解析未返回地址'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('签名服务不可用'))).toBe(true);
  });

  it('未配置钩子时与原有同步方式完全一致', async () => {
    const tpl = panel([
      imageEl({ src: 'raw-src', formatter: 'function(v){ return "fmt-" + v; }' }),
      imageEl({ field: 'pic', top: 80 }),
    ]);
    const res = await layoutTemplate(tpl, { pic: 'data-src' });
    expect(imgSrcOf(res)).toEqual(['fmt-raw-src', 'data-src']);
    expect(res.warnings).toEqual([]);
  });

  it('renderTemplate 透传 resolveImageSrc', async () => {
    const res = await renderTemplate(panel([imageEl({ src: 'id-9' })]), {}, {
      resolveImageSrc: async (raw) => `data:image/gif;base64,${raw}`,
    });
    expect(res.html).toContain('<img src="data:image/gif;base64,id-9"');
  });
});
