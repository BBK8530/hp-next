/**
 * 撤销重做：命令模式，不存整份 JSON 快照。
 *
 * 命令持有元素对象引用而不是数组下标 —— 增删元素后不会索引漂移。
 * 连续拖动 / 连续输入用 merge 合成一条，避免一次拖动产生几十条历史。
 */
import type { Panel, PrintElement } from '@hp/core';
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
    private element: PrintElement,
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
    private element: PrintElement,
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
    private panel: Panel,
    private element: PrintElement,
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
    private panel: Panel,
    private element: PrintElement,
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

/** 面板级属性（页码/水印/页眉页脚线）批量写入，撤销还原 */
export class SetPanelOptionsCommand implements Command {
  readonly label = '修改页面设置';
  private from: Record<string, unknown> = {};

  constructor(
    private doc: DesignerDocument,
    private panel: Panel,
    private to: Record<string, unknown>,
  ) {}

  do(): void {
    this.from = {};
    for (const key of Object.keys(this.to)) {
      this.from[key] = (this.panel as unknown as Record<string, unknown>)[key];
    }
    Object.assign(this.panel, this.to);
  }

  undo(): void {
    for (const key of Object.keys(this.from)) {
      const value = this.from[key];
      if (value === undefined) delete (this.panel as unknown as Record<string, unknown>)[key];
      else (this.panel as unknown as Record<string, unknown>)[key] = value;
    }
  }
}

/**
 * 模板级开关 willOutOfBounds：默认 true 允许越界。
 * 它是模板实例配置，不写进 toJSON 导出的模板 JSON。
 */
export class SetWillOutOfBoundsCommand implements Command {
  readonly label = '修改越界设置';
  private from: boolean;
  constructor(
    private doc: DesignerDocument,
    private to: boolean,
  ) {
    this.from = doc.willOutOfBounds;
  }

  do(): void { this.doc.willOutOfBounds = this.to; }
  undo(): void { this.doc.willOutOfBounds = this.from; }
}

/**
 * 新增面板：整页配置沿用当前页，只把元素清空。
 *
 * 纸张宽高、页眉/页脚线、奇偶页脚、页码（位置/格式/隐藏/续号）、水印、rotate 全带过来——
 * 新页是插在当前页后面接着排版，打印区一改就会出现「表头被裁」「页码跳到别处」这类怪事。
 * 只清 `printElements`：元素是这一页的内容，不能跟着复制。
 * 深拷贝用 JSON 往返（面板本来就是导出用的纯数据），避免两页共享同一个 watermarkOptions 对象。
 */
export class AddPanelCommand implements Command {
  readonly label = '新增页面';
  private panel: Panel;
  private index: number;

  constructor(
    private doc: DesignerDocument,
    afterIndex = doc.panels.length - 1,
    size?: { width: number; height: number },
  ) {
    const ref = doc.panelAt(afterIndex) ?? doc.panelAt(doc.panels.length - 1);
    this.index = doc.panels.length ? Math.max(0, Math.min(doc.panels.length, afterIndex + 1)) : 0;
    // 整页配置复制（深拷贝），再覆盖掉必须变的三个字段
    const copy = (ref ? JSON.parse(JSON.stringify(ref)) : {}) as Panel;
    delete copy.index;
    this.panel = {
      ...copy,
      width: size?.width ?? ref?.width ?? 210,
      height: size?.height ?? ref?.height ?? 297,
      printElements: [],
    };
    // 指定了别的尺寸时，沿用的 rotate 标志会与宽高矛盾（横向标志 + 纵向尺寸）
    if (size) delete this.panel.rotate;
  }

  /** 插入后的面板对象（切页用，命令执行前也可读） */
  get created(): Panel {
    return this.panel;
  }

  do(): void {
    this.doc.panels.splice(this.index, 0, this.panel);
  }

  undo(): void {
    const at = this.doc.panels.indexOf(this.panel);
    if (at >= 0) this.doc.panels.splice(at, 1);
  }
}

/** 删除面板：至少保留一页；撤销时回到原位置 */
export class RemovePanelCommand implements Command {
  readonly label = '删除页面';
  private index = -1;

  constructor(
    private doc: DesignerDocument,
    private panel: Panel,
  ) {}

  do(): void {
    if (this.doc.panels.length <= 1) return;
    const at = this.doc.panels.indexOf(this.panel);
    if (at < 0) return;
    this.index = at;
    this.doc.panels.splice(at, 1);
  }

