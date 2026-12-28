/**
 * 撤销重做：命令模式，不存整份 JSON 快照。
 *
 * 命令持有元素对象引用而不是数组下标 —— 增删元素后不会索引漂移。
 * 连续拖动 / 连续输入用 merge 合成一条，避免一次拖动产生几十条历史。
 */
import { cleanNumber, type Panel, type PrintElement } from '@hp/core';
import type { DesignerDocument } from './document.js';

/** 文档变更类型：随 change 事件与 onDataChanged(type, json) 一起传给调用方 */
export type ChangeType =
  | 'add'
  | 'delete'
  | 'move'
  | 'resize'
  | 'rotate'
  | 'option'
  | 'table'
  | 'paper'
  | 'reorder'
  | 'import'
  | 'clear';

export interface Command {
  readonly label: string;
  /** 本命令写入模板时属于哪类变更；silent 命令不需要 */
  readonly changeType?: ChangeType;
  do(): void;
  undo(): void;
  /** 返回 true 表示当前命令已被合并进 this，调用方不必再压栈 */
  merge?(next: Command): boolean;
  /**
   * 纯视图或实例状态命令（缩放 / 网格 / 标尺 / 允许越界）：进撤销栈，但不写模板。
   * CommandStack 因此不触发 doc.emit()，避免误报「已修改」和多余的画布重绘。
   */
  readonly silent?: boolean;
  /**
   * 本命令作用的页面（撤销/重做后用于把画布切到受影响页）。
   * 模板级命令（如 willOutOfBounds）返回空数组；页面已被移除时仍返回原引用，
   * 由调用方按当前文档是否存在决定是否切页。
   */
  affectedPanels?(direction?: 'undo' | 'redo'): Panel[];
}

/** 从元素反查所属面板（去重）；元素当前不在文档中时返回空数组 */
function panelsOfElements(doc: DesignerDocument, elements: PrintElement[]): Panel[] {
  const out: Panel[] = [];
  for (const el of elements) {
    const panel = doc.handleOf(el)?.panel;
    if (panel && !out.includes(panel)) out.push(panel);
  }
  return out;
}

/** 写值的目标：options 或 typeOptions（printElementType） */
export type OptionTarget = 'options' | 'typeOptions';

/**
 * 表格列属性写入：目标是列对象（`options.columns` 里的一个 ColDef，或嵌套表头的叶子列）。
 * 命令持有**列对象引用**而不是下标 —— 与其它命令同原则，列数组增删后不漂移。
 */
export class SetColumnOptionCommand implements Command {
  readonly label = '修改列属性';
  readonly changeType: ChangeType = 'table';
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

  affectedPanels(): Panel[] { return panelsOfElements(this.doc, [this.element]); }
}

/**
 * 列数组增删/排序/复选：整体替换 options.columns（含嵌套表头形状），撤销还原。
 *
 * 同时同步分组字段：列的 field 被改名/删除后，groupFields 里已不存在的字段必须剔除，
 * 否则渲染侧拿旧字段分组会得到全空 key。同步记录原值，undo 时一并还原。
 */
export class SetColumnsCommand implements Command {
  readonly label = '修改表格列';
  readonly changeType: ChangeType = 'table';
  private groupFieldsBag: Record<string, unknown> | null = null;
  private groupFieldsFrom: unknown;
  private groupFieldsHad = false;

  constructor(
    private doc: DesignerDocument,
    private element: PrintElement,
    private from: unknown,
    private to: unknown,
  ) {}

  /** groupFields 写回的 bag：哪个上面有值就写哪个 */
  private findGroupFieldsBag(): Record<string, unknown> | null {
    const opts = this.element.options as Record<string, unknown>;
    if (opts.groupFields !== undefined) return opts;
    const type = this.element.printElementType as Record<string, unknown> | undefined;
    if (type?.groupFields !== undefined) return type;
    return null;
  }

  do(): void {
    (this.element.options as Record<string, unknown>).columns = this.to;
    const bag = this.findGroupFieldsBag();
    this.groupFieldsBag = bag;
    if (!bag) return;
    this.groupFieldsFrom = bag.groupFields;
    this.groupFieldsHad = Object.prototype.hasOwnProperty.call(bag, 'groupFields');
    if (!Array.isArray(bag.groupFields)) return;
    const fields = columnFieldSet(this.to);
    const kept = (bag.groupFields as unknown[]).filter((f) => fields.has(String(f)));
    if (kept.length !== (bag.groupFields as unknown[]).length) bag.groupFields = kept;
  }

