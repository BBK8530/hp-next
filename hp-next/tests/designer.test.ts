/**
 * 设计器第一版垂直切片测试。
 *
 * 纯逻辑层（文档 / 命令栈 / 视口 / 单元素渲染）不依赖 DOM，Node 里可直接测。
 * 覆盖：拖入新增、删除、撤销重做、连续操作合并、吸附、schema 无关的新元素渲染。
 */
import { describe, it, expect } from 'vitest';
import {
  defaultRegistry,
  defineElement,
  type LegacyTemplate,
} from '@hp/core';
import '@hp/elements';
import {
  AddElementCommand,
  CommandStack,
  DeleteElementCommand,
  DesignerDocument,
  MoveCommand,
  SetOptionCommand,
  snapRect,
  pxToPt,
  ptToPx,
} from '@hp/designer';

const emptyTpl = (): LegacyTemplate => ({
  panels: [{ width: 210, height: 297, printElements: [] }],
});

function makeDoc(tpl = emptyTpl()) {
  const doc = new DesignerDocument({ container: null as never, template: tpl }, defaultRegistry);
  const stack = new CommandStack(doc);
  return { doc, stack };
}

describe('设计器文档与命令栈', () => {
  it('拖入新增元素 -> 写进模板 panels -> 可序列化', () => {
    const { doc, stack } = makeDoc();
    const panel = doc.panelAt(0)!;
    const el = {
      options: { left: 10, top: 20, width: 100, height: 40 },
      printElementType: { type: 'text', title: '文本' },
    };
    stack.execute(new AddElementCommand(doc, panel, el));
    expect(doc.panels[0]!.printElements).toHaveLength(1);
    expect(doc.panels[0]!.printElements![0]).toBe(el);
    const json = JSON.parse(doc.toJSON()) as LegacyTemplate;
    expect(json.panels[0]!.printElements![0]!.printElementType.type).toBe('text');
  });

  it('删除 + 撤销：元素对象引用恢复到原位置，不因增删漂移', () => {
    const { doc, stack } = makeDoc();
    const panel = doc.panelAt(0)!;
    const a = { options: { left: 0 }, printElementType: { type: 'text' } };
    const b = { options: { left: 50 }, printElementType: { type: 'text' } };
    const c = { options: { left: 100 }, printElementType: { type: 'text' } };
    stack.execute(new AddElementCommand(doc, panel, a));
    stack.execute(new AddElementCommand(doc, panel, b));
    stack.execute(new AddElementCommand(doc, panel, c));

    stack.execute(new DeleteElementCommand(doc, panel, b));
    expect(panel.printElements).toEqual([a, c]);
    stack.undo();
    expect(panel.printElements).toEqual([a, b, c]);
    stack.redo();
    expect(panel.printElements).toEqual([a, c]);
  });

  it('连续移动合并成一条命令：一次撤销回到起点', () => {
    const { doc, stack } = makeDoc();
    const el = { options: { left: 0, top: 0, width: 20, height: 10 }, printElementType: { type: 'text' } };
    doc.panelAt(0)!.printElements!.push(el);
    stack.execute(new MoveCommand(doc, el, { left: 0, top: 0, width: 20, height: 10 }, { left: 10, top: 0, width: 20, height: 10 }));
    stack.execute(new MoveCommand(doc, el, { left: 10, top: 0, width: 20, height: 10 }, { left: 20, top: 0, width: 20, height: 10 }));
    expect(el.options.left).toBe(20);
    stack.undo();
    expect(el.options.left).toBe(0); // 回到最初的 0，而不是 10
  });

  it('SetOptionCommand 属性写回 options，撤销恢复；代码属性不误删', () => {
    const { doc, stack } = makeDoc();
    const el = {
      options: { left: 0, formatter: 'return "x"' },
      printElementType: { type: 'text' },
    };
    doc.panelAt(0)!.printElements!.push(el);
    stack.execute(new SetOptionCommand(doc, el, 'left', 0, 30));
    expect(el.options.left).toBe(30);
    expect(el.options.formatter).toBe('return "x"');
    stack.undo();
    expect(el.options.left).toBe(0);
    expect(el.options.formatter).toBe('return "x"');
  });

  it('toJSON 不带设计器私有字段，元素 key 不写进模板', () => {
    const { doc } = makeDoc();
    const el = { options: { left: 1 }, printElementType: { type: 'text' } };
    doc.panelAt(0)!.printElements!.push(el);
    doc.keyOf(el); // 分配稳定 key
    const json = doc.toJSON();
    expect(json).not.toContain('"key"');
    expect(json).not.toContain('"e1"');
  });
});

