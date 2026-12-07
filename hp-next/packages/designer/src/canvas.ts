/**
 * 设计器画布：页面 + 元素渲染、overlay、拖入落点、选中、移动、8 向缩放、吸附、删除。
 *
 * 画布 DOM 与打印同源：页容器 .hp-page、元素 .hp-el 由 elementBoxTag 生成，
 * 因此所见即所得。选中框 / 手柄 / 吸附线全部放 overlay 层，不塞进元素 DOM。
 */
import {
  elementBoxTag,
  mmToPt,
  type ElementRegistry,
  type LegacyPrintElement,
} from '@hp/core';
import { BASE_CSS } from '@hp/render-html';
import {
  AddElementCommand,
  DeleteElementCommand,
  MoveCommand,
  ResizeCommand,
  CommandStack,
  type Rect,
} from './commands.js';
import type { DesignerDocument, ElementHandle } from './document.js';
import { renderDesignElement } from './render.js';
import { clamp, pxToPt, ptToPx, snapHalf, snapRect, type GuideLine } from './viewport.js';

type HandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
const HANDLES: HandleDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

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
  pageNumber: { width: 80, height: 14 },
  seal: { width: 120, height: 120 },
};

export interface CanvasOptions {
  registry: ElementRegistry;
  stack: CommandStack;
  /** 当前编辑的面板序号（第一版默认 0；多面板切页由外层控制） */
  panelIndex: number;
  zoom: number;
  fontFamily?: string;
  measureHtml?: (html: string, width: number, fontSize?: number) => number | undefined;
}

interface DragState {
  handle: ElementHandle;
  mode: 'move' | HandleDir;
  from: Rect;
  /** 当前预览几何，只在 DOM 上呈现；mouseup 时经命令一次性写入文档 */
  current: Rect;
  startPt: { x: number; y: number };
  pageRect: DOMRect;
}

export class DesignerCanvas {
  readonly el: HTMLDivElement;
  private pageEl: HTMLDivElement;
  private layerEl: HTMLDivElement;
  private overlayEl: HTMLDivElement;
  private selection: ElementHandle | null = null;
  private drag: DragState | null = null;
  private panelIndex: number;

  constructor(
    private doc: DesignerDocument,
    private opts: CanvasOptions,
  ) {
    this.panelIndex = opts.panelIndex;
    this.el = document.createElement('div');
    this.el.className = 'hp-designer-canvas-scroll';
    this.el.innerHTML = `<style>${BASE_CSS}${DESIGNER_CSS}</style>
      <div class="hp-designer-canvas-scale"></div>`;
    const scale = this.el.querySelector<HTMLDivElement>('.hp-designer-canvas-scale')!;
    this.pageEl = document.createElement('div');
    this.pageEl.className = 'hp-page hp-designer-page';
    this.layerEl = document.createElement('div');
    this.layerEl.className = 'hp-designer-layer';
    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'hp-designer-overlay';
    scale.appendChild(this.pageEl);
    this.pageEl.appendChild(this.layerEl);
    this.pageEl.appendChild(this.overlayEl);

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
    this.selection = null;
    this.render();
  }

