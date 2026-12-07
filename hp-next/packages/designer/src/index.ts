/**
 * 设计器入口。
 *
 * 设计器不重写渲染，它只是渲染内核 + 元素注册表的一个消费者：
 * 画布复用 def.render + elementBoxTag（与打印同源），属性面板复用元素的 schema，
 * 组件库复用 registry.list()。新增元素依然只写一个 defineElement(...)。
 *
 * 第一版垂直切片：拖入新增 / 选中 / 移动 / 缩放 / 吸附 / 属性面板 /
 * 删除 / 撤销重做 / 保存预览。不做多选、对齐分布、标尺、右键菜单。
 */
import {
  defaultRegistry,
  DomHtmlMeasurer,
  type ElementRegistry,
  type LegacyTemplate,
} from '@hp/core';
import { CommandStack } from './commands.js';
import { DesignerCanvas } from './canvas.js';
import { DesignerDocument, type DesignerConfig } from './document.js';
import { Palette, PALETTE_CSS } from './palette.js';
import { PropertyPanel, PROPS_CSS } from './property-panel.js';

export { DesignerDocument } from './document.js';
export { CommandStack, AddElementCommand, DeleteElementCommand, MoveCommand, ResizeCommand, SetOptionCommand } from './commands.js';
export { snapRect, ptToPx, pxToPt } from './viewport.js';
export { renderDesignElement } from './render.js';
export type { Command, OptionTarget, Rect } from './commands.js';
export type { ElementHandle } from './document.js';

export interface CreateDesignerOptions extends DesignerConfig {
  /** 覆盖全局注册表（隔离测试 / 自定义元素集） */
  registry?: ElementRegistry;
  zoom?: number;
}

export interface Designer {
  /** 当前模板（引用，实时反映编辑） */
  readonly template: LegacyTemplate;
  /** 序列化保存：与旧引擎模板 JSON 完全一致 */
  toJSON(): string;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  setZoom(zoom: number): void;
  setPanel(index: number): void;
  deleteSelected(): void;
  /** 预览回调：外层接现有 renderTemplate / 打印链路 */
  onPreview?: () => void;
  destroy(): void;
  readonly el: HTMLElement;
}

