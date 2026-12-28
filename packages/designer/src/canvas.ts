/**
 * 设计器画布：页面 + 元素渲染、overlay、拖入落点、选中、移动、8 向缩放、吸附、删除。
 *
 * 画布 DOM 与打印同源：页容器 .hp-page、元素 .hp-el 由 elementBoxTag 生成，
 * 因此所见即所得。选中框 / 手柄 / 吸附线全部放 overlay 层，不塞进元素 DOM。
 */
import {
  elementBoxTag,
  elementRotateOf,
  formatPageNumber,
  mmToPt,
  pageNumberBox,
  watermarkHtml,
  type ElementRegistry,
  type Panel,
  type PrintElement,
  type TextMeasurer,
} from '@hp/core';
import { BASE_CSS } from '@hp/render-html';
import {
  AddElementCommand,
  DeleteElementCommand,
  DeleteElementsCommand,
  MoveCommand,
  ResizeCommand,
  MultiMoveCommand,
  CopyElementsCommand,
  RotateCommand,
  AddPanelCommand,
  RemovePanelCommand,
  SetPanelOptionsCommand,
  SetColumnsCommand,
  CommandStack,
  type Rect,
} from './commands.js';
import type { DesignerDocument, ElementHandle } from './document.js';
import { renderDesignElement, writeBackAutoWidth } from './render.js';
import { alignRects, distributeRects, spaceRects, type AlignMode, type Axis } from './align.js';
import { pxToPt, snapHalf, snapRect, snapResizeRect, type GuideLine, type SnapSession } from './viewport.js';
import {
  clampGroupDelta, clampLineTop, clampRotationToPaper, constrainDelta, dragAxisOf, elementsInMarquee, isDraggable,
  quantizeRotatedResize, resizeRotatedRect, rotatedHandleCursor, settleRect, settleRotatedMove, settleRotatedResize,
} from './constraints.js';
import {
  adjacentCells,
  buildHeaderGrid,
  cellAt,
  cellsInRect,
  columnWidthAt,
  deleteColumn,
  deleteRow,
  expandRect,
  fromColumnRows,
  insertColumn,
  insertRow,
  mergeCells,
  rectBetween as cellRectBetween,
  rectOf as cellRectOf,
  splitCell,
  applyAlign,
  toColumnRows,
  type CellRect,
  type ColumnRows,
  type SlotInfo,
} from './table-grid.js';
import { tableEditFlagsOf } from './table-edit.js';

export type HandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'r';
const HANDLES: HandleDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'r'];

/**
 * 表头右键菜单的可用项：由画布按当前选中单元格实时计算。
 * 插入/删除/对齐要求「有单个选中单元格」，
 * 合并要求「多选」，解开要求「单格且确有跨度」。
 */
export interface TableContextInfo {
  handle: ElementHandle;
  /** 命中的表头叶子列下标（data-col）；落在合并表头/缝隙上为 -1 */
  colIndex: number;
  clientX: number;
  clientY: number;
  /** 表头单元格坐标；右键落在拖动区且当时没有已选表头单元格时为 null（菜单项全灰） */
  cell: TableHeaderCell | null;
  single: boolean;
  multi: boolean;
  canDeleteRow: boolean;
  canDeleteColumn: boolean;
  canMerge: boolean;
  canSplit: boolean;
}

export type TableOp =
  | { type: 'insertRow'; side: 'above' | 'below' }
  | { type: 'insertColumn'; side: 'left' | 'right' }
  | { type: 'deleteRow' }
  | { type: 'deleteColumn' }
  | { type: 'align'; key: 'align' | 'halign' | 'vAlign'; value: string }
  | { type: 'merge' }
  | { type: 'split' };

/**
 * 拖动阈值（屏幕像素）：按下后位移小于它一律按点击处理。
 * 鼠标单击几乎总带 1~2px 抖动，若直接带入几何计算，经 0.5pt 取整后
 * 会出现「点一下元素，位置就变了」的现象。
 */
const DRAG_THRESHOLD_PX = 3;
/**
 * 自动吸附阈值（屏幕 CSS px）。
 * - 常速：进入 4px，已吸附后拉开到 6px 释放（轻滞回，只防阈值边缘 1~2px 抖动，不能拉长死区）
 * - 慢速精细拖动：收窄到进入 2px / 释放 3px —— 吸附的"钉住"距离就是死区，
 *   慢速时鼠标一帧只走零点几 px，死区一大就表现为元素不动、突然跳一下（卡顿感）
 * - 快速甩动（见下方速度门控）：直接跳过吸附
 */
const SNAP_ENTER_PX = 4;
const SNAP_RELEASE_PX = 6;
const SNAP_SLOW_ENTER_PX = 2;
const SNAP_SLOW_RELEASE_PX = 3;
/** 速度门控：至少积累 25ms 的位移估算速度；低于 0.15 视为慢速精细拖动，超过 0.6 视为快速甩动 */
const SNAP_SPEED_WINDOW_MS = 25;
const SNAP_SLOW_SPEED_PX_PER_MS = 0.15;
const SNAP_FAST_SPEED_PX_PER_MS = 0.6;

/**
 * 表头单元格坐标：`columns[row][col]`。
 *
 * row 是表头行序号、col 是这一行内 TH 的序号（不是逻辑列号）——
 * 本工程 columns 按表头行组织，带 rowspan 的单元格只属于它自己那一行，
 * 所以这个坐标能精确定位到任意表头单元格，包括合并表头。
 */
export interface TableHeaderCell {
  row: number;
  col: number;
}

/**
 * 元素选中后显示哪些缩放把手。
 *
 * 线是一维元素：横线只有长度（宽）有意义、竖线只有长度（高）有意义，
 * 给满 8 向把手既挤在一起又容易误拖改出斜线，因此线元素只在两端各给一个
 * 长度把手，旋转把手 r 落在段正中沿法线外移的位置（见 CSS 的
 * hp-designer-rot-line-*）：横线在上方、竖线在右侧，与普通元素 r 一致悬空：
 *   横线 hline → ['w', 'e', 'r']（左端 + 右端 + 中点法线旋转）
 *   竖线 vline → ['n', 's', 'r']（上端 + 下端 + 中点法线旋转）
 * 表格是分页排版块，不支持旋转（旋转会与表头/续页错位），故保留 8 向
 * 缩放把手但不给旋转把手 r：
 *   table → ['nw','n','ne','e','se','s','sw','w']
 * 其它元素保持全部把手，不改变既有行为。
 */
const NO_ROTATE: HandleDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const TYPE_HANDLES: Record<string, HandleDir[]> = {
  hline: ['w', 'e', 'r'],
  vline: ['n', 's', 'r'],
  table: NO_ROTATE,
};
export function handlesForType(type: string | undefined): HandleDir[] {
  return (type && TYPE_HANDLES[type]) || HANDLES;
}

/** 宽高 box 文案：与参照 showSizeBox 一致，如 "316.5pt x 19.5pt" */
function sizeBoxText(width: number, height: number): string {
  const fmt = (n: number) => `${Number(n.toFixed(2))}pt`;
  return `${fmt(width)} x ${fmt(height)}`;
}

/**
 * 元素在设计画布上的旋转角，elementHtml 与 drawOverlay 共用同一规则：
 * 直接复用 core 的 elementRotateOf（与打印/PDF 同源）——
 * 表格恒为 0；横线/竖线只认 rotate；其它元素 rotate 有效优先、旧模板 transform 补上。
 * 选中框和手柄必须跟元素用同一个角度，否则手柄会停在未旋转的矩形角上。
 */
function elementRotate(el: PrintElement): number {
  return elementRotateOf(el.options, String(el.printElementType?.type ?? ''));
}

/** 元素缺省尺寸（pt），仅当自定义组件没声明 defaultSize 时用 */
const FALLBACK_SIZE: Record<string, { width: number; height: number }> = {
  text: { width: 160, height: 20 },
  longText: { width: 280, height: 60 },
  table: { width: 480, height: 120 },
  image: { width: 120, height: 80 },
  hline: { width: 200, height: 1 },
  vline: { width: 1, height: 200 },
  rect: { width: 120, height: 80 },
  oval: { width: 120, height: 80 },
  html: { width: 160, height: 20 },
  barcode: { width: 160, height: 50 },
  qrcode: { width: 80, height: 80 },
  seal: { width: 120, height: 120 },
};

export interface CanvasOptions {
  registry: ElementRegistry;
  stack: CommandStack;
  /** 当前编辑的面板序号（第一版默认 0；多面板切页由外层控制） */
  panelIndex: number;
  zoom: number;
  fontFamily?: string;
  /** 文本测量器：与打印/预览共用同一套量宽规则（浏览器下 CanvasMeasurer） */
  measurer?: TextMeasurer;
  measureHtml?: (html: string, width: number, fontSize?: number) => number | undefined;
  /** 主选中框左上角显示宽高 box（对齐参照 HIPRINT_CONFIG.showSizeBox，默认 true）；hover 未选中元素时同样显示 */
  showSizeBox?: boolean;
  /** 拖动/缩放时在纸张上显示坐标位置信息（对齐参照 HIPRINT_CONFIG.showPosition，默认 true） */
  showPosition?: boolean;
  /** 坐标是否带 pt 单位（对齐参照 HIPRINT_CONFIG.positionUnit，默认 true） */
  positionUnit?: boolean;
  /** 坐标标签改为红字无底色、居中在线上（对齐参照 HIPRINT_CONFIG.positionLineMode，默认 false） */
  positionLineMode?: boolean;
}

interface DragState {
  handle: ElementHandle;
  mode: 'move' | HandleDir;
  from: Rect;
  /** 当前预览几何，只在 DOM 上呈现；mouseup 时经命令一次性写入文档 */
  current: Rect;
  startPt: { x: number; y: number };
  /** 按下时的屏幕坐标：用于拖动阈值判定（点击时的 1~2px 抖动不算拖动） */
  startClient: { x: number; y: number };
  /** 已越过拖动阈值；未越过时移动事件一律忽略，几何保持原样 */
  moved?: boolean;
  pageRect: DOMRect;
  /** 多选拖动时，所有选中元素的起始几何 */
  multiFrom?: Rect[];
  multiCurrent?: Rect[];
  /** 在已多选的元素上按下但没拖动：松开时落回单选 */
  collapseOnNoMove?: boolean;
  /** 旋转手柄起始角度 */
  rotateFrom?: number;
  /** 表格缩放预览基线：按下时各列宽（pt），拖动中按宽度比例实时缩放列宽 */
  tableCols?: Array<{ el: HTMLElement; width: number }>;
  /** 长文本缩放预览：上一次按「宽 x 高」重排的键，几何不变时跳过重复重排 */
  reflowKey?: string;
  /** 吸附滞回状态（上一帧吸附住的线）；新拖动时重置 */
  snapState?: SnapSession;
  /** 速度门控：测速基准点与最近一次估算速度（CSS px/ms） */
  speedAnchor?: { x: number; y: number; t: number };
  speed?: number;
}

/** 橡皮筋框选状态 */
interface MarqueeState {
  start: { x: number; y: number };
  pageRect: DOMRect;
  additive: boolean;
}

/** 页眉/页脚线拖动状态（只垂直拖动，单位 pt） */
interface LineDragState {
  which: 'header' | 'footer';
  from: number;
  current: number;
  startY: number;
  pageRect: DOMRect;
}

/** 自动页码拖动状态（左上角坐标，单位 pt，走撤销栈） */
interface PageNumDragState {
  from: { left: number; top: number };
  current: { left: number; top: number };
  startPt: { x: number; y: number };
  pageRect: DOMRect;
  /** 盒宽/高，用于把页码限制在纸张内 */
  width: number;
  height: number;
  pageW: number;
  pageH: number;
  moved: boolean;
}

export class DesignerCanvas {
  readonly el: HTMLDivElement;
  /** 多页缩略条：所有面板同屏可见，点缩略图切页 */
  private pagesEl: HTMLDivElement;
  private pageEl: HTMLDivElement;
  private layerEl: HTMLDivElement;
  private overlayEl: HTMLDivElement;
  /** hover 未选中元素时的宽高 box（独立于 overlay，不随选中重绘/拖动清理而抖动） */
  private hoverBoxEl: HTMLDivElement;
  private hoverKey: string | null = null;
  /** 设计态辅助层：页眉/页脚线、水印、自动页码 */
  private headerLineEl: HTMLDivElement;
  private footerLineEl: HTMLDivElement;
  private watermarkEl: HTMLDivElement;
  private pageNumberEl: HTMLDivElement;
  /** 标尺 + 页面的 grid 容器：标尺在页面外（上方/左侧），不遮挡画布内容 */
  private rulerBox: HTMLDivElement;
  private selection: ElementHandle[] = [];
  /**
   * 当前选区是否来自画布框选。
   * 框选按「整组选区」处理：只画选框，不画默认选中态的逐元素细框/主选中手柄，
   * 避免看起来像单选、误导用户去拖单元素手柄；点击元素或点选/API 选中会回到默认态。
   */
  private marqueeMode = false;
  /**
   * 当前选中的表头单元格（与属性面板 selectedCell 同源）。
   * anchor 是起始单元格（属性面板编辑它），rect 是拖拽出来的矩形多选范围。
   */
  private cellSel: { key: string; anchor: TableHeaderCell; rect: CellRect } | null = null;
  /** 表头单元格框选中：记录起点矩形，mousemove 时按矩形扩展 */
  private cellDrag: { key: string; anchorRect: CellRect; rect: CellRect } | null = null;
  /** 列宽拖拽：正在拖的分隔线（左右两列 + 起始宽度 + 起点屏幕坐标 + 比例） */
  private colGrip: {
    key: string;
    slot: number;
    left: TableHeaderCell;
    right: TableHeaderCell;
    fromLeft: number;
    fromRight: number;
    fromDataLeft: number;
    fromDataRight: number;
    startX: number;
    ptPerPx: number;
    scale: number;
    delta: number;
    /** 按下点：移动超过阈值才算「拖列宽」，否则松开时当作点这一列的表头 */
    pressX: number;
    pressY: number;
    started: boolean;
  } | null = null;
  /** 表头原地编辑中：阻止重复进入编辑；render 重建 DOM 时复位 */
  private headerEditing = false;
  /** 当前表头编辑的结束回调：点别的列/画布时主动收尾（mousedown 的 preventDefault 会吞掉 blur） */
  private headerEditFinish: (() => void) | null = null;
  private drag: DragState | null = null;
  private marquee: MarqueeState | null = null;
  private lineDrag: LineDragState | null = null;
  private pageNumDrag: PageNumDragState | null = null;
  /** 拖动结束后浏览器仍会派发一次 click，用它吞掉以免误开页面设置 */
  private pageNumClickSuppressed = false;
  /** 多页缩略条是否收起（收起后只留一行，省画布空间；默认收起） */
  private pagesCollapsed = true;
  private panelIndex: number;
  /** 网格 / 标尺开关（纯 overlay，不改元素 DOM），默认开启 */
  private showGrid = true;
  private showRuler = true;
  /** 当前面板生效字体（面板 fontFamily 优先，回退画布构造时的默认字体） */
  private activeFontFamily?: string;

  constructor(
    private doc: DesignerDocument,
    private opts: CanvasOptions,
  ) {
    this.panelIndex = opts.panelIndex;
    this.el = document.createElement('div');
    this.el.className = 'hp-designer-canvas-scroll';
    this.el.innerHTML = `<style>${BASE_CSS}${DESIGNER_CSS}</style>
      <div class="hp-designer-pages"></div>
      <div class="hp-designer-canvas-scale"></div>`;
    this.pagesEl = this.el.querySelector<HTMLDivElement>('.hp-designer-pages')!;
    const scale = this.el.querySelector<HTMLDivElement>('.hp-designer-canvas-scale')!;
    this.pageEl = document.createElement('div');
    this.pageEl.className = 'hp-page hp-designer-page';
    this.headerLineEl = document.createElement('div');
    this.headerLineEl.className = 'hp-designer-printline hp-designer-headerline';
    this.footerLineEl = document.createElement('div');
    this.footerLineEl.className = 'hp-designer-printline hp-designer-footerline';
    this.watermarkEl = document.createElement('div');
    this.watermarkEl.className = 'hp-designer-watermark';
    this.pageNumberEl = document.createElement('div');
    this.pageNumberEl.className = 'hp-designer-pagenum';
    this.pageNumberEl.title = '单击编辑页码设置，双击切换显示/隐藏';
    this.layerEl = document.createElement('div');
    this.layerEl.className = 'hp-designer-layer';
    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'hp-designer-overlay';
    this.hoverBoxEl = document.createElement('div');
    this.hoverBoxEl.className = 'hp-designer-hover-box';
    // 标尺容器：grid 布局，标尺占上方/左侧，页面在右下，互不遮挡
    this.rulerBox = document.createElement('div');
    this.rulerBox.className = 'hp-designer-ruler-box';
    scale.appendChild(this.rulerBox);
    this.rulerBox.appendChild(this.pageEl);
    this.pageEl.appendChild(this.headerLineEl);
    this.pageEl.appendChild(this.footerLineEl);
    this.pageEl.appendChild(this.watermarkEl);
    this.pageEl.appendChild(this.pageNumberEl);
    this.pageEl.appendChild(this.layerEl);
    this.pageEl.appendChild(this.overlayEl);
    this.pageEl.appendChild(this.hoverBoxEl);

    this.bindEvents();
  }

  setZoom(zoom: number): void {
    this.opts.zoom = zoom;
    const scale = this.el.querySelector<HTMLDivElement>('.hp-designer-canvas-scale')!;
    scale.style.transform = `scale(${zoom})`;
    scale.style.transformOrigin = 'top left';
  }

  setPanel(index: number): void {
    this.panelIndex = index;
    this.selection = [];
    this.marqueeMode = false;
    this.onSelectionChange?.(null);
    this.render();
    this.onPanelChange?.(index);
  }

  /** 当前编辑的面板序号（多页缩略条 / 公共 API 用） */
  get currentPanelIndex(): number {
    return this.panelIndex;
  }

  /** 在当前页之后新增一页并切过去 */
  addPanel(): void {
    const cmd = new AddPanelCommand(this.doc, this.panelIndex);
    this.opts.stack.execute(cmd);
    this.setPanel(this.doc.panels.indexOf(cmd.created));
  }

  /** 删除指定页（至少保留一页），删当前页时切到相邻页 */
  removePanel(index = this.panelIndex): void {
    const panel = this.doc.panelAt(index);
    if (!panel || this.doc.panels.length <= 1) return;
    this.opts.stack.execute(new RemovePanelCommand(this.doc, panel));
    const next = Math.min(index, this.doc.panels.length - 1);
    this.setPanel(Math.max(0, next));
  }

  /** 当前网格 / 标尺状态（撤销恢复视图时显示工具栏用） */
  get guides(): { grid: boolean; ruler: boolean } {
    return { grid: this.showGrid, ruler: this.showRuler };
  }

  /** 网格 / 标尺开关：改的是页面 class，纯 overlay */
  setGuides(opts: { grid?: boolean; ruler?: boolean }): void {
    if (opts.grid !== undefined) this.showGrid = opts.grid;
    if (opts.ruler !== undefined) this.showRuler = opts.ruler;
    this.pageEl.classList.toggle('hp-designer-grid', this.showGrid);
    this.pageEl.classList.toggle('hp-designer-ruler', this.showRuler);
    this.renderRulers();
  }

