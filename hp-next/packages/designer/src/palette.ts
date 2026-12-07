/**
 * 组件库：registry.list() 按 group 分组自动生成。
 *
 * 新增元素只要写一个 defineElement(...)，这里就自动出现拖入项 ——
 * 设计器不需要为任何元素改代码（验收锚点）。
 */
import type { ElementRegistry } from '@hp/core';

export interface PaletteOptions {
  registry: ElementRegistry;
  /** 双击组件项：添加到画布中心（拖入之外的便利入口） */
  onAdd?: (type: string) => void;
}

export class Palette {
  readonly el: HTMLDivElement;
  onAdd?: (type: string) => void;

  constructor(opts: PaletteOptions) {
    this.onAdd = opts.onAdd;
    this.el = document.createElement('div');
    this.el.className = 'hp-designer-palette';

    const groups = new Map<string, string[]>();
    for (const def of opts.registry.list()) {
      const g = def.group ?? '未分组';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(def.type);
    }

    const title = document.createElement('div');
    title.className = 'hp-designer-pane-title';
    title.textContent = '组件库';
    this.el.appendChild(title);

    const hint = document.createElement('div');
    hint.className = 'hp-designer-palette-hint';
    hint.textContent = '拖到画布即可新增';
    this.el.appendChild(hint);

    for (const [group, types] of groups) {
      const h = document.createElement('div');
      h.className = 'hp-designer-group-title';
      h.textContent = group;
      this.el.appendChild(h);

      const wrap = document.createElement('div');
      wrap.className = 'hp-designer-group-items';
      for (const type of types) {
        const def = opts.registry.get(type)!;
        const item = document.createElement('div');
        item.className = 'hp-designer-palette-item';
        item.draggable = true;
        item.dataset.type = type;
        item.textContent = def.name;
        item.title = `拖入或双击新增：${def.name}`;
        item.addEventListener('dragstart', (e) => {
          e.dataTransfer?.setData('application/x-hp-type', type);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
        });
        item.addEventListener('dblclick', () => this.onAdd?.(type));
        wrap.appendChild(item);
      }
      this.el.appendChild(wrap);
    }
  }
}

export const PALETTE_CSS = `
.hp-designer-palette { width: 180px; flex: 0 0 180px; overflow: auto; padding: 10px; background: #fff; border-right: 1px solid #e3e6ea; }
.hp-designer-palette-hint { font-size: 11px; color: #9aa4b2; margin: -4px 0 10px; }
.hp-designer-group-title { font-size: 11px; color: #6b7280; margin: 12px 0 6px; font-weight: 600; }
.hp-designer-group-items { display: flex; flex-wrap: wrap; gap: 6px; }
.hp-designer-palette-item { padding: 6px 10px; border: 1px solid #d7dce3; border-radius: 6px; background: #fafbfc; cursor: grab; font-size: 12px; user-select: none; }
.hp-designer-palette-item:hover { border-color: #1f6feb; color: #1f6feb; }
.hp-designer-palette-item:active { cursor: grabbing; }
`;