  /**
   * 拖入新增的公共实现：以画布 pt 坐标 (x, y) 为中心放入元素。
   * 尺寸来自元素定义的 defaultSize（没有才用兜底表），落点做半 pt 对齐。
   */
  addElement(type: string, x: number, y: number): void {
    const panel = this.doc.panelAt(this.panelIndex);
    if (!panel) return;
    const def = this.opts.registry.get(type);
    const size = def?.defaultSize ?? FALLBACK_SIZE[type] ?? { width: 120, height: 40 };
    const element: LegacyPrintElement = {
      options: {
        ...(def?.defaultOptions ?? {}),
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

  /** 双击组件库项：添加到当前可视区域中心（拖入之外的便利入口） */
  addElementAtCenter(type: string): void {
    const panel = this.doc.panelAt(this.panelIndex);
    if (!panel) return;
    const w = mmToPt(panel.width ?? 210) as number;
    const h = mmToPt(panel.height ?? 297) as number;
    // 轻微错开已有元素，避免叠在一起看不出新增
    const count = (panel.printElements ?? []).length;
    const offset = (count % 5) * 12;
    this.addElement(type, w / 2 + offset, h / 2 + offset);
  }

  get selected(): ElementHandle | null {
    return this.selection;
  }

  select(handle: ElementHandle | null): void {
    this.selection = handle;
    this.drawOverlay();
  }

  /** 全量重绘（文档 emit 后由外层调用） */
  render(): void {
    const panel = this.doc.panelAt(this.panelIndex);
    if (!panel) {
      this.pageEl.innerHTML = '';
      return;
    }
    const w = mmToPt(panel.width ?? 210);
    const h = mmToPt(panel.height ?? 297);
    const font = this.opts.fontFamily ? `font-family:${this.opts.fontFamily}` : '';
    this.pageEl.style.width = `${w}pt`;
    this.pageEl.style.height = `${h}pt`;
    this.pageEl.setAttribute('style', `${this.pageEl.getAttribute('style') ?? ''};${font}`);

    this.layerEl.innerHTML = (panel.printElements ?? [])
      .map((el) => this.elementHtml(el, w, h))
      .join('');
    this.drawOverlay();
  }

  private elementHtml(el: LegacyPrintElement, _pageW: number, _pageH: number): string {
    const key = this.doc.keyOf(el);
    const r = renderDesignElement(el, {
      registry: this.opts.registry,
      data: this.doc.data,
      panelFontFamily: this.opts.fontFamily,
      measureHtml: this.opts.measureHtml,
    });
    const o = el.options;
    const rot = o.rotate ? Number(o.rotate) : 0;
    const selected = this.selection?.element === el;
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
    return `${elementBoxTag(box, {
      cls: `hp-designer-el${selected ? ' is-selected' : ''}`,
      attrs: ` data-key="${key}"`,
      style: 'cursor:move',
    })}${r.html}</div>`;
  }

  /** overlay：选中框 + 8 手柄（放独立层，不进元素 DOM） */
  private drawOverlay(guides: GuideLine[] = []): void {
    const el = this.selection?.element;
    if (!el) {
      this.overlayEl.innerHTML = guides.map((g) => this.guideHtml(g)).join('');
      return;
    }
    const o = el.options;
    const left = num(o.left, 0);
    const top = num(o.top, 0);
    const width = num(o.width, 100);
    const height = num(o.height, 20);
    const box = `<div class="hp-designer-sel" style="left:${left}pt;top:${top}pt;width:${width}pt;height:${height}pt">
      ${HANDLES.map((d) => `<i class="hp-designer-h" data-h="${d}"></i>`).join('')}
    </div>`;
    this.overlayEl.innerHTML = box + guides.map((g) => this.guideHtml(g)).join('');
  }

  private guideHtml(g: GuideLine): string {
    return g.axis === 'x'
      ? `<div class="hp-designer-guide hp-designer-guide-x" style="left:${g.pos}pt"></div>`
      : `<div class="hp-designer-guide hp-designer-guide-y" style="top:${g.pos}pt"></div>`;
  }

  private bindEvents(): void {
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

    // 选中 + 拖动起点
    this.layerEl.addEventListener('mousedown', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-key]');
      if (!target) return;
      const handle = this.doc.findByKey(target.dataset.key!);
      if (!handle) return;
      this.select(handle);
      const o = handle.element.options;
      const from: Rect = {
        left: num(o.left, 0), top: num(o.top, 0),
        width: num(o.width, 100), height: num(o.height, 20),
      };
      this.drag = {
        handle,
        mode: 'move',
        from,
        current: { ...from },
        startPt: this.clientToPt(e.clientX, e.clientY),
        pageRect: this.pageEl.getBoundingClientRect(),
      };
      e.preventDefault();
    });

    // 缩放手柄起点（overlay 层）
    this.overlayEl.addEventListener('mousedown', (e) => {
      const h = (e.target as HTMLElement).closest<HTMLElement>('[data-h]');
      if (!h || !this.selection) return;
      const o = this.selection.element.options;
      const from: Rect = {
        left: num(o.left, 0), top: num(o.top, 0),
        width: num(o.width, 100), height: num(o.height, 20),
      };
      this.drag = {
        handle: this.selection,
        mode: h.dataset.h as HandleDir,
        from,
        current: { ...from },
        startPt: this.clientToPt(e.clientX, e.clientY),
        pageRect: this.pageEl.getBoundingClientRect(),
      };
      e.stopPropagation();
      e.preventDefault();
    });

    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
  }

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.drag) return;
    const panel = this.doc.panelAt(this.panelIndex);
    if (!panel) return;
    const canvasW = mmToPt(panel.width ?? 210);
    const canvasH = mmToPt(panel.height ?? 297);
    const cur = this.clientToPt(e.clientX, e.clientY, this.drag.pageRect);
    const dx = cur.x - this.drag.startPt.x;
    const dy = cur.y - this.drag.startPt.y;
    const f = this.drag.from;

