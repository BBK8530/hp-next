/**
 * 设计器入口。
 *
 * 设计器不重写渲染，它只是渲染内核 + 元素注册表的一个消费者：
 * 画布复用 def.render + elementBoxTag（与打印同源），属性面板复用元素的 schema，
 * 组件库复用 registry.list()。新增元素依然只写一个 defineElement(...)。
 *
 * 拖入新增 / 选中 / 移动 / 缩放 / 吸附 / 属性面板 / 多选对齐 / 纸张 /
 * 删除 / 撤销重做 / 保存预览。缩放、网格、标尺等视图状态也进同一撤销栈，
 * 但不写模板 JSON（silent 命令不触发文档变更）。
 * 表格单元格右键提供「向左/向右插入列、删除列」菜单。
 */
import {
  CanvasMeasurer,
  defaultRegistry,
  DomHtmlMeasurer,
  Emitter,
  type ElementRegistry,
  type EventHandler,
  type Panel,
  type Template,
  type TextMeasurer,
} from '@hp/core';
import {
  CommandStack,
  SetPaperCommand,
  RotatePaperCommand,
  ReplaceDocumentCommand,
  ClearPanelsCommand,
  MultiSetOptionCommand,
  AddPanelCommand,
  RemovePanelCommand,
  SetPanelOptionsCommand,
  SetWillOutOfBoundsCommand,
  SetZoomCommand,
  SetGuidesCommand,
  SetColumnsCommand,
  ReorderElementCommand,
  type ChangeType,
  type Command,
  type GuidesState,
} from './commands.js';
import { DesignerCanvas } from './canvas.js';
import { ElementList, ELEMENT_LIST_CSS } from './element-list.js';
import { DesignerDocument, type DesignerConfig, type ElementHandle } from './document.js';
import { isDraggable } from './constraints.js';
import { tableEditFlagsOf } from './table-edit.js';
import { Palette, PALETTE_CSS } from './palette.js';
import { PropertyPanel, PROPS_CSS, insertTableColumn, deleteTableColumn, countLeafColumns, normalizeFields, type FieldOption } from './property-panel.js';
import { JSON_VIEW_CSS, renderJsonTree } from './json-view.js';
import { applySchemaOverride, type SchemaOverride, type SchemaOverrides } from './config.js';
import type { ImagePickHandler } from './image-pick.js';
import type { ImageCompressOptions } from './image-compress.js';
import type { AlignMode, Axis } from './align.js';

export type { ChangeType } from './commands.js';
export { applySchemaOverride } from './config.js';
export type { SchemaOverride, SchemaOverrides } from './config.js';
export { fitImageSize, outputMimeOf, compressImageFile, DEFAULT_MAX_EDGE, DEFAULT_QUALITY } from './image-compress.js';
export type { ImageCompressOptions, CompressedImage } from './image-compress.js';
export type { ImagePickContext, ImagePickHandler } from './image-pick.js';

/** 纸张预设（mm） */
export const PAPER_PRESETS: Record<string, { width: number; height: number }> = {
  A3: { width: 297, height: 420 },
  A4: { width: 210, height: 297 },
  A5: { width: 148, height: 210 },
  B3: { width: 353, height: 500 },
  B4: { width: 250, height: 353 },
  B5: { width: 176, height: 250 },
};

/**
 * 按面板实际尺寸（mm）反查纸张预设。
 *
 * 本工程模板只存 width/height，不带参考实现的 `paperType`，所以工具栏下拉
 * 只能由尺寸反推。宽高互换视为同一预设的横向（landscape）。
 * 容差 0.5mm：模板可能来自 mm↔pt 往返，存在 1e-13 级误差，但 0.5mm 也挡得住
 * 手改的「209.9」这类近似值。各预设的正向/横向互不重合（无正方形预设），无歧义。
 */
export function matchPaperPreset(
  widthMm: number,
  heightMm: number,
): { name: string; landscape: boolean } | null {
  if (!Number.isFinite(widthMm) || !Number.isFinite(heightMm)) return null;
  const TOL = 0.5;
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= TOL;
  for (const [name, size] of Object.entries(PAPER_PRESETS)) {
    if (near(widthMm, size.width) && near(heightMm, size.height)) return { name, landscape: false };
    if (near(widthMm, size.height) && near(heightMm, size.width)) return { name, landscape: true };
  }
  return null;
}

/**
 * 按横放标志取预设的实际写入尺寸。
 *
 * `PAPER_PRESETS` 存的是纵向尺寸，横放时宽高互换 —— 与 `RotatePaperCommand`
 * 「只交换宽高 + 置 rotate」按同一套规则，所以横向模板里改选预设不会被打回纵向。
 */
export function orientedPaper(
  size: { width: number; height: number },
  landscape: boolean,
): { width: number; height: number } {
  return landscape
    ? { width: size.height, height: size.width }
    : { width: size.width, height: size.height };
}

export { DesignerDocument } from './document.js';
export {
  CommandStack, AddElementCommand, DeleteElementCommand, DeleteElementsCommand, MoveCommand, ResizeCommand,
  SetOptionCommand, MultiMoveCommand, MultiSetOptionCommand, CopyElementsCommand,
  ReplaceDocumentCommand, SetPaperCommand, RotatePaperCommand, RotateCommand,
  AddPanelCommand, RemovePanelCommand, SetPanelOptionsCommand,
  SetWillOutOfBoundsCommand, SetZoomCommand, SetGuidesCommand, SetColumnOptionCommand, SetColumnsCommand,
  SetGroupFieldsCommand,
  ReorderElementCommand,
} from './commands.js';
export { ElementList, ELEMENT_LIST_CSS } from './element-list.js';
export { COLUMN_PROPS_SCHEMA } from './column-props.js';
export { insertTableColumn, deleteTableColumn, countLeafColumns, isFullRowNode, hintOf, normalizeFields, codeChangeError, optionTargetOf } from './property-panel.js';
export type { FieldOption } from './property-panel.js';
export {
  isDraggable, elementsInMarquee, withinPaper, settleRect, clampGroupDelta, clampLineTop,
  dragAxisOf, constrainDelta,
  resizeRotatedRect, quantizeRotatedResize, clampRotatedRectToPaper,
  settleRotatedMove, settleRotatedResize, rotationFitsPaper, clampRotationToPaper, rotatedHandleCursor,
  type ResizeDir, type DragAxis, type RotatedResizeCursor, type MarqueeBox,
} from './constraints.js';
export { snapRect, snapResizeRect, ptToPx, pxToPt } from './viewport.js';
export { boundsOf, alignRects, distributeRects, spaceRects } from './align.js';
export { renderDesignElement, writeBackAutoWidth } from './render.js';
export { handlesForType } from './canvas.js';
export type { HandleDir, TableHeaderCell } from './canvas.js';
export type { Command, GuidesState, OptionTarget, Rect } from './commands.js';
export type { AlignMode, Axis, Bounds } from './align.js';
export type { ElementHandle } from './document.js';

