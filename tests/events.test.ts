import { describe, it, expect, vi } from 'vitest';
import { Emitter, defaultRegistry, type Template } from '@hp/core';
import {
  AddElementCommand,
  CommandStack,
  DeleteElementCommand,
  DesignerDocument,
  SetPaperCommand,
  SetWillOutOfBoundsCommand,
} from '@hp/designer';

type DemoEvents = {
  change: { value: number };
  ping: void;
};

const emptyTpl = (): Template => ({
  panels: [{ width: 210, height: 297, printElements: [] }],
});

describe('Emitter', () => {
  it('多个监听都能收到，取消订阅后不再收到', () => {
    const bus = new Emitter<DemoEvents>();
    const a = vi.fn();
    const b = vi.fn();
    const offA = bus.on('change', a);
    bus.on('change', b);
    bus.emit('change', { value: 1 });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(bus.listenerCount('change')).toBe(2);

    offA();
    offA(); // 重复取消不出错
    bus.emit('change', { value: 2 });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
  });

  it('once 只触发一次，也可提前取消', () => {
    const bus = new Emitter<DemoEvents>();
    const a = vi.fn();
    const b = vi.fn();
    bus.once('change', a);
    const offB = bus.once('change', b);
    offB();
    bus.emit('change', { value: 1 });
    bus.emit('change', { value: 2 });
    expect(a).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenLastCalledWith({ value: 1 });
    expect(b).not.toHaveBeenCalled();
    expect(bus.listenerCount('change')).toBe(0);
  });

  it('没有内容的事件不用传参数', () => {
    const bus = new Emitter<DemoEvents>();
    const fn = vi.fn();
    bus.on('ping', fn);
    bus.emit('ping');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('监听里取消别的监听或新增订阅，不影响本轮已排到的监听', () => {
    const bus = new Emitter<DemoEvents>();
    const order: string[] = [];
    const offB = bus.on('change', () => order.push('b'));
    bus.on('change', () => {
      order.push('a');
      offB();
      bus.on('change', () => order.push('c'));
    });
    bus.emit('change', { value: 1 });
    bus.emit('change', { value: 2 });
    expect(order).toEqual(['b', 'a', 'a', 'c']);
  });

  it('一个监听报错，后面的监听仍会执行，错误抛给调用方', () => {
    const bus = new Emitter<DemoEvents>();
    const boom = new Error('boom');
    const later = vi.fn();
    bus.on('change', () => { throw boom; });
    bus.on('change', later);
    expect(() => bus.emit('change', { value: 1 })).toThrow(boom);
    expect(later).toHaveBeenCalledTimes(1);
  });

  it('clear 清空指定事件或全部事件', () => {
    const bus = new Emitter<DemoEvents>();
    const a = vi.fn();
    const b = vi.fn();
    bus.on('change', a);
    bus.on('ping', b);
    bus.clear('change');
    bus.emit('change', { value: 1 });
    bus.emit('ping');
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
    bus.clear();
    bus.emit('ping');
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('两个实例互不干扰', () => {
    const bus1 = new Emitter<DemoEvents>();
    const bus2 = new Emitter<DemoEvents>();
    const fn1 = vi.fn();
    const fn2 = vi.fn();
    bus1.on('change', fn1);
    bus2.on('change', fn2);
    bus1.emit('change', { value: 1 });
    expect(fn1).toHaveBeenCalledTimes(1);
    expect(fn2).not.toHaveBeenCalled();
  });
});

describe('DesignerDocument 变更订阅', () => {
  it('配置里的 onChange 和后续订阅都能收到变更类型，取消后不再收到', () => {
    const onConfigChange = vi.fn();
    const doc = new DesignerDocument(
      { container: null as never, template: emptyTpl(), onChange: onConfigChange },
      defaultRegistry,
    );
    const stack = new CommandStack(doc);
    const extra = vi.fn();
    const off = doc.onChange(extra);

    stack.execute(new SetPaperCommand(doc, doc.panelAt(0)!, { width: 100, height: 200 }));
    expect(onConfigChange).toHaveBeenCalledTimes(1);
    expect(onConfigChange.mock.calls[0]![1]).toBe('paper');
    expect(extra).toHaveBeenCalledTimes(1);
    expect(extra.mock.calls[0]![0]).toBe(doc.template);
    expect(extra.mock.calls[0]![1]).toBe('paper');

    off();
    stack.execute(new SetPaperCommand(doc, doc.panelAt(0)!, { width: 120, height: 220 }));
    expect(onConfigChange).toHaveBeenCalledTimes(2);
    expect(extra).toHaveBeenCalledTimes(1);
  });

  it('不同命令带各自的变更类型，撤销/重做沿用原类型', () => {
    const doc = new DesignerDocument({ container: null as never, template: emptyTpl() }, defaultRegistry);
    const stack = new CommandStack(doc);
    const types: string[] = [];
    doc.onChange((_tpl, type) => types.push(type));

    const el = {
      options: { left: 10, top: 20, width: 100, height: 40 },
      printElementType: { type: 'text', title: '文本' },
    };
    stack.execute(new AddElementCommand(doc, doc.panelAt(0)!, el));
    stack.execute(new DeleteElementCommand(doc, doc.panelAt(0)!, el));
    stack.execute(new SetWillOutOfBoundsCommand(doc, true));
    expect(types).toEqual(['add', 'delete']);

    stack.undo(); // 撤销「允许越界」，不写模板
    expect(types).toEqual(['add', 'delete']);
    stack.undo(); // 撤销删除
    stack.redo(); // 重做删除
    expect(types).toEqual(['add', 'delete', 'delete', 'delete']);
  });
});
