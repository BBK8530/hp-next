/**
 * 撤销重做：命令模式，不存整份 JSON 快照。
 *
 * 命令持有元素对象引用而不是数组下标 —— 增删元素后不会索引漂移。
 * 连续拖动 / 连续输入用 merge 合成一条，避免一次拖动产生几十条历史。
 */
import { mmToPt, type LegacyPanel, type LegacyPrintElement } from '@hp/core';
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

/**
 * 表格列属性写入：目标是列对象（`options.columns` 里的一个 ColDef，或嵌套表头的叶子列）。
 * 命令持有**列对象引用**而不是下标 —— 与其它命令同原则，列数组增删后不漂移。
 */
export class SetColumnOptionCommand implements Command {
  readonly label = '修改列属性';
  private to: unknown;
  constructor(
    private doc: DesignerDocument,
    private element: LegacyPrintElement,
    private col: Record<string, unknown>,
    private key: string,
    private from: unknown,
    to: unknown,
  ) {
    this.to = to;
  }

  do(): void {
    this.col[this.key] = this.to;
  }

  undo(): void {
    if (this.from === undefined) delete this.col[this.key];
    else this.col[this.key] = this.from;
  }

  merge(next: Command): boolean {
    if (!(next instanceof SetColumnOptionCommand)) return false;
    if (next.col !== this.col || next.key !== this.key) return false;
    this.to = next.to;
    return true;
  }
}

/** 列数组增删/排序/复选：整体替换 options.columns（含嵌套表头形状），撤销还原 */
export class SetColumnsCommand implements Command {
  readonly label = '修改表格列';
  constructor(
    private doc: DesignerDocument,
    private element: LegacyPrintElement,
    private from: unknown,
    private to: unknown,
  ) {}

  do(): void {
    (this.element.options as Record<string, unknown>).columns = this.to;
  }

  undo(): void {
    (this.element.options as Record<string, unknown>).columns = this.from;
  }
}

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

/** 单个元素的「旧→新」几何对，批量命令 internally 持有 */
export interface MovePair {
  element: LegacyPrintElement;
  from: Rect;
  to: Rect;
}

/**
 * 批量几何命令：对齐 / 分布 / 间距 / 多选拖动 / 键盘微调共用。
 * 一次 do/undo 覆盖所有选中元素，连续操作按元素集合一致性合并成一条。
 */
export class MultiMoveCommand implements Command {
  readonly label = '批量移动';
  private to: Rect[];
  constructor(
    private doc: DesignerDocument,
    private elements: LegacyPrintElement[],
    private from: Rect[],
    to: Rect[],
  ) {
    this.to = to;
  }

  private apply(rects: Rect[]): void {
    this.elements.forEach((el, i) => {
      const r = rects[i]!;
      el.options.left = r.left;
      el.options.top = r.top;
    });
  }

  do(): void { this.apply(this.to); }
  undo(): void { this.apply(this.from); }

  merge(next: Command): boolean {
    if (!(next instanceof MultiMoveCommand)) return false;
    if (next.elements.length !== this.elements.length) return false;
    // 元素集合必须完全一致（同引用、同顺序）才合并
    for (let i = 0; i < this.elements.length; i++) {
      if (this.elements[i] !== next.elements[i]) return false;
    }
    this.to = next.to; // 保留最早的 from，只更新 to
    return true;
  }
}

/** 批量属性修改：多选后统一改一个属性（表单项、字体等） */
export class MultiSetOptionCommand implements Command {
  readonly label = '批量修改属性';
  private to: unknown;
  private fromValues: unknown[];
  constructor(
    private doc: DesignerDocument,
    private elements: LegacyPrintElement[],
    private key: string,
    from: unknown[],
    to: unknown,
    private target: OptionTarget = 'options',
  ) {
    this.fromValues = from;
    this.to = to;
  }

  private bag(el: LegacyPrintElement): Record<string, unknown> {
    if (this.target === 'typeOptions') return (el.printElementType ??= { type: '' }) as Record<string, unknown>;
    return el.options as Record<string, unknown>;
  }

  do(): void {
    this.elements.forEach((el) => { this.bag(el)[this.key] = this.to; });
  }

  undo(): void {
    this.elements.forEach((el, i) => {
      const bag = this.bag(el);
      const v = this.fromValues[i];
      if (v === undefined) delete bag[this.key];
      else bag[this.key] = v;
    });
  }
}

/** 复制一批元素：深拷贝 + +10pt 错位偏移，一次撤销全部移除 */
export class CopyElementsCommand implements Command {
  readonly label = '粘贴元素';
  private copied: LegacyPrintElement[] | null = null;
  constructor(
    private doc: DesignerDocument,
    private panel: LegacyPanel,
    private source: LegacyPrintElement[],
  ) {}