  undo(): void {
    if (this.index < 0) return;
    this.doc.panels.splice(Math.min(this.index, this.doc.panels.length), 0, this.panel);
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
    protected element: PrintElement,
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
    private element: PrintElement,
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

/** 单个元素的变更前 / 变更后几何对，批量命令持有 */
export interface MovePair {
  element: PrintElement;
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
    private elements: PrintElement[],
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
    private elements: PrintElement[],
    private key: string,
    from: unknown[],
    to: unknown,
    private target: OptionTarget = 'options',
  ) {
    this.fromValues = from;
    this.to = to;
  }

  private bag(el: PrintElement): Record<string, unknown> {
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
  private copied: PrintElement[] | null = null;
  constructor(
    private doc: DesignerDocument,
    private panel: Panel,
    private source: PrintElement[],
  ) {}

  do(): void {
    if (this.copied) {
      // redo：复用同一批对象，保证 key/撤销稳定
      for (const el of this.copied) this.doc.elementsOf(this.panel).push(el);
      return;
    }
    this.copied = this.source.map((el) => {
      const clone = JSON.parse(JSON.stringify(el)) as PrintElement;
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

/**
 * 清空指定页的全部元素，撤销恢复。元素对象引用原样保存，撤销后 key 不变。
 * 与「清空整份模板」不同，本命令只动一页的 printElements，其它页与纸张设置不变。
 */
export class ClearPanelCommand implements Command {
  readonly label = '清空本页';
  private from: PrintElement[];
  constructor(private panel: Panel) {
    this.from = (panel.printElements ?? []).slice();
  }

  do(): void {
    this.panel.printElements = [];
  }

  undo(): void {
    this.panel.printElements = this.from.slice();
  }
}

/** 整份模板替换：导入 JSON / 清空画布。保存元素对象引用，撤销后 key 不变 */
export class ReplaceDocumentCommand implements Command {
  readonly label = '替换模板';
  private fromPanels: Panel[];
  private toPanels: Panel[];
  /**
   * 撤销后要恢复的页码。只有「清空整份模板」会设置：多页清空成 1 页后原编辑页索引
   * 会越界，撤销后要回到原来那页，否则停在第 0 页像是画布没恢复。导入模板不设置
   * （固定跳第 0 页）。
   */
  private fromPanelIndex?: number;
  private restorePanel?: (index: number) => void;
  constructor(private doc: DesignerDocument, toPanels: Panel[]) {
    // 保存引用数组（不是深拷贝），撤销后元素对象与 key 都保持稳定
    this.fromPanels = doc.template.panels.slice();
    this.toPanels = toPanels;
  }

  /** 记录替换前的编辑页，并给出撤销时恢复页码的回调 */
  rememberPanel(index: number, restore: (index: number) => void): void {
    this.fromPanelIndex = index;
    this.restorePanel = restore;
  }

  do(): void {
    const arr = this.doc.template.panels;
    arr.splice(0, arr.length, ...this.toPanels);
  }

  undo(): void {
    const arr = this.doc.template.panels;
    arr.splice(0, arr.length, ...this.fromPanels);
    if (this.restorePanel && this.fromPanelIndex !== undefined) {
      this.restorePanel(Math.min(this.fromPanelIndex, this.fromPanels.length - 1));
    }
  }
}

/** 设置纸张宽高（mm），撤销恢复。作用于单个面板 */
export class SetPaperCommand implements Command {
  readonly label = '设置纸张';
  private from: { width: number; height: number };
  constructor(
    private doc: DesignerDocument,
    private panel: Panel,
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
 * 旋转纸张 90°：
 * 只交换宽高 + 切换 panel.rotate 标志，**元素坐标完全不动**。
 *
 * 实现：
 *   rotatePaper(){ this.rotate=!this.rotate; this.resize(paperType, height, width, rotate) }
 *   resize(t,e,i,n){ this.width=e; this.height=i; this.rotate=n; designPaper.resize(e,i) }
 * rotate 字段只随模板 JSON 透传，打印/PDF 不消费它，元素坐标始终不变。
 * 所以这里也不做几何映射或额外旋转，避免「旋转后文字竖排/元素错位」。
 */
export class RotatePaperCommand implements Command {
  readonly label = '旋转纸张';
  private from: { width: number; height: number; rotate: boolean | undefined };
  private to: { width: number; height: number; rotate: boolean };

  constructor(
    private doc: DesignerDocument,
    private panel: Panel,
  ) {
    this.from = { width: panel.width, height: panel.height, rotate: panel.rotate };
    this.to = {
      width: panel.height,
      height: panel.width,
      rotate: !panel.rotate,
    };
  }

  private apply(state: { width: number; height: number; rotate?: boolean }): void {
    this.panel.width = state.width;
    this.panel.height = state.height;
    this.panel.rotate = state.rotate;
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
    private element: PrintElement,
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