  undo(): void {
    (this.element.options as Record<string, unknown>).columns = this.from;
    if (!this.groupFieldsBag) return;
    if (this.groupFieldsHad) this.groupFieldsBag.groupFields = this.groupFieldsFrom;
    else delete this.groupFieldsBag.groupFields;
  }

  affectedPanels(): Panel[] { return panelsOfElements(this.doc, [this.element]); }
}

/** 从 columns（单层或嵌套表头）里取出所有非空 field，供分组字段同步比对 */
function columnFieldSet(columns: unknown): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(columns) || !columns.length) return out;
  const arr = columns as unknown[];
  // 嵌套表头取最后一行（叶子列）；单层表头就是数组本身
  const leaf = Array.isArray(arr[0]) ? (arr[arr.length - 1] as unknown[]) : arr;
  for (const raw of leaf) {
    if (!raw || typeof raw !== 'object') continue;
    const f = (raw as Record<string, unknown>).field;
    if (typeof f === 'string' && f) out.add(f);
  }
  return out;
}

export class AddElementCommand implements Command {
  readonly label = '新增元素';
  readonly changeType: ChangeType = 'add';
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

  affectedPanels(): Panel[] { return [this.panel]; }
}

export class DeleteElementCommand implements Command {
  readonly label = '删除元素';
  readonly changeType: ChangeType = 'delete';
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

  affectedPanels(): Panel[] { return [this.panel]; }
}

/**
 * 元素列表调序：前移/后移就是 printElements 数组里的下标交换。
 * 数组顺序同时决定叠放和打印顺序（越靠后越上层），所以这里不改变任何元素属性，
 * 撤销按原下标插回。元素身份仍是对象引用，不受其它增删影响。
 */
export class ReorderElementCommand implements Command {
  readonly label = '调整元素顺序';
  readonly changeType: ChangeType = 'reorder';
  private from = -1;

  constructor(
    private doc: DesignerDocument,
    private panel: Panel,
    private element: PrintElement,
    private delta: -1 | 1,
  ) {}

  do(): void {
    const arr = this.doc.elementsOf(this.panel);
    const at = arr.indexOf(this.element);
    const target = at + this.delta;
    if (at < 0 || target < 0 || target >= arr.length) return;
    this.from = at;
    arr.splice(at, 1);
    arr.splice(target, 0, this.element);
  }

  undo(): void {
    if (this.from < 0) return;
    const arr = this.doc.elementsOf(this.panel);
    const at = arr.indexOf(this.element);
    if (at < 0) return;
    arr.splice(at, 1);
    arr.splice(Math.min(this.from, arr.length), 0, this.element);
  }

  affectedPanels(): Panel[] { return [this.panel]; }
}

/**
 * 批量删除：多选后一次删除全部元素，一条命令、一次撤销全部恢复。
 *
 * 构造时记录每个元素在各自面板数组里的原始下标；undo 按原始下标升序插回，
 * 恰好恢复删除前的顺序（同面板多个元素也不会倒序或错位）。
 */
export class DeleteElementsCommand implements Command {
  readonly label = '删除元素';
  readonly changeType: ChangeType = 'delete';
  private entries: Array<{ panel: Panel; element: PrintElement; index: number }> = [];

  constructor(
    private doc: DesignerDocument,
    items: Array<{ panel: Panel; element: PrintElement }>,
  ) {
    for (const item of items) {
      const arr = doc.elementsOf(item.panel);
      const index = arr.indexOf(item.element);
      this.entries.push({ panel: item.panel, element: item.element, index });
    }
  }

  do(): void {
    for (const entry of this.entries) {
      const arr = this.doc.elementsOf(entry.panel);
      const at = arr.indexOf(entry.element);
      if (at >= 0) arr.splice(at, 1);
    }
  }

  undo(): void {
    // 删除时按 entries 顺序移除；恢复时同面板按原始下标从小到大插入即可还原原顺序
    const ordered = this.entries
      .filter((e) => e.index >= 0)
      .sort((a, b) => a.index - b.index);
    for (const entry of ordered) {
      const arr = this.doc.elementsOf(entry.panel);
      arr.splice(Math.min(entry.index, arr.length), 0, entry.element);
    }
  }