export function createDesigner(options: CreateDesignerOptions): Designer {
  const registry = options.registry ?? defaultRegistry;
  const zoom = options.zoom ?? 1;
  const doc = new DesignerDocument(options, registry);
  const stack = new CommandStack(doc);

  const root = document.createElement('div');
  root.className = 'hp-designer';
  root.innerHTML = `<style>${TOOLBAR_CSS}${PALETTE_CSS}${PROPS_CSS}</style>
    <div class="hp-designer-toolbar">
      <strong>设计器</strong>
      <button data-act="undo" title="撤销 Ctrl+Z">撤销</button>
      <button data-act="redo" title="重做 Ctrl+Shift+Z">重做</button>
      <span class="hp-designer-zoom">
        <button data-act="zoom-out" title="缩小">−</button>
        <span class="hp-designer-zoom-val">${Math.round(zoom * 100)}%</span>
        <button data-act="zoom-in" title="放大">+</button>
      </span>
      <span class="hp-designer-status"></span>
      <button data-act="preview">预览/打印</button>
      <button data-act="save" class="hp-designer-save">保存 JSON</button>
    </div>
    <div class="hp-designer-body"></div>`;

  const body = root.querySelector<HTMLDivElement>('.hp-designer-body')!;
  const palette = new Palette({ registry });
  // 双击组件项 -> 画布中心新增（Palette 构造时 canvas 还没创建，用闭包延迟取）
  palette.onAdd = (type) => canvas.addElementAtCenter(type);
  const props = new PropertyPanel(doc, {
    registry,
    stack,
    dataFields: Object.keys(doc.data),
  });
  const scaleEl = root.querySelector<HTMLElement>('.hp-designer-zoom-val')!;
  const statusEl = root.querySelector<HTMLElement>('.hp-designer-status')!;

  // 设计态用真实 DOM 量 HTML 高度（renderFormatter 等），带上模板 CSS
  const htmlMeasurer = typeof document !== 'undefined' ? new DomHtmlMeasurer(options.extendCss) : undefined;
  const canvas = new DesignerCanvas(doc, {
    registry,
    stack,
    panelIndex: 0,
    zoom,
    fontFamily: options.fontFamily,
    measureHtml: htmlMeasurer
      ? (html, width, fontSize) => htmlMeasurer.height(html, width, fontSize, options.fontFamily) as number | undefined
      : undefined,
  });

  body.appendChild(palette.el);
  body.appendChild(canvas.el);
  body.appendChild(props.el);
  options.container.appendChild(root);

  let currentZoom = zoom;
  function refreshButtons(): void {
    root.querySelector<HTMLButtonElement>('[data-act="undo"]')!.disabled = !stack.canUndo;
    root.querySelector<HTMLButtonElement>('[data-act="redo"]')!.disabled = !stack.canRedo;
  }

  // 文档变更 -> 重绘画布 + 属性面板 + 按钮态
  doc.onChange(() => {
    canvas.render();
    props.show(canvas.selected);
    refreshButtons();
    statusEl.textContent = '已修改';
  });

  // 画布选中变化 -> 属性面板
  const originalSelect = canvas.select.bind(canvas);
  canvas.select = (handle) => {
    originalSelect(handle);
    props.show(handle);
  };

  // 属性面板删除按钮 -> 画布删除（复用画布的选中态处理）
  props.onDelete = () => canvas.deleteSelected();

  // 工具栏
  const designer: Designer = {
    template: doc.template,
    toJSON: () => doc.toJSON(),
    undo: () => stack.undo(),
    redo: () => stack.redo(),
    canUndo: () => stack.canUndo,
    canRedo: () => stack.canRedo,
    setZoom: (z) => {
      currentZoom = Math.max(0.25, Math.min(3, z));
      canvas.setZoom(currentZoom);
      scaleEl.textContent = `${Math.round(currentZoom * 100)}%`;
    },
    setPanel: (index) => canvas.setPanel(index),
    deleteSelected: () => canvas.deleteSelected(),
    onPreview: undefined,
    destroy: () => {
      window.removeEventListener('keydown', onKey);
      root.remove();
    },
    el: root,
  };

  root.querySelector<HTMLButtonElement>('[data-act="undo"]')!.addEventListener('click', () => stack.undo());
  root.querySelector<HTMLButtonElement>('[data-act="redo"]')!.addEventListener('click', () => stack.redo());
  root.querySelector<HTMLButtonElement>('[data-act="zoom-in"]')!.addEventListener('click', () => designer.setZoom(currentZoom + 0.1));
  root.querySelector<HTMLButtonElement>('[data-act="zoom-out"]')!.addEventListener('click', () => designer.setZoom(currentZoom - 0.1));
  root.querySelector<HTMLButtonElement>('[data-act="preview"]')!.addEventListener('click', () => designer.onPreview?.());
  root.querySelector<HTMLButtonElement>('[data-act="save"]')!.addEventListener('click', () => {
    const blob = new Blob([doc.toJSON()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'template.json';
    a.click();
    URL.revokeObjectURL(url);
    statusEl.textContent = '已保存';
  });

  // 键盘：Delete 删除、Ctrl+Z 撤销、Ctrl+Shift+Z / Ctrl+Y 重做
  const onKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) stack.redo(); else stack.undo();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      stack.redo();
      return;
    }
    if (!typing && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      canvas.deleteSelected();
    }
  };
  window.addEventListener('keydown', onKey);

  canvas.setZoom(currentZoom);
  canvas.render();
  refreshButtons();

  return designer;
}

export const TOOLBAR_CSS = `
.hp-designer { display: flex; flex-direction: column; height: 100%; min-height: 620px; font: 13px/1.5 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: #1f2328; }
.hp-designer * { box-sizing: border-box; }
.hp-designer-toolbar { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: #fff; border-bottom: 1px solid #e3e6ea; }
.hp-designer-toolbar strong { font-weight: 600; margin-right: 6px; }
.hp-designer-toolbar button { font: inherit; padding: 4px 10px; border: 1px solid #d7dce3; border-radius: 5px; background: #fff; cursor: pointer; }
.hp-designer-toolbar button:hover:not(:disabled) { border-color: #1f6feb; }
.hp-designer-toolbar button:disabled { opacity: .45; cursor: default; }
.hp-designer-toolbar button.hp-designer-save { background: #1f6feb; border-color: #1f6feb; color: #fff; }
.hp-designer-zoom { display: inline-flex; align-items: center; gap: 4px; }
.hp-designer-zoom-val { min-width: 44px; text-align: center; color: #4b5563; }
.hp-designer-status { margin-left: auto; color: #9aa4b2; font-size: 12px; }
.hp-designer-body { display: flex; flex: 1; min-height: 0; }
`;