export interface CreateDesignerOptions extends DesignerConfig {
  /** 覆盖全局注册表（隔离测试 / 自定义元素集） */
  registry?: ElementRegistry;
  zoom?: number;
  /**
   * 文本测量器：设计态折行（长文本）用它量宽，应与打印/预览保持一致。
   * 不传时浏览器环境用 CanvasMeasurer，无 DOM 环境回退 ApproxMeasurer。
   */
  measurer?: TextMeasurer;
  /** 字体候选，font 控件下拉候选 */
  fontList?: string[];
  /**
   * 模板字段字典，字段名下拉的候选来源。
   *
   * 传 `{ field, text }` 时下拉显示中文名、写回 field（模板级 fields 就是这个用法）；
   * 不传则退回打印数据的顶层 key。
   */
  fields?: readonly (string | FieldOption)[];
  /** 运行时 schema 改写 */
  schemaOverrides?: SchemaOverrides;
  /**
   * 图片选择回调。
   * 不传时：属性面板内置「选文件 -> 压缩 -> base64 写回」。
   * 传入时：把选中的 File 交给外部，外部用 return 或 ctx.setUrl 回填图片地址。
   */
  onImageChoose?: ImagePickHandler;
  /** 图片压缩默认参数（maxEdge/quality/outputType） */
  imageCompressOptions?: ImageCompressOptions;
  /**
   * 顶部操作按钮容器（导入 JSON / 查看 JSON / 清空本页 / 清空全部 / 预览/打印 / 保存 JSON）。
   * 传入时把这一组按钮挂到该容器（如页面最上方栏的右侧）；不传时仍留在工具栏右侧。
   */
  actionsContainer?: HTMLElement;
  /** 主选中框左上角显示宽高 box，hover 未选中元素时同样显示（对齐参照 showSizeBox，默认 true） */
  showSizeBox?: boolean;
  /** 拖动/缩放时显示坐标位置信息（对齐参照 HIPRINT_CONFIG.showPosition，默认 true） */
  showPosition?: boolean;
  /** 坐标是否带 pt 单位（对齐参照 HIPRINT_CONFIG.positionUnit，默认 true） */
  positionUnit?: boolean;
  /** 坐标标签改为线模式：红字无底色、居中在线上（对齐参照 positionLineMode，默认 false） */
  positionLineMode?: boolean;
}

/**
 * 设计器实例事件。
 *
 * 每个实例各有自己的订阅表，不会收到别的实例的事件。
 * 监听函数里报的错不会挡住同事件的其他监听，但会抛给触发事件的操作。
 */
export interface DesignerEvents {
  /** 模板内容变了；type 说明写了什么，json 是紧凑格式，内容与 toJSON() 一致 */
  change: { type: ChangeType; template: Template; json: string };
  /** 选中元素变了，payload 为当前选中的元素数组 */
  selectionchange: Template['panels'][number]['printElements'];
  /** 当前页变了，payload 为新的页码（从 0 开始） */
  panelchange: number;
  /** 缩放 / 网格 / 标尺 / 允许越界开关变了，payload 是当前设置 */
  viewchange: { zoom: number; grid: boolean; ruler: boolean; willOutOfBounds: boolean };
  /** 撤销了一步 */
  undo: void;
  /** 重做了一步 */
  redo: void;
  /** 用户点了「预览/打印」按钮 */
  preview: void;
  /** 用户点了「保存 JSON」，payload 为导出的 JSON 字符串 */
  save: string;
  /** 出现错误，payload 与 onError 收到的相同 */
  error: unknown;
}

export interface Designer {
  /** 当前模板（引用，实时反映编辑） */
  readonly template: Template;
  /** 序列化保存：输出模板 JSON */
  toJSON(): string;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  setZoom(zoom: number): void;
  setPanel(index: number): void;
  /** 多页：在当前页后新增一页并切过去 */
  addPanel(): void;
  /** 多页：删除指定页（至少保留一页） */
  removePanel(index?: number): void;
  deleteSelected(): void;
  /** 预览回调：外层接现有 renderTemplate / 打印流程 */
  onPreview?: () => void;
  destroy(): void;
  readonly el: HTMLElement;

  // —— O1 多选 / 对齐分布 ——
  selectAll(): void;
  getSelected(): Template['panels'][number]['printElements'];
  align(mode: AlignMode): void;
  distribute(axis: Axis): void;
  space(axis: Axis, gap?: number): void;
  nudge(dx: number, dy: number): void;

  // —— O2 纸张 ——
  setPaper(widthMm: number, heightMm: number, panelIndex?: number): void;
  applyPaperPreset(name: string, panelIndex?: number): void;
  rotatePaper(panelIndex?: number): void;
  setGuides(opts: { grid?: boolean; ruler?: boolean }): void;
  /** 模板级 willOutOfBounds：false 拖动/缩放落点被限制到纸边（默认），true 允许元素越出纸张 */
  setWillOutOfBounds(value: boolean): void;
  readonly willOutOfBounds: boolean;

  // —— O3 导入 / 清空 ——
  importTemplate(json: string | Template): void;
  /** 清空所有页的元素；页数、纸张、页眉页脚线、页码、水印等配置全部保留，可用撤销恢复 */
  clear(): void;
  /** 只清空指定页的元素（默认当前页），其它页不变，页面配置保留，可用撤销恢复 */
  clearPanel(index?: number): void;

  // —— O6 复制粘贴 ——
  copy(): void;
  paste(): void;

  // —— O7 公共 API ——
  selectByField(field: string): void;
  updateOption(key: string, value: unknown): void;
  /** 运行时改写某元素的属性面板 schema */
  setConfig(type: string, override: SchemaOverride | null): void;
  /** 运行时替换字体候选列表 */
  setFontList(fonts: string[]): void;
  /** 运行时替换字段字典（字段名下拉的候选；不传字符名则退回打印数据顶层 key） */
  setFields(fields: readonly (string | FieldOption)[]): void;
  onDataChanged?: (type: string, json: string) => void;
  onError?: (error: unknown) => void;
  /** 订阅实例事件，返回取消订阅函数 */
  on<K extends keyof DesignerEvents>(event: K, handler: EventHandler<DesignerEvents[K]>): () => void;
  /** 只触发一次的订阅，返回取消订阅函数 */
  once<K extends keyof DesignerEvents>(event: K, handler: EventHandler<DesignerEvents[K]>): () => void;
  off<K extends keyof DesignerEvents>(event: K, handler: EventHandler<DesignerEvents[K]>): void;
}