  affectedPanels(): Panel[] {
    const out: Panel[] = [];
    for (const entry of this.entries) {
      if (!out.includes(entry.panel)) out.push(entry.panel);
    }
    return out;
  }
}

/** 面板级属性（页码/水印/页眉页脚线）批量写入，撤销还原 */
export class SetPanelOptionsCommand implements Command {
  readonly label = '修改页面设置';
  readonly changeType: ChangeType = 'paper';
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

  affectedPanels(): Panel[] { return [this.panel]; }
}

/**
 * 模板级开关 willOutOfBounds：默认 false 禁止越界。
 * 它是模板实例配置，不写进 toJSON 导出的模板 JSON。
 */
export class SetWillOutOfBoundsCommand implements Command {
  readonly label = '修改越界设置';
  readonly silent = true;
  private from: boolean;
  constructor(
    private doc: DesignerDocument,
    private to: boolean,
  ) {
    this.from = doc.willOutOfBounds;
  }

  do(): void { this.doc.willOutOfBounds = this.to; }
  undo(): void { this.doc.willOutOfBounds = this.from; }

  /** 模板级设置，不属于任何页面，撤销/重做不切页 */
  affectedPanels(): Panel[] { return []; }
}

/**
 * 视图缩放：进撤销栈，但只改画布 transform 与工具栏显示，不写模板。
 * 连续点 +/− 在合并窗口内算一步（与拖动/输入的合并规则一致）。
 */
export class SetZoomCommand implements Command {
  readonly label = '缩放';
  readonly silent = true;
  constructor(
    private applyZoom: (zoom: number) => void,
    private from: number,
    public to: number,
  ) {}

  do(): void { this.applyZoom(this.to); }
  undo(): void { this.applyZoom(this.from); }

  merge(next: Command): boolean {
    if (!(next instanceof SetZoomCommand)) return false;
    this.to = next.to;
    return true;
  }
}

export interface GuidesState { grid: boolean; ruler: boolean }

/**
 * 网格 / 标尺开关：同样是视图状态，可撤销，但不写模板、不触发文档变更。
 * 每次勾选各占一步（与「允许越界」等开关一致，不做时间窗合并）。
 */
export class SetGuidesCommand implements Command {
  readonly label = '网格/标尺';
  readonly silent = true;
  constructor(
    private applyGuides: (state: GuidesState) => void,
    private from: GuidesState,
    private to: GuidesState,
  ) {}

  do(): void { this.applyGuides(this.to); }
  undo(): void { this.applyGuides(this.from); }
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
  readonly changeType: ChangeType = 'paper';
  private panel: Panel;
  private index: number;
  /** 新增前的基准页：撤销新增后切回这一页，而不是停在同下标的别的页 */
  private origin?: Panel;

  constructor(
    private doc: DesignerDocument,
    afterIndex = doc.panels.length - 1,
    size?: { width: number; height: number },
  ) {
    const ref = doc.panelAt(afterIndex) ?? doc.panelAt(doc.panels.length - 1);
    this.origin = ref;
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

  affectedPanels(direction?: 'undo' | 'redo'): Panel[] {
    // 撤销后新增页已被移除：回到新增前的基准页；重做后跳到重新出现的页
    if (direction === 'undo') return this.origin ? [this.origin] : [];
    return [this.panel];
  }
}

/** 删除面板：至少保留一页；撤销时回到原位置 */
export class RemovePanelCommand implements Command {
  readonly label = '删除页面';
  readonly changeType: ChangeType = 'paper';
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

  affectedPanels(): Panel[] { return [this.panel]; }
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
    // 几何数值落库前统一去浮点尾噪（251.77600000000007 -> 251.776），
    // 避免属性面板与导出 JSON 出现二进制舍入残差；from 保持原值以便撤销完整还原。
    this.to = {
      left: cleanNumber(to.left),
      top: cleanNumber(to.top),
      width: cleanNumber(to.width),
      height: cleanNumber(to.height),
    };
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