  do(): void {
    if (this.copied) {
      // redo：复用同一批对象，保证 key/撤销稳定
      for (const el of this.copied) this.doc.elementsOf(this.panel).push(el);
      return;
    }
    this.copied = this.source.map((el) => {
      const clone = JSON.parse(JSON.stringify(el)) as LegacyPrintElement;
      clone.options.left = (Number(clone.options.left) || 0) + 10;
      clone.options.top = (Number(clone.options.top) || 0) + 10;
      return clone;
    });
    for (const el of this.copied) this.doc.elementsOf(this.panel).push(el);
  }

  undo(): void {
    if (!this.copied) return;
    const arr = this.doc.elementsOf(this.panel);
    for (const el of this.copied) {
      const at = arr.indexOf(el);
      if (at >= 0) arr.splice(at, 1);
    }
  }
}

/** 整份模板替换：导入 JSON / 清空画布。保存元素对象引用，撤销后 key 不变 */
export class ReplaceDocumentCommand implements Command {
  readonly label = '替换模板';
  private fromPanels: LegacyPanel[];
  private toPanels: LegacyPanel[];
  constructor(private doc: DesignerDocument, toPanels: LegacyPanel[]) {
    // 保存引用数组（不是深拷贝），撤销后元素对象与 key 都保持稳定
    this.fromPanels = doc.template.panels.slice();
    this.toPanels = toPanels;
  }

  do(): void {
    const arr = this.doc.template.panels;
    arr.splice(0, arr.length, ...this.toPanels);
  }

  undo(): void {
    const arr = this.doc.template.panels;
    arr.splice(0, arr.length, ...this.fromPanels);
  }
}

/** 设置纸张宽高（mm），撤销恢复。作用于单个面板 */
export class SetPaperCommand implements Command {
  readonly label = '设置纸张';
  private from: { width: number; height: number };
  constructor(
    private doc: DesignerDocument,
    private panel: LegacyPanel,
    private to: { width: number; height: number },
  ) {
    this.from = { width: panel.width, height: panel.height };
  }

  private apply(v: { width: number; height: number }): void {
    this.panel.width = v.width;
    this.panel.height = v.height;
  }

  do(): void { this.apply(this.to); }
  undo(): void { this.apply(this.from); }
}

/**
 * 旋转纸张 90°（顺时针）：交换宽高并按几何映射重排元素，撤销时逆时针还原。
 * 映射在 pt 空间进行：x' = H-(y+h), y' = x, w' = h, h' = w。
 */
export class RotatePaperCommand implements Command {
  readonly label = '旋转纸张';
  private from: { width: number; height: number; rects: Rect[] };
  private to: { width: number; height: number; rects: Rect[] };

  constructor(
    private doc: DesignerDocument,
    private panel: LegacyPanel,
  ) {
    const els = panel.printElements ?? [];
    const rects = els.map((el) => ({
      left: Number(el.options.left) || 0,
      top: Number(el.options.top) || 0,
      width: Number(el.options.width) || 0,
      height: Number(el.options.height) || 0,
    }));
    const W = panel.width;
    const H = panel.height;
    // 顺时针：新纸张 W'=H, H'=W（纸张宽高仍以 mm 存回 panel）。
    // 元素 left/top/width/height 是 pt 单位，映射必须在 pt 空间进行，
    // 否则用 mm 数值（如 A4 的 297）去减 pt 坐标，元素会被算到 1/2.83 的错误位置。
    const Hpt = mmToPt(H);
    const toRects = rects.map((r) => ({
      left: Hpt - (r.top + r.height),
      top: r.left,
      width: r.height,
      height: r.width,
    }));
    this.from = { width: W, height: H, rects };
    this.to = { width: H, height: W, rects: toRects };
  }

  private apply(state: { width: number; height: number; rects: Rect[] }): void {
    this.panel.width = state.width;
    this.panel.height = state.height;
    (this.panel.printElements ?? []).forEach((el, i) => {
      const r = state.rects[i];
      if (!r) return;
      el.options.left = r.left;
      el.options.top = r.top;
      el.options.width = r.width;
      el.options.height = r.height;
    });
  }

  do(): void { this.apply(this.to); }
  undo(): void { this.apply(this.from); }
}

/** 元素旋转：属性面板 rotate 与画布旋转手柄共用，连续操作合并 */
export class RotateCommand implements Command {
  readonly label = '旋转元素';
  private to: number;
  constructor(
    private doc: DesignerDocument,
    private element: LegacyPrintElement,
    private from: number,
    to: number,
  ) {
    this.to = to;
  }

  private apply(v: number): void { this.element.options.rotate = v; }
  do(): void { this.apply(this.to); }
  undo(): void { this.apply(this.from); }

  merge(next: Command): boolean {
    if (!(next instanceof RotateCommand) || next.element !== this.element) return false;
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
