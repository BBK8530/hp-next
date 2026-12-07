import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { layoutTemplate, type LegacyTemplate } from '@hp/core';
import '@hp/elements';

const load = async (id: string) => {
  const raw = await readFile(`fixtures/templates/${id}.json`, 'utf8');
  return JSON.parse(raw) as { json: LegacyTemplate; printData: Record<string, unknown> };
};

/**
 * 这些测试守护一个架构决定：**旧模板 JSON 直接就是文档模型，没有转换层**。
 * 所以必须满足两条性质，否则它当不了文档模型：
 *   1. 渲染是只读的 —— 不能改写传入的 JSON（否则保存回去就带上了渲染副作用）
 *   2. JSON 往返无损 —— stringify/parse 一轮后渲染结果完全一致
 */
describe('文档模型：旧 JSON 零转换', () => {
  for (const id of ['template1', 'template4', 'template7', 'group-demo', 'deco-demo']) {
    it(`${id}：layout 不修改输入 JSON`, async () => {
      const fx = await load(id);
      const before = JSON.parse(JSON.stringify(fx.json)) as LegacyTemplate;
      await layoutTemplate(fx.json, fx.printData);
      expect(fx.json).toEqual(before);
    });

    it(`${id}：JSON 往返后渲染结果一致`, async () => {
      const fx = await load(id);
      const direct = await layoutTemplate(fx.json, fx.printData);
      const roundTripped = JSON.parse(JSON.stringify(fx.json)) as LegacyTemplate;
      const again = await layoutTemplate(roundTripped, fx.printData);

      expect(again.pages.length).toBe(direct.pages.length);
      for (let i = 0; i < direct.pages.length; i++) {
        const a = direct.pages[i]!;
        const b = again.pages[i]!;
        expect(b.elements.length).toBe(a.elements.length);
        for (let j = 0; j < a.elements.length; j++) {
          expect(b.elements[j]!.html).toBe(a.elements[j]!.html);
          expect(b.elements[j]!.x).toBeCloseTo(a.elements[j]!.x, 6);
          expect(b.elements[j]!.y).toBeCloseTo(a.elements[j]!.y, 6);
        }
      }
    });
  }

  it('同一份模板连续渲染两次结果完全一致（无全局状态残留）', async () => {
    const fx = await load('template7');
    const a = await layoutTemplate(fx.json, fx.printData);
    const b = await layoutTemplate(fx.json, fx.printData);
    expect(b.pages.length).toBe(a.pages.length);
    expect(b.pages.flatMap((p) => p.elements.map((e) => e.html))).toEqual(
      a.pages.flatMap((p) => p.elements.map((e) => e.html)),
    );
  });
});