  affectedPanels(): Panel[] { return panelsOfElements(this.doc, [this.element]); }
}

export class MoveCommand extends GeometryCommand {
  readonly label = '移动元素';
  readonly changeType: ChangeType = 'move';
  protected apply(r: Rect): void {
    const o = this.element.options;
    o.left = r.left;
    o.top = r.top;
  }
}

export class ResizeCommand extends GeometryCommand {
  readonly label = '缩放元素';
  readonly changeType: ChangeType = 'resize';
  protected apply(r: Rect): void {
    const o = this.element.options;
    o.left = r.left;
    o.top = r.top;
    o.width = r.width;
    o.height = r.height;
  }
}

/**
 * 分组字段多选：一次写回 groupFields，并在选中非空时清掉 groupFieldsFormatter（两者互斥）。
 * 撤销同时还原两个 key，各自按自己的 target 写回（groupFields 常在 printElementType，
 * formatter 常在 options，见 TYPE_OPTION_KEYS）。
 */
export class SetGroupFieldsCommand implements Command {
  readonly label = '修改分组字段';
  readonly changeType: ChangeType = 'table';
  private formatterFrom: unknown;
  private formatterCleared = false;
  constructor(
    private doc: DesignerDocument,
    private element: PrintElement,
    private from: unknown,
    private to: unknown,
    private fieldsTarget: OptionTarget = 'options',
    private formatterTarget: OptionTarget = 'options',
  ) {}

  private bag(target: OptionTarget): Record<string, unknown> {
    if (target === 'typeOptions') {
      return (this.element.printElementType ??= { type: '' }) as Record<string, unknown>;
    }
    return this.element.options as Record<string, unknown>;
  }

  do(): void {
    const fieldsBag = this.bag(this.fieldsTarget);
    if (this.to === undefined || this.to === null || (Array.isArray(this.to) && this.to.length === 0)) {
      delete fieldsBag.groupFields;
    } else {
      fieldsBag.groupFields = this.to;
    }
    // 互斥：选了字段就清掉「分组字段函数」，避免渲染侧函数优先导致选择无效
    const fmtBag = this.bag(this.formatterTarget);
    if (fmtBag.groupFieldsFormatter !== undefined) {
      this.formatterFrom = fmtBag.groupFieldsFormatter;
      delete fmtBag.groupFieldsFormatter;
      this.formatterCleared = true;
    } else {
      this.formatterCleared = false;
    }
  }

  undo(): void {
    const fieldsBag = this.bag(this.fieldsTarget);
    if (this.from === undefined || this.from === null || (Array.isArray(this.from) && this.from.length === 0)) {
      delete fieldsBag.groupFields;
    } else {
      fieldsBag.groupFields = this.from;
    }
    if (this.formatterCleared) this.bag(this.formatterTarget).groupFieldsFormatter = this.formatterFrom;
  }

