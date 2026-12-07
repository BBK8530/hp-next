/**
 * 撤销重做：命令模式，不存整份 JSON 快照。
 *
 * 命令持有元素对象引用而不是数组下标 —— 增删元素后不会索引漂移。
 * 连续拖动 / 连续输入用 merge 合成一条，避免一次拖动产生几十条历史。
 */
import type { LegacyPanel, LegacyPrintElement } from '@hp/core';
import type { DesignerDocument } from './document.js';

export interface Command {
  readonly label: string;
  do(): void;
  undo(): void;
  /** 返回 true 表示当前命令已被合并进 this，调用方不必再压栈 */
  merge?(next: Command): boolean;
}

/** 写值的目标：options 或 typeOptions（printElementType） */
export type OptionTarget = 'options' | 'typeOptions';

export class AddElementCommand implements Command {
  readonly label = '新增元素';
  private index = -1;
  constructor(
    private doc: DesignerDocument,
    private panel: LegacyPanel,
    private element: LegacyPrintElement,
  ) {}

  do(): void {
    const arr = this.doc.elementsOf(this.panel);
    this.index = arr.length;
    arr.push(this.element);
  }

  undo(): void {
    const arr = this.doc.elementsOf(this.panel);
    const at = arr.indexOf(this.element);
    if (at >= 0) arr.splice(at, 1);
  }
}

export class DeleteElementCommand implements Command {
  readonly label = '删除元素';
  private index = -1;
  constructor(
    private doc: DesignerDocument,
    private panel: LegacyPanel,
    private element: LegacyPrintElement,
  ) {}

  do(): void {
    const arr = this.doc.elementsOf(this.panel);
    this.index = arr.indexOf(this.element);
    if (this.index >= 0) arr.splice(this.index, 1);
  }

  undo(): void {
    const arr = this.doc.elementsOf(this.panel);
    // 原位置可能已被其它元素占据， clamp 到数组尾部
    arr.splice(Math.min(this.index < 0 ? arr.length : this.index, arr.length), 0, this.element);
  }
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 几何命令基类：move / resize 共用「连续操作合并」 */
abstract class GeometryCommand implements Command {
  abstract readonly label: string;
  protected to: Rect;
  constructor(
    protected doc: DesignerDocument,
    protected element: LegacyPrintElement,
    protected from: Rect,
    to: Rect,
  ) {
    this.to = to;
  }

  protected abstract apply(r: Rect): void;

  do(): void {
    this.apply(this.to);
  }

  undo(): void {
    this.apply(this.from);
  }

  merge(next: Command): boolean {
    if (!(next instanceof GeometryCommand)) return false;
    if (next.constructor !== this.constructor) return false;
    if (next.element !== this.element) return false;
    // 保留最早的 from，只更新 to —— 一整段拖动压缩成一条命令
    this.to = next.to;
    return true;
  }
}

export class MoveCommand extends GeometryCommand {
  readonly label = '移动元素';
  protected apply(r: Rect): void {
    const o = this.element.options;
    o.left = r.left;
    o.top = r.top;
  }
}

export class ResizeCommand extends GeometryCommand {
  readonly label = '缩放元素';
  protected apply(r: Rect): void {
    const o = this.element.options;
    o.left = r.left;
    o.top = r.top;
    o.width = r.width;
    o.height = r.height;
  }
}

export class SetOptionCommand implements Command {
  readonly label = '修改属性';
  private to: unknown;
  constructor(
    private doc: DesignerDocument,
    private element: LegacyPrintElement,
    private key: string,
    private from: unknown,
    to: unknown,
    private target: OptionTarget = 'options',
  ) {
    this.to = to;
  }

  private bag(): Record<string, unknown> {
    if (this.target === 'typeOptions') {
      const t = (this.element.printElementType ??= { type: '' });
      return t as Record<string, unknown>;
    }
    return this.element.options as Record<string, unknown>;
  }

  do(): void {
    this.bag()[this.key] = this.to;
  }

  undo(): void {
    const bag = this.bag();
    if (this.from === undefined) delete bag[this.key];
    else bag[this.key] = this.from;
  }

  merge(next: Command): boolean {
    if (!(next instanceof SetOptionCommand)) return false;
    if (next.element !== this.element || next.key !== this.key || next.target !== this.target) return false;
    this.to = next.to;
    return true;
  }
}

export class CommandStack {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  /** 合并窗口：毫秒。连续操作在这个窗口内算一条 */
  mergeWindow = 400;
  private lastAt = 0;

  constructor(private doc: DesignerDocument) {}

  execute(cmd: Command): void {
    const now = Date.now();
    const top = this.undoStack[this.undoStack.length - 1];
    const canMerge = top?.merge && now - this.lastAt <= this.mergeWindow && top.merge(cmd);
    if (!canMerge) {
      cmd.do();
      this.undoStack.push(cmd);
    } else {
      // merge() 里已把 next 的效果吸收到 top，并且 next 的 do() 还没执行
      cmd.do();
    }
    this.redoStack = [];
    this.lastAt = now;
    this.doc.emit();
  }

  undo(): void {
    const cmd = this.undoStack.pop();
    if (!cmd) return;
    cmd.undo();
    this.redoStack.push(cmd);
    this.lastAt = 0;
    this.doc.emit();
  }

  redo(): void {
    const cmd = this.redoStack.pop();
    if (!cmd) return;
    cmd.do();
    this.undoStack.push(cmd);
    this.lastAt = 0;
    this.doc.emit();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.lastAt = 0;
  }
}
