import { describe, expect, it } from 'vitest';
import { defaultRegistry, layoutTemplate, type Template } from '@hp/core';
import '@hp/elements';

const el = (options: Record<string, unknown>) => ({
  options: { left: 20, top: 20, width: 160, height: 40, ...options },
  printElementType: { type: 'text' },
});

const htmlOf = async (element: ReturnType<typeof el>, data: Record<string, unknown> = {}) => {
  const template: Template = { panels: [{ index: 0, width: 210, height: 297, printElements: [element] }] };
  const res = await layoutTemplate(template, data);
  return res.pages[0]!.elements[0]!.html;
};

describe('参照侧属性在本工程的落点', () => {
  it('每个内置元素的 schema 都声明了参照侧属性 key', () => {
    // 旋转入口统一为样式 Tab 的 rotate；旧的 transform / rotation 不再进面板 schema（见下方反向断言）。
    const expected: Record<string, string[]> = {
      text: ['coordinate', 'widthHeight', 'dataType', 'rotate', 'textContentVerticalAlign', 'borderLeft', 'optionsGroup'],
      longText: ['coordinate', 'widthHeight', 'axis', 'rotate', 'textContentVerticalAlign', 'contentPaddingLeft', 'backgroundColor', 'optionsGroup'],
      table: ['coordinate', 'widthHeight', 'axis'],
      barcode: ['coordinate', 'widthHeight', 'textContentVerticalAlign', 'rotate'],
      qrcode: ['coordinate', 'widthHeight', 'textContentVerticalAlign', 'rotate'],
      image: ['coordinate', 'widthHeight', 'rotate'],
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

  const keysInTabOf = (type: string, title: string): string[] => {
    const keys: string[] = [];
    const tabs = (defaultRegistry.get(type)!.schema ?? []).find((n) => n.kind === 'tabs') as
      | { children: Array<{ title: string; children: import('@hp/core').SchemaNode[] }> }
      | undefined;
    const tab = tabs?.children.find((t) => t.title === title);
    if (!tab) return keys;
    const walk = (nodes: import('@hp/core').SchemaNode[]) => {
      for (const n of nodes) {
        if (n.kind === 'field' || n.kind === 'custom') keys.push(n.key);
        else if (n.kind === 'group') walk(n.children);
        else for (const t of n.children) walk(t.children);
      }
    };
    walk(tab.children);
    return keys;
  };

  it('横线/竖线不注入 transform，旋转只留样式 Tab 的 rotate', () => {
    for (const type of ['hline', 'vline']) {
      const keys = schemaKeysOf(type);
      expect(keys, `${type} 不应再有 transform（旧的旋转角度）`).not.toContain('transform');
      expect(keys.filter((k) => k === 'rotate').length, `${type}.rotate 应恰好声明一次`).toBe(1);
      expect(keysInTabOf(type, '样式'), `${type}.rotate 应位于样式 Tab`).toContain('rotate');
      expect(keysInTabOf(type, '高级'), `${type} 高级 Tab 不应再有 rotate`).not.toContain('rotate');
    }
  });

  it('旋转入口唯一：所有可旋转元素只在样式 Tab 声明 rotate，不再有 transform / rotation', () => {
    // seal 早前在样式 Tab 用 rotation，其余多数元素用 transform；现统一为样式 Tab 的 rotate。
    for (const type of ['text', 'longText', 'barcode', 'qrcode', 'image', 'rect', 'oval', 'html', 'seal', 'hline', 'vline']) {
      const keys = schemaKeysOf(type);
      expect(keys, `${type} 不应再有 transform（旧的旋转角度）`).not.toContain('transform');
      expect(keys, `${type} 不应再有 rotation（印章旧的旋转）`).not.toContain('rotation');
      expect(keys.filter((k) => k === 'rotate').length, `${type}.rotate 应恰好声明一次`).toBe(1);
      expect(keysInTabOf(type, '样式'), `${type}.rotate 应位于样式 Tab`).toContain('rotate');
      expect(keysInTabOf(type, '高级'), `${type} 高级 Tab 不应再有 rotate`).not.toContain('rotate');
    }
  });

  it('表格不提供旋转：面板没有 transform / rotate 控件', () => {
    const keys = schemaKeysOf('table');
    expect(keys, '表格不应再注入 transform（旧的旋转角度）').not.toContain('transform');
    expect(keys, '表格不应再注入 rotate（样式/高级 Tab 的旋转）').not.toContain('rotate');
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

  it('文本上下对齐缺失或为空时顶部对齐，middle/bottom 才居中/底部', async () => {
    // 参照里「默认」不加垂直对齐样式（顶部）；过去缺失时当成 middle（居中），和参照不一致。
    const missing = await htmlOf(el({ title: '甲' }));
    const empty = await htmlOf(el({ title: '甲', textContentVerticalAlign: '' }));
    const middle = await htmlOf(el({ title: '甲', textContentVerticalAlign: 'middle' }));
    const bottom = await htmlOf(el({ title: '甲', textContentVerticalAlign: 'bottom' }));
    expect(missing).toContain('align-items:flex-start');
    expect(empty).toContain('align-items:flex-start');
    expect(middle).toContain('align-items:center');
    expect(bottom).toContain('align-items:flex-end');
  });

  it('长文本上下对齐：缺失或为空顶部对齐，middle/bottom 才居中/底部', async () => {
    const lt = (options: Record<string, unknown>) => ({
      options: { left: 20, top: 20, width: 160, height: 120, title: '第一行\n第二行', lHeight: 100, ...options },
      printElementType: { type: 'longText' },
    });
    const missing = await htmlOf(lt({}));
    const empty = await htmlOf(lt({ textContentVerticalAlign: '' }));
    const middle = await htmlOf(lt({ textContentVerticalAlign: 'middle' }));
    const bottom = await htmlOf(lt({ textContentVerticalAlign: 'bottom' }));
    for (const h of [missing, empty]) {
      expect(h).not.toContain('justify-content:center');
      expect(h).not.toContain('justify-content:flex-end');
    }
    expect(middle).toContain('flex-direction:column');
    expect(middle).toContain('justify-content:center');
    expect(bottom).toContain('flex-direction:column');
    expect(bottom).toContain('justify-content:flex-end');
  });
});