  affectedPanels(): Panel[] { return panelsOfElements(this.doc, [this.element]); }
}

export class SetOptionCommand implements Command {
  readonly label = '修改属性';
  readonly changeType: ChangeType = 'option';
  private to: unknown;
  constructor(
    private doc: DesignerDocument,
    private element: PrintElement,
    private key: string,
    private from: unknown,
    to: unknown,
    private target: OptionTarget = 'options',
  ) {
    this.to = typeof to === 'number' ? cleanNumber(to) : to;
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

  affectedPanels(): Panel[] { return panelsOfElements(this.doc, [this.element]); }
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
  readonly changeType: ChangeType = 'move';
  private to: Rect[];
  constructor(
    private doc: DesignerDocument,
    private elements: PrintElement[],
    private from: Rect[],
    to: Rect[],
  ) {
    this.to = to.map((r) => ({
      left: cleanNumber(r.left),
      top: cleanNumber(r.top),
      width: cleanNumber(r.width),
      height: cleanNumber(r.height),
    }));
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

  affectedPanels(): Panel[] { return panelsOfElements(this.doc, this.elements); }
}

/** 批量属性修改：多选后统一改一个属性（表单项、字体等） */
export class MultiSetOptionCommand implements Command {
  readonly label = '批量修改属性';
  readonly changeType: ChangeType = 'option';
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
    this.to = typeof to === 'number' ? cleanNumber(to) : to;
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

  affectedPanels(): Panel[] { return panelsOfElements(this.doc, this.elements); }
}

/** 复制一批元素：深拷贝 + +10pt 错位偏移，一次撤销全部移除 */
export class CopyElementsCommand implements Command {
  readonly label = '粘贴元素';
  readonly changeType: ChangeType = 'add';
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

  affectedPanels(): Panel[] { return [this.panel]; }
}

/**
 * 清空一页或多页的元素，撤销恢复。元素对象引用原样保存，撤销后 key 不变。
 *
 * 只动 printElements：页眉线 / 页脚线 / 页码（位置、页码格式、显示页码、页码续排）/ 水印 /
 * 纸张宽高与 rotate 一律保留 —— 「清空本页」与「清空全部」都只是清元素，
 * 清完仍然是一张「配置好、只是还没放东西」的纸。页数也不变（清空全部不会把多页
 * 模板合成一页），所以各页自己的配置都还在，切页即可继续排版。
 */
export class ClearPanelsCommand implements Command {
  readonly label: string;
  readonly changeType: ChangeType = 'clear';
  private panels: Panel[];
  private from: PrintElement[][];
  constructor(panels: Panel | Panel[]) {
    this.panels = Array.isArray(panels) ? panels.slice() : [panels];
    this.from = this.panels.map((p) => (p.printElements ?? []).slice());
    this.label = this.panels.length > 1 ? '清空全部' : '清空本页';
  }

  do(): void {
    for (const p of this.panels) p.printElements = [];
  }

  undo(): void {
    this.panels.forEach((p, i) => {
      p.printElements = this.from[i].slice();
    });
  }

  affectedPanels(): Panel[] { return this.panels.slice(); }
}

/** 整份模板替换（导入 JSON）。保存元素对象引用，撤销后 key 不变 */
export class ReplaceDocumentCommand implements Command {
  readonly label = '替换模板';
  readonly changeType: ChangeType = 'import';
  private fromPanels: Panel[];
  private toPanels: Panel[];
  constructor(private doc: DesignerDocument, toPanels: Panel[]) {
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

  /**
   * 整份模板已替换：撤销回到旧模板、重做回到新模板，统一落到新文档第一页。
   * 只返回首页引用而不是整个数组 —— 若返回全部页，当前索引纠正后仍落在新文档某页上，
   * 会被「当前页在受影响范围内就不跳」的规则挡掉，无法回到第一页。
   */
  affectedPanels(direction?: 'undo' | 'redo'): Panel[] {
    const target = direction === 'undo' ? this.fromPanels : this.toPanels;
    return target.length ? [target[0]!] : [];
  }
}

/** 设置纸张宽高（mm），撤销恢复。作用于单个面板 */
export class SetPaperCommand implements Command {
  readonly label = '设置纸张';
  readonly changeType: ChangeType = 'paper';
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

  affectedPanels(): Panel[] { return [this.panel]; }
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
  readonly changeType: ChangeType = 'paper';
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

  affectedPanels(): Panel[] { return [this.panel]; }
}

/** 元素旋转：属性面板 rotate 与画布旋转手柄共用，连续操作合并 */
export class RotateCommand implements Command {
  readonly label = '旋转元素';
  readonly changeType: ChangeType = 'rotate';
  private to: number;
  constructor(
    private doc: DesignerDocument,
    private element: PrintElement,
    private from: number,
    to: number,
  ) {
    this.to = cleanNumber(to);
  }

  private apply(v: number): void { this.element.options.rotate = v; }
  do(): void { this.apply(this.to); }
  undo(): void { this.apply(this.from); }

  merge(next: Command): boolean {
    if (!(next instanceof RotateCommand) || next.element !== this.element) return false;
    this.to = next.to;
    return true;
  }

  affectedPanels(): Panel[] { return panelsOfElements(this.doc, [this.element]); }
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
    if (!cmd.silent) this.doc.emit(cmd.changeType ?? 'option');
  }

  /** 撤销一步；返回被撤销的命令（调用方据此把画布切到受影响页） */
  undo(): Command | undefined {
    const cmd = this.undoStack.pop();
    if (!cmd) return undefined;
    cmd.undo();
    this.redoStack.push(cmd);
    this.lastAt = 0;
    if (!cmd.silent) this.doc.emit(cmd.changeType ?? 'option');
    return cmd;
  }

  /** 重做一步；返回被重做的命令 */
  redo(): Command | undefined {
    const cmd = this.redoStack.pop();
    if (!cmd) return undefined;
    cmd.do();
    this.undoStack.push(cmd);
    this.lastAt = 0;
    if (!cmd.silent) this.doc.emit(cmd.changeType ?? 'option');
    return cmd;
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