export function createDesigner(options: CreateDesignerOptions): Designer {
  const registry = options.registry ?? defaultRegistry;
  const zoom = options.zoom ?? 1;
  const doc = new DesignerDocument(options, registry);
  const stack = new CommandStack(doc);
  const events = new Emitter<DesignerEvents>();
  function reportError(e: unknown): void {
    designer.onError?.(e);
    events.emit('error', e);
  }

  const root = document.createElement('div');
  root.className = 'hp-designer';
  root.innerHTML = `<style>${TOOLBAR_CSS}${PALETTE_CSS}${PROPS_CSS}${ELEMENT_LIST_CSS}${JSON_VIEW_CSS}</style>
    <div class="hp-designer-toolbar">
      <button data-act="undo" title="撤销 Ctrl+Z">撤销</button>
      <button data-act="redo" title="重做 Ctrl+Shift+Z">重做</button>
      <span class="hp-designer-sep"></span>
      <span class="hp-designer-align" title="对齐（选中 2 个以上）">
        <button data-act="al" title="左对齐">左</button>
        <button data-act="ac" title="水平居中">中</button>
        <button data-act="ar" title="右对齐">右</button>
        <button data-act="at" title="顶对齐">上</button>
        <button data-act="av" title="垂直居中">垂中</button>
        <button data-act="ab" title="底对齐">下</button>
      </span>
      <span class="hp-designer-sep"></span>
      <button data-act="dh" title="水平分散（3 个以上）">横分散</button>
      <button data-act="dv" title="垂直分散（3 个以上）">纵分散</button>
      <button data-act="sh" title="水平等间距 10pt">横等距</button>
      <button data-act="sv" title="垂直等间距 10pt">纵等距</button>
      <span class="hp-designer-sep"></span>
      <select data-act="paper" title="纸张预设">
        ${Object.keys(PAPER_PRESETS).map((n) => `<option value="${n}">${n}</option>`).join('')}
      </select>
      <button data-act="rotate-paper" title="旋转纸张">旋转纸张</button>
      <label class="hp-designer-check"><input type="checkbox" data-act="grid">网格</label>
      <label class="hp-designer-check"><input type="checkbox" data-act="ruler">标尺</label>
      <label class="hp-designer-check" title="关闭后拖动/缩放被挡在纸边：元素停在边界上，可沿边滑动"><input type="checkbox" data-act="will-out-of-bounds">允许越界</label>
      <span class="hp-designer-sep"></span>
      <span class="hp-designer-zoom">
        <button data-act="zoom-out" title="缩小">−</button>
        <span class="hp-designer-zoom-val">${Math.round(zoom * 100)}%</span>
        <button data-act="zoom-in" title="放大">+</button>
      </span>
      <span class="hp-designer-status"></span>
    </div>
    <div class="hp-designer-body"></div>
    <div class="hp-json-view-mask" data-act="json-mask" hidden>
      <div class="hp-json-view" role="dialog" aria-modal="true" aria-label="模板 JSON">
        <div class="hp-json-view-head">
          <strong>模板 JSON</strong>
          <span class="hp-json-view-meta"></span>
          <span class="hp-json-view-actions">
            <button data-act="json-copy" title="复制完整 JSON 到剪贴板">复制</button>
            <button data-act="json-close" title="关闭（Esc）">关闭</button>
          </span>
        </div>
        <pre><code data-act="json-code"></code></pre>
      </div>
    </div>`;

  const body = root.querySelector<HTMLDivElement>('.hp-designer-body')!;
  const jsonMask = root.querySelector<HTMLDivElement>('[data-act="json-mask"]')!;
  const jsonCode = root.querySelector<HTMLElement>('[data-act="json-code"]')!;
  const jsonMeta = root.querySelector<HTMLElement>('.hp-json-view-meta')!;
  const jsonCopyBtn = root.querySelector<HTMLButtonElement>('[data-act="json-copy"]')!;
  const palette = new Palette({ registry });
  // 可变的 override 对象：setConfig 原地改写后重绘面板
  const overrides: SchemaOverrides = { ...(options.schemaOverrides ?? {}) };
  const props = new PropertyPanel(doc, {
    registry,
    stack,
    // 字段候选只来自显式声明的字段字典（fields / 元素 options.fields）；
    // 不传就是空列表，字段名控件退回「请输入字段名」输入框
    dataFields: normalizeFields(options.fields),
    fontList: options.fontList,
    schemaOverrides: overrides,
    onImageChoose: options.onImageChoose,
    imageCompressOptions: options.imageCompressOptions,
    onImageError: reportError,
  });
  const scaleEl = root.querySelector<HTMLElement>('.hp-designer-zoom-val')!;
  const statusEl = root.querySelector<HTMLElement>('.hp-designer-status')!;
  function setStatus(text: string, isErr = false): void {
    statusEl.textContent = text;
    statusEl.classList.toggle('err', isErr);
  }

  // 顶部操作按钮组：导入/查看 JSON、清空、预览/打印、保存 JSON。
  // 传入 actionsContainer 时挂到该容器（页面顶部栏右侧）；否则留在工具栏右侧。
  const actionsEl = document.createElement('div');
  actionsEl.className = 'hp-designer-actions';
  actionsEl.innerHTML = `
      <button data-act="import">导入 JSON</button>
      <button data-act="view-json" title="查看当前模板 JSON（只读）">查看 JSON</button>
      <button data-act="clear-panel" title="只清空当前页的元素（纸张、页眉页脚、页码、水印保留），其它页保留；可撤销">清空本页</button>
      <button data-act="clear" title="清空所有页的元素（页数与各页配置保留）；可撤销">清空全部</button>
      <button data-act="preview">预览/打印</button>
      <button data-act="save" class="hp-designer-save">保存 JSON</button>`;
  if (options.actionsContainer) {
    options.actionsContainer.appendChild(actionsEl);
  } else {
    root.querySelector<HTMLElement>('.hp-designer-toolbar')!.appendChild(actionsEl);
  }

  // 设计态用真实 DOM 量 HTML 高度（renderFormatter 等），带上模板 CSS
  const htmlMeasurer = typeof document !== 'undefined' ? new DomHtmlMeasurer(options.extendCss) : undefined;
  const canvas = new DesignerCanvas(doc, {
    registry,
    stack,
    panelIndex: 0,
    zoom,
    fontFamily: options.fontFamily,
    measurer: options.measurer ?? new CanvasMeasurer(),
    showSizeBox: options.showSizeBox,
    showPosition: options.showPosition,
    positionUnit: options.positionUnit,
    positionLineMode: options.positionLineMode,
    measureHtml: htmlMeasurer
      ? (html, width, fontSize) => {
          // 页面设置里的面板字体优先，未设置时回退构造默认字体
          const p = doc.panelAt(canvas.currentPanelIndex) as { fontFamily?: string } | undefined;
          const own = typeof p?.fontFamily === 'string' ? p.fontFamily.trim() : '';
          return htmlMeasurer.height(html, width, fontSize, own || options.fontFamily) as number | undefined;
        }
      : undefined,
  });

  // 元素列表与属性面板共用右侧栏：列表常驻上方（可折叠），属性面板在下方滚动。
  // 列表只依赖画布的当前页，选中/调序/删除都回到画布与命令栈，保持单一数据源。
  const elements = new ElementList({
    doc,
    registry,
    fields: options.fields,
    currentPanel: () => canvas.currentPanelIndex,
    onSelect: (handles) => {
      const picked = handles.map((h) => h.element);
      canvas.selectElements(picked);
      canvas.revealElements(picked);
    },
    onReorder: (handle, delta) => {
      stack.execute(new ReorderElementCommand(doc, handle.panel, handle.element, delta));
    },
    onDelete: (handle) => {
      canvas.select(handle);
      canvas.deleteSelected();
    },
  });
  const rightRail = document.createElement('div');
  rightRail.className = 'hp-designer-right';
  rightRail.appendChild(elements.el);
  rightRail.appendChild(props.el);

  body.appendChild(palette.el);
  body.appendChild(canvas.el);
  body.appendChild(rightRail);
  options.container.appendChild(root);

  let currentZoom = zoom;

  /**
   * 撤销/重做后自动切到命令实际作用的页面。
   *
   * 历史仍是全局单栈（顺序与合并规则不变）：若最近一步发生在别的页，
   * 画布停着不动会让用户误以为撤销没生效；这里把当前页切到受影响页。
   * - 当前页本身就在受影响范围内（如清空全部）时不跳，避免无谓切页；
   * - 命令作用的页已被移除（撤销新增页 / 重做删除页）或返回空（模板级开关）时不跳，
   *   当前页索引越界由 render() 纠正到有效页；
   * - 整份替换后旧页已不在文档中，落到新文档第一页。
   */
  function focusHistoryPage(cmd: Command | undefined, direction: 'undo' | 'redo'): void {
    const panels = cmd?.affectedPanels?.(direction) ?? [];
    if (!panels.length) return;
    const current = doc.panelAt(canvas.currentPanelIndex);
    if (current && panels.includes(current)) return;
    const target = panels.find((p) => doc.panels.includes(p));
    if (!target) return;
    const index = doc.panels.indexOf(target);
    if (index >= 0 && index !== canvas.currentPanelIndex) canvas.setPanel(index);
  }

  const undoOnce = (): void => {
    const cmd = stack.undo();
    focusHistoryPage(cmd, 'undo');
    afterHistory();
    if (cmd) events.emit('undo');
  };
  const redoOnce = (): void => {
    const cmd = stack.redo();
    focusHistoryPage(cmd, 'redo');
    afterHistory();
    if (cmd) events.emit('redo');
  };

  /**
   * 工具栏纸张下拉显示当前面板的实际尺寸。
   *
   * 下拉只有 6 个固定预设，而模板尺寸可能不落在预设上（自定义、横向、旧模板）。
   * 正向命中时选中该预设；其余情况用末尾的隐藏项 `option[data-current]` 显示
   * 「A4（横向）」或「自定义 210×280mm」，避免下拉显示的纸张与实际不符。
   */
  function syncPaperSelect(): void {
    const sel = root.querySelector<HTMLSelectElement>('[data-act="paper"]');
    if (!sel) return;
    let cur = sel.querySelector<HTMLOptionElement>('option[data-current]');
    if (!cur) {
      cur = document.createElement('option');
      cur.dataset.current = '';
      cur.hidden = true;
      sel.appendChild(cur);
    }
    const panel = doc.panelAt(canvas.currentPanelIndex);
    const m = panel ? matchPaperPreset(panel.width, panel.height) : null;
    if (m && !m.landscape) {
      cur.hidden = true;
      cur.textContent = '';
      sel.value = m.name;
      return;
    }
    const num = (n: number): string => String(Number(n.toFixed(2)));
    cur.hidden = false;
    cur.value = '__current__';
    cur.textContent = m
      ? `${m.name}（横向）`
      : panel
        ? `自定义 ${num(panel.width)}×${num(panel.height)}mm`
        : '无面板';
    sel.value = '__current__';
  }

  function refreshButtons(): void {
    root.querySelector<HTMLButtonElement>('[data-act="undo"]')!.disabled = !stack.canUndo;
    root.querySelector<HTMLButtonElement>('[data-act="redo"]')!.disabled = !stack.canRedo;
    const oob = root.querySelector<HTMLInputElement>('[data-act="will-out-of-bounds"]');
    if (oob) oob.checked = doc.willOutOfBounds;
    refreshActionButtons();
    syncPaperSelect();
  }

  /** 视图状态显示：缩放百分比 + 网格/标尺勾选（撤销/重做后也要跟上） */
  function syncViewControls(): void {
    scaleEl.textContent = `${Math.round(currentZoom * 100)}%`;
    const guides = canvas.guides;
    const grid = root.querySelector<HTMLInputElement>('[data-act="grid"]');
    const ruler = root.querySelector<HTMLInputElement>('[data-act="ruler"]');
    if (grid) grid.checked = guides.grid;
    if (ruler) ruler.checked = guides.ruler;
  }

  /** 缩放命令的写入口：只改画布与状态变量，不动文档 */
  function applyZoom(z: number): void {
    currentZoom = z;
    canvas.setZoom(currentZoom);
    syncViewControls();
  }

  type ViewState = DesignerEvents['viewchange'];
  function viewState(): ViewState {
    return {
      zoom: currentZoom,
      grid: canvas.guides.grid,
      ruler: canvas.guides.ruler,
      willOutOfBounds: doc.willOutOfBounds,
    };
  }
  let lastViewState: ViewState = viewState();
  function emitViewChangeIfNeeded(): void {
    const next = viewState();
    if (next.zoom === lastViewState.zoom
      && next.grid === lastViewState.grid
      && next.ruler === lastViewState.ruler
      && next.willOutOfBounds === lastViewState.willOutOfBounds) return;
    lastViewState = next;
    events.emit('viewchange', next);
  }

  /**
   * 每条历史（含 silent 视图命令）执行后的收尾。
   * silent 命令不触发 doc.emit()，所以按钮态和视图控件要在这里一起刷新；
   * 视图设置真变了才发 viewchange，普通文档编辑不会触发。
   */
  function afterHistory(): void {
    syncViewControls();
    refreshButtons();
    emitViewChangeIfNeeded();
  }

  /**
   * 对齐 / 分散 / 等距按钮的禁用态：阈值与 canvas 里各方法开头的守卫一致
   * （align 2 个、distribute 3 个、space 2 个，且只数可拖动元素）。
   * 未选中 / 选中数不够时按钮置灰，避免「点了没反应」。
   */
  function refreshActionButtons(): void {
    const movable = canvas.selectedAll.filter((h) => isDraggable(h.element.options)).length;
    const set = (acts: string[], enabled: boolean): void => {
      for (const a of acts) {
        const btn = root.querySelector<HTMLButtonElement>(`[data-act="${a}"]`);
        if (btn) btn.disabled = !enabled;
      }
    };
    set(['al', 'ac', 'ar', 'at', 'av', 'ab'], movable >= 2);
    set(['dh', 'dv'], movable >= 3);
    set(['sh', 'sv'], movable >= 2);
  }

  // 属性面板跟随：元素多选/单选走元素面板；未选中走页面设置
  const syncProps = (): void => {
    const all = canvas.selectedAll;
    if (all.length > 1) props.show(all);
    else if (canvas.selected) props.show(canvas.selected);
    else props.showPanel(canvas.currentPanelIndex);
  };

  // 文档变更 -> 重绘画布 + 属性面板 + 按钮态
  doc.onChange((tpl, type) => {
    canvas.render();
    elements.render();
    syncProps();
    refreshButtons();
    setStatus(canvas.statusHint || '已修改');
    canvas.statusHint = '';
    const json = JSON.stringify(tpl);
    designer.onDataChanged?.(type, json);
    events.emit('change', { type, template: tpl, json });
  });

  // 画布选中变化 -> 属性面板（多选时显示批量面板）+ 对齐/分散按钮禁用态
  canvas.onSelectionChange = () => {
    elements.syncSelection(canvas.selectedAll);
    syncProps();
    refreshActionButtons();
    events.emit('selectionchange', designer.getSelected());
  };
  // 双向轻量预览：画布拖动回写输入框，属性面板输入回写画布 DOM。
  // 两者都不写文档、不进撤销栈；保存仍只走各自的 mouseup/change 命令。
  canvas.onLiveGeometry = (values) => props.updateLiveValues(values);
  props.onLivePreview = (key, value) => canvas.previewField(key, value);
  props.onCancelPreview = () => canvas.render();
  // 点画布任意表头单元格（含合并表头）→ 属性面板切到该单元格的列属性
  canvas.onColumnSelect = (cell) => props.selectColumnCell(cell);
  // 属性面板列编辑目标变化 → 画布高亮对应表头单元格（双向联动，选中态以属性面板为源）
  props.onColumnFocus = (key, cell) => canvas.setSelectedColumn(key, cell);
  // 点自动页码 → 展示页面级设置
  canvas.onPageNumberClick = () => props.showPanel(canvas.currentPanelIndex);
  // 切页不改文档（不触发 doc.onChange）：纸张下拉要单独显示该页尺寸
  canvas.onPanelChange = () => {
    syncPaperSelect();
    elements.render();
    events.emit('panelchange', canvas.currentPanelIndex);
  };

  // 表头右键菜单：插入/删除行、列、对齐、合并、解开
  // 菜单是浮在 body 上的独立层，不在 designer root 内，避免被 overflow 裁剪。
  const ctxMenu = document.createElement('div');
  ctxMenu.className = 'hp-designer-ctxmenu';
  ctxMenu.style.display = 'none';
  (document.body ?? root).appendChild(ctxMenu);
  const closeCtxMenu = (): void => { ctxMenu.style.display = 'none'; ctxMenu.innerHTML = ''; };

  canvas.onColumnContextMenu = (info) => {
    ctxMenu.innerHTML = '';
    const addItem = (label: string, enabled: boolean, act: () => void, cls = ''): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hp-designer-ctx-item' + (cls ? ` ${cls}` : '');
      btn.textContent = label;
      btn.disabled = !enabled;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (btn.disabled) return;
        act();
        closeCtxMenu();
      });
      ctxMenu.appendChild(btn);
      return btn;
    };
    const sep = (): void => {
      const line = document.createElement('div');
      line.className = 'hp-designer-ctx-sep';
      ctxMenu.appendChild(line);
    };
    const flags = tableEditFlagsOf(info.handle.element);
    const single = !!info.cell && info.single;
    // 开关关掉的菜单项直接不列出来；选中状态不满足的项仍灰显，提示为什么点不了
    if (flags.isEnableInsertRow) {
      addItem('在上方插入行', single, () => canvas.runTableOp({ type: 'insertRow', side: 'above' }));
      addItem('在下方插入行', single, () => canvas.runTableOp({ type: 'insertRow', side: 'below' }));
    }
    sep();
    if (flags.isEnableInsertColumn) {
      addItem('向左方插入列', single, () => canvas.runTableOp({ type: 'insertColumn', side: 'left' }));
      addItem('向右方插入列', single, () => canvas.runTableOp({ type: 'insertColumn', side: 'right' }));
    }
    sep();
    if (flags.isEnableDeleteRow) {
      addItem('删除行', single && info.canDeleteRow, () => canvas.runTableOp({ type: 'deleteRow' }));
    }
    if (flags.isEnableDeleteColumn) {
      addItem('删除列', single && info.canDeleteColumn, () => canvas.runTableOp({ type: 'deleteColumn' }));
    }
    sep();

    // 对齐：悬停展开子菜单，水平四档 + 垂直四档（空值=默认/清除）。
    // 用 div 承载子菜单，避免 button 里嵌 button（非法嵌套会让点击事件错乱）。
    if (flags.columnAlignEditable) {
      const alignItem = document.createElement('div');
      alignItem.className = 'hp-designer-ctx-item has-sub' + (info.cell ? '' : ' is-disabled');
      alignItem.textContent = '对齐';
      const sub = document.createElement('div');
      sub.className = 'hp-designer-ctx-sub';
      const addAlign = (label: string, key: 'align' | 'halign' | 'vAlign', value: string): void => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hp-designer-ctx-item';
        b.textContent = label;
        // 没选中任何表头单元格（比如右键落在拖动区）时真禁用：
        // 父项只是灰着，但子菜单仍能展开，按钮必须自己 disabled，否则点了没反应。
        b.disabled = !info.cell;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          if (b.disabled) return;
          canvas.runTableOp({ type: 'align', key, value });
          closeCtxMenu();
        });
        sub.appendChild(b);
      };
      addAlign('左', 'align', 'left');
      addAlign('左右居中', 'align', 'center');
      addAlign('右', 'align', 'right');
      addAlign('默认', 'align', '');
      const subSep = document.createElement('div');
      subSep.className = 'hp-designer-ctx-sep';
      sub.appendChild(subSep);
      addAlign('上', 'vAlign', 'top');
      addAlign('垂直居中', 'vAlign', 'middle');
      addAlign('下', 'vAlign', 'bottom');
      addAlign('默认', 'vAlign', '');
      alignItem.appendChild(sub);
      ctxMenu.appendChild(alignItem);
    }
    sep();
    if (flags.isEnableMergeCell) {
      addItem('合并单元格', info.canMerge, () => canvas.runTableOp({ type: 'merge' }));
      addItem('解开单元格', info.canSplit && info.single, () => canvas.runTableOp({ type: 'split' }));
    }
    // 整组开关关掉后可能留下空分组线，清掉首尾和相邻的线
    const nodes = Array.from(ctxMenu.children);
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      if (!n.classList.contains('hp-designer-ctx-sep')) continue;
      const prev = nodes[i - 1];
      const next = nodes[i + 1];
      if (!prev || !next || next.classList.contains('hp-designer-ctx-sep')) n.remove();
    }

    ctxMenu.style.display = 'block';
    // 先显示再测量，定位在鼠标处并夹在视口内
    const rect = ctxMenu.getBoundingClientRect();
    const left = Math.min(info.clientX, window.innerWidth - rect.width - 4);
    const top = Math.min(info.clientY, window.innerHeight - rect.height - 4);
    ctxMenu.style.left = `${Math.max(4, left)}px`;
    ctxMenu.style.top = `${Math.max(4, top)}px`;
  };

  const onCtxClose = (e: MouseEvent): void => {
    if (!ctxMenu.contains(e.target as Node)) closeCtxMenu();
  };
  const onCtxKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') closeCtxMenu(); };
  window.addEventListener('mousedown', onCtxClose);
  window.addEventListener('keydown', onCtxKey);

  // 属性面板删除按钮 -> 画布删除（复用画布的选中态处理）
  props.onDelete = () => canvas.deleteSelected();
  // 属性面板批量改属性：多选时每个元素一条 SetOptionCommand
  props.onBatchChange = (key, value, target) => {
    const all = canvas.selectedAll;
    if (all.length <= 1) return; // 单元素面板已自己处理
    const elements = all.map((h) => h.element);
    const from = elements.map((el) => {
      const bag = target === 'typeOptions' ? (el.printElementType ?? {}) : el.options;
      return (bag as Record<string, unknown>)[key];
    });
    stack.execute(new MultiSetOptionCommand(doc, elements, key, from, value, target));
  };

  // 工具栏
  const designer: Designer = {
    template: doc.template,
    toJSON: () => doc.toJSON(),
    undo: undoOnce,
    redo: redoOnce,
    canUndo: () => stack.canUndo,
    canRedo: () => stack.canRedo,
    setZoom: (z) => {
      const to = Math.max(0.25, Math.min(3, z));
      if (to === currentZoom) return;
      stack.execute(new SetZoomCommand(applyZoom, currentZoom, to));
      afterHistory();
    },
    setPanel: (index) => canvas.setPanel(index),
    addPanel: () => canvas.addPanel(),
    removePanel: (index) => canvas.removePanel(index),
    deleteSelected: () => canvas.deleteSelected(),
    // O1 多选 / 对齐分布
    selectAll: () => canvas.selectAll(),
    getSelected: () => canvas.selectedAll.map((h) => h.element),
    align: (mode) => canvas.align(mode),
    distribute: (axis) => canvas.distribute(axis),
    space: (axis, gap) => canvas.space(axis, gap),
    nudge: (dx, dy) => canvas.nudge(dx, dy),
    // O2 纸张
    setPaper: (widthMm, heightMm, panelIndex = 0) => {
      const panel = doc.panelAt(panelIndex);
      if (!panel) return;
      stack.execute(new SetPaperCommand(doc, panel, { width: widthMm, height: heightMm }));
    },
    applyPaperPreset: (name, panelIndex = 0) => {
      const size = PAPER_PRESETS[name];
      const panel = doc.panelAt(panelIndex);
      if (!size || !panel) return;
      // 横向（panel.rotate=true）时保持横向：预设存的是纵向尺寸，互换后写入。
      // 未设 rotate 一律按纵向。回纵向用「旋转纸张」，不靠选预设。
      stack.execute(new SetPaperCommand(doc, panel, orientedPaper(size, panel.rotate === true)));
    },
    rotatePaper: (panelIndex = 0) => {
      const panel = doc.panelAt(panelIndex);
      if (!panel) return;
      stack.execute(new RotatePaperCommand(doc, panel));
    },
    setGuides: (opts) => {
      const from = canvas.guides as GuidesState;
      const to: GuidesState = {
        grid: opts.grid ?? from.grid,
        ruler: opts.ruler ?? from.ruler,
      };
      if (to.grid === from.grid && to.ruler === from.ruler) return;
      stack.execute(new SetGuidesCommand((state) => canvas.setGuides(state), from, to));
      afterHistory();
    },
    setWillOutOfBounds: (value) => {
      if (doc.willOutOfBounds !== value) {
        stack.execute(new SetWillOutOfBoundsCommand(doc, value));
        afterHistory();
      }
    },
    get willOutOfBounds() { return doc.willOutOfBounds; },
    // O3 导入 / 清空
    importTemplate: (input) => {
      try {
        const tpl = typeof input === 'string' ? (JSON.parse(input) as Template) : input;
        if (!tpl || !Array.isArray(tpl.panels)) throw new Error('模板缺少 panels 数组');
        stack.execute(new ReplaceDocumentCommand(doc, tpl.panels));
        canvas.setPanel(0);
      } catch (e) {
        reportError(e);
      }
    },
    clear: () => {
      // 只清元素：每页的页眉/页脚线、页码、水印、纸张与页数都留着
      const panels = doc.template.panels.slice();
      if (!panels.length) return;
      stack.execute(new ClearPanelsCommand(panels));
    },
    clearPanel: (index) => {
      const at = index ?? canvas.currentPanelIndex;
      const panel = doc.panelAt(at);
      if (!panel) return;
      stack.execute(new ClearPanelsCommand(panel));
    },
    // O6 复制粘贴
    copy: () => canvas.copy(),
    paste: () => canvas.paste(),
    // O7 公共 API
    selectByField: (field) => {
      const panel = doc.panelAt(0);
      const hits = (panel?.printElements ?? []).filter((el) => el.options.field === field);
      canvas.selectElements(hits);
    },
    updateOption: (key, value) => {
      const all = canvas.selectedAll;
      if (!all.length) return;
      const elements = all.map((h) => h.element);
      const from = elements.map((el) => (el.options as Record<string, unknown>)[key]);
      stack.execute(new MultiSetOptionCommand(doc, elements, key, from, value, 'options'));
    },
    setConfig: (type, override) => {
      if (override === null) delete overrides[type];
      else overrides[type] = override;
      // 重绘当前属性面板使改写立即生效
      syncProps();
    },
    setFontList: (fonts) => {
      props.setFontList(fonts);
    },
    setFields: (fields) => {
      props.setDataFields(normalizeFields(fields));
    },
    onDataChanged: undefined,
    onError: undefined,
    onPreview: undefined,
    on: (event, handler) => events.on(event, handler),
    once: (event, handler) => events.once(event, handler),
    off: (event, handler) => events.off(event, handler),
    destroy: () => {
      events.clear();
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onCtxClose);
      window.removeEventListener('keydown', onCtxKey);
      ctxMenu.remove();
      root.remove();
    },
    el: root,
  };

  // 查看 JSON：只读快照。每次打开都重新序列化，保证反映最新编辑；高亮先转义再包 span。
  // 对象/数组包成可折叠块，默认全展开；折叠只影响显示，「复制」始终给完整 JSON。
  function openJsonView(): void {
    const json = doc.toJSON();
    jsonCode.innerHTML = renderJsonTree(json);
    const panels = doc.template.panels;
    const count = panels.reduce((n, p) => n + (p.printElements?.length ?? 0), 0);
    jsonMeta.textContent = `${panels.length} 页 · ${count} 元素 · ${json.length} 字符`;
    jsonMask.hidden = false;
    jsonCopyBtn.focus();
  }
  function closeJsonView(): void {
    jsonMask.hidden = true;
  }
  async function copyJson(): Promise<void> {
    const json = doc.toJSON();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
      } else {
        // 非安全上下文的备选办法：临时 textarea + execCommand
        const ta = document.createElement('textarea');
        ta.value = json;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        root.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        if (!ok) throw new Error('copy failed');
      }
      jsonCopyBtn.textContent = '已复制';
      setTimeout(() => { jsonCopyBtn.textContent = '复制'; }, 1200);
    } catch (e) {
      reportError(e);
    }
  }
  actionsEl.querySelector<HTMLButtonElement>('[data-act="view-json"]')!.addEventListener('click', openJsonView);
  root.querySelector<HTMLButtonElement>('[data-act="json-close"]')!.addEventListener('click', closeJsonView);
  root.querySelector<HTMLButtonElement>('[data-act="json-copy"]')!.addEventListener('click', () => { void copyJson(); });
  // 点遮罩（弹窗外部）关闭；点弹窗内部不关闭
  jsonMask.addEventListener('mousedown', (e) => {
    if (e.target === jsonMask) closeJsonView();
  });
  // 折叠/展开对象与数组：按钮嵌在开行的缩进带里，只切换该块显示，
  // 不重排其它行的缩进，也不影响「复制」输出的完整 JSON。
  jsonCode.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('.hp-json-fold');
    if (!btn) return;
    const block = btn.closest<HTMLElement>('.hp-json-block');
    if (!block) return;
    const folded = block.classList.toggle('is-folded');
    btn.title = folded ? '展开' : '折叠';
    btn.setAttribute('aria-label', folded ? '展开' : '折叠');
    btn.setAttribute('aria-expanded', String(!folded));
  });

  root.querySelector<HTMLButtonElement>('[data-act="undo"]')!.addEventListener('click', undoOnce);
  root.querySelector<HTMLButtonElement>('[data-act="redo"]')!.addEventListener('click', redoOnce);
  root.querySelector<HTMLButtonElement>('[data-act="zoom-in"]')!.addEventListener('click', () => designer.setZoom(currentZoom + 0.1));
  root.querySelector<HTMLButtonElement>('[data-act="zoom-out"]')!.addEventListener('click', () => designer.setZoom(currentZoom - 0.1));
  actionsEl.querySelector<HTMLButtonElement>('[data-act="preview"]')!.addEventListener('click', () => {
    designer.onPreview?.();
    events.emit('preview');
  });
  actionsEl.querySelector<HTMLButtonElement>('[data-act="save"]')!.addEventListener('click', () => {
    const json = doc.toJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'template.json';
    a.click();
    URL.revokeObjectURL(url);
    statusEl.textContent = '已保存';
    events.emit('save', json);
  });

  // O1 对齐 / 分布 / 间距
  const alignButtons: Record<string, AlignMode> = {
    al: 'left', ac: 'hcenter', ar: 'right', at: 'top', av: 'vcenter', ab: 'bottom',
  };
  for (const [act, mode] of Object.entries(alignButtons)) {
    root.querySelector<HTMLButtonElement>(`[data-act="${act}"]`)!.addEventListener('click', () => designer.align(mode));
  }
  root.querySelector<HTMLButtonElement>('[data-act="dh"]')!.addEventListener('click', () => designer.distribute('h'));
  root.querySelector<HTMLButtonElement>('[data-act="dv"]')!.addEventListener('click', () => designer.distribute('v'));
  root.querySelector<HTMLButtonElement>('[data-act="sh"]')!.addEventListener('click', () => designer.space('h'));
  root.querySelector<HTMLButtonElement>('[data-act="sv"]')!.addEventListener('click', () => designer.space('v'));

  // O2 纸张
  root.querySelector<HTMLSelectElement>('[data-act="paper"]')!.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement;
    // 末尾的「当前尺寸」项只是显示位，选中它不代表要改纸张
    if (sel.value === '__current__') {
      syncPaperSelect();
      return;
    }
    // 改当前页纸张，不能固定写第一页
    designer.applyPaperPreset(sel.value, canvas.currentPanelIndex);
    syncPaperSelect();
  });
  root.querySelector<HTMLButtonElement>('[data-act="rotate-paper"]')!.addEventListener('click', () => designer.rotatePaper(canvas.currentPanelIndex));
  root.querySelector<HTMLInputElement>('[data-act="grid"]')!.addEventListener('change', (e) => {
    designer.setGuides({ grid: (e.target as HTMLInputElement).checked });
  });
  root.querySelector<HTMLInputElement>('[data-act="ruler"]')!.addEventListener('change', (e) => {
    designer.setGuides({ ruler: (e.target as HTMLInputElement).checked });
  });
  const oobCheck = root.querySelector<HTMLInputElement>('[data-act="will-out-of-bounds"]')!;
  oobCheck.checked = doc.willOutOfBounds;
  oobCheck.addEventListener('change', (e) => {
    designer.setWillOutOfBounds((e.target as HTMLInputElement).checked);
  });

  // O3 导入 / 清空
  actionsEl.querySelector<HTMLButtonElement>('[data-act="import"]')!.addEventListener('click', () => {
    const raw = window.prompt('粘贴模板 JSON：');
    if (!raw) return; // 取消或空串：不提示、不动画布
    let parsed: Template;
    try {
      parsed = JSON.parse(raw) as Template;
    } catch (e) {
      setStatus(`导入失败：JSON 解析失败 ${String((e as Error).message ?? e)}`, true);
      return;
    }
    if (!parsed || !Array.isArray(parsed.panels)) {
      setStatus('导入失败：模板缺少 panels 数组', true);
      return;
    }
    designer.importTemplate(parsed);
    const count = parsed.panels.reduce((n, p) => n + (p.printElements?.length ?? 0), 0);
    setStatus(`已导入 · ${parsed.panels.length} 页 / ${count} 元素`);
  });
  actionsEl.querySelector<HTMLButtonElement>('[data-act="clear-panel"]')!.addEventListener('click', () => {
    if (window.confirm('清空当前页的全部元素？纸张、页眉页脚、页码、水印保留，其它页保留，可用撤销恢复。')) designer.clearPanel();
  });
  actionsEl.querySelector<HTMLButtonElement>('[data-act="clear"]')!.addEventListener('click', () => {
    if (window.confirm('清空所有页的元素？页数与各页纸张、页眉页脚、页码、水印保留，可用撤销恢复。')) designer.clear();
  });

  // 键盘：Delete/Ctrl+Z/Y、方向键微调、Ctrl+A/C/V
  // 只有「文字输入类」控件才需要让出快捷键：文本框 / 文本域 / 下拉 / 可编辑区 / 数字等。
  // 工具栏 checkbox、按钮、单选框等被点击后浏览器会把焦点留在它们身上，而画布 mousedown
  // 普遍 preventDefault 阻止了失焦（见 canvas.ts releaseExternalFocus），若把它们也当作
  // 「正在输入」，方向键微调 / Delete 就会被一直吞掉。
  const NON_TEXT_INPUT_TYPES = new Set([
    'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image',
  ]);
  const isTypingTarget = (el: HTMLElement | null): boolean => {
    if (!el) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      const type = (el as HTMLInputElement).type?.toLowerCase() || 'text';
      return !NON_TEXT_INPUT_TYPES.has(type);
    }
    return false;
  };
  const onKey = (e: KeyboardEvent) => {
    // 弹窗打开时优先处理，且不让设计器快捷键（撤销/删除/微调）传到画布。
    // 直接 return（不 preventDefault）：保留浏览器原生的复制、Tab 聚焦等行为。
    if (!jsonMask.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeJsonView();
      }
      return;
    }
    const typing = isTypingTarget(e.target as HTMLElement | null);
    const mod = e.metaKey || e.ctrlKey;
    // 撤销/重做用 e.code（物理键位 KeyZ/KeyY）判断，而不是 e.key：
    // 输入法激活或特殊键盘布局下，带 Shift 的字母 e.key 会被改写成 'Process'/'Unidentified'，
    // 于是 Ctrl+Shift+Z 匹配不到 'z' 而失效、Ctrl+Y（不带 Shift）却仍生效 —— 两键不等价。
    // e.code 恒为 KeyZ/KeyY，不受输入法/布局/大小写影响；e.key 只给老旧环境用。
    const code = e.code;
    const lower = e.key?.toLowerCase();
    const isZ = code === 'KeyZ' || lower === 'z';
    const isY = code === 'KeyY' || lower === 'y';
    if (mod && isZ) {
      e.preventDefault();
      if (e.shiftKey) redoOnce(); else undoOnce();
      return;
    }
    if (mod && isY) {
      e.preventDefault();
      redoOnce();
      return;
    }
    if (typing) return;
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      designer.selectAll();
      return;
    }
    if (mod && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      designer.copy();
      return;
    }
    if (mod && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      designer.paste();
      return;
    }
    // 方向键微调：默认 1.5pt，Shift 加速到 10 倍
    const step = e.shiftKey ? 15 : 1.5;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    };
    const delta = arrows[e.key];
    if (delta) {
      e.preventDefault();
      designer.nudge(delta[0], delta[1]);
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      canvas.deleteSelected();
    }
  };
  window.addEventListener('keydown', onKey);

  canvas.setZoom(currentZoom);
  canvas.render();
  // 应用网格/标尺的默认 class 与刻度（setGuides 空对象只触发 class/刻度同步，不改默认值）
  canvas.setGuides({});
  syncProps();
  syncViewControls();
  refreshButtons();

  return designer;
}