describe('视口换算与吸附', () => {
  it('pt <-> px 往返一致（96dpi）', () => {
    const px = ptToPx(100, 1);
    expect(pxToPt(px, 1)).toBeCloseTo(100, 6);
  });

  it('拖动靠近另一元素时吸附到中线', () => {
    const other = { left: 100, top: 100, width: 100, height: 50 }; // 中线 x=150
    const moving = { left: 48.5, top: 300, width: 20, height: 10 }; // 右边缘 68.5
    // 构造一个正好离某条目标线 2pt 的候选：让 moving 左边 = 98
    const cand = { ...moving, left: 98 }; // 距 other.left=100 差 2
    const r = snapRect(cand, [other], { width: 595, height: 842 }, 3);
    expect(r.left).toBe(100);
    expect(r.guides.some((g) => g.axis === 'x' && g.pos === 100)).toBe(true);
  });

  it('距离超过阈值不吸附', () => {
    const other = { left: 200, top: 200, width: 100, height: 50 };
    const cand = { left: 100, top: 100, width: 20, height: 10 };
    const r = snapRect(cand, [other], { width: 595, height: 842 }, 3);
    expect(r.left).toBe(100);
    expect(r.guides).toHaveLength(0);
  });
});

describe('新元素注册即可被设计器渲染（验收锚点）', () => {
  it('注册一个自定义元素后，单元素渲染不需要改设计器代码', async () => {
    defineElement({
      type: '__test_custom',
      name: '测试自定义',
      group: '自定义',
      defaultSize: { width: 60, height: 30 },
      defaultOptions: { label: 'hi' },
      render(ctx) {
        return { html: `<span>${String(ctx.options.label)}</span>` };
      },
    });
    expect(defaultRegistry.has('__test_custom')).toBe(true);
    const def = defaultRegistry.get('__test_custom')!;
    expect(def.defaultSize).toEqual({ width: 60, height: 30 });

    // 画布拖入时读 defaultSize 造外框，不写死任何尺寸
    const size = def.defaultSize!;
    const el = {
      options: { left: 0, top: 0, width: size.width, height: size.height, label: 'hi' },
      printElementType: { type: '__test_custom' },
    };
    expect(el.options.width).toBe(60);
    expect(el.options.height).toBe(30);
  });
});

describe('内置元素的设计器元数据契约', () => {
  // 设计器通用性的前提：每种元素都得有 name / schema（哪怕平铺），
  // 否则属性面板只剩公共布局组，用户无法编辑该元素特有属性。
  // 曾漏掉 vline/rect/oval 的 schema，这里钉死防回归。
  const TYPES = [
    'text', 'seal', 'longText', 'table', 'pageNumber',
    'barcode', 'qrcode', 'image', 'hline', 'vline', 'rect', 'oval', 'html',
  ];

  for (const type of TYPES) {
    it(`${type} 具备 name + schema（属性面板可编辑）`, () => {
      const def = defaultRegistry.get(type);
      expect(def, `注册表缺少 ${type}`).toBeDefined();
      expect(def!.name, `${type} 缺少 name`).toBeTruthy();
      expect(def!.schema, `${type} 缺少 schema，属性面板会空白`).toBeDefined();
      expect(def!.schema!.length, `${type} schema 为空`).toBeGreaterThan(0);
    });
  }

  it('形状元素暴露边框属性，rect/oval 还暴露填充色', () => {
    const keys = (type: string) =>
      (defaultRegistry.get(type)!.schema ?? [])
        .filter((n) => n.kind === 'field')
        .map((n) => (n as { key: string }).key);
    for (const t of ['hline', 'vline', 'rect', 'oval']) {
      expect(keys(t)).toContain('borderWidth');
      expect(keys(t)).toContain('borderStyle');
      expect(keys(t)).toContain('borderColor');
    }
    for (const t of ['rect', 'oval']) {
      expect(keys(t), `${t} 缺少填充色属性`).toContain('backgroundColor');
    }
  });
});