    let rect: Rect;
    if (this.drag.mode === 'move') {
      rect = {
        left: snapHalf(f.left + dx),
        top: snapHalf(f.top + dy),
        width: f.width,
        height: f.height,
      };
      rect.left = clamp(rect.left, 0, canvasW - rect.width);
      rect.top = clamp(rect.top, 0, canvasH - rect.height);
    } else {
      rect = resizeRect(f, this.drag.mode, dx, dy);
    }

    // 吸附：与其它元素 + 画布边界对齐
    const others = (panel.printElements ?? [])
      .filter((el) => el !== this.drag!.handle.element)
      .map((el) => ({
        left: num(el.options.left, 0), top: num(el.options.top, 0),
        width: num(el.options.width, 100), height: num(el.options.height, 20),
      }));
    const snapped = snapRect(rect, others, { width: canvasW, height: canvasH }, 3 / this.opts.zoom);
    rect = { ...rect, left: snapHalf(snapped.left), top: snapHalf(snapped.top) };

    // 拖动中只改 DOM 与 drag.current，不写文档、不 emit ——
    // 命令是唯一的文档写入路径，保证 Undo/Redo 语义干净。
    this.drag.current = rect;
    this.previewRect(rect, snapped.guides);
  };

  private onMouseUp = (): void => {
    if (!this.drag) return;
    const { handle, from, mode, current } = this.drag;
    this.drag = null;
    this.overlayEl.innerHTML = '';
    // 真正落盘：一条命令，进入 Undo 栈
    const changed = current.left !== from.left || current.top !== from.top
      || current.width !== from.width || current.height !== from.height;
    if (!changed) {
      this.drawOverlay();
      return;
    }
    if (mode === 'move') {
      this.opts.stack.execute(new MoveCommand(this.doc, handle.element, from, current));
    } else {
      this.opts.stack.execute(new ResizeCommand(this.doc, handle.element, from, current));
    }
  };

  /** 拖动预览：只改 DOM 呈现，不碰文档 */
  private previewRect(rect: Rect, guides: GuideLine[]): void {
    const sel = this.overlayEl.querySelector<HTMLElement>('.hp-designer-sel');
    if (sel) {
      sel.style.left = `${rect.left}pt`;
      sel.style.top = `${rect.top}pt`;
      sel.style.width = `${rect.width}pt`;
      sel.style.height = `${rect.height}pt`;
    }
    const key = this.selection?.key;
    if (key) {
      const node = this.layerEl.querySelector<HTMLElement>(`[data-key="${key}"]`);
      if (node) {
        node.style.left = `${rect.left}pt`;
        node.style.top = `${rect.top}pt`;
        node.style.width = `${rect.width}pt`;
        node.style.height = `${rect.height}pt`;
      }
    }
    this.overlayEl.querySelectorAll('.hp-designer-guide').forEach((n) => n.remove());
    this.overlayEl.insertAdjacentHTML('beforeend', guides.map((g) => this.guideHtml(g)).join(''));
  }

  /** client 坐标 -> 画布 pt；可传入缓存的 rect 避免每次读布局 */
  private clientToPt(clientX: number, clientY: number, rect?: DOMRect): { x: number; y: number } {
    const r = rect ?? this.pageEl.getBoundingClientRect();
    return {
      x: pxToPt(clientX - r.left, this.opts.zoom),
      y: pxToPt(clientY - r.top, this.opts.zoom),
    };
  }

  /** 删除当前选中元素（Delete/Backspace 触发） */
  deleteSelected(): void {
    if (!this.selection) return;
    const panel = this.selection.panel;
    const el = this.selection.element;
    const arr = this.doc.elementsOf(panel);
    const idx = arr.indexOf(el);
    this.selection = null;
    this.opts.stack.execute(new DeleteElementCommand(this.doc, panel, el));
    // 选中相邻元素，保证连续删除顺手
    const next = arr[Math.min(idx, arr.length - 1)];
    if (next) this.select(this.doc.handleOf(next) ?? null);
  }
}