  /**
   * 标尺刻度：放在页面外部（上方横标尺 / 左侧竖标尺），mm 单位，不遮挡画布内容。
   *
   * 刻度分三档：1mm 短线（浅）、5mm 中线、10mm 长线 + 数字（深）。
   * 刻度线与数字是同级绝对定位元素，线只按自身档位定长，不会被文字撑开，
   * 数字也就不会因线长变化而偏移；两者都落同一个 pt 坐标（mmToPt），仍与页面边缘对齐。
   */
  private renderRulers(): void {
    this.rulerBox.querySelectorAll('.hp-designer-corner,.hp-designer-ruler-x,.hp-designer-ruler-y').forEach((n) => n.remove());
    if (!this.showRuler) return;
    const panel = this.doc.panelAt(this.panelIndex);
    const corner = document.createElement('div');
    corner.className = 'hp-designer-corner';
    this.rulerBox.insertBefore(corner, this.pageEl);

    const wMm = Math.round(panel?.width ?? 210);
    const hMm = Math.round(panel?.height ?? 297);
    const wPt = mmToPt(wMm);
    const hPt = mmToPt(hMm);
    /** 档位：10mm 主刻度带数字，5mm 中刻度，其余 1mm 短刻度 */
    const tierOf = (mm: number) => (mm % 10 === 0 ? 'mm10' : mm % 5 === 0 ? 'mm5' : 'mm1');

    let x = '<div class="hp-designer-ruler-x">';
    for (let mm = 0; mm <= wMm; mm += 1) {
      const at = mmToPt(mm);
      x += `<i class="${tierOf(mm)}" style="left:${at}pt"></i>`;
      if (mm % 10 === 0) {
        // 末尾刻度贴着右边缘，数字改右对齐，否则被 overflow 裁掉一半
        const pos = at + 12 > wPt ? 'right:1pt' : `left:${at + 1}pt`;
        x += `<span style="${pos}">${mm}</span>`;
      }
    }
    x += '</div>';
    let y = '<div class="hp-designer-ruler-y">';
    for (let mm = 0; mm <= hMm; mm += 1) {
      const at = mmToPt(mm);
      y += `<i class="${tierOf(mm)}" style="top:${at}pt"></i>`;
      if (mm % 10 === 0) {
        // 首尾数字取消居中：0 会被上边缘裁掉上半、末尾会被下边缘裁掉下半
        const pos = mm === 0 ? 'top:0;transform:none'
          : at + 8 > hPt ? 'bottom:0;transform:none'
            : `top:${at}pt`;
        y += `<span style="left:1pt;${pos}">${mm}</span>`;
      }
    }
    y += '</div>';
    // 横标尺插到页面之前（grid 会自动放到页面上方一行），竖标尺随后
    this.rulerBox.insertBefore(document.createRange().createContextualFragment(x + y), this.pageEl);
  }

  /**
   * 拖入新增的公共实现：以画布 pt 坐标 (x, y) 为中心放入元素。
   * 尺寸来自元素定义的 defaultSize（没有才用默认尺寸表），落点做半 pt 对齐。
   */
  addElement(type: string, x: number, y: number): void {
    const panel = this.doc.panelAt(this.panelIndex);
    if (!panel) return;
    const def = this.opts.registry.get(type);
    const size = this.defaultSizeOf(type);
    // defaultOptions 深拷贝：columns 这类数组不能被多个元素共享，否则改一个全变
    const base = def?.defaultOptions ? JSON.parse(JSON.stringify(def.defaultOptions)) as Record<string, unknown> : {};
    const element: PrintElement = {
      options: {
        ...base,
        left: snapHalf(Math.max(0, x - size.width / 2)),
        top: snapHalf(Math.max(0, y - size.height / 2)),
        width: size.width,
        height: size.height,
        title: def?.name ?? type,
      },
      printElementType: { type, title: def?.name ?? type },
    };
    this.opts.stack.execute(new AddElementCommand(this.doc, panel, element));
    this.select(this.doc.handleOf(element) ?? null);
  }

  /** 元素新增尺寸：自定义组件声明的 defaultSize 优先，否则用默认尺寸表 */
  private defaultSizeOf(type: string): { width: number; height: number } {
    const def = this.opts.registry.get(type);
    return def?.defaultSize ?? FALLBACK_SIZE[type] ?? { width: 120, height: 40 };
  }

  /** 主选中（返回最后一个选中元素） */
  get selected(): ElementHandle | null {
    return this.selection.length ? this.selection[this.selection.length - 1]! : null;
  }

  /** 全部选中元素 */
  get selectedAll(): ElementHandle[] {
    return this.selection.slice();
  }

  select(handle: ElementHandle | null, additive = false): void {
    this.marqueeMode = false;
    if (!handle) {
      this.selection = [];
    } else if (additive) {
      const at = this.selection.findIndex((h) => h.element === handle.element);
      if (at >= 0) this.selection.splice(at, 1);
      else this.selection.push(handle);
    } else {
      this.selection = [handle];
    }
    this.drawOverlay();
    this.onSelectionChange?.(this.selected);
  }

  /** 选中变化回调，由外层接属性面板（多选时显示批量面板） */
  onSelectionChange?: (handle: ElementHandle | null) => void;

