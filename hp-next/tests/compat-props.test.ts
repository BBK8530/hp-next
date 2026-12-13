import { describe, expect, it } from 'vitest';
import { defaultRegistry, layoutTemplate, type PrintTemplate } from '@hp/core';
import '@hp/elements';

const el = (options: Record<string, unknown>) => ({
  options: { left: 20, top: 20, width: 160, height: 40, ...options },
  printElementType: { type: 'text' },
});

const htmlOf = async (element: ReturnType<typeof el>, data: Record<string, unknown> = {}) => {
  const template: PrintTemplate = { panels: [{ index: 0, width: 210, height: 297, printElements: [element] }] };
  const res = await layoutTemplate(template, data);
  return res.pages[0]!.elements[0]!.html;
};

describe('参照侧属性在本工程的落点', () => {
  it('每个内置元素的 schema 都声明了参照侧属性 key', () => {
    const expected: Record<string, string[]> = {
      text: ['coordinate', 'widthHeight', 'dataType', 'transform', 'textContentVerticalAlign', 'borderLeft', 'optionsGroup'],
      longText: ['coordinate', 'widthHeight', 'axis', 'transform', 'contentPaddingLeft', 'backgroundColor', 'optionsGroup'],
      table: ['coordinate', 'widthHeight', 'axis'],
      barcode: ['coordinate', 'widthHeight', 'textContentVerticalAlign', 'transform'],
      qrcode: ['coordinate', 'widthHeight', 'textContentVerticalAlign', 'transform'],
      image: ['coordinate', 'widthHeight', 'transform'],
    };
    for (const [type, keys] of Object.entries(expected)) {
      const def = defaultRegistry.get(type);
      expect(def, `${type} 未注册`).toBeTruthy();
      const have = new Set<string>();
      const walk = (nodes: NonNullable<typeof def.schema>) => {
        for (const n of nodes) {
          if (n.kind === 'field' || n.kind === 'custom') have.add(n.key);
          else if (n.kind === 'group') walk(n.children);
          else for (const t of n.children) walk(t.children);
        }
      };
      walk(def!.schema ?? []);
      for (const key of keys) expect(have.has(key), `${type}.${key} 未声明`).toBe(true);
    }
  });

  const schemaKeysOf = (type: string): string[] => {
    const keys: string[] = [];
    const walk = (nodes: NonNullable<ReturnType<typeof defaultRegistry.get>>['schema']) => {
      for (const n of (nodes ?? [])) {
        if (n.kind === 'field' || n.kind === 'custom') keys.push(n.key);
        else if (n.kind === 'group') walk(n.children);
        else for (const t of n.children) walk(t.children);
      }
    };
    walk(defaultRegistry.get(type)!.schema);
    return keys;
  };

  it('横线/竖线不注入 transform，旋转只留高级 Tab 的 rotate', () => {
    for (const type of ['hline', 'vline']) {
      const keys = schemaKeysOf(type);
      expect(keys, `${type} 不应再有 transform（样式 Tab 的旋转角度）`).not.toContain('transform');
      expect(keys.filter((k) => k === 'rotate').length, `${type}.rotate 应恰好声明一次`).toBe(1);
    }
  });

  it('表格不提供旋转：面板没有 transform / rotate 控件', () => {
    const keys = schemaKeysOf('table');
    expect(keys, '表格不应再注入 transform（样式 Tab 的旋转角度）').not.toContain('transform');
    expect(keys, '表格不应再注入 rotate（高级 Tab 的旋转）').not.toContain('rotate');
  });

  it('dataType=datetime 按 format 输出日期', async () => {
    const html = await htmlOf(
      el({ field: 'when', dataType: { dataType: 'datetime', format: 'yyyy-MM-dd HH:mm' } }),
      { when: '2026-12-11T10:30:00' },
    );
    expect(html).toContain('2026-12-11 10:30');
  });

  it('dataType=boolean 按 true:false 格式输出', async () => {
    const html = await htmlOf(
      el({ field: 'ok', dataType: { dataType: 'boolean', format: '是:否' } }),
      { ok: true },
    );
    expect(html).toContain('是');
  });

  it('dataType 未设置时原样输出', async () => {
    const html = await htmlOf(el({ field: 'name' }), { name: '2026-12-11T10:30:00' });
    expect(html).toContain('2026-12-11T10:30:00');
  });

  it('码元素的 textContentVerticalAlign 改变内容垂直位置', async () => {
    const code = (options: Record<string, unknown>) => ({
      options: { left: 20, top: 20, width: 160, height: 60, title: 'ABC-123', ...options },
      printElementType: { type: 'barcode' },
    });
    const plain = await htmlOf(code({}));
    const middle = await htmlOf(code({ textContentVerticalAlign: 'middle' }));
    expect(plain).not.toContain('justify-content:center');
    expect(middle).toContain('justify-content:center');
  });
});