/** 8 向缩放几何：按手柄方向改边，最小 8pt */
function resizeRect(f: Rect, dir: HandleDir, dx: number, dy: number): Rect {
  const MIN = 8;
  let { left, top, width, height } = f;
  if (dir.includes('w')) {
    const nl = snapHalf(f.left + dx);
    width = Math.max(MIN, snapHalf(f.width + (f.left - nl)));
    left = snapHalf(f.left + f.width - width);
  }
  if (dir.includes('e')) {
    width = Math.max(MIN, snapHalf(f.width + dx));
  }
  if (dir.includes('n')) {
    const nt = snapHalf(f.top + dy);
    height = Math.max(MIN, snapHalf(f.height + (f.top - nt)));
    top = snapHalf(f.top + f.height - height);
  }
  if (dir.includes('s')) {
    height = Math.max(MIN, snapHalf(f.height + dy));
  }
  return { left, top, width, height };
}

function num(v: unknown, fallback: number): number {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : fallback;
}

/** 设计器专用样式（与打印 BASE_CSS 叠加注入） */
export const DESIGNER_CSS = `
.hp-designer-canvas-scroll { position: relative; overflow: auto; flex: 1; background: #eceff3; padding: 24px; }
.hp-designer-canvas-scale { width: max-content; }
.hp-designer-page.hp-page { margin: 0; box-shadow: 0 2px 12px rgba(0,0,0,.18); }
.hp-designer-layer { position: absolute; inset: 0; pointer-events: none; }
.hp-designer-layer .hp-el { pointer-events: auto; }
.hp-designer-el.is-selected { outline: 1pt solid #1f6feb; outline-offset: 0; }
.hp-designer-overlay { position: absolute; inset: 0; pointer-events: none; }
.hp-designer-sel { position: absolute; border: 1pt solid #1f6feb; box-sizing: border-box; }
.hp-designer-h { position: absolute; width: 8px; height: 8px; background: #fff; border: 1px solid #1f6feb; border-radius: 2px; pointer-events: auto; }
.hp-designer-h[data-h="nw"] { left: -4px; top: -4px; cursor: nwse-resize; }
.hp-designer-h[data-h="n"] { left: calc(50% - 4px); top: -4px; cursor: ns-resize; }
.hp-designer-h[data-h="ne"] { right: -4px; top: -4px; cursor: nesw-resize; }
.hp-designer-h[data-h="e"] { right: -4px; top: calc(50% - 4px); cursor: ew-resize; }
.hp-designer-h[data-h="se"] { right: -4px; bottom: -4px; cursor: nwse-resize; }
.hp-designer-h[data-h="s"] { left: calc(50% - 4px); bottom: -4px; cursor: ns-resize; }
.hp-designer-h[data-h="sw"] { left: -4px; bottom: -4px; cursor: nesw-resize; }
.hp-designer-h[data-h="w"] { left: -4px; top: calc(50% - 4px); cursor: ew-resize; }
.hp-designer-guide { position: absolute; background: #e5484d; opacity: .7; }
.hp-designer-guide-x { top: 0; bottom: 0; width: 1px; }
.hp-designer-guide-y { left: 0; right: 0; height: 1px; }
`;