  /**
   * 右键命中列定位（只服务表头区域）：叶子表头行才有 data-col（见 table.ts 表头渲染）。
   * 1) 直接右键 th[data-col] → 取它的下标；
   * 2) 落在单元格边界/缝隙（target 是 tr/table）→ 用鼠标 X 在叶子表头各 th 的范围里反推；
   * 3) 都没命中（合并表头）→ -1。
   */
  private columnIndexAt(target: HTMLElement, clientX: number): number {
    const th = target.closest<HTMLElement>('th[data-col]');
    if (th) {
      const idx = Number(th.dataset.col);
      if (Number.isFinite(idx)) return idx;
    }
    const scope = target.closest<HTMLElement>('[data-key]');
    const table = target.closest('table') ?? scope?.querySelector('table');
    if (!table) return -1;
    const leafThs = Array.from(table.querySelectorAll<HTMLElement>('thead tr:last-child th[data-col]'));
    for (const leafTh of leafThs) {
      const rect = leafTh.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right) {
        const idx = Number(leafTh.dataset.col);
        if (Number.isFinite(idx)) return idx;
      }
    }
    return -1;
  }

  /**
   * 表头 th → 单元格坐标 `columns[row][col]`。
   * row 取 th 所在 tr 在 thead 里的序号，col 取该单元格在 `columns[row]` 里的**原始下标**。
   * 渲染时隐藏了 `checked === false` 的列，所以要把可见序号映射回原始下标。
   * 合并表头（colspan/rowspan）的单元格在自己的行里就是一个独立对象，同样能精确命中。
   */
  private headerCellOf(th: HTMLElement): TableHeaderCell | null {
    const tr = th.closest('tr');
    const thead = th.closest('thead');
    if (!tr || !thead) return null;
    const row = Array.from(thead.querySelectorAll<HTMLTableRowElement>('tr')).indexOf(tr as HTMLTableRowElement);
    if (row < 0) return null;
    const ths = Array.from(tr.children).filter((c) => c.tagName === 'TH');
    const visIdx = ths.indexOf(th);
    if (visIdx < 0) return null;
    const keyEl = th.closest<HTMLElement>('[data-key]');
    const cols = keyEl
      ? (this.doc.findByKey(keyEl.dataset.key!)?.element.options as Record<string, unknown> | undefined)?.columns
      : undefined;
    const col = this.visibleHeaderCells(cols, row)[visIdx]?.idx;
    return { row, col: col ?? visIdx };
  }

  /**
   * 槽位 → 表头单元格（叶子行优先，被 rowspan 盖住时指回上层行）。
   * 列宽手柄只带边界序号（槽位），右键手柄时用它换算成菜单要用的单元格。
   */
  private cellAtSlot(key: string, slot: number): TableHeaderCell | null {
    const t = this.tableGridOf(key);
    if (!t || !Number.isFinite(slot)) return null;
    const info = t.grid.slots[t.rows.length - 1]?.[slot];
    return info ? { row: info.row, col: info.col } : null;
  }

  /** 取 columns 第 row 行的可见单元格及原始下标（单层 columns 只有第 0 行） */
  private visibleHeaderCells(columns: unknown, row: number): Array<{ cell: Record<string, unknown>; idx: number }> {
    if (!Array.isArray(columns) || !columns.length) return [];
    const nested = Array.isArray(columns[0]);
    const raw = nested ? columns[row] : (row === 0 ? columns : undefined);
    if (!Array.isArray(raw)) return [];
    return (raw as unknown[])
      .map((cell, idx) => ({ cell: cell as Record<string, unknown>, idx }))
      .filter(({ cell }) => !!cell && cell.checked !== false);
  }

  /** 取某个表格元素的表头网格（数据坐标 ↔ 渲染槽位） */
  private tableGridOf(key: string): { grid: ReturnType<typeof buildHeaderGrid>; rows: ColumnRows; nested: boolean } | null {
    const cols = (this.doc.findByKey(key)?.element.options as Record<string, unknown> | undefined)?.columns;
    if (!Array.isArray(cols) || !cols.length) return null;
    const rows = toColumnRows(cols);
    if (!rows.length) return null;
    return { grid: buildHeaderGrid(rows), rows, nested: Array.isArray((cols as unknown[])[0]) };
  }

  /** 由网格单元格反查画布里的 th（DOM 会重建，不能缓存引用） */
  /**
   * 某个屏幕点落在哪个表头 th 里（几何命中，不走 elementFromPoint）。
   * 列宽手柄盖在边界上，`elementFromPoint` 只会返回手柄；而「单击手柄」要还原成
   * 「点了这个位置的表头单元格」，所以要按 th 的矩形来判。
   */
  private thAtPoint(host: HTMLElement, x: number, y: number): HTMLElement | null {
    for (const th of Array.from(host.querySelectorAll<HTMLElement>('thead th'))) {
      const r = th.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return th;
    }
    return null;
  }

  private thOfCell(host: HTMLElement, grid: ReturnType<typeof buildHeaderGrid>, info: SlotInfo): HTMLElement | null {
    const tr = host.querySelectorAll<HTMLTableRowElement>('thead tr')[info.row];
    if (!tr) return null;
    const idx = (grid.origins[info.row] ?? []).indexOf(info);
    if (idx < 0) return null;
    const ths = Array.from(tr.children).filter((c) => c.tagName === 'TH');
    return (ths[idx] as HTMLElement | undefined) ?? null;
  }

  /** 点表格表头选中某一列：坐标指向该表头单元格自己（合并表头也是独立单元格）；null = 取消 */
  onColumnSelect?: (cell: TableHeaderCell | null) => void;

  /**
   * 在表格单元格上右键，弹出列操作菜单。
   * colIndex 已定位到叶子列；无命中列（如右键落在合并表头上）时为 -1。
   * 菜单 UI 由外层创建，这里只负责命中与定位。
   */
  onColumnContextMenu?: (info: TableContextInfo) => void;

  /** 单击自动页码：打开面板级设置 */
  onPageNumberClick?: () => void;

  /**
   * 切换编辑面板（含新增/删除页导致的自动切换）。
   * 切页不改文档、不触发 doc.onChange，工具栏的纸张尺寸显示必须靠它。
   */
  onPanelChange?: (index: number) => void;

  /**
   * 实时几何预览：拖动/resize/旋转过程中把当前值推给属性面板。
   * 只更新输入框显示，不写文档、不 emit、不进撤销栈 —— 撤销命令仍在 mouseup 提交一条。
   */
  onLiveGeometry?: (values: Partial<Record<'left' | 'top' | 'width' | 'height' | 'rotate', number>>) => void;

  /**
   * 属性面板输入过程中的轻量预览：只改元素 DOM，不改文档、不进撤销栈。
   * commit 仍由输入框的 change 事件走 SetOptionCommand。
   */
  previewField(key: string, value: number): void {
    const handle = this.selected;
    if (!handle || !Number.isFinite(value)) return;
    if (key === 'rotate') {
      if (!this.doc.willOutOfBounds) {
        // 面板输入过程中的旋转预览也受越界约束，避免 mid-typing 时画面先闪出纸外
        const panel = this.doc.panelAt(this.panelIndex);
        if (panel) {
          const o = handle.element.options;
          value = clampRotationToPaper({
            left: num(o.left, 0), top: num(o.top, 0),
            width: num(o.width, 100), height: num(o.height, 20),
          }, value, elementRotate(handle.element), panel);
        }
      }
      const node = this.layerEl.querySelector<HTMLElement>(`[data-key="${handle.key}"]`);
      if (node) node.style.transform = `rotate(${value}deg)`;
      this.syncRotatePreview(value);
      this.onLiveGeometry?.({ rotate: value });
      return;
    }
    if (key !== 'left' && key !== 'top' && key !== 'width' && key !== 'height') return;
    const o = handle.element.options;
    const rect: Rect = {
      left: num(o.left, 0), top: num(o.top, 0),
      width: num(o.width, 100), height: num(o.height, 20),
    };
    rect[key] = value;
    this.previewRect(rect, []);
  }

  selectAll(): void {
    const panel = this.doc.panelAt(this.panelIndex);
    this.marqueeMode = false;
    this.selection = (panel?.printElements ?? []).map((el) => this.doc.handleOf(el)!).filter(Boolean);
    this.drawOverlay();
    this.onSelectionChange?.(this.selected);
  }

  /** 精确选中一批元素（selectByField 用） */
  selectElements(elements: PrintElement[]): void {
    this.marqueeMode = false;
    this.selection = elements.map((el) => this.doc.handleOf(el)!).filter(Boolean);
    this.drawOverlay();
    this.onSelectionChange?.(this.selected);
  }

  /**
   * 把指定元素滚进画布可视区（元素列表选中时调用）。
   *
   * 用真实 DOM 几何算差值：滚动容器是 .hp-designer-canvas-scroll，
   * 缩放层用 transform，而 transform 会扩展滚动容器的可滚动区域，
   * scrollTop/scrollLeft 的 1px 就是视觉 1px，rect 差值直接可用（不要除以 zoom）。
   * 元素已在视区内则不动，避免选中一个本来就看得见的元素时画布无谓跳动。
   */
  revealElements(elements: PrintElement[]): void {
    const box = this.el.getBoundingClientRect();
    const pageBox = this.pageEl.getBoundingClientRect();
    const zoom = Number.isFinite(this.opts.zoom) && this.opts.zoom > 0 ? this.opts.zoom : 1;
    const margin = 24;
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    let found = false;
    for (const el of elements) {
      const node = this.layerEl.querySelector<HTMLElement>(`[data-key="${this.doc.keyOf(el)}"]`);
      if (!node) continue;
      const nr = node.getBoundingClientRect();
      let rect = { left: nr.left, top: nr.top, right: nr.right, bottom: nr.bottom };
      if (!nr.width && !nr.height) {
        // 0 尺寸元素：按 options 坐标造一个最小可视盒，仍可滚到位置
        const o = el.options as Record<string, unknown>;
        const x = pageBox.left + (typeof o.left === 'number' ? o.left : 0) * zoom;
        const y = pageBox.top + (typeof o.top === 'number' ? o.top : 0) * zoom;
        rect = { left: x, top: y, right: x + 8, bottom: y + 8 };
      }
      found = true;
      l = Math.min(l, rect.left); t = Math.min(t, rect.top);
      r = Math.max(r, rect.right); b = Math.max(b, rect.bottom);
    }
    if (!found) return;
    // 页面缩略条是 sticky 在滚动容器顶部的，会盖住刚滚进来的顶部元素，
    // 上边界要按它的实际底边算，不能只按容器顶部 + margin。
    const pagesBox = this.pagesEl.getBoundingClientRect();
    const vl = box.left + margin, vt = Math.max(box.top + margin, pagesBox.bottom + margin);
    const vr = box.right - margin, vb = box.bottom - margin;
    let dx = 0, dy = 0;
    if (l < vl) dx = l - vl;
    else if (r > vr) dx = r - vr;
    if (t < vt) dy = t - vt;
    else if (b > vb) dy = b - vb;
    if (!dx && !dy) return;
    this.el.scrollLeft += dx;
    this.el.scrollTop += dy;
  }

  /** 多页缩略条：按面板顺序画迷你页，点图切页，× 删页，＋ 增页；可收起成一行 */
  private renderPages(): void {
    const panels = this.doc.panels;
    // 收起 / 展开切换按钮（始终可见）
    const caret = this.pagesCollapsed ? '▸' : '▾';
    const toggle = `<button type="button" class="hp-designer-pages-toggle" data-page-action="toggle-pages"
      title="${this.pagesCollapsed ? '展开页面缩略图' : '收起页面缩略图'}">${caret} 页面</button>`;
    this.pagesEl.classList.toggle('is-collapsed', this.pagesCollapsed);
    if (!panels.length) {
      this.pagesEl.innerHTML = `${toggle}<span class="hp-designer-pages-empty">暂无页面</span>`;
      return;
    }
    if (this.pagesCollapsed) {
      // 收起态也要能翻页：‹ 上一页 / 下一页 ›，首末页各自禁用（单页时两个都禁用），
      // 中间的页码保持纯文本，点击不会误触切页。展开后仍用缩略图切换。
      const total = panels.length;
      const at = this.panelIndex;
      const nav = (action: 'prev' | 'next', text: string, disabled: boolean, title: string) =>
        `<button type="button" class="hp-designer-page-nav" data-page-action="${action}" title="${title}"${disabled ? ' disabled' : ''}>${text}</button>`;
      const summary = `<span class="hp-designer-pages-summary">第 ${at + 1} / ${total} 页</span>`;
      this.pagesEl.innerHTML = `${toggle}${nav('prev', '‹', at <= 0, '上一页')}${summary}${nav('next', '›', at >= total - 1, '下一页')}<button type="button" class="hp-designer-page-add" data-page-action="add" title="在当前页后新增一页">＋ 新增页</button>`;
      return;
    }
    const maxW = 96;
    const thumbs = panels.map((panel, i) => {
      const w = mmToPt(panel.width ?? 210) as number;
      const h = mmToPt(panel.height ?? 297) as number;
      const scale = maxW / Math.max(1, w);
      const thumbH = Math.max(40, Math.round(h * scale));
      const boxes = (panel.printElements ?? []).map((el) => {
        const l = Math.max(0, num(el.options.left, 0) * scale);
        const t = Math.max(0, num(el.options.top, 0) * scale);
        const bw = Math.max(2, num(el.options.width, 100) * scale);
        const bh = Math.max(2, num(el.options.height, 20) * scale);
        return `<i class="hp-designer-page-thumb-el" style="left:${l}px;top:${t}px;width:${bw}px;height:${bh}px"></i>`;
      }).join('');
      const active = i === this.panelIndex ? ' is-active' : '';
      const del = panels.length > 1
        ? '<button type="button" class="hp-designer-page-del" data-page-action="delete" title="删除此页">×</button>'
        : '';
      return `<div class="hp-designer-page-thumb${active}" data-panel-index="${i}" title="切换到第 ${i + 1} 页">
        <span class="hp-designer-page-thumb-label">第 ${i + 1} 页</span>
        <div class="hp-designer-page-thumb-paper" style="width:${maxW}px;height:${thumbH}px">${boxes}</div>
        ${del}
      </div>`;
    }).join('');
    this.pagesEl.innerHTML = `${toggle}${thumbs}<button type="button" class="hp-designer-page-add" data-page-action="add" title="在当前页后新增一页">＋ 新增页</button>`;
  }

  /** 页眉/页脚线、水印、自动页码：都是面板级设计态辅助层，不进元素 DOM */
  private renderDecorations(panel: Panel, w: number, h: number): void {
    const setLine = (el: HTMLDivElement, value: number | undefined) => {
      const top = typeof value === 'number' && Number.isFinite(value) ? value : undefined;
      el.style.display = top === undefined ? 'none' : 'block';
      if (top !== undefined) el.style.top = `${top}pt`;
    };
    setLine(this.headerLineEl, panel.paperHeader);
    setLine(this.footerLineEl, panel.paperFooter);

    this.watermarkEl.innerHTML = watermarkHtml(panel.watermarkOptions as never) ?? '';

    const disabled = !!panel.paperNumberDisabled;
    this.pageNumberEl.classList.toggle('is-disabled', disabled);
    const text = formatPageNumber(panel.paperNumberFormat, 1, 1);
    // 与打印侧 layout.ts 共用 pageNumberBox：0 等于「未设置」走右下角，
    // 宽度贴合文本、单行不折行，长格式向左延伸不溢出纸张右边。
    const box = pageNumberBox(panel, text, w as number, h as number);
    this.pageNumberEl.style.left = `${box.left}pt`;
    this.pageNumberEl.style.top = `${box.top}pt`;
    this.pageNumberEl.style.width = `${box.width}pt`;
    this.pageNumberEl.textContent = text;
  }

  /** 全量重绘（文档 emit 后由外层调用） */
  render(): void {
    // 元素 DOM 即将重建，原地编辑框会随之销毁；复位编辑锁，避免卡在"编辑中"
    this.headerEditing = false;
    this.headerEditFinish = null;
    // 文档面板数变化时当前索引可能越界：清空整份模板（多页 -> 1 页）、删除页、
    // 导入更少页的模板都会触发。此时绝不能走下面的 pageEl.innerHTML='' ——
    // 它会把 layerEl / overlayEl 这两个长期持有的引用从 DOM 树里摘掉，
    // 之后哪怕撤销恢复了数据，往 layerEl 写的内容也回不到页面上（画布空白）。
    // 正确做法是把索引限制到有效页，保证任何时刻都渲染一个真实存在的面板。
    if (this.doc.panels.length > 0 && this.panelIndex >= this.doc.panels.length) {
      this.panelIndex = this.doc.panels.length - 1;
    }
    this.renderPages();
    // 先剔除已不在文档里的选中项：撤销新增 / 删除元素后 handle 会变成悬空引用
    this.pruneSelection();
    const panel = this.doc.panelAt(this.panelIndex);
    // 刻度按当前纸张尺寸生成：换模板 / 旋转 / 切页后必须重建，否则刻度停在旧纸尺寸上
    this.renderRulers();
    if (!panel) {
      // 面板数组为空（合规模板至少一页，这里是防御）：只清图层内容，不动 DOM 骨架，
      // 避免把 layerEl/overlayEl 从树上摘掉后无法恢复。
      this.layerEl.innerHTML = '';
      this.overlayEl.innerHTML = '';
      this.onSelectionChange?.(null);
      return;
    }
    const w = mmToPt(panel.width ?? 210);
    const h = mmToPt(panel.height ?? 297);
    // 页面设置里的字体优先于画布构造时的默认字体；元素未设字体时通过 inherit 继承
    const panelFont = typeof panel.fontFamily === 'string' ? panel.fontFamily.trim() : '';
    // 面板没设字体时，元素写的是 font-family:inherit，实际生效的是宿主 CSS 字体栈。
    // 量宽必须拿到这座字体栈，否则 Canvas 用 sans-serif 量、DOM 用 CSS 栈排，
    // 标点/拉丁字符宽度对不上，折出的行会在真实排版里被再折一次（文字重叠）。
    const inherited = typeof getComputedStyle === 'function' ? getComputedStyle(this.pageEl).fontFamily : '';
    this.activeFontFamily = panelFont || this.opts.fontFamily || inherited || undefined;
    this.pageEl.style.width = `${w}pt`;
    this.pageEl.style.height = `${h}pt`;
    this.pageEl.style.fontFamily = this.activeFontFamily ?? '';
    this.renderDecorations(panel, w as number, h as number);

    this.layerEl.innerHTML = (panel.printElements ?? [])
      .map((el) => this.elementHtml(el, w, h))
      .join('');
    this.syncTableDecor();
    this.drawOverlay();
  }

  private elementHtml(el: PrintElement, _pageW: number, _pageH: number): string {
    const key = this.doc.keyOf(el);
    const r = renderDesignElement(el, {
      registry: this.opts.registry,
      data: this.doc.data,
      measurer: this.opts.measurer,
      panelFontFamily: this.activeFontFamily ?? this.opts.fontFamily,
      measureHtml: this.opts.measureHtml,
    });
    // barAutoWidth 撑开的宽度直接写回模板 options.width。
    // 写回只放大、且写回后自然宽度不再大于声明宽度，因此幂等，不会反复重绘。
    // 本方法由 doc.emit() 的 render() 调用，同一轮里 syncProps / onDataChanged
    // 随后读取写回后的值，属性面板与导出的 JSON 天然同步。
    writeBackAutoWidth(el, r.width);
    const o = el.options;
    // 表格不旋转、其它元素取 rotate；与 drawOverlay 的选中框共用 elementRotate 规则
    const rot = elementRotate(el);
    const box = {
      type: r.type,
      x: num(o.left, 0),
      y: num(o.top, 0),
      w: num(o.width, 100),
      h: num(o.height, 20),
      boxStyle: r.boxStyle,
      wrap: r.wrap,
      rotate: rot,
    };
    // 表格与其它元素交互不同：只有左上角的小拖动区能移动它，
    // 表头用来选单元格 / 拖列宽，表体只负责选中元素。
    const isTable = el.printElementType?.type === 'table';
    const decor = isTable
      ? '<div class="hp-designer-table-handle" data-table-handle title="拖动表格"></div>'
        + '<div class="hp-designer-table-grips" data-table-grips></div>'
      : '';
    return `${elementBoxTag(box, {
      cls: 'hp-designer-el',
      attrs: ` data-key="${key}"`,
      style: isTable ? 'cursor:default' : 'cursor:move',
    })}${r.html}${decor}</div>`;
  }

  /** 表格设计态装饰：按表头实际布局摆列宽手柄（每次 render 后重算，缩放/改列都会跟随） */
  private syncTableDecor(): void {
    for (const host of this.layerEl.querySelectorAll<HTMLElement>('.hp-designer-el[data-key]')) {
      const handle = this.doc.findByKey(host.dataset.key!);
      const el = handle?.element;
      if (!el || el.printElementType?.type !== 'table') continue;
      const grips = host.querySelector<HTMLElement>('[data-table-grips]');
      if (!grips) continue;
      grips.innerHTML = '';
      const flags = tableEditFlagsOf(el);
      // editable 或 columnResizable 关掉时不摆列宽手柄
      if (!flags.editable || !flags.columnResizable) continue;
      const rows = toColumnRows((el.options as Record<string, unknown>).columns);
      const grid = buildHeaderGrid(rows);
      if (!grid.width) continue;
      const table = host.querySelector('table');
      const thead = table?.querySelector('thead');
      const trs = thead?.querySelectorAll('tr');
      if (!table || !thead || !trs?.length) continue;
      const hostRect = host.getBoundingClientRect();
      const theadRect = thead.getBoundingClientRect();
      /**
       * 按**每一行的每个 TH 右边界**生成手柄，而不是只看叶子行。
       *
       * 每行每格一个 `.columngrip`（left = 单元格右边缘，height 30）。
       * 只看叶子行会漏掉被 rowspan 覆盖的列：比如「数量/单价/金额/备注」rowspan=2 时，
       * 第二行只有 3 个格，第 4 列以后的边界上没有任何 th，那些列就永远拖不了。
       *
       * 同一条边界会被多行重复覆盖（普通单层表头每行都有），按边界序号去重；
       * 表尾那条（= 总列数）不放手柄；跨列单元格的右边界（colspan>1）也不放。
       */
      const seen = new Set<number>();
      for (const tr of Array.from(trs)) {
        let slot = 0;
        for (const th of Array.from(tr.children)) {
          if (th.tagName !== 'TH') continue;
          const span = Math.max(1, Number((th as HTMLTableCellElement).colSpan) || 1);
          // 这个 th 的右边缘就是「它最后一个槽位」与下一槽位之间的边界
          const boundary = slot + span - 1;
          slot += span;
          // 表尾那条不放手柄；同一条边界被多行重复覆盖时只放一个
          if (boundary >= grid.width - 1 || seen.has(boundary)) continue;
          if (!adjacentCells(rows, boundary)) continue;
          seen.add(boundary);
          const r = th.getBoundingClientRect();
          const grip = document.createElement('div');
          grip.className = 'hp-designer-col-grip';
          grip.dataset.colGrip = String(boundary);
          grip.title = '拖动调整列宽';
          grip.style.left = `${r.right - hostRect.left - 5}px`;
          grip.style.top = `${theadRect.top - hostRect.top}px`;
          grip.style.height = `${theadRect.height}px`;
          grips.appendChild(grip);
        }
      }
    }
  }

  /**
   * 剔除悬空的选中项：元素已不在任何页的 printElements 里。
   *
   * overlay 的框是照 handle 里的 options 坐标画的，不依赖元素 DOM 是否存在，
   * 所以撤销「新增元素」后 selection 仍指着被删掉的那个对象，蓝框就停在空白处
   * （属性面板也还显示它的属性）。render() 是唯一的重绘入口，在这里对齐一次。
   */
  private pruneSelection(): void {
    if (!this.selection.length) return;
    const alive = this.selection.filter((h) => this.doc.handleOf(h.element) !== undefined);
    if (alive.length === this.selection.length) return;
    this.selection = alive;
    if (!alive.length) this.marqueeMode = false;
    this.onSelectionChange?.(this.selected);
  }

  /**
   * 属性面板切到某个表头单元格时，由外层回调进来，在画布对应 th 上高亮。
   * key 为表格元素 key，cell 为 `columns[row][col]`；cell 为空表示取消列选中。
   * 只记状态 + 刷新 class，不重绘元素 DOM（列属性改动才由 doc.onChange 走完整 render）。
   */
  setSelectedColumn(key: string | null, cell: TableHeaderCell | null): void {
    if (!key || !cell) {
      this.cellSel = null;
      this.cellDrag = null;
      this.paintColumnSelection();
      return;
    }
    // 面板回传的单个单元格：与当前基准格一致时保留已有的矩形多选，避免把拖选范围打回单格
    const same = this.cellSel?.key === key
      && this.cellSel.anchor.row === cell.row
      && this.cellSel.anchor.col === cell.col;
    if (!same) {
      const t = this.tableGridOf(key);
      const info = t ? cellAt(t.grid, cell.row, cell.col) : null;
      this.cellSel = {
        key,
        anchor: cell,
        rect: info
          ? cellRectOf(t!.grid, info)
          : { row0: cell.row, row1: cell.row, slot0: 0, slot1: 0 },
      };
    }
    this.paintColumnSelection();
  }

  /**
   * 结构性操作（插/删行、插/删列、合并、解开）之后重置表头选择。
   *
   * 不能复用 `setSelectedColumn`：它为了不打断拖选，基准格相同时会保留旧矩形。
   * 操作之后基准格往往没变（比如「解开」），但矩形已经变了；插列还会让基准格整体右移。
   * 保留旧矩形会让下一次右键被当成「多选」——所有插入/删除项全灰。
   */
  private resetColumnSelection(key: string, cell: TableHeaderCell | null): void {
    this.cellDrag = null;
    if (!cell) { this.cellSel = null; return; }
    const t = this.tableGridOf(key);
    const info = t ? cellAt(t.grid, cell.row, cell.col) : null;
    if (!t || !info) { this.cellSel = null; return; }
    this.cellSel = { key, anchor: { row: info.row, col: info.col }, rect: cellRectOf(t.grid, info) };
  }

  /** 当前表头选中能做什么（右键菜单按此禁用无关项） */
  private tableContextOf(handle: ElementHandle, clientX: number, clientY: number, colIndex: number, cell: TableHeaderCell | null): TableContextInfo {
    const key = this.doc.keyOf(handle.element);
    const t = this.tableGridOf(key);
    const info = t && cell ? cellAt(t.grid, cell.row, cell.col) : null;
    const sel = this.cellSel && this.cellSel.key === key ? this.cellSel : null;
    // 「多选」按**单元格个数**算，不能按矩形槽位数算：
    // 一个 colspan=2 的合并单元格本身就是 2 个槽位，但它仍然是一个单元格，
    // 若按槽位判断会被当成多选，导致「解开单元格」永远灰掉、「合并单元格」反而亮着。
    const picked = sel && t ? cellsInRect(t.grid, expandRect(t.grid, sel.rect)).length : 0;
    const multi = picked > 1;
    // 这些操作以「单格选中」为门槛：插入/删除只认单格，合并只认多格（单格禁用）。
    const single = !!info && picked === 1;
    return {
      handle,
      colIndex,
      clientX,
      clientY,
      cell: info ? { row: info.row, col: info.col } : null,
      single,
      multi,
      canDeleteRow: single && t!.rows.length > 1,
      canDeleteColumn: single && t!.grid.width > 1,
      canMerge: multi,
      canSplit: single && (info.colspan > 1 || info.rowspan > 1),
    };
  }

  /**
   * 执行表头菜单操作。全部落到一份新的 columns 上，一条 SetColumnsCommand 进撤销栈。
   * 返回 false 表示当前选择不支持该操作（不写任何东西）。
   */
  runTableOp(op: TableOp): boolean {
    const sel = this.cellSel;
    if (!sel) return false;
    const handle = this.doc.findByKey(sel.key);
    const t = this.tableGridOf(sel.key);
    if (!handle || !t) return false;
    const anchor = cellAt(t.grid, sel.anchor.row, sel.anchor.col);
    if (!anchor) return false;

    let rows = t.rows;
    let select: TableHeaderCell | null = null;
    // 对齐只改属性、不动结构：改完选择集必须原样保留。
    // 否则对齐一次后表头高亮和「列」Tab 一起消失，得重新点一次才能继续。
    let keepSelection = false;
    switch (op.type) {
      case 'insertRow': {
        rows = insertRow(rows, anchor.row, op.side, {}, anchor.rowspan);
        const at = op.side === 'above' ? anchor.row : anchor.row + anchor.rowspan;
        select = { row: Math.min(at, rows.length - 1), col: 0 };
        break;
      }
      case 'insertColumn': {
        const before = op.side === 'left' ? anchor.slot : anchor.slot + anchor.colspan;
        rows = insertColumn(rows, before);
        // 向左插：新单元格落在基准格前面，基准格整体右移一位；向右插基准格不动
        select = { row: anchor.row, col: op.side === 'left' ? anchor.col + 1 : anchor.col };
        break;
      }
      case 'deleteRow': {
        const next = deleteRow(rows, anchor.row);
        if (!next) return false;
        rows = next;
        break;
      }
      case 'deleteColumn': {
        const next = deleteColumn(rows, anchor.slot);
        if (!next) return false;
        rows = next;
        break;
      }
      case 'align': {
        rows = applyAlign(rows, sel.rect, op.key, op.value);
        keepSelection = true;
        break;
      }
      case 'merge': {
        const merged = mergeCells(rows, sel.rect);
        if (!merged) return false;
        rows = merged.rows;
        select = merged.cell;
        break;
      }
      case 'split': {
        const next = splitCell(rows, anchor.row, anchor.col);
        if (!next) return false;
        rows = next;
        break;
      }
    }

    this.opts.stack.execute(new SetColumnsCommand(
      this.doc,
      handle.element,
      handle.element.options.columns,
      fromColumnRows(rows, t.nested),
    ));
    if (keepSelection) {
      // 结构没变，直接按原基准格回填（setSelectedColumn 在基准格相同时会保住多选矩形）
      this.cellDrag = null;
      this.paintColumnSelection();
      this.onColumnSelect?.({ ...sel.anchor });
    } else if (select) {
      this.resetColumnSelection(sel.key, select);
      this.onColumnSelect?.(select);
    } else {
      this.cellSel = null;
      this.cellDrag = null;
      this.onColumnSelect?.(null);
    }
    queueMicrotask(() => this.paintColumnSelection());
    return true;
  }

  /** 按下表头单元格：选中它并进入框选（按住拖动可矩形多选） */
  private beginCellSelect(handle: ElementHandle, th: HTMLElement): void {
    const key = this.doc.keyOf(handle.element);
    const t = this.tableGridOf(key);
    const cell = this.headerCellOf(th);
    if (!t || !cell) return;
    const info = cellAt(t.grid, cell.row, cell.col);
    if (!info) return;
    const anchorRect = cellRectOf(t.grid, info);
    this.cellSel = { key, anchor: { row: info.row, col: info.col }, rect: anchorRect };
    this.cellDrag = { key, anchorRect, rect: anchorRect };
    this.paintColumnSelection();
    this.onColumnSelect?.({ row: info.row, col: info.col });
  }

  /**
   * 列宽拖拽起点：记下左右两列的宽度与屏幕比例。
   * 预览直接改 colgroup 的 col 宽度（表格 table-layout:fixed，改 col 即改列宽），
   * 鼠标抬起才写一条 SetColumnsCommand —— 拖动过程不进撤销栈。
   */
  private beginColumnGrip(handle: ElementHandle, slot: number, e: MouseEvent): void {
    if (!Number.isFinite(slot)) return;
    const flags = tableEditFlagsOf(handle.element);
    if (!flags.editable || !flags.columnResizable) return;
    const key = this.doc.keyOf(handle.element);
    const t = this.tableGridOf(key);
    if (!t) return;
    const adj = adjacentCells(t.rows, slot);
    const host = this.layerEl.querySelector<HTMLElement>(`[data-key="${key}"]`);
    const table = host?.querySelector('table');
    if (!adj || !host || !table) return;
    const cols = table.querySelectorAll<HTMLElement>('colgroup col');
    const leftCol = cols[slot];
    const rightCol = cols[slot + 1];
    if (!leftCol || !rightCol) return;
    const optW = num(handle.element.options.width, 100);
    const tableRect = table.getBoundingClientRect();
    const ptPerPx = tableRect.width ? optW / tableRect.width : 1;
    const fromLeft = parseFloat(leftCol.style.width) || tableRect.width / Math.max(1, cols.length) * ptPerPx;
    const fromRight = parseFloat(rightCol.style.width) || tableRect.width / Math.max(1, cols.length) * ptPerPx;
    // 比例必须用**所有列**的宽度之和：嵌套表头的叶子行不含被 rowspan 覆盖的列，
    // 只累加叶子行会少算（biz 模板 555 vs 741），拖 30px 只走 22px 的量。
    let sumData = 0;
    for (let s = 0; s < t.grid.width; s += 1) sumData += columnWidthAt(t.grid, t.rows, s);
    if (!sumData) sumData = optW;
    this.colGrip = {
      key,
      slot,
      left: adj.left,
      right: adj.right,
      fromLeft,
      fromRight,
      fromDataLeft: num(t.rows[adj.left.row]![adj.left.col]!.width, 0),
      fromDataRight: num(t.rows[adj.right.row]![adj.right.col]!.width, 0),
      startX: e.clientX,
      ptPerPx,
      scale: sumData / optW,
      delta: 0,
      pressX: e.clientX,
      pressY: e.clientY,
      started: false,
    };
    // 真正进入拖拽要等指针移动超过阈值（见 onMouseMove）：
    // 手柄有 10px 宽，单击落在它上面应当仍然选中这一列，而不是把表头选择清掉。
    e.preventDefault();
    e.stopPropagation();
  }

  /** 列宽预览：把指针位移折算成 col 宽度（不写文档） */
  private previewColumnGrip(clientX: number): void {
    const g = this.colGrip;
    if (!g) return;
    const host = this.layerEl.querySelector<HTMLElement>(`[data-key="${g.key}"]`);
    const table = host?.querySelector('table');
    const cols = table?.querySelectorAll<HTMLElement>('colgroup col');
    if (!cols) return;
    const raw = (clientX - g.startX) * g.ptPerPx * g.scale;
    // 数据宽度最小 10pt
    const delta = Math.max(10 - g.fromDataLeft, Math.min(g.fromDataRight - 10, raw));
    g.delta = delta;
    const shownLeft = g.fromLeft + delta / (g.scale || 1);
    const shownRight = g.fromRight - delta / (g.scale || 1);
    if (cols[g.slot]) cols[g.slot]!.style.width = `${shownLeft}pt`;
    if (cols[g.slot + 1]) cols[g.slot + 1]!.style.width = `${shownRight}pt`;
    this.statusHint = `列宽 ${Math.round(shownLeft)}pt / ${Math.round(shownRight)}pt`;
  }

  /** 列宽落定：一条 SetColumnsCommand（相邻两列一加一减，总宽不变），可撤销 */
  private finishColumnGrip(): void {
    const g = this.colGrip;
    this.colGrip = null;
    if (!g) return;
    const handle = this.doc.findByKey(g.key);
    const t = this.tableGridOf(g.key);
    if (!handle || !t) { this.render(); return; }
    const delta = Math.round(g.delta * 2) / 2;
    if (!delta) {
      // 没动：把预览宽度还原
      this.render();
      return;
    }
    const rows = t.rows.map((row) => row.slice());
    const newLeft = Math.round((g.fromDataLeft + delta) * 2) / 2;
    // 两列各自取整会让「左加的量」和「右减的量」差 0.125pt，宽表多次拖会累积。
    // 两列都有宽度时用「和守恒」：右列直接取 原和 - 新左（不再取整到 0.5），
    // 边界只移动、两列之和严格不变（模板里的 161.875 这类小数也原样保留）。
    const newRight = g.fromDataLeft > 0 && g.fromDataRight > 0
      ? Math.round((g.fromDataLeft + g.fromDataRight - newLeft) * 1000) / 1000
      : Math.round((g.fromDataRight - delta) * 2) / 2;
    rows[g.left.row]![g.left.col] = { ...rows[g.left.row]![g.left.col]!, width: newLeft };
    rows[g.right.row]![g.right.col] = { ...rows[g.right.row]![g.right.col]!, width: newRight };
    this.opts.stack.execute(new SetColumnsCommand(
      this.doc,
      handle.element,
      handle.element.options.columns,
      fromColumnRows(rows, t.nested),
    ));
  }

  /** 表头框选：指针落在哪个单元格，就把选择矩形扩到那里 */
  private updateCellDrag(clientX: number, clientY: number): void {
    const drag = this.cellDrag;
    if (!drag) return;
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const th = el?.closest<HTMLElement>('th');
    const host = th?.closest<HTMLElement>('[data-key]');
    if (!th || !host || host.dataset.key !== drag.key || !th.closest('thead')) return;
    const t = this.tableGridOf(drag.key);
    const cell = this.headerCellOf(th);
    if (!t || !cell) return;
    const info = cellAt(t.grid, cell.row, cell.col);
    if (!info) return;
    const rect = cellRectBetween(drag.anchorRect, cellRectOf(t.grid, info));
    drag.rect = rect;
    if (this.cellSel) this.cellSel.rect = rect;
    this.paintColumnSelection();
  }

  /**
   * 双击表头原地编辑列标题：
   * - 元素声明了 options.fields 字段字典 → 下拉，选字段同时改 title=text、field=field；
   * - 没声明 → 文本框，默认只改 title；写 `列名#字段` 时按 # 拆分，同时改绑定字段。
   * 写回一条 SetColumnsCommand（整体替换 columns，单层/嵌套/合并表头都定位准确），
   * 一次编辑合成一条可撤销历史；提交后 doc.emit() 触发画布与属性面板同步。
   */
  private beginHeaderEdit(handle: ElementHandle, th: HTMLElement, rowIdx: number, colIdx: number): void {
    if (this.headerEditing) return;
    const flags = tableEditFlagsOf(handle.element);
    if (!flags.editable || !flags.columnTitleEditable) return;
    const colsRaw = (handle.element.options as Record<string, unknown>).columns;
    const arr = Array.isArray(colsRaw)
      ? (colsRaw as unknown[])
      : [];
    if (!arr.length) return;
    // 嵌套表头按 data-hrow 定位到具体行（含 colspan/rowspan 的上层合并表头）；
    // 单层表头 arr 本身就是那一行。写回只替换这一行的这一列。
    const nested = Array.isArray(arr[0]);
    const row = nested
      ? (arr[rowIdx] as Record<string, unknown>[] | undefined)
      : (arr as Record<string, unknown>[]);
    if (!row) return;
    const col = row[colIdx];
    if (!col) return;

    const fieldsRaw = (handle.element.options as Record<string, unknown>).fields;
    const fields: Array<{ text: string; field: string }> = Array.isArray(fieldsRaw)
      ? fieldsRaw.map((f) => {
          const obj = f as Record<string, unknown>;
          const field = typeof f === 'string' ? f : String(obj.field ?? '');
          const text = typeof f === 'string' ? f : String(obj.text ?? obj.field ?? '');
          return { field, text };
        }).filter((f) => !!f.field)
      : [];

    const originalHtml = th.innerHTML;
    this.headerEditing = true;
    th.classList.add('is-header-editing');

    let editor: HTMLInputElement | HTMLSelectElement;
    let committed = false;

    // 取消：还原表头原样并退出编辑。下拉“打开但没选就点别处”走这里，
    // 不能因为当前值不是占位项就把编辑器留在 DOM 里。
    const cancel = () => {
      if (committed) return;
      committed = true;
      this.headerEditing = false;
      this.headerEditFinish = null;
      th.innerHTML = originalHtml;
      th.classList.remove('is-header-editing');
      this.paintColumnSelection();
    };

    const commit = (title: string, field?: string) => {
      if (committed) return;
      committed = true;
      this.headerEditing = false;
      this.headerEditFinish = null;
      th.classList.remove('is-header-editing');
      const nextField = field === undefined ? col.field : (field || undefined);
      const changed = title !== col.title || nextField !== col.field;
      if (changed) {
        // 一条历史整体替换 columns：title/field 同改时一次撤销全部还原
        const nextCol: Record<string, unknown> = { ...col, title };
        if (field !== undefined) {
          // 只有明确给了字段（下拉选择 / `列名#字段`）才动 field，
          // 并同步 columnId，与列属性面板的写回规则保持一致
          if (nextField === undefined) {
            delete nextCol.field;
            delete nextCol.columnId;
          } else {
            nextCol.field = nextField;
            nextCol.columnId = nextField;
          }
        }
        const nextRow = row.slice();
        nextRow[colIdx] = nextCol;
        const nextColumns = nested
          ? [...arr.slice(0, rowIdx), nextRow, ...arr.slice(rowIdx + 1)]
          : nextRow;
        this.opts.stack.execute(new SetColumnsCommand(this.doc, handle.element, colsRaw, nextColumns));
      } else {
        // 无变化也要把 DOM 还原（execute 触发的重绘会在有变化时自然替换 th）
        th.innerHTML = originalHtml;
        this.paintColumnSelection();
      }
      // 有变化时 doc.emit 已让整张表重绘；保险起见补一次高亮重画
      queueMicrotask(() => this.paintColumnSelection());
    };

    if (fields.length) {
      const sel = document.createElement('select');
      sel.className = 'hp-designer-header-editor';
      const add = (text: string, value: string) => {
        const o = document.createElement('option');
        o.value = value;
        o.textContent = text;
        sel.appendChild(o);
      };
      add('请选择字段', '');
      for (const f of fields) add(f.text, f.field);
      const curField = String(col.field ?? '');
      // 模板字段不在字典里时补一项，避免被静默清空
      if (curField && !fields.some((f) => f.field === curField)) add(curField, curField);
      sel.value = curField;
      sel.addEventListener('change', () => {
        const chosen = fields.find((f) => f.field === sel.value);
        if (!chosen) { cancel(); return; } // 「请选择字段」等同取消
        commit(chosen.text, chosen.field);
      });
      sel.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        if (e.key === 'Enter') { e.preventDefault(); sel.value ? sel.dispatchEvent(new Event('change')) : cancel(); }
      });
      // 打开下拉但没选就点别处：blur 一律取消，避免编辑器残留、
      // headerEditing 卡住以及 th 被下拉选项文本撑成多行。
      sel.addEventListener('blur', () => cancel());
      this.headerEditFinish = cancel;
      editor = sel;
    } else {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'hp-designer-header-editor';
      input.value = String(col.title ?? '');
      input.title = flags.isEnableEditField
        ? '列名；用 列名#字段 可同时改绑定字段'
        : '列名';
      // isEnableEditField 关掉时只改标题，不按 # 拆分字段
      // （首尾带 # 一律视为普通标题）
      const commitText = (raw: string) => {
        const text = raw.trim();
        if (flags.isEnableEditField && text.includes('#') && !text.startsWith('#') && !text.endsWith('#')) {
          const [t, f] = text.split('#');
          commit(t ?? '', f);
          return;
        }
        commit(raw);
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); commitText(input.value); }
        if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      });
      // 输入了值再点别处 = 提交保存；未改内容时 commit 内部按无变化还原
      input.addEventListener('blur', () => commitText(input.value));
      this.headerEditFinish = () => commitText(input.value);
      editor = input;
    }

    th.textContent = '';
    th.appendChild(editor);
    editor.focus();
    if (editor instanceof HTMLInputElement) editor.select();
    // 编辑期间吞掉表头上的 mousedown，避免触发拖动 / 再次选列
    editor.addEventListener('mousedown', (e) => e.stopPropagation());
    editor.addEventListener('dblclick', (e) => e.stopPropagation());
  }

  /**
   * 表头列高亮类（is-column-active）与当前列选中对齐。
   * 高亮只画在选中表格元素的叶子表头 th[data-col] 上（多表格不串台），
   * 和 paintSelectionClass 同一时机重绘，保证元素 DOM 重建后不丢。
   */
  /** 表头编辑中点画布别处时收尾（blur 被 mousedown 的 preventDefault 吞掉，不能指望它） */
  private finishHeaderEdit(): void {
    const finish = this.headerEditFinish;
    if (!finish) return;
    // 先清引用再执行：commit 可能触发 render 重绘，避免重入
    this.headerEditFinish = null;
    finish();
  }

  /**
   * 画布按下时释放画布外控件的焦点（工具栏按钮 / checkbox、属性面板输入框等）。
   *
   * 画布的 mousedown 普遍 preventDefault 来接管拖选，浏览器默认的「点别处就失焦」被一并
   * 阻止，焦点会一直滞留在最后点过的 toolbar 控件上。焦点落在 checkbox/输入框时，
   * window 上的方向键微调会被当成「正在输入」而跳过；点画布后也无法恢复。
   * 画布内部的编辑控件（表头原地编辑）不在此列，避免打断编辑。
   */
  private releaseExternalFocus(): void {
    const active = document.activeElement as HTMLElement | null;
    if (!active || active === document.body) return;
    if (this.el.contains(active)) return;
    active.blur();
  }

  /**
   * 视口坐标下最上层的设计元素（多选选框盖住时用）。
   * 选框在 overlay 层且 pointer-events:auto，Ctrl/⌘ 点选被盖住的元素要靠它反查。
   */
  private handleAtClient(clientX: number, clientY: number): ElementHandle | null {
    for (const node of document.elementsFromPoint(clientX, clientY)) {
      const box = node.closest<HTMLElement>('.hp-designer-el[data-key]');
      if (!box || !this.layerEl.contains(box)) continue;
      const handle = this.doc.findByKey(box.dataset.key!);
      if (handle) return handle;
    }
    // elementsFromPoint 未命中时按位置关系补找
    let fallback: ElementHandle | null = null;
    for (const box of Array.from(this.layerEl.querySelectorAll<HTMLElement>('.hp-designer-el[data-key]'))) {
      const r = box.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        fallback = this.doc.findByKey(box.dataset.key!) ?? fallback;
      }
    }
    return fallback;
  }

  private paintColumnSelection(): void {
    this.layerEl.querySelectorAll<HTMLElement>('th.is-column-active')
      .forEach((th) => th.classList.remove('is-column-active'));
    // 高亮的表格必须仍是当前选中元素；换选/取消选中/切页后自动失效。
    // 放在这里（drawOverlay 每次选中变化都会走）比在各 select 分支清理更可靠，
    // 同时 render 重建 DOM 后仍按现有状态重画，不误清有效高亮。
    if (this.cellSel && !this.selection.some((h) => this.doc.keyOf(h.element) === this.cellSel!.key)) {
      this.cellSel = null;
      this.cellDrag = null;
    }
    if (!this.cellSel) return;
    const host = this.layerEl.querySelector<HTMLElement>(`[data-key="${this.cellSel.key}"]`);
    const t = this.tableGridOf(this.cellSel.key);
    if (!host || !t) return;
    // 框选范围要先扩展成完整单元格，否则合并单元格会被“选中一半”
    const area = expandRect(t.grid, this.cellSel.rect);
    for (let r = area.row0; r <= area.row1; r += 1) {
      for (const info of t.grid.origins[r] ?? []) {
        if (info.slot < area.slot0 || info.slot > area.slot1) continue;
        this.thOfCell(host, t.grid, info)?.classList.add('is-column-active');
      }
    }
  }

  /**
   * 选中态类（is-selected）与当前 selection 对齐。
   *
   * 只在 drawOverlay 里统一写：元素 DOM 会因属性变更（如设置边框）整体重建，
   * 若重建时顺手把当时的选中态写进 class，之后取消选中 / 换选只重画 overlay 不重建 DOM，
   * class 就留在旧元素上，表现为蓝色描边不消失（直到再拖动触发重建）。
   */
  private paintSelectionClass(): void {
    // 框选态不套默认选中描边：选中范围由选框整体表达
    const keys = this.marqueeMode
      ? new Set<string>()
      : new Set(this.selection.map((h) => this.doc.keyOf(h.element)));
    this.layerEl.querySelectorAll<HTMLElement>('.hp-designer-el').forEach((node) => {
      node.classList.toggle('is-selected', keys.has(node.dataset.key ?? ''));
    });
  }

  /** 多选时覆盖在选中元素上方的选框：视觉框 + 整组拖动入口（见 overlay mousedown） */
  private selectionBounds(overrides?: Map<ElementHandle, Rect>): Rect | null {
    if (!this.selection.length) return null;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const h of this.selection) {
      const r = overrides?.get(h) ?? rectOf(h.element);
      const rot = elementRotate(h.element);
      if (!rot) {
        left = Math.min(left, r.left);
        top = Math.min(top, r.top);
        right = Math.max(right, r.left + r.width);
        bottom = Math.max(bottom, r.top + r.height);
        continue;
      }
      // 旋转元素的包围盒按实际四角算，保证选框确实盖住它
      const rad = rot * Math.PI / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const hw = r.width / 2;
      const hh = r.height / 2;
      const cx = r.left + hw;
      const cy = r.top + hh;
      for (const [dx, dy] of [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]] as const) {
        const x = cx + dx * cos - dy * sin;
        const y = cy + dx * sin + dy * cos;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }
    return { left, top, width: right - left, height: bottom - top };
  }

  private groupBoxHtml(): string {
    const b = this.selectionBounds();
    if (!b) return '';
    return `<div class="hp-designer-group" style="left:${b.left}pt;top:${b.top}pt;width:${b.width}pt;height:${b.height}pt"></div>`;
  }

  /** overlay：多选选框 + 多选细框 + 主选中 8+1 手柄（放独立层，不进元素 DOM） */
  private drawOverlay(guides: GuideLine[] = []): void {
    this.paintSelectionClass();
    this.paintColumnSelection();
    if (!this.selection.length) {
      this.overlayEl.innerHTML = guides.map((g) => this.guideHtml(g)).join('');
      return;
    }
    // 框选选中：只保留整体选框，不渲染默认选中态的细框与手柄（单元素框选同样按框选算）。
    // 锁定元素另画琥珀色标记：它进了选区但不会随整组移动，颜色要和蓝色选框区分开。
    if (this.marqueeMode) {
      this.overlayEl.innerHTML = this.groupBoxHtml()
        + marqueeLockedMarkup(this.selection.map((h) => h.element))
        + guides.map((g) => this.guideHtml(g)).join('');
      return;
    }
    const primary = this.selection[this.selection.length - 1]!;
    const frames = this.selection.map((h) => {
      const o = h.element.options;
      const left = num(o.left, 0);
      const top = num(o.top, 0);
      const width = num(o.width, 100);
      const height = num(o.height, 20);
      const isPrimary = h.element === primary.element;
      const lineType = h.element.printElementType?.type;
      const isLine = lineType === 'hline' || lineType === 'vline';
      // 线元素本体只有一条细线，画包围盒会把线盖住看不见：line 类去掉框的 border，
      // 只留两端把手 + 中点法线旋转把手让用户看到选中态和拖拽入口。
      const cls = `${isPrimary ? 'hp-designer-sel is-primary' : 'hp-designer-sel is-secondary'}${isLine ? ' hp-designer-sel-line' : ''}`;
      // 按元素类型决定把手（线元素只给必要把手）
      const dirs = handlesForType(lineType);
      // 选中框与手柄必须跟元素一起旋转：元素外壳绕自身中心 transform:rotate，
      // overlay 框用同样的角度与中心，手柄（框的子节点）就落到旋转后的真实边角上。
      // 旋转角为 0 时不写 transform，保持未旋转元素的既有 DOM 与断言不变。
      const rot = elementRotate(h.element);
      const handles = isPrimary
        ? dirs.map((d) => {
            // 旋转后手柄位置/命中区跟着框转，但浏览器不会旋转系统 cursor：
            // 按 世界方向角（局部方向 + 旋转角）就近吸附到原生 resize cursor。
            const cursor = rot && d !== 'r' ? ` style="cursor:${rotatedHandleCursor(d, rot)}"` : '';
            // 线元素的旋转手柄落在段正中、沿法线外移（CSS 的 hp-designer-rot-line-*）：
            // 横线悬在上方、竖线悬在右侧，都带一根连接线，与普通元素 r 一致。
            const cls = d === 'r'
              ? ` hp-designer-rot${isLine ? ` hp-designer-rot-line hp-designer-rot-line-${lineType}` : ''}`
              : '';
            return `<i class="hp-designer-h${cls}" data-h="${d}"${cursor}></i>`;
          }).join('')
        : '';
      const tf = rot ? `;transform:rotate(${rot}deg);transform-origin:center` : '';
      // 左上角宽高 box（showSizeBox）：与主选中手柄同源，纯展示不接管指针，
      // 因此 nw/n/w/r 等手柄与元素拖拽命中完全不受影响。
      const sizeBox = isPrimary && this.opts.showSizeBox !== false
        ? `<div class="hp-designer-size-box" aria-hidden="true">${sizeBoxText(width, height)}</div>`
        : '';
      return `<div class="${cls}" style="left:${left}pt;top:${top}pt;width:${width}pt;height:${height}pt${tf}">${sizeBox}${handles}</div>`;
    });
    // 多选选框放在细框之前：细框继承 overlay 的 pointer-events:none 只是视觉，
    // 手柄（pointer-events:auto）在其后绘制，仍压在选框上方可点。
    const group = this.selection.length > 1 ? this.groupBoxHtml() : '';
    this.overlayEl.innerHTML = group + frames.join('') + guides.map((g) => this.guideHtml(g)).join('');
    this.syncHoverBox();
  }

  /** hover 未选中元素时显示宽高 box（对齐参照 .hiprint-printElement:hover .resize-panel .size-box） */
  private syncHoverBox(): void {
    if (this.opts.showSizeBox === false || !this.hoverKey || this.drag
      || this.marquee || this.lineDrag || this.pageNumDrag || this.colGrip || this.cellDrag) {
      this.hoverBoxEl.innerHTML = '';
      return;
    }
    const handle = this.doc.findByKey(this.hoverKey);
    // 主选中已有自己的宽高 box，避免重复叠画；多选时 hover 非主选元素仍显示
    // 注意 findByKey 返回新建的 handle，必须按 key 比较而非对象引用
    if (!handle || handle.panel !== this.doc.panelAt(this.panelIndex) || this.selected?.key === this.hoverKey) {
      this.hoverBoxEl.innerHTML = '';
      return;
    }
    const o = handle.element.options;
    const left = num(o.left, 0);
    const top = num(o.top, 0);
    const width = num(o.width, 100);
    const height = num(o.height, 20);
    const rot = elementRotate(handle.element);
    const tf = rot ? `;transform:rotate(${rot}deg);transform-origin:center` : '';
    this.hoverBoxEl.innerHTML = `<div class="hp-designer-hover-frame" style="left:${left}pt;top:${top}pt;width:${width}pt;height:${height}pt${tf}">`
      + `<div class="hp-designer-size-box">${sizeBoxText(width, height)}</div></div>`;
  }

  /**
   * 拖动中只显示一种信息，且显示「本次实际发生变化」的那一种：
   * 位置变了 → 隐藏宽高 box，显示 4 条边界定位线 + top/left 坐标标签（对齐参照 createLineOfPosition）；
   * 只改尺寸（left/top 未变）→ 隐藏坐标信息，显示实时更新的宽高 box（对齐参照 refreshSizeBox）。
   */
  private syncDragInfo(rect: Rect, from: Rect): void {
    const posChanged = Math.abs(rect.left - from.left) > 0.001
      || Math.abs(rect.top - from.top) > 0.001;
    const sizeBox = this.overlayEl.querySelector<HTMLElement>('.hp-designer-sel.is-primary .hp-designer-size-box');
    if (sizeBox) {
      sizeBox.textContent = sizeBoxText(rect.width, rect.height);
      sizeBox.classList.toggle('is-hidden', posChanged);
    }
    if (posChanged) this.drawPositionLines(rect);
    else this.clearPositionLines();
  }

  private clearPositionLines(): void {
    this.overlayEl.querySelectorAll('.hp-designer-pos').forEach((n) => n.remove());
  }

  /**
   * 位置变化时的坐标信息（对齐参照 createLineOfPosition）：
   * 4 条贯穿纸张的虚线（上/左/右/下边界）+ 左上角 top/left 坐标标签；
   * 坐标标签受 showPosition / positionUnit / positionLineMode 控制，拖动结束随 overlay 清空。
   */
  private drawPositionLines(rect: Rect): void {
    this.clearPositionLines();
    const f = (n: number) => `${Number(n.toFixed(1))}`;
    const unit = this.opts.positionUnit === false ? '' : 'pt';
    const lineMode = this.opts.positionLineMode === true;
    const l = `${rect.left}pt`;
    const t = `${rect.top}pt`;
    const r = `${rect.left + rect.width}pt`;
    const b = `${rect.top + rect.height}pt`;
    const parts = [
      `<div class="hp-designer-pos hp-designer-pos-line hp-designer-pos-line-h" style="top:${t}"></div>`,
      `<div class="hp-designer-pos hp-designer-pos-line hp-designer-pos-line-v" style="left:${l}"></div>`,
      `<div class="hp-designer-pos hp-designer-pos-line hp-designer-pos-line-v" style="left:${r}"></div>`,
      `<div class="hp-designer-pos hp-designer-pos-line hp-designer-pos-line-h" style="top:${b}"></div>`,
    ];
    if (this.opts.showPosition !== false) {
      const lm = lineMode ? ' is-line-mode' : '';
      parts.push(
        `<div class="hp-designer-pos hp-designer-pos-label hp-designer-pos-top${lm}" style="top:${t};left:${l}">${f(rect.top)}${unit}</div>`,
        `<div class="hp-designer-pos hp-designer-pos-label hp-designer-pos-left${lm}" style="top:${t};left:${l}">${f(rect.left)}${unit}</div>`,
      );
    }
    this.overlayEl.insertAdjacentHTML('beforeend', parts.join(''));
  }

  private guideHtml(g: GuideLine): string {
    return g.axis === 'x'
      ? `<div class="hp-designer-guide hp-designer-guide-x" style="left:${g.pos}pt"></div>`
      : `<div class="hp-designer-guide hp-designer-guide-y" style="top:${g.pos}pt"></div>`;
  }

  private bindEvents(): void {
    // 多页缩略条：点缩略图切页，按钮增/删页
    this.pagesEl.addEventListener('click', (e) => {
      const action = (e.target as HTMLElement).closest<HTMLElement>('[data-page-action]')?.dataset.pageAction;
      if (action === 'toggle-pages') {
        this.pagesCollapsed = !this.pagesCollapsed;
        this.renderPages();
        return;
      }
      if (action === 'add') {
        this.addPanel();
        return;
      }
      // 收起态的翻页按钮：只切页，不改页面结构
      if (action === 'prev' || action === 'next') {
        const next = this.panelIndex + (action === 'next' ? 1 : -1);
        if (next >= 0 && next < this.doc.panels.length) this.setPanel(next);
        return;
      }
      const thumb = (e.target as HTMLElement).closest<HTMLElement>('[data-panel-index]');
      if (!thumb) return;
      const index = Number(thumb.dataset.panelIndex);
      if (!Number.isFinite(index)) return;
      if (action === 'delete') {
        this.removePanel(index);
        return;
      }
      this.setPanel(index);
    });

    // 自动页码：拖动改位置；单击进页面设置，双击切换显示/隐藏。
    // mousedown 必须 stopPropagation，否则会传到 pageEl 触发框选/取消选中；
    // 但也因此不会走空白点击的 select(null)，必须在这里主动取消元素选中：
    // 否则属性面板虽切到页面设置，canvas.selection 仍留着旧元素，拖动页码保存后
    // 重新 syncProps 会把面板顶回旧元素属性，后续 Ctrl/⌘ 框选也会把旧元素带进多选。
    this.pageNumberEl.addEventListener('mousedown', (e) => {
      const panel = this.doc.panelAt(this.panelIndex);
      if (!panel || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      this.finishHeaderEdit();
      this.releaseExternalFocus();
      this.select(null);
      const w = mmToPt(panel.width ?? 210) as number;
      const h = mmToPt(panel.height ?? 297) as number;
      const text = formatPageNumber(panel.paperNumberFormat, 1, 1);
      const box = pageNumberBox(panel, text, w, h);
      const from = { left: box.left, top: box.top };
      this.pageNumDrag = {
        from,
        current: { ...from },
        startPt: this.clientToPt(e.clientX, e.clientY),
        pageRect: this.pageEl.getBoundingClientRect(),
        width: box.width,
        height: box.height,
        pageW: w,
        pageH: h,
        moved: false,
      };
      this.pageNumberEl.classList.add('is-dragging');
      // 每次按下都重置，避免上一次拖动在纸外松开未派发 click 时标记残留
      this.pageNumClickSuppressed = false;
    });
    this.pageNumberEl.addEventListener('click', (e) => {
      e.stopPropagation();
      // 刚拖完会派发 click，忽略它，避免误打开页面设置
      if (this.pageNumClickSuppressed) {
        this.pageNumClickSuppressed = false;
        return;
      }
      this.onPageNumberClick?.();
    });
    this.pageNumberEl.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const panel = this.doc.panelAt(this.panelIndex);
      if (!panel) return;
      this.opts.stack.execute(new SetPanelOptionsCommand(this.doc, panel, {
        paperNumberDisabled: !panel.paperNumberDisabled,
      }));
    });

    // 拖入落点：palette 项 dragstart 写入 type
    this.pageEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    this.pageEl.addEventListener('drop', (e) => {
      e.preventDefault();
      const type = e.dataTransfer?.getData('application/x-hp-type');
      if (!type) return;
      const pt = this.clientToPt(e.clientX, e.clientY);
      this.addElement(type, pt.x, pt.y);
    });

    // 页眉/页脚线：垂直拖动回写 paperHeader / paperFooter（单位 pt）
    const bindLine = (el: HTMLDivElement, which: 'header' | 'footer') => {
      el.addEventListener('mousedown', (e) => {
        const panel = this.doc.panelAt(this.panelIndex);
        if (!panel) return;
        const key = which === 'header' ? 'paperHeader' : 'paperFooter';
        const fallback = which === 'header' ? 0 : mmToPt(panel.height ?? 297);
        const from = typeof (panel as unknown as Record<string, unknown>)[key] === 'number'
          ? (panel as unknown as Record<string, unknown>)[key] as number
          : fallback;
        this.lineDrag = {
          which,
          from,
          current: from,
          startY: this.clientToPt(e.clientX, e.clientY).y,
          pageRect: this.pageEl.getBoundingClientRect(),
        };
        el.classList.add('is-dragging');
        e.stopPropagation();
        e.preventDefault();
      });
    };
    bindLine(this.headerLineEl, 'header');
    bindLine(this.footerLineEl, 'footer');

    // 点击画布空白处取消选中 + 拖拽框选起点。
    // layerEl 是 pointer-events:none（只有 .hp-el 是 auto），空白处的 mousedown 会传到下层
    // layerEl 直接落到 pageEl 上，所以「空白点击 / 框选起点」都要挂在这里；点元素/手柄时跳过。
    this.pageEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return; // 右键留给 contextmenu
      this.releaseExternalFocus();
      const t = e.target as HTMLElement;
      if (t.closest('[data-key]') || t.closest('[data-h]')) return; // 元素/手柄由各自逻辑处理
      this.finishHeaderEdit();
      const additive = e.ctrlKey || e.metaKey;
      if (!additive) this.select(null); // 点空白：无修饰键取消选中
      this.marquee = {
        start: this.clientToPt(e.clientX, e.clientY),
        pageRect: this.pageEl.getBoundingClientRect(),
        additive,
      };
      e.preventDefault();
    });

    // 选中 + 拖动起点；Ctrl/⌘ 点选加入/移出多选。
    // 注意：layerEl 是 pointer-events:none，这里只会因点击 .hp-el（pointer-events:auto）
    // 而触发；空白点击/框选起点已在 pageEl 的 mousedown 里统一处理。
    this.layerEl.addEventListener('mousedown', (e) => {
      // 只有左键参与「选中 / 拖动 / 选单元格」。右键（button 2）也会先发 mousedown，
      // 若照常走一遍会把表头的多选矩形打回单格，右键菜单里的「合并单元格」就永远不可用了
      // 右键菜单只看当前表头选择集，不读按下位置。
      if (e.button !== 0) return;
      // 编辑框自身的 mousedown 已 stopPropagation，不会到这里；其余点击先收尾旧编辑
      this.finishHeaderEdit();
      this.releaseExternalFocus();
      const origin = e.target as HTMLElement;
      const target = origin.closest<HTMLElement>('[data-key]');
      const additive = e.ctrlKey || e.metaKey;
      if (!target) return;
      const handle = this.doc.findByKey(target.dataset.key!);
      if (!handle) return;
      // 列宽手柄：只调列宽，不选中/不拖动元素（右键留给菜单，不启动拖拽）
      const grip = origin.closest<HTMLElement>('[data-col-grip]');
      if (grip) {
        if (e.button === 0) this.beginColumnGrip(handle, Number(grip.dataset.colGrip), e);
        return;
      }
      // 在已多选的元素上按下：保持整组，供整组拖动；被按下的升为主选中。
      // 没拖动就松开时再落回单选（保持「纯点击=单选」的原有做法）。
      const keepMulti = !additive && this.selection.length > 1
        && this.selection.some((h) => h.element === handle.element);
      if (additive) {
        this.select(handle, true);
      } else if (keepMulti) {
        this.selection = [...this.selection.filter((h) => h.element !== handle.element), handle];
        this.drawOverlay();
        this.onSelectionChange?.(this.selected);
      } else {
        this.select(handle);
      }
      // 表格：只有左上角拖动区能移动它，其余位置用于选单元格 / 选元素
      const isTable = handle.element.printElementType?.type === 'table';
      if (isTable) {
        const onHandle = !!origin.closest<HTMLElement>('[data-table-handle]');
        const th = origin.closest<HTMLElement>('th');
        if (!onHandle && th && th.closest('thead') && target.contains(th)) {
          this.beginCellSelect(handle, th);
          e.preventDefault();
          return;
        }
        if (!onHandle) {
          // 点表体 / 表格其它位置：只选中元素，不做单元格选择
          this.cellSel = null;
          this.cellDrag = null;
          this.paintColumnSelection();
          this.onColumnSelect?.(null);
          e.preventDefault();
          return;
        }
      } else {
        // 非表格元素：保持原有的「点哪都能拖」
      }
      const o = handle.element.options;
      // false === options.draggable 时元素禁止移动，但仍可选中/编辑属性
      if (!isDraggable(o)) {
        if (keepMulti) this.select(handle); // 锁定元素不产生拖动，纯点击落回单选
        this.statusHint = '该元素已锁定位置（允许拖动=否）';
        e.preventDefault();
        return;
      }
      const from: Rect = {
        left: num(o.left, 0), top: num(o.top, 0),
        width: num(o.width, 100), height: num(o.height, 20),
      };
      // 多选拖动：把全部选中元素一起移动；锁定元素保持原位
      const movable = this.selection.filter((h) => isDraggable(h.element.options));
      const multiFrom = movable.length > 1
        ? movable.map((h) => ({
            left: num(h.element.options.left, 0), top: num(h.element.options.top, 0),
            width: num(h.element.options.width, 100), height: num(h.element.options.height, 20),
          }))
        : undefined;
      this.drag = {
        handle,
        mode: 'move',
        from,
        current: { ...from },
        startPt: this.clientToPt(e.clientX, e.clientY),
        startClient: { x: e.clientX, y: e.clientY },
        pageRect: this.pageEl.getBoundingClientRect(),
        multiFrom,
        multiCurrent: multiFrom?.map((r) => ({ ...r })),
        collapseOnNoMove: keepMulti,
      };
      this.clearHover();
      e.preventDefault();
    });

    // 双击表头 → 原地编辑列标题（有字段字典时给下拉，选字段同时改标题）。
    // 坐标与「点表头选列」同一套：columns[row][col]，合并表头也能编辑。
    this.layerEl.addEventListener('dblclick', (e) => {
      const th = (e.target as HTMLElement).closest<HTMLElement>('th');
      if (!th || !th.closest('thead')) return;
      const keyEl = th.closest<HTMLElement>('[data-key]');
      const handle = keyEl ? this.doc.findByKey(keyEl.dataset.key!) : null;
      if (!handle || handle.element.printElementType?.type !== 'table') return;
      const cell = this.headerCellOf(th);
      if (!cell) return;
      e.preventDefault();
      e.stopPropagation();
      this.beginHeaderEdit(handle, th, cell.row, cell.col);
    });

    // 表格右键 → 表格菜单（插入/删除行、列、对齐、合并、解开）。
    //
    // **只在表头区域响应**。菜单改的全是表头的东西（插入/删除表头行列、表头对齐、合并表头单元格），
    // 菜单绑在 `thead` 上，表体右键不弹菜单。
    // 判定按**几何**（指针落在 thead 矩形内）而不是看 target 归属：
    //   - 列宽手柄压在同一条列边界上，垂直范围正是 thead，必须算表头；
    //   - 左上角 21pt 拖动区盖住表头第一格的一角，用户看到的仍是表头。
    // 表体、表格边框、页面空白一律 return，交回浏览器原生菜单。
    this.layerEl.addEventListener('contextmenu', (e) => {
      const target = e.target as HTMLElement;
      const keyEl = target.closest<HTMLElement>('[data-key]');
      if (!keyEl) return; // 空白处让浏览器原生菜单
      const handle = this.doc.findByKey(keyEl.dataset.key!);
      if (!handle || handle.element.printElementType?.type !== 'table') return;
      const flags = tableEditFlagsOf(handle.element);
      if (!flags.editable || !flags.isEnableContextMenu) return;
      const headRect = keyEl.querySelector('thead')?.getBoundingClientRect();
      if (!headRect) return;
      const inHead = e.clientX >= headRect.left && e.clientX <= headRect.right
        && e.clientY >= headRect.top && e.clientY <= headRect.bottom;
      if (!inHead) return; // 表体右键：不弹表格菜单

      const key = this.doc.keyOf(handle.element);
      this.finishHeaderEdit();
      this.select(handle);
      const colIndex = this.columnIndexAt(target, e.clientX);
      let cell: TableHeaderCell | null = null;
      // 手柄虽然挂在 [data-table-grips] 里，但它落在某条列边界上：右键它应当
      // 解析成「左边那一列的表头单元格」，而不是像拖动区那样沿用（可能为空的）选择集。
      const gripEl = target.closest<HTMLElement>('[data-col-grip]');
      const onDecor = !gripEl && (!!target.closest('[data-table-handle]') || !!target.closest('[data-table-grips]'));
      if (onDecor) {
        cell = this.cellSel && this.cellSel.key === key ? { ...this.cellSel.anchor } : null;
      } else {
        // 落在单元格边界/表头缝里时 target 可能是 <tr>/<table>，按坐标回查是哪个 th
        const th = target.closest<HTMLElement>('th') ?? this.thAtPoint(keyEl, e.clientX, e.clientY);
        const hit = gripEl
          ? this.cellAtSlot(key, Number(gripEl.dataset.colGrip))
          : th ? this.headerCellOf(th) : null;
        const t = this.tableGridOf(key);
        const info = t && hit ? cellAt(t.grid, hit.row, hit.col) : null;
        if (t && hit && info) {
          const inside = this.cellSel && this.cellSel.key === key
            && info.slot >= this.cellSel.rect.slot0 && info.slot <= this.cellSel.rect.slot1
            && info.row >= this.cellSel.rect.row0 && info.row <= this.cellSel.rect.row1;
          if (!inside) {
            this.cellSel = { key, anchor: { row: info.row, col: info.col }, rect: cellRectOf(t.grid, info) };
            this.cellDrag = null;
            this.onColumnSelect?.({ row: info.row, col: info.col });
          }
          this.paintColumnSelection();
          cell = { row: info.row, col: info.col };
        }
      }
      e.preventDefault();
      e.stopPropagation();
      this.onColumnContextMenu?.(this.tableContextOf(handle, e.clientX, e.clientY, colIndex, cell));
    });

    // 缩放 / 旋转手柄起点（overlay 层）
    this.overlayEl.addEventListener('mousedown', (e) => {
      this.finishHeaderEdit();
      this.releaseExternalFocus();
    const target = e.target as HTMLElement;
    const h = target.closest<HTMLElement>('[data-h]');
    if (!h || !this.selection.length) {
      // 多选选框：整组拖动的唯一入口（盖在元素上方，拖动时不会误点元素打回单选）
      const groupEl = target.closest<HTMLElement>('.hp-designer-group');
      // 宽高 box 兼作左上角拖动区（对齐参照 showSizeBox 所在的拖动区）：
      // box 自身可接收指针，但 z-index 低于手柄（box 1 / 手柄 2），
      // nw/n/w/r 等手柄在重叠处依然优先命中，拖动/缩放/旋转不受任何影响。
      const onSizeBox = !!target.closest('.hp-designer-size-box');
      if ((!groupEl && !onSizeBox) || e.button !== 0) return;
      // 默认选中态只有多选才画选框；框选态单元素也按框选处理；宽高 box 拖动不受此限
      if (!onSizeBox && this.selection.length < 2 && !this.marqueeMode) return;
      if (e.ctrlKey || e.metaKey) {
        // Ctrl/⌘ 点选：选框盖住了元素，按坐标找回下面的元素做切换
        const targetHandle = this.handleAtClient(e.clientX, e.clientY);
        if (targetHandle) this.select(targetHandle, true);
        e.stopPropagation();
        e.preventDefault();
        return;
      }
      const movable = this.selection.filter((mk) => isDraggable(mk.element.options));
      if (!movable.length) {
        this.statusHint = '选中元素均已锁定位置（允许拖动=否）';
        e.stopPropagation();
        e.preventDefault();
        return;
      }
      const anchor = movable.includes(this.selected!) ? this.selected! : movable[movable.length - 1]!;
      const from = rectOf(anchor.element);
      const multiFrom = movable.map((mk) => rectOf(mk.element));
      this.drag = {
        handle: anchor,
        mode: 'move',
        from,
        current: { ...from },
        startPt: this.clientToPt(e.clientX, e.clientY),
        startClient: { x: e.clientX, y: e.clientY },
        pageRect: this.pageEl.getBoundingClientRect(),
        multiFrom,
        multiCurrent: multiFrom.map((r) => ({ ...r })),
        collapseOnNoMove: false,
      };
      this.clearHover();
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    const primary = this.selected!;
      const o = primary.element.options;
      const from: Rect = {
        left: num(o.left, 0), top: num(o.top, 0),
        width: num(o.width, 100), height: num(o.height, 20),
      };
      this.drag = {
        handle: primary,
        mode: h.dataset.h as HandleDir,
        from,
        current: { ...from },
        startPt: this.clientToPt(e.clientX, e.clientY),
        startClient: { x: e.clientX, y: e.clientY },
        pageRect: this.pageEl.getBoundingClientRect(),
        rotateFrom: h.dataset.h === 'r' ? elementRotate(primary.element) : undefined,
      };
      this.clearHover();
      if (h.dataset.h === 'r') {
        this.dragFromRotate = elementRotate(primary.element);
        this.pendingRotateAngle = this.dragFromRotate;
      } else if (primary.element.printElementType?.type === 'table') {
        // 记录起始列宽，拖动缩放时按比例实时预览（见 previewTableCols）
        const node = this.layerEl.querySelector<HTMLElement>(`[data-key="${this.doc.keyOf(primary.element)}"]`);
        const cols = node
          ? Array.from(node.querySelectorAll<HTMLElement>('colgroup col'))
              .map((el) => ({ el, width: parseFloat(el.style.width) }))
              .filter((c) => Number.isFinite(c.width) && c.width > 0)
          : [];
        if (cols.length) this.drag.tableCols = cols;
      }
      e.stopPropagation();
      e.preventDefault();
    });

    // hover 宽高 box：pageEl 上监听冒泡的 mouseover，元素与纸张空白都会触发
    this.pageEl.addEventListener('mouseover', this.onHover);
    this.pageEl.addEventListener('mouseleave', this.clearHover);

    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
  }

  private onHover = (e: MouseEvent): void => {
    if (this.drag || this.marquee || this.lineDrag || this.pageNumDrag || this.colGrip || this.cellDrag) return;
    const node = (e.target as HTMLElement | null)?.closest<HTMLElement>('.hp-designer-el[data-key]');
    const key = node && this.layerEl.contains(node) ? (node.dataset.key ?? null) : null;
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.syncHoverBox();
  };

  private clearHover = (): void => {
    if (!this.hoverKey) return;
    this.hoverKey = null;
    this.hoverBoxEl.innerHTML = '';
  };

  /** 拖动落定后按鼠标落点恢复 hover 宽高 box（参照 removeLineOfPosition 恢复 size-box） */
  private restoreHoverAt(clientX: number, clientY: number): void {
    const hit = typeof document.elementFromPoint === 'function'
      ? document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('.hp-designer-el[data-key]')
      : undefined;
    this.hoverKey = hit && this.layerEl.contains(hit) ? (hit.dataset.key ?? null) : null;
    this.syncHoverBox();
  }

  private onMouseMove = (e: MouseEvent): void => {
    // 列宽拖拽：只改 col 宽度做预览，不写文档
    if (this.colGrip) {
      if (!this.colGrip.started) {
        const dx = e.clientX - this.colGrip.pressX;
        const dy = e.clientY - this.colGrip.pressY;
        // 阈值与「移动元素」一致：小于 3px 视为单击，不进入拖拽
        if (dx * dx + dy * dy < 9) return;
        this.colGrip.started = true;
        this.statusHint = '拖动调整列宽';
        this.cellSel = null;
        this.cellDrag = null;
        this.paintColumnSelection();
      }
      this.previewColumnGrip(e.clientX);
      return;
    }
    // 表头单元格框选：按起止单元格扩展矩形，实时高亮
    if (this.cellDrag && (e.buttons & 1) === 1) {
      this.updateCellDrag(e.clientX, e.clientY);
      return;
    }
    // 框选预览
    if (this.marquee) {
      const cur = this.clientToPt(e.clientX, e.clientY, this.marquee.pageRect);
      this.drawMarquee(this.marquee.start, cur);
      return;
    }
    // 页眉/页脚线：只取垂直位移，限制后更新 DOM 预览（不走元素吸附）
    if (this.lineDrag) {
      const panel = this.doc.panelAt(this.panelIndex);
      if (!panel) return;
      const curY = this.clientToPt(e.clientX, e.clientY, this.lineDrag.pageRect).y;
      const raw = snapHalf(this.lineDrag.from + (curY - this.lineDrag.startY));
      this.lineDrag.current = clampLineTop(this.lineDrag.which, raw, panel);
      const el = this.lineDrag.which === 'header' ? this.headerLineEl : this.footerLineEl;
      el.style.top = `${this.lineDrag.current}pt`;
      return;
    }
    // 自动页码：左上角跟随鼠标，限制在纸内（不走元素吸附）
    if (this.pageNumDrag) {
      const d = this.pageNumDrag;
      const cur = this.clientToPt(e.clientX, e.clientY, d.pageRect);
      const left = snapHalf(d.from.left + (cur.x - d.startPt.x));
      const top = snapHalf(d.from.top + (cur.y - d.startPt.y));
      d.current = {
        left: Math.max(0, Math.min(left, d.pageW - d.width)),
        top: Math.max(0, Math.min(top, d.pageH - d.height)),
      };
      d.moved = d.moved || Math.abs(cur.x - d.startPt.x) > 2 || Math.abs(cur.y - d.startPt.y) > 2;
      this.pageNumberEl.style.left = `${d.current.left}pt`;
      this.pageNumberEl.style.top = `${d.current.top}pt`;
      return;
    }
    if (!this.drag) return;
    // 拖动阈值：按住后鼠标在原位抖动 1~2px（单击、双击时几乎必然发生）不算拖动。
    // 否则 dx/dy 经 snapHalf 取整会把 left=10.25 抬到 10.5/11，
    // 表现成「只是选中元素，它自己就挪了一点」，双击时连点两下更明显。
    // 旋转手柄靠角度判定、对抖动不敏感，不设阈值，避免小角度调不动。
    if (this.drag.mode !== 'r' && !this.drag.moved) {
      const jx = e.clientX - this.drag.startClient.x;
      const jy = e.clientY - this.drag.startClient.y;
      if (jx * jx + jy * jy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) return;
      this.drag.moved = true;
    }
    const panel = this.doc.panelAt(this.panelIndex);
    if (!panel) return;
    const canvasW = mmToPt(panel.width ?? 210);
    const canvasH = mmToPt(panel.height ?? 297);
    const cur = this.clientToPt(e.clientX, e.clientY, this.drag.pageRect);
    const dx = cur.x - this.drag.startPt.x;
    const dy = cur.y - this.drag.startPt.y;
    const f = this.drag.from;

    // 旋转手柄：以元素中心为顶点算角度
    if (this.drag.mode === 'r') {
      const cx = f.left + f.width / 2;
      const cy = f.top + f.height / 2;
      const startAngle = Math.atan2(this.drag.startPt.y - cy, this.drag.startPt.x - cx);
      const nowAngle = Math.atan2(cur.y - cy, cur.x - cx);
      const delta = (nowAngle - startAngle) * 180 / Math.PI;
      this.drag.current = { ...f }; // 几何不变，只转角度
      let angle = snapHalf(this.drag.rotateFrom! + delta);
      if (!this.doc.willOutOfBounds) {
        // 旋转绕中心进行、位置不变：禁止越界时把角度夹在旋转后外接框不越界的最大范围
        const panelForRot = this.doc.panelAt(this.panelIndex);
        if (panelForRot) {
          const r = {
            left: f.left, top: f.top, width: f.width, height: f.height,
          };
          angle = clampRotationToPaper(r, angle, this.pendingRotateAngle ?? this.drag.rotateFrom!, panelForRot);
        }
      }
      this.previewRotate(angle);
      return;
    }

    // 速度门控：按最近 ≥25ms 的位移估算指针速度；快速甩动跳过吸附，慢速收窄吸附窗口，慢下来恢复常规
    const nowT = performance.now();
    const anchor = this.drag.speedAnchor;
    if (!anchor) {
      this.drag.speedAnchor = { x: e.clientX, y: e.clientY, t: nowT };
      this.drag.speed = 0;
    } else if (nowT - anchor.t >= SNAP_SPEED_WINDOW_MS) {
      const dt = nowT - anchor.t;
      this.drag.speed = Math.hypot(e.clientX - anchor.x, e.clientY - anchor.y) / dt;
      this.drag.speedAnchor = { x: e.clientX, y: e.clientY, t: nowT };
    }
    const speed = this.drag.speed ?? 0;
    const fastMove = speed > SNAP_FAST_SPEED_PX_PER_MS;
    const slowMove = speed < SNAP_SLOW_SPEED_PX_PER_MS;

    // willOutOfBounds=false（默认）：落点限制到纸边（停在边界、可沿边滑动）。缩放时只限制被拖的那条边；
    // =true：允许元素越出纸张，不做限制。
    const allowOutOfBounds = this.doc.willOutOfBounds;
    const mode = this.drag.mode;
    // 旋转元素：手柄方向与页面轴不再一致，缩放走局部坐标投影 + 对边锚定 + AABB 越界约束
    const rot = elementRotate(this.drag.handle.element);
    // 拖动方向限制只作用于 move：'h' 抹掉纵向位移、'v' 抹掉横向位移。
    // 面板设了 axis 就按面板；没设时按修饰键临时约束（Shift 横拖、Shift+Alt 竖拖）。
    // resize 不受影响 —— 面板里的意思是「拖动时限制方向」，hidraggable 只管 drag。
    const axis = mode === 'move'
      ? (dragAxisOf(this.drag.handle.element.options)
        ?? (e.shiftKey ? (e.altKey ? 'v' : 'h') : undefined))
      : undefined;
    const d = constrainDelta(axis, dx, dy);
    let rect: Rect;
    if (mode === 'move') {
      // 预览用原始浮点坐标，不逐帧取整：取整会造成高倍缩放下的台阶感，
      // 0.5pt 取整统一放到松手保存时（见 quantizeMoveRect）
      const moved = {
        left: f.left + d.dx,
        top: f.top + d.dy,
        width: f.width,
        height: f.height,
      };
      rect = rot
        ? settleRotatedMove(moved, rot, allowOutOfBounds, panel)
        : settleRect(moved, f, allowOutOfBounds, panel);
    } else if (rot) {
      // 缩放：先把页面位移投影到元素局部轴（单边手柄只改一个局部尺寸），
      // 对边/对角在世界坐标固定；禁止越界时再按旋转后的外接矩形把尺寸缩到纸内
      rect = resizeRotatedRect(f, mode, dx, dy, rot);
      if (!allowOutOfBounds) rect = settleRotatedResize(rect, f, mode, rot, false, panel);
    } else {
      // 缩放传手把方向：只限制被拖动的边，对边保持不动
      rect = settleRect(resizeRect(f, mode, dx, dy), f, allowOutOfBounds, panel, mode);
    }

    // 吸附：与其它元素 + 画布边界对齐（多选时以主选中为吸附对象）。
    // 移动用 snapRect 整体平移；resize 必须用 snapResizeRect 只吸附被拖边、固定对边，
    // 否则拖右下角时 left/top 会被一起挪走 —— 表现为"调尺寸时位置不规律漂移"。
    const others = (panel.printElements ?? [])
      .filter((el) => el !== this.drag!.handle.element)
      .map((el) => ({
        left: num(el.options.left, 0), top: num(el.options.top, 0),
        width: num(el.options.width, 100), height: num(el.options.height, 20),
      }));
    let guides: GuideLine[];
    const snapEnter = pxToPt(slowMove ? SNAP_SLOW_ENTER_PX : SNAP_ENTER_PX, this.opts.zoom);
    const snapRelease = pxToPt(slowMove ? SNAP_SLOW_RELEASE_PX : SNAP_RELEASE_PX, this.opts.zoom);
    if (mode !== 'move' && rot) {
      // 旋转元素的边不平行页面轴，轴对齐吸附会把几何拉回未旋转盒：跳过吸附与固定边
      guides = [];
    } else if (fastMove) {
      // 快速甩动：本帧完全绕过吸附并清掉滞回状态，元素严格跟随指针；慢下来后可重新进入吸附
      this.drag.snapState = undefined;
      guides = [];
      if (mode === 'move') {
        if (axis === 'h') rect = { ...rect, top: f.top };
        else if (axis === 'v') rect = { ...rect, left: f.left };
        if (d.dx === 0) rect = { ...rect, left: f.left };
        if (d.dy === 0) rect = { ...rect, top: f.top };
        if (!allowOutOfBounds) {
          rect = rot ? settleRotatedMove(rect, rot, false, panel) : settleRect(rect, f, false, panel);
        }
      } else {
        rect = pinResizeEdges(rect, f, mode);
      }
    } else if (mode === 'move') {
      const snapState = (this.drag.snapState ??= {});
      const snapped = snapRect(rect, others, { width: canvasW, height: canvasH }, snapEnter, {
        releaseThreshold: snapRelease,
        state: snapState,
      });
      rect = { ...rect, left: snapped.left, top: snapped.top };
      // 吸附是两轴独立的，会把受限轴也拉走；这里用起点精确还原。
      // 用 f 而不是吸附后的值：否则 0.25 会被抬到 0.5，表现为「不动也漂」。
      if (axis === 'h') rect = { ...rect, top: f.top };
      else if (axis === 'v') rect = { ...rect, left: f.left };
      // 该轴根本没有位移时严格保留原值：吸附不该把元素在没被拖的方向上推走
      if (d.dx === 0) rect = { ...rect, left: f.left };
      if (d.dy === 0) rect = { ...rect, top: f.top };
      // 吸附可能把元素拉出纸外（吸附阈值范围内）；越界关闭时再限制一次，
      // 保证「停在纸边」是精确的，而不是差一点点。
      if (!allowOutOfBounds) {
        rect = rot ? settleRotatedMove(rect, rot, false, panel) : settleRect(rect, f, false, panel);
      }
      guides = snapped.guides.filter((g) => {
        if (axis === 'h') return g.axis !== 'y';
        if (axis === 'v') return g.axis !== 'x';
        return true;
      });
    } else {
      // 旋转缩放已在上方跳过；这里只剩未旋转元素的缩放吸附
      const snapState = (this.drag.snapState ??= {});
      const snapped = snapResizeRect(rect, mode, others, { width: canvasW, height: canvasH }, snapEnter, {
        releaseThreshold: snapRelease,
        state: snapState,
      });
      rect = { left: snapped.left, top: snapped.top, width: snapped.width, height: snapped.height };
      if (!allowOutOfBounds) rect = settleRect(rect, f, false, panel, mode);
      rect = pinResizeEdges(rect, f, mode);
      guides = snapped.guides;
    }

    // 拖动中只改 DOM 与 drag.current，不写文档、不 emit ——
    // 命令是唯一的文档写入路径，保证撤销/重做结果一致。
    this.drag.current = rect;
    if (this.drag.multiFrom && this.drag.multiCurrent) {
      // 多选：按主选中的实际位移（含吸附）整体平移其余元素。
      // 禁止越界时按整组包围盒统一限制位移（见 clampGroupDelta），
      // 不能再对单个元素各自 settleRect —— 否则基准格/非基准格谁先碰边结果不同，
      // 会让整组在左/上边界被压扁重叠、右/下边界却正常。
      const movable = this.selection.filter((h) => isDraggable(h.element.options));
      let mdx = rect.left - f.left;
      let mdy = rect.top - f.top;
      if (!allowOutOfBounds) {
        const clamped = clampGroupDelta(
          mdx, mdy, this.drag.multiFrom, panel,
          movable.map((h) => elementRotate(h.element)),
        );
        mdx = clamped.dx;
        mdy = clamped.dy;
      }
      this.drag.multiCurrent = this.drag.multiFrom.map((r) => ({
        left: r.left + mdx,
        top: r.top + mdy,
        width: r.width,
        height: r.height,
      }));
      // 整组被纸边挡住时，基准格的实际落点也要跟着改成整组位移后的位置，
      // 否则 drag.current 仍是基准格单独限制的结果，会触发无位移的假命令/错位预览
      const anchorIdx = movable.findIndex((h) => h.element === this.drag!.handle.element);
      const anchorRect = anchorIdx >= 0 ? this.drag.multiCurrent[anchorIdx] : undefined;
      if (anchorRect) {
        rect = { ...rect, left: anchorRect.left, top: anchorRect.top };
        this.drag.current = rect;
      }
      this.previewMulti(this.drag.multiCurrent, guides);
    } else {
      this.previewRect(rect, guides);
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    // 列宽拖拽落定：有位移才写命令
    if (this.colGrip) {
      // 按下后没移动 = 单击手柄：当成点「左列的表头」，选中这一列（不清空选择）
      if (!this.colGrip.started) {
        const g = this.colGrip;
        const { pressX, pressY } = g;
        this.colGrip = null;
        this.statusHint = '';
        const handle = this.doc.findByKey(g.key);
        const host = this.layerEl.querySelector<HTMLElement>(`[data-key="${g.key}"]`);
        // 按几何位置取该点所在的 th：点「客户信息」（colspan）中间时，命中的应该是它，
        // 而不是下方那一列的子表头（两者的 y 范围本来就不一样）。
        const th = host ? this.thAtPoint(host, pressX, pressY) : null;
        if (handle && th) {
          // 手柄的 mousedown 分支提前 return 了，没走常规的 select(handle)；
          // 这里补上：属性面板没有 current 时，它的 onColumnFocus 会把刚建立的选择清掉。
          this.select(handle);
          this.beginCellSelect(handle, th);
        } else {
          this.paintColumnSelection();
        }
        return;
      }
      this.finishColumnGrip();
      return;
    }
    // 表头框选落定：保留选中范围，退出拖拽态
    if (this.cellDrag) {
      this.cellDrag = null;
      this.paintColumnSelection();
      return;
    }
    // 框选落定：选中与矩形相交的元素，并进入框选态（不渲染默认选中的细框/手柄）
    if (this.marquee) {
      const cur = this.clientToPt(e.clientX, e.clientY, this.marquee.pageRect);
      const a = this.marquee.start;
      const box = {
        left: Math.min(a.x, cur.x), top: Math.min(a.y, cur.y),
        right: Math.max(a.x, cur.x), bottom: Math.max(a.y, cur.y),
      };
      const additive = this.marquee.additive;
      this.overlayEl.querySelectorAll('.hp-designer-marquee').forEach((n) => n.remove());
      const panel = this.doc.panelAt(this.panelIndex);
      if (panel && (box.right - box.left > 2 || box.bottom - box.top > 2)) {
        // 框选只看矩形是否相交；「允许拖动=否」只锁位置，不剥夺选中资格。
        // 整组拖动 / 对齐 / 分布各自按 isDraggable 过滤，锁定元素会保持原位。
        const hits = elementsInMarquee(panel.printElements ?? [], box)
          .map((el) => this.doc.handleOf(el)!).filter(Boolean);
        if (additive) {
          const extra = hits.filter((h) => !this.selection.some((s) => s.element === h.element));
          this.selection = [...this.selection, ...extra];
          if (extra.length) this.marqueeMode = true;
        } else {
          this.selection = hits;
          this.marqueeMode = hits.length > 0;
        }
        this.onSelectionChange?.(this.selected);
      }
      this.marquee = null;
      this.drawOverlay();
      return;
    }
    // 页眉/页脚线落定：一条 SetPanelOptionsCommand，进入 Undo 栈
    if (this.lineDrag) {
      const { which, from, current } = this.lineDrag;
      this.lineDrag = null;
      (which === 'header' ? this.headerLineEl : this.footerLineEl).classList.remove('is-dragging');
      if (current !== from) {
        const panel = this.doc.panelAt(this.panelIndex);
        if (panel) {
          this.opts.stack.execute(new SetPanelOptionsCommand(this.doc, panel, {
            [which === 'header' ? 'paperHeader' : 'paperFooter']: current,
          }));
        }
      }
      return;
    }
    // 自动页码落定：位置变化才写命令（进撤销栈）；拖过则吞掉随后的 click
    if (this.pageNumDrag) {
      const { from, current, moved } = this.pageNumDrag;
      this.pageNumDrag = null;
      this.pageNumberEl.classList.remove('is-dragging');
      if (moved && (current.left !== from.left || current.top !== from.top)) {
        const panel = this.doc.panelAt(this.panelIndex);
        if (panel) {
          this.pageNumClickSuppressed = true;
          this.opts.stack.execute(new SetPanelOptionsCommand(this.doc, panel, {
            paperNumberLeft: current.left,
            paperNumberTop: current.top,
          }));
        }
      }
      return;
    }
    if (!this.drag) return;
    const { handle, from, mode, current, multiFrom, multiCurrent, collapseOnNoMove, snapState } = this.drag;
    this.drag = null;
    this.overlayEl.innerHTML = '';
    this.restoreHoverAt(e.clientX, e.clientY);

    // 旋转手柄：一条 RotateCommand
    if (mode === 'r') {
      const angleEl = this.overlayEl;
      void angleEl;
      const to = this.pendingRotateAngle;
      this.pendingRotateAngle = undefined;
      if (to !== undefined && to !== this.dragFromRotate) {
        this.opts.stack.execute(new RotateCommand(this.doc, handle.element, this.dragFromRotate ?? 0, to));
      }
      this.drawOverlay();
      return;
    }

    // 保存取整：拖动中预览是浮点（跟手），这里统一取整到 0.5pt；
    // 吸附命中的轴保留参考线精确坐标（见 quantizeMoveRect / quantizeResizeRect）
    const snappedX = snapState?.x !== undefined;
    const snappedY = snapState?.y !== undefined;
    let commitRect = current;
    let commitMulti = multiCurrent;
    if (mode === 'move') {
      commitRect = quantizeMoveRect(current, from, snappedX, snappedY);
      if (multiFrom && multiCurrent && multiFrom.length > 1) {
        // 整组按基准格取整后的实际位移平移，保持刚体相对位置不变
        const mdx = commitRect.left - from.left;
        const mdy = commitRect.top - from.top;
        commitMulti = multiFrom.map((r) => ({
          left: trimCoord(r.left + mdx),
          top: trimCoord(r.top + mdy),
          width: r.width,
          height: r.height,
        }));
      }
    } else {
      const rot = elementRotate(handle.element);
      if (rot) {
        commitRect = quantizeRotatedResize(current, from, mode, rot);
        // 取整到 0.5pt 可能把尺寸抬出纸边 0.25pt：保存前再按旋转 AABB 缩一次
        if (!this.doc.willOutOfBounds) {
          commitRect = settleRotatedResize(commitRect, from, mode, rot, false, handle.panel);
        }
      } else {
        commitRect = quantizeResizeRect(current, from, mode, snappedX, snappedY);
      }
    }

    // 真正保存：一条命令，进入 Undo 栈
    const changed = commitRect.left !== from.left || commitRect.top !== from.top
      || commitRect.width !== from.width || commitRect.height !== from.height;
    if (!changed) {
      if (collapseOnNoMove) this.select(handle);
      else this.drawOverlay();
      return;
    }
    if (mode === 'move' && multiFrom && commitMulti && multiFrom.length > 1) {
      // 多选移动：一条 MultiMoveCommand（排除锁定元素，保持 from/to 一一对应）
      const movable = this.selection.filter((h) => isDraggable(h.element.options));
      const elements = movable.map((h) => h.element);
      this.opts.stack.execute(new MultiMoveCommand(this.doc, elements, multiFrom, commitMulti));
    } else if (mode === 'move') {
      this.opts.stack.execute(new MoveCommand(this.doc, handle.element, from, commitRect));
    } else {
      this.opts.stack.execute(new ResizeCommand(this.doc, handle.element, from, commitRect));
    }
  };

  private pendingRotateAngle: number | undefined;
  private dragFromRotate: number | undefined;

  /** 旋转预览：只改主选中元素 DOM 的 transform，不碰文档 */
  private previewRotate(angle: number): void {
    this.pendingRotateAngle = angle;
    const handle = this.selected;
    if (handle) {
      const node = this.layerEl.querySelector<HTMLElement>(`[data-key="${handle.key}"]`);
      if (node) node.style.transform = `rotate(${angle}deg)`;
      this.syncRotatePreview(angle);
    }
    this.onLiveGeometry?.({ rotate: angle });
    this.statusHint = `旋转 ${Math.round(angle)}°`;
  }

  /**
   * 旋转实时同步：主选中框跟着转、手柄 cursor 按当前角度即时切换。
   * 拖旋转手柄（previewRotate）与属性面板输入角度（previewField）共用，保存后由 drawOverlay 重建。
   */
  private syncRotatePreview(angle: number): void {
    const frame = this.overlayEl.querySelector<HTMLElement>('.hp-designer-sel.is-primary');
    if (!frame) return;
    frame.style.transformOrigin = 'center';
    frame.style.transform = angle ? `rotate(${angle}deg)` : '';
    for (const h of frame.querySelectorAll<HTMLElement>('.hp-designer-h[data-h]')) {
      const dir = h.dataset.h as HandleDir;
      if (dir !== 'r') h.style.cursor = rotatedHandleCursor(dir, angle);
    }
    if (this.drag?.mode === 'r') {
      // 旋转不改变 left/top/width/height：保持宽高 box，不显示坐标位置信息
      this.clearPositionLines();
    }
  }

  /** 多选拖动预览 */
  private previewMulti(rects: Rect[], guides: GuideLine[]): void {
    // rects 只含可移动元素（锁定的留在原位），按 handle 映射，不能用 selection 下标直接取
    const byHandle = new Map(this.selection
      .filter((h) => isDraggable(h.element.options))
      .map((h, i) => [h, rects[i]] as const));
    this.selection.forEach((h, i) => {
      const node = this.layerEl.querySelector<HTMLElement>(`[data-key="${h.key}"]`);
      const r = byHandle.get(h);
      if (node && r) {
        node.style.left = `${r.left}pt`;
        node.style.top = `${r.top}pt`;
        node.style.width = `${r.width}pt`;
        node.style.height = `${r.height}pt`;
      }
      const frame = this.overlayEl.querySelectorAll<HTMLElement>('.hp-designer-sel')[i];
      if (frame && r) {
        frame.style.left = `${r.left}pt`;
        frame.style.top = `${r.top}pt`;
        frame.style.width = `${r.width}pt`;
        frame.style.height = `${r.height}pt`;
      }
    });
    // 多选选框跟随整组一起移动
    const group = this.overlayEl.querySelector<HTMLElement>('.hp-designer-group');
    if (group) {
      const overrides = new Map<ElementHandle, Rect>();
      this.selection.forEach((h) => {
        const r = byHandle.get(h);
        if (r) overrides.set(h, r);
      });
      const b = this.selectionBounds(overrides);
      if (b) {
        group.style.left = `${b.left}pt`;
        group.style.top = `${b.top}pt`;
        group.style.width = `${b.width}pt`;
        group.style.height = `${b.height}pt`;
        this.overlayEl.querySelector('.hp-designer-sel.is-primary .hp-designer-size-box')
          ?.classList.add('is-hidden');
        this.drawPositionLines(b);
      }
    }
    this.drawGuides(guides);
    if (rects[0]) {
      const r = rects[0];
      this.onLiveGeometry?.({ left: r.left, top: r.top, width: r.width, height: r.height });
    }
  }

  /** 拖动预览：只改 DOM 呈现，不碰文档 */
  private previewRect(rect: Rect, guides: GuideLine[]): void {
    const sel = this.overlayEl.querySelector<HTMLElement>('.hp-designer-sel');
    if (sel) {
      sel.style.left = `${rect.left}pt`;
      sel.style.top = `${rect.top}pt`;
      sel.style.width = `${rect.width}pt`;
      sel.style.height = `${rect.height}pt`;
      // 拖动中只显示一种信息：位置变了显示坐标，只改尺寸显示实时宽高 box
      this.syncDragInfo(rect, this.drag?.from ?? rect);
    }
    const key = this.selected?.key;
    if (key) {
      const node = this.layerEl.querySelector<HTMLElement>(`[data-key="${key}"]`);
      if (node) {
        node.style.left = `${rect.left}pt`;
        node.style.top = `${rect.top}pt`;
        node.style.width = `${rect.width}pt`;
        node.style.height = `${rect.height}pt`;
        this.previewTableCols(rect);
        this.previewReflow(rect, node);
      }
    }
    this.drawGuides(guides);
    this.onLiveGeometry?.({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
  }

  /**
   * 表格缩放中的列宽实时预览。
   *
   * 设计态表格是 table-layout:fixed + colgroup 写死列宽（pt），<table width:100%>
   * 不会窄于列宽之和：拖手柄缩小宽度时，外层盒子和选中框已变窄，内部表格却被
   * 旧列宽撑住不跟手，直到松手重渲染才按新宽度重算列比例。
   * 这里按「目标宽度 / 按下宽度」等比缩放各列宽，让整张表在拖动过程中实时跟随。
   * 只改 DOM，保存仍由 mouseup 的 ResizeCommand 触发重渲染。
   */
  private previewTableCols(rect: Rect): void {
    const drag = this.drag;
    if (!drag || drag.mode === 'move' || drag.mode === 'r') return;
    if (!drag.tableCols?.length || !(drag.from.width > 0)) return;
    const ratio = rect.width / drag.from.width;
    if (!Number.isFinite(ratio) || ratio <= 0) return;
    for (const c of drag.tableCols) c.el.style.width = `${c.width * ratio}pt`;
  }

  /**
   * 长文本缩放中的实时重排。
   *
   * 长文本内部是「一行一个固定高度 div」：折行结果与可见行数在渲染时就按宽/高算好了。
   * 缩放时如果只改外层盒子的 width/height，旧的行内容会在更窄的盒子里被浏览器二次折行，
   * 而每行高度仍写死为 lineHeight，于是文字上下重叠；拉高也不会多出新的行。
   * 这里按新的 width/height 重新走一遍元素的 render（只改 DOM，不写文档），
   * 折行与可见行数都和松手后的正式渲染一致。
   */
  private previewReflow(rect: Rect, node: HTMLElement): void {
    const drag = this.drag;
    if (!drag || drag.mode === 'move' || drag.mode === 'r') return;
    const el = drag.handle.element;
    if (el.printElementType?.type !== 'longText') return;
    const key = `${rect.width.toFixed(2)}x${rect.height.toFixed(2)}`;
    if (drag.reflowKey === key) return;
    drag.reflowKey = key;
    const patched = {
      ...el,
      options: { ...el.options, width: rect.width, height: rect.height },
    } as PrintElement;
    const r = renderDesignElement(patched, {
      registry: this.opts.registry,
      data: this.doc.data,
      measurer: this.opts.measurer,
      panelFontFamily: this.activeFontFamily ?? this.opts.fontFamily,
      measureHtml: this.opts.measureHtml,
    });
    node.innerHTML = r.html;
  }

  private drawGuides(guides: GuideLine[]): void {
    this.overlayEl.querySelectorAll('.hp-designer-guide').forEach((n) => n.remove());
    this.overlayEl.insertAdjacentHTML('beforeend', guides.map((g) => this.guideHtml(g)).join(''));
  }

  /** 框选矩形预览 */
  private drawMarquee(a: { x: number; y: number }, b: { x: number; y: number }): void {
    this.overlayEl.querySelectorAll('.hp-designer-marquee').forEach((n) => n.remove());
    const left = Math.min(a.x, b.x), top = Math.min(a.y, b.y);
    const width = Math.abs(b.x - a.x), height = Math.abs(b.y - a.y);
    this.overlayEl.insertAdjacentHTML('beforeend',
      `<div class="hp-designer-marquee" style="left:${left}pt;top:${top}pt;width:${width}pt;height:${height}pt"></div>`);
  }

  /** 供外层读取的即时状态提示（旋转角度等） */
  statusHint = '';

  /** client 坐标 -> 画布 pt；可传入缓存的 rect 避免每次读布局 */
  private clientToPt(clientX: number, clientY: number, rect?: DOMRect): { x: number; y: number } {
    const r = rect ?? this.pageEl.getBoundingClientRect();
    return {
      x: pxToPt(clientX - r.left, this.opts.zoom),
      y: pxToPt(clientY - r.top, this.opts.zoom),
    };
  }

  /** 删除全部选中元素（Delete/Backspace 触发） */
  deleteSelected(): void {
    if (!this.selection.length) return;
    const handles = this.selection.slice();
    this.selection = [];
    this.marqueeMode = false;
    this.onSelectionChange?.(null);
    // 单个元素沿用单条命令；多选合并成一条批量命令，一次撤销恢复全部选中元素
    if (handles.length === 1) {
      this.opts.stack.execute(new DeleteElementCommand(this.doc, handles[0]!.panel, handles[0]!.element));
    } else {
      this.opts.stack.execute(new DeleteElementsCommand(
        this.doc,
        handles.map((h) => ({ panel: h.panel, element: h.element })),
      ));
    }
  }

  /**
   * 算法结果落位：willOutOfBounds=true 时允许越界；=false 时限制到纸内。
   * 旋转元素按旋转后外接矩形约束（与拖动/微调同一规则），否则对齐/分散/等距后
   * 旋转角会让四角伸出纸外。同时排除 options.draggable===false 的锁定元素（保持 from，不参与位移）。
   */
  private settlePoints(
    points: Array<{ left: number; top: number }>,
    rects: Rect[],
    handles: ElementHandle[],
  ): Rect[] {
    const panel = this.doc.panelAt(this.panelIndex);
    if (!panel) return rects;
    const allowOutOfBounds = this.doc.willOutOfBounds;
    return points.map((p, i) => {
      const from = rects[i]!;
      const handle = handles[i]!;
      if (!isDraggable(handle.element.options)) return from;
      return settleRotatedMove({
        left: snapHalf(p.left), top: snapHalf(p.top),
        width: from.width, height: from.height,
      }, elementRotate(handle.element), allowOutOfBounds, panel);
    });
  }

  /** 对齐选中元素（至少 2 个可移动元素） */
  align(mode: AlignMode): void {
    const movable = this.selection.filter((h) => isDraggable(h.element.options));
    if (movable.length < 2) return;
    const elements = movable.map((h) => h.element);
    const from = elements.map(rectOf);
    const to = this.settlePoints(alignRects(from, mode), from, movable);
    this.opts.stack.execute(new MultiMoveCommand(this.doc, elements, from, to));
  }

  /** 分散对齐（至少 3 个可移动元素） */
  distribute(axis: Axis): void {
    const movable = this.selection.filter((h) => isDraggable(h.element.options));
    if (movable.length < 3) return;
    const elements = movable.map((h) => h.element);
    const from = elements.map(rectOf);
    const to = this.settlePoints(distributeRects(from, axis), from, movable);
    this.opts.stack.execute(new MultiMoveCommand(this.doc, elements, from, to));
  }

  /** 等间距（至少 2 个可移动元素） */
  space(axis: Axis, gap = 10): void {
    const movable = this.selection.filter((h) => isDraggable(h.element.options));
    if (movable.length < 2) return;
    const elements = movable.map((h) => h.element);
    const from = elements.map(rectOf);
    const to = this.settlePoints(spaceRects(from, axis, gap), from, movable);
    this.opts.stack.execute(new MultiMoveCommand(this.doc, elements, from, to));
  }

  /** 键盘方向键微调：dx/dy 为 pt，连续按键由命令栈 merge 合成一条 */
  nudge(dx: number, dy: number): void {
    const movable = this.selection.filter((h) => isDraggable(h.element.options));
    if (!movable.length) return;
    const panel = this.doc.panelAt(this.panelIndex);
    const elements = movable.map((h) => h.element);
    const from = elements.map(rectOf);
    const to = this.settlePoints(from.map((r) => ({
      left: r.left + dx, top: r.top + dy,
    })), from, movable);
    if (!panel) return;
    this.opts.stack.execute(new MultiMoveCommand(this.doc, elements, from, to));
  }

  /** 复制选中元素（Ctrl+C）：存入内部剪贴板 */
  copy(): void {
    if (!this.selection.length) return;
    this.clipboard = this.selection.map((h) => JSON.parse(JSON.stringify(h.element)) as PrintElement);
  }

  /** 粘贴（Ctrl+V）：+10pt 偏移，撤销干净 */
  paste(): void {
    const panel = this.doc.panelAt(this.panelIndex);
    if (!panel || !this.clipboard?.length) return;
    const before = (panel.printElements ?? []).length;
    this.opts.stack.execute(new CopyElementsCommand(this.doc, panel, this.clipboard));
    const added = (panel.printElements ?? []).slice(before);
    this.marqueeMode = false;
    this.selection = added.map((el) => this.doc.handleOf(el)!).filter(Boolean);
    this.onSelectionChange?.(this.selected);
  }

  private clipboard: PrintElement[] = [];
}

/** 从元素取几何盒 */
function rectOf(el: PrintElement): Rect {
  return {
    left: num(el.options.left, 0), top: num(el.options.top, 0),
    width: num(el.options.width, 100), height: num(el.options.height, 20),
  };
}

/**
 * 框选态里给锁定元素画的专属标记（纯视觉、不参与命中）。
 * 琥珀色虚线框区别于蓝色整组选框，提示「选中了，但整组拖动时它留在原位」。
 */
export function marqueeLockedMarkup(elements: PrintElement[]): string {
  return elements.filter((el) => !isDraggable(el.options)).map((el) => {
    const r = rectOf(el);
    const rot = elementRotate(el);
    const tf = rot ? `;transform:rotate(${rot}deg);transform-origin:center` : '';
    return `<div class="hp-designer-marquee-locked" style="left:${r.left}pt;top:${r.top}pt;width:${r.width}pt;height:${r.height}pt${tf}"></div>`;
  }).join('');
}

/**
 * 缩放后把「没被拖的边」钉回起始值。
 * 取整/吸附只作用于被拖的那条边，对边必须一动不动；
 * 否则 left=10.25 的元素拖右下角时，左上角会被抬成 10.5，看起来像整体挪了一下。
 */
function pinResizeEdges(rect: Rect, f: Rect, dir: HandleDir): Rect {
  const right = f.left + f.width;
  const bottom = f.top + f.height;
  const left = dir.includes('w') ? rect.left : f.left;
  const top = dir.includes('n') ? rect.top : f.top;
  const width = dir.includes('w') ? right - left : dir.includes('e') ? rect.width : f.width;
  const height = dir.includes('n') ? bottom - top : dir.includes('s') ? rect.height : f.height;
  return { left, top, width, height };
}

/** 8 向缩放几何：按手柄方向改边，最小 8pt */
/** 缩放几何：预览用原始浮点，0.5pt 取整在松手保存时做（见 quantizeResizeRect） */
function resizeRect(f: Rect, dir: HandleDir, dx: number, dy: number): Rect {
  const MIN = 8;
  let { left, top, width, height } = f;
  if (dir.includes('w')) {
    const nl = f.left + dx;
    width = Math.max(MIN, f.width + (f.left - nl));
    left = f.left + f.width - width;
  }
  if (dir.includes('e')) {
    width = Math.max(MIN, f.width + dx);
  }
  if (dir.includes('n')) {
    const nt = f.top + dy;
    height = Math.max(MIN, f.height + (f.top - nt));
    top = f.top + f.height - height;
  }
  if (dir.includes('s')) {
    height = Math.max(MIN, f.height + dy);
  }
  return { left, top, width, height };
}

/** 保存数值去浮点尾巴（保留 0.001pt，远小于打印精度） */
function trimCoord(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * 移动保存取整：未吸附轴四舍五入到 0.5pt；吸附命中的轴直接采用参考线精确坐标，
 * 不再取整（否则 mm 换算来的参考线会被抬偏，下一次拖动又要重新去吸）。
 * 没被拖动的轴（坐标与起始值相同）保持原值，避免单击/双击时元素自己漂移。
 */
function quantizeMoveRect(rect: Rect, from: Rect, snappedX: boolean, snappedY: boolean): Rect {
  const left = rect.left === from.left ? from.left : (snappedX ? trimCoord(rect.left) : snapHalf(rect.left));
  const top = rect.top === from.top ? from.top : (snappedY ? trimCoord(rect.top) : snapHalf(rect.top));
  return { left, top, width: rect.width, height: rect.height };
}

/**
 * 缩放保存取整：只取整被拖动的边（未吸附时取 0.5pt），锚定对边保持原值；
 * 吸附命中的轴保留精确坐标，使被拖边精确落在参考线上。
 */
function quantizeResizeRect(
  rect: Rect,
  from: Rect,
  dir: HandleDir,
  snappedX: boolean,
  snappedY: boolean,
): Rect {
  const right = from.left + from.width;
  const bottom = from.top + from.height;
  let left = from.left;
  let top = from.top;
  let width = from.width;
  let height = from.height;
  if (dir.includes('w')) {
    left = snappedX ? trimCoord(rect.left) : snapHalf(rect.left);
    width = trimCoord(right - left);
  } else if (dir.includes('e')) {
    width = snappedX ? trimCoord(rect.width) : snapHalf(rect.width);
  }
  if (dir.includes('n')) {
    top = snappedY ? trimCoord(rect.top) : snapHalf(rect.top);
    height = trimCoord(bottom - top);
  } else if (dir.includes('s')) {
    height = snappedY ? trimCoord(rect.height) : snapHalf(rect.height);
  }
  return pinResizeEdges({ left, top, width, height }, from, dir);
}

function num(v: unknown, fallback: number): number {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : fallback;
}

/** 设计器专用样式（与打印 BASE_CSS 叠加注入） */
export const DESIGNER_CSS = `
.hp-designer-canvas-scroll { position: relative; overflow: auto; flex: 1; background: #eceff3; padding: 0 0 16px; }
.hp-designer-pages { position: sticky; top: 0; z-index: 20; display: flex; align-items: flex-end; gap: 10px;
  overflow-x: auto; padding: 8px 0 12px; margin-bottom: 16px; background: #eceff3; border-bottom: 1px solid #d7dce3; }
.hp-designer-pages.is-collapsed { align-items: center; padding: 5px; margin-bottom: 6px; gap: 8px; }
.hp-designer-pages-toggle { flex: 0 0 auto; font: inherit; font-size: 12px; padding: 3px 8px; border: 1px solid #d7dce3;
  border-radius: 4px; background: #fff; color: #4b5563; cursor: pointer; white-space: nowrap; }
.hp-designer-pages-toggle:hover { border-color: #1f6feb; color: #1f6feb; }
.hp-designer-pages-summary { color: #4b5563; font-size: 12px; white-space: nowrap; }
.hp-designer-page-nav { flex: 0 0 auto; font: inherit; font-size: 13px; line-height: 1; padding: 3px 7px; border: 1px solid #d7dce3;
  border-radius: 4px; background: #fff; color: #4b5563; cursor: pointer; }
.hp-designer-page-nav:hover:not(:disabled) { border-color: #1f6feb; color: #1f6feb; }
.hp-designer-page-nav:disabled { opacity: .45; cursor: default; }
.hp-designer-pages.is-collapsed .hp-designer-page-add { margin-bottom: 0; }
.hp-designer-pages-empty { color: #9aa4b2; font-size: 12px; padding: 12px 0; }
.hp-designer-page-thumb { position: relative; flex: 0 0 auto; width: 108px; padding: 6px; border: 1px solid #d7dce3;
  border-radius: 6px; background: #fff; cursor: pointer; text-align: center; }
.hp-designer-page-thumb.is-active { border-color: #1f6feb; box-shadow: 0 0 0 2px rgba(31,111,235,.18); }
.hp-designer-page-thumb-label { display: block; margin-bottom: 4px; color: #4b5563; font-size: 11px; }
.hp-designer-page-thumb-paper { position: relative; margin: 0 auto; overflow: hidden; background: #fff;
  border: 1px solid #cbd2da; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
.hp-designer-page-thumb-el { position: absolute; display: block; background: rgba(31,111,235,.28); border: 1px solid rgba(31,111,235,.65); box-sizing: border-box; }
.hp-designer-page-del, .hp-designer-page-add { font: inherit; font-size: 11px; padding: 3px 8px; border: 1px solid #d7dce3;
  border-radius: 4px; background: #fff; cursor: pointer; }
.hp-designer-page-del { position: absolute; right: 2px; top: 2px; padding: 0 4px; line-height: 14px; color: #9aa4b2; }
.hp-designer-page-del:hover { color: #d04b4b; border-color: #d04b4b; }
.hp-designer-page-add { flex: 0 0 auto; margin-bottom: 18px; }
.hp-designer-canvas-scale { width: max-content; }
/* 标尺 + 页面 grid：第 1 行=横标尺、第 2 行=页面；第 1 列=竖标尺、第 2 列=页面。
   竖标尺留 20pt：左列放三位数字，右侧三档刻度线最长 7pt，两者不重叠。 */
.hp-designer-ruler-box { display: grid; grid-template-columns: 20pt auto; grid-template-rows: 16pt auto; }
/* 标尺角落不拦截指针：越界元素拖到左上角时，这一格不应盖住它 */
.hp-designer-corner { grid-column: 1; grid-row: 1; background: #fafbfc; border-right: 1px solid #e3e6ea; border-bottom: 1px solid #e3e6ea; pointer-events: none; }
/* 设计态纸张不裁切越界元素（overflow:visible）：
   允许越界时拖到纸外的元素仍可见可编辑，不会被纸张边界或标尺“吃掉”。打印态仍由 BASE_CSS 的 overflow:hidden 裁切。 */
.hp-designer-page.hp-page { grid-column: 2; grid-row: 2; margin: 0; overflow: visible; box-shadow: 0 2px 12px rgba(0,0,0,.18); }
.hp-designer-printline { position: absolute; left: 0; right: 0; height: 7pt; box-sizing: border-box; z-index: 1;
  border-top: 1px dashed rgba(180,120,120,.7); pointer-events: auto; cursor: ns-resize; }
.hp-designer-printline:hover, .hp-designer-printline.is-dragging { border-top: 1.5pt solid #d04b4b;
  background: rgba(208,75,75,.05); }
.hp-designer-printline.is-dragging { z-index: 5; }
.hp-designer-watermark { position: absolute; inset: 0; z-index: 1; pointer-events: none; }
.hp-designer-pagenum { position: absolute; z-index: 4; font-size: 9pt; color: #4b5563;
  white-space: nowrap; line-height: 14pt; cursor: move; user-select: none; pointer-events: auto; }
.hp-designer-pagenum.is-disabled { opacity: .35; text-decoration: line-through; }
.hp-designer-pagenum:hover, .hp-designer-pagenum.is-dragging { outline: 1px dotted #1f6feb; }
.hp-designer-layer { position: absolute; inset: 0; z-index: 2; pointer-events: none; }
.hp-designer-layer .hp-el { pointer-events: auto; }
/* 设计态元素虚线轮廓：仅文本 / 长文本内容有 1px dashed #cebcbc 轮廓（其它元素不加）。
   用 outline 画、负 offset 贴在内缘：不占盒模型、不影响打印输出，旋转时随元素一起转。
   选中态（is-selected）的蓝色实线 outline 特异性更高，会自然覆盖它。 */
.hp-designer-el.hp-el-text, .hp-designer-el.hp-el-longText { outline: 1px dashed #cebcbc; outline-offset: -1px; }
.hp-designer-el.is-selected { outline: 1pt solid #1f6feb; outline-offset: 0; }
/* 线元素本体只有一条 0.75pt 细线：选中时的蓝色 outline 会把线盖住看不见，
   去掉本体 outline，选中态改由两端把手 + 中点旋转把手表达。 */
.hp-designer-el.hp-el-hline.is-selected, .hp-designer-el.hp-el-vline.is-selected { outline: none; }
/* 列属性编辑中的表头单元格：高亮描边 + 顶部指示条，与元素选中蓝色框区分（用琥珀色） */
/* 选中的表头单元格：深蓝底反白 */
.hp-designer-layer th.is-column-active {
  background: #3e66ad !important;
  color: #fff !important;
  cursor: pointer;
}
/* 表格拖动区：表格左上角放一个 21pt 红块，只有它能拖动整张表格 */
.hp-designer-table-handle {
  position: absolute; left: 0; top: 0; width: 21pt; height: 21pt;
  background: #e11d48; z-index: 6; cursor: move; border-radius: 1px;
}
.hp-designer-table-handle:hover { background: #be123c; }
/* 列宽手柄层：透明命中区压在表头分隔线上，视觉上不新增装饰 */
.hp-designer-table-grips { position: absolute; left: 0; top: 0; right: 0; bottom: 0; pointer-events: none; z-index: 5; }
.hp-designer-col-grip { position: absolute; width: 10px; cursor: col-resize; pointer-events: auto; }
.hp-designer-col-grip:hover { background: rgba(62, 102, 173, 0.2); }
/* 双击表头原地编辑：编辑框继承单元格字体宽度，铺满单元格 */
.hp-designer-layer th.is-header-editing { outline: 1.5pt solid #1f6feb; outline-offset: -1.5pt; }
.hp-designer-header-editor {
  display: block; width: 100%; box-sizing: border-box;
  font: inherit; color: #111; text-align: inherit;
  border: 0; outline: 0; padding: 0; margin: 0; background: #fffbeb;
  pointer-events: auto;
}
/* 表头单元格可能处于蓝底白字状态，编辑器固定用深色字，避免下拉选项白字配浅底看不清 */
.hp-designer-header-editor option { color: #111; background: #fff; }
.hp-designer-overlay { position: absolute; inset: 0; z-index: 3; pointer-events: none; }
.hp-designer-sel { position: absolute; border: 1pt solid #1f6feb; box-sizing: border-box; }
/* 左上角宽高 box（参照 showSizeBox）：兼作拖动区（cursor:move），但 z-index 低于手柄，
   与 nw/n/w/r 手柄重叠时手柄优先命中，不影响任何缩放、旋转与元素拖动操作 */
.hp-designer-size-box { position: absolute; left: 0; top: -20px; box-sizing: border-box;
  min-height: 19px; padding: 0 4px; border: 1px solid #d92d20; border-radius: 6px 6px 0 0;
  background: #e5484d; color: #fff; font: 11px/17px ui-monospace,Menlo,Consolas,monospace;
  white-space: nowrap; pointer-events: auto; cursor: move; user-select: none; z-index: 1; }
.hp-designer-size-box.is-hidden { display: none; }
/* hover 宽高 box（参照 .hiprint-printElement:hover .resize-panel .size-box）：
   独立浮层、pointer-events:none，只显示宽高不显示手柄，不影响命中与拖动 */
.hp-designer-hover-box { position: absolute; inset: 0; z-index: 4; pointer-events: none; }
.hp-designer-hover-frame { position: absolute; box-sizing: border-box; }
.hp-designer-hover-frame .hp-designer-size-box { pointer-events: none; }
/* 拖动/缩放时的位置信息（参照 createLineOfPosition / topPosition / leftPosition） */
.hp-designer-pos { position: absolute; pointer-events: none; }
.hp-designer-pos-line-h { left: 0; right: 0; border-top: 1px dashed #a9a9a9; }
.hp-designer-pos-line-v { top: 0; bottom: 0; border-left: 1px dashed #a9a9a9; }
.hp-designer-pos-label { white-space: nowrap; background: #e5484d; color: #fff;
  border-radius: 20rem; padding: 0 3pt; font: 12px/1.4 ui-monospace,Menlo,Consolas,monospace; z-index: 3; }
.hp-designer-pos-top { transform: translate(2pt, -100%); }
.hp-designer-pos-left { transform: translate(calc(-100% - 2pt), 2pt); }
.hp-designer-pos-label.is-line-mode { background: transparent; color: #e5484d; }
.hp-designer-pos-top.is-line-mode { transform: translate(-50%, -100%); }
.hp-designer-pos-left.is-line-mode { transform: translate(-100%, -33%); }
.hp-designer-h { position: absolute; width: 8px; height: 8px; background: #fff; border: 1px solid #1f6feb; border-radius: 2px; pointer-events: auto; z-index: 2; }
.hp-designer-h[data-h="nw"] { left: -4px; top: -4px; cursor: nwse-resize; }
.hp-designer-h[data-h="n"] { left: calc(50% - 4px); top: -4px; cursor: ns-resize; }
.hp-designer-h[data-h="ne"] { right: -4px; top: -4px; cursor: nesw-resize; }
.hp-designer-h[data-h="e"] { right: -4px; top: calc(50% - 4px); cursor: ew-resize; }
.hp-designer-h[data-h="se"] { right: -4px; bottom: -4px; cursor: nwse-resize; }
.hp-designer-h[data-h="s"] { left: calc(50% - 4px); bottom: -4px; cursor: ns-resize; }
.hp-designer-h[data-h="sw"] { left: -4px; bottom: -4px; cursor: nesw-resize; }
.hp-designer-h[data-h="w"] { left: -4px; top: calc(50% - 4px); cursor: ew-resize; }
.hp-designer-h[data-h="r"] { left: calc(50% - 5px); top: -22px; width: 10px; height: 10px; border-radius: 50%; cursor: grab; }
/* 连接线严格居中且两端相切：手柄是 border-box 10px + 1px border，圆心在 content 左起 4px；
   1px 线的 left 取 3.5px 才让线中心(=left+0.5)对齐圆心。线顶=圆底(content 顶起 9px)、
   线底=n 把手顶(height 8px)，不伸进圆/把手，也不留缝。 */
.hp-designer-h[data-h="r"]::after { content: ''; position: absolute; left: 3.5px; top: 9px; width: 1px; height: 8px; background: #1f6feb; }
/* 线元素的旋转手柄落在段正中、沿法线外移 22px（同普通 r 的悬空距离）：
   横线水平、法线竖直 → 悬在段中点上方；竖线竖直、法线水平 → 悬在段中点右侧。
   连接线相应改为竖直/水平，且都随 overlay 框一起旋转。 */
.hp-designer-h[data-h="r"].hp-designer-rot-line { cursor: grab; }
/* 线本体画在元素框上边缘（横线 border-top）/ 左边缘（竖线 border-left），
   不做中点 translate。连接线从手柄边缘画到线本体，不穿过去也不留缝隙。 */
.hp-designer-h[data-h="r"].hp-designer-rot-line-hline { left: calc(50% - 5px); top: -22px; }
.hp-designer-h[data-h="r"].hp-designer-rot-line-hline::after { left: 3.5px; top: 9px; width: 1px; height: 13px; }
/* 竖线黑线固定在框左（与 options.width 无关），手柄中心落在黑线右侧 24px，
   连接线从线画到手柄左缘；不可相对框右（框越宽手柄越远离黑线）。 */
.hp-designer-h[data-h="r"].hp-designer-rot-line-vline { left: 24px; right: auto; top: calc(50% - 5px); }
.hp-designer-h[data-h="r"].hp-designer-rot-line-vline::after { left: -24px; right: auto; top: 3.5px; width: 24px; height: 1px; }
.hp-designer-sel.is-secondary { border: 1pt dashed #1f6feb; opacity: .7; }
/* 线元素选中不画包围盒：细线会被边框盖住。只保留手柄，框本身透明。 */
.hp-designer-sel.hp-designer-sel-line { border: 0; opacity: 1; }
.hp-designer-guide { position: absolute; background: #e5484d; opacity: .7; }
.hp-designer-guide-x { top: 0; bottom: 0; width: 1px; }
.hp-designer-guide-y { left: 0; right: 0; height: 1px; }
.hp-designer-marquee { position: absolute; border: 1px dashed #1f6feb; background: rgba(31,111,235,.08); pointer-events: none; }
/* 多选选框：框选后保留、盖在选中元素上方，拖动它整组移动（不会误点元素打回单选） */
.hp-designer-group { position: absolute; box-sizing: border-box; border: 1px dashed #1f6feb;
  background: rgba(31,111,235,.08); pointer-events: auto; cursor: move; }
/* 框选里的锁定元素：琥珀色虚线，和蓝色整组选框区分；不接管指针事件，整组拖动仍由选框处理 */
.hp-designer-marquee-locked { position: absolute; box-sizing: border-box; border: 2px dashed #d97706;
  background: rgba(217,119,6,.10); pointer-events: none; }
.hp-designer-page.hp-designer-grid { background-image: linear-gradient(rgba(31,111,235,.12) 1px, transparent 1px),
  linear-gradient(90deg, rgba(31,111,235,.12) 1px, transparent 1px); background-size: 10pt 10pt; }
/* 标尺：独立的 grid 单元格，位于页面外部，不遮挡画布内容 */
.hp-designer-ruler-x, .hp-designer-ruler-y { position: relative; background: #fafbfc; overflow: hidden; pointer-events: none; }
.hp-designer-ruler-x { grid-column: 2; grid-row: 1; border-bottom: 1px solid #e3e6ea; }
.hp-designer-ruler-y { grid-column: 1; grid-row: 2; border-right: 1px solid #e3e6ea; }
/* 刻度线：贴页面一侧画（横尺靠底、竖尺靠右），三档长度与颜色逐级递减 */
.hp-designer-ruler-x i, .hp-designer-ruler-y i { position: absolute; display: block; }
.hp-designer-ruler-x i { bottom: 0; height: 3pt; border-left: 1px solid #d9e0e8; }
.hp-designer-ruler-x i.mm5 { height: 4.5pt; border-left-color: #bcc6d2; }
.hp-designer-ruler-x i.mm10 { height: 7pt; border-left-color: #9fabb9; }
.hp-designer-ruler-y i { right: 0; width: 3pt; border-top: 1px solid #d9e0e8; }
.hp-designer-ruler-y i.mm5 { width: 4.5pt; border-top-color: #bcc6d2; }
.hp-designer-ruler-y i.mm10 { width: 7pt; border-top-color: #9fabb9; }
/* 数字：与刻度线同级，位置只由 left/top 决定，不受线长影响 */
.hp-designer-ruler-x span, .hp-designer-ruler-y span { position: absolute; font-size: 6.5pt; line-height: 1;
  color: #8a95a3; white-space: nowrap; }
.hp-designer-ruler-x span { bottom: 8pt; }
.hp-designer-ruler-y span { transform: translateY(-50%); }
`;