export const TOOLBAR_CSS = `
.hp-designer { display: flex; flex-direction: column; height: 100%; min-height: 620px; font: 13px/1.5 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: #1f2328; }
.hp-designer * { box-sizing: border-box; }
/* 工具栏：窄屏自动换行，控件不收缩，避免按钮文字被挤成竖排 */
.hp-designer-toolbar { display: flex; flex-wrap: wrap; align-items: center; row-gap: 6px; column-gap: 8px;
  padding: 8px 12px; background: #fff; border-bottom: 1px solid #e3e6ea; }
.hp-designer-toolbar > * { flex: 0 0 auto; white-space: nowrap; }
.hp-designer-toolbar strong { font-weight: 600; margin-right: 6px; }
.hp-designer-toolbar button { font: inherit; padding: 4px 10px; border: 1px solid #d7dce3; border-radius: 5px; background: #fff; cursor: pointer; }
.hp-designer-toolbar button:hover:not(:disabled) { border-color: #1f6feb; }
.hp-designer-toolbar button:disabled { opacity: .45; cursor: default; }
.hp-designer-toolbar button.hp-designer-save { background: #1f6feb; border-color: #1f6feb; color: #fff; }
.hp-designer-toolbar select, .hp-designer-toolbar .hp-designer-align button { font: inherit; padding: 3px 6px; border: 1px solid #d7dce3; border-radius: 5px; background: #fff; cursor: pointer; }
/* 上面这条给对齐组改了 cursor，禁用态要单独盖回来 */
.hp-designer-toolbar .hp-designer-align button:disabled { opacity: .45; cursor: default; }
.hp-designer-sep { width: 1px; height: 20px; background: #e3e6ea; }
.hp-designer-align { display: inline-flex; gap: 2px; }
.hp-designer-check { display: inline-flex; align-items: center; gap: 3px; color: #4b5563; font-size: 12px; }
.hp-designer-zoom { display: inline-flex; align-items: center; gap: 4px; }
.hp-designer-zoom-val { min-width: 44px; text-align: center; color: #4b5563; }
.hp-designer-status { margin-left: auto; color: #9aa4b2; font-size: 12px; }
.hp-designer-status.err { color: #c0392b; }
/* flex 容器本身也要能收缩/换行，status 占位让右侧按钮靠边 */
.hp-designer-toolbar > .hp-designer-status { flex: 1 1 auto; }
/* 顶部操作按钮组：默认挂在工具栏右侧，也可由 actionsContainer 挂到页面顶部栏最右。
   挂到组件外时不会继承 .hp-designer 的 13px 字号，这里显式给 12px 与顶部下拉一致 */
.hp-designer-actions { display: inline-flex; align-items: center; gap: 6px; margin-left: auto;
  font: 12px/1.5 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: #1f2328; }
.hp-designer-actions * { box-sizing: border-box; }
.hp-designer-actions button { font: inherit; padding: 3px 8px; border: 1px solid #d7dce3; border-radius: 5px; background: #fff; cursor: pointer; white-space: nowrap; }
.hp-designer-actions button:hover:not(:disabled) { border-color: #1f6feb; }
.hp-designer-actions button:disabled { opacity: .45; cursor: default; }
.hp-designer-actions button.hp-designer-save { background: #1f6feb; border-color: #1f6feb; color: #fff; }
.hp-designer-body { display: flex; flex: 1; min-height: 0; }
/* 表格单元格右键菜单（挂 body，避免被画布 overflow 裁剪） */
.hp-designer-ctxmenu { position: fixed; z-index: 10000; min-width: 128px; padding: 4px;
  background: #fff; border: 1px solid #d7dce3; border-radius: 6px; box-shadow: 0 6px 18px rgba(0,0,0,.14);
  font: 12px/1.5 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: #1f2328; }
.hp-designer-ctxmenu button { display: block; width: 100%; text-align: left; padding: 5px 10px;
  border: none; border-radius: 4px; background: none; cursor: pointer; font: inherit; }
.hp-designer-ctxmenu button:hover:not(:disabled) { background: #e8f0fe; color: #1f6feb; }
.hp-designer-ctxmenu button:disabled { color: #b6bcc6; cursor: default; }
/* 分隔线与二级菜单） */
.hp-designer-ctxmenu .hp-designer-ctx-sep { height: 1px; margin: 4px 2px; background: #e3e6ea; }
.hp-designer-ctxmenu .hp-designer-ctx-item { display: block; width: 100%; text-align: left; padding: 5px 10px;
  border: none; border-radius: 4px; background: none; cursor: pointer; font: inherit; }
.hp-designer-ctxmenu .hp-designer-ctx-item:hover { background: #e8f0fe; color: #1f6feb; }
.hp-designer-ctxmenu .hp-designer-ctx-item.is-disabled { color: #b6bcc6; cursor: default; background: none; }
.hp-designer-ctxmenu .hp-designer-ctx-item.has-sub { position: relative; padding-right: 22px; }
.hp-designer-ctxmenu .hp-designer-ctx-item.has-sub.is-disabled:hover .hp-designer-ctx-sub { display: none; }
.hp-designer-ctxmenu .hp-designer-ctx-item.has-sub::after { content: '▸'; position: absolute; right: 8px; opacity: .55; }
/* 子菜单紧贴父项右缘（left:100%），不再留 2px 空隙：
   原来 calc(100% + 2px) 的空隙在鼠标从父项滑向子菜单时会打断 :hover 链，
   子菜单概率性收起。透明 ::before 向左延伸 8px 覆盖边界，吸收亚像素缝隙，
   滑入全程 hover 链连续；它无背景、不拦截子菜单按钮点击。 */
.hp-designer-ctxmenu .hp-designer-ctx-sub { display: none; position: absolute; left: 100%; top: -4px;
  min-width: 116px; padding: 4px; background: #fff; border: 1px solid #d7dce3; border-radius: 6px;
  box-shadow: 0 6px 18px rgba(0,0,0,.14); }
.hp-designer-ctxmenu .hp-designer-ctx-sub::before { content: ''; position: absolute; top: 0; left: -8px;
  width: 8px; height: 100%; }
.hp-designer-ctxmenu .hp-designer-ctx-item.has-sub:hover .hp-designer-ctx-sub,
.hp-designer-ctxmenu .hp-designer-ctx-sub:hover { display: block; }
`;
