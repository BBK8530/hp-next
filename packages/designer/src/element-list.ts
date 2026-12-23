/**
 * 元素列表：当前页元素的清单。
 *
 * 画布上元素重叠、宽高为 0 时会点不中，列表提供一条稳定的选中入口；
 * 列表顺序就是 printElements 数组顺序（越靠后越上层），调序/删除都走命令栈，可撤销。
 * 这里不引入任何模板字段，列表状态（折叠、筛选、选中）全是设计态视图状态。
 */
import type { ElementRegistry, PrintElement } from '@hp/core';
import type { DesignerDocument, ElementHandle } from './document.js';
import { normalizeFields, type FieldOption } from './property-panel.js';

export interface ElementListOptions {
  doc: DesignerDocument;
  registry: ElementRegistry;
  /** 字段字典：有中文名时列表显示「key（中文）」 */
  fields?: readonly (string | FieldOption)[];
  /** 当前页由画布持有，列表每次 render 时现取 */
  currentPanel: () => number;
  onSelect: (handles: ElementHandle[]) => void;
  onReorder: (handle: ElementHandle, delta: -1 | 1) => void;
  onDelete: (handle: ElementHandle) => void;
}

interface Row {
  handle: ElementHandle;
  index: number;
  label: string;
  meta: string;
}

export class ElementList {
  readonly el: HTMLDivElement;
  private headEl: HTMLElement;
  private caretEl: HTMLElement;
  private countEl: HTMLElement;
  private searchEl: HTMLInputElement;
  private listEl: HTMLDivElement;
  private query = '';
  /** 视图状态：默认收起，不占用右侧属性面板的垂直空间 */
  private collapsed = true;
  /** Shift 连选的基准行：可见行下标，筛选变化后作废 */
  private anchor = -1;
  private selected = new Set<PrintElement>();
  private fieldText = new Map<string, string>();

  constructor(private opts: ElementListOptions) {
    for (const f of normalizeFields(opts.fields)) this.fieldText.set(f.field, f.text);

    this.el = document.createElement('div');
    this.el.className = 'hp-el-list';
    this.el.innerHTML = `
      <div class="hp-el-list-head" role="button" tabindex="0" title="点击收起/展开元素列表">
        <span class="hp-el-list-caret" aria-hidden="true"></span>
        <span class="hp-designer-pane-title">元素列表</span>
        <span class="hp-el-list-count">0</span>
      </div>
      <div class="hp-el-list-body">
        <input class="hp-el-list-search" type="search" placeholder="搜索名称 / 字段 / 类型" aria-label="搜索元素">
        <div class="hp-el-list-items"></div>
      </div>`;

    this.headEl = this.el.querySelector<HTMLElement>('.hp-el-list-head')!;
    this.caretEl = this.el.querySelector<HTMLElement>('.hp-el-list-caret')!;
    this.countEl = this.el.querySelector<HTMLElement>('.hp-el-list-count')!;
    this.searchEl = this.el.querySelector<HTMLInputElement>('.hp-el-list-search')!;
    this.listEl = this.el.querySelector<HTMLDivElement>('.hp-el-list-items')!;

    this.applyCollapsed();

    const toggle = () => {
      this.collapsed = !this.collapsed;
      this.applyCollapsed();
    };
    this.headEl.addEventListener('click', toggle);
    this.headEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    });
    this.searchEl.addEventListener('input', () => {
      this.query = this.searchEl.value.trim().toLowerCase();
      this.anchor = -1;
      this.render();
    });

    this.render();
  }

  /** 折叠状态是唯一数据源，class / caret / aria 都从这里派生 */
  private applyCollapsed(): void {
    this.el.classList.toggle('collapsed', this.collapsed);
    this.caretEl.textContent = this.collapsed ? '▸' : '▾';
    this.headEl.setAttribute('aria-expanded', String(!this.collapsed));
  }

  /** 文档变化、切页后重建列表 */
  render(): void {
    const rows = this.rows();
    const total = this.opts.doc.panelAt(this.opts.currentPanel())?.printElements?.length ?? 0;
    this.countEl.textContent = `${rows.length}${rows.length === total ? '' : `/${total}`}`;
    this.listEl.innerHTML = '';

    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'hp-el-list-empty';
      empty.textContent = total === 0
        ? '当前页没有元素，从左侧组件库拖入'
        : '没有匹配的元素';
      this.listEl.appendChild(empty);
      return;
    }

    for (const row of rows) {
      const item = document.createElement('div');
      item.className = 'hp-el-list-item';
      item.dataset.key = row.handle.key;
      item.title = `${row.label} · ${row.meta}`;

      const idx = document.createElement('span');
      idx.className = 'hp-el-list-idx';
      idx.textContent = String(row.index + 1);
      const badge = document.createElement('span');
      badge.className = 'hp-el-list-badge';
      badge.textContent = this.typeName(row.handle.element);
      const name = document.createElement('span');
      name.className = 'hp-el-list-name';
      name.textContent = row.label;

      const acts = document.createElement('span');
      acts.className = 'hp-el-list-acts';
      acts.innerHTML = '<button type="button" data-act="up" title="前移（降低叠放层级）">▲</button>' +
        '<button type="button" data-act="down" title="后移（提高叠放层级）">▼</button>' +
        '<button type="button" data-act="del" title="删除元素（可撤销）">×</button>';
      const up = acts.querySelector<HTMLButtonElement>('[data-act="up"]')!;
      const down = acts.querySelector<HTMLButtonElement>('[data-act="down"]')!;
      up.disabled = row.index === 0;
      down.disabled = row.index === total - 1;
      up.addEventListener('click', (e) => { e.stopPropagation(); this.opts.onReorder(row.handle, -1); });
      down.addEventListener('click', (e) => { e.stopPropagation(); this.opts.onReorder(row.handle, 1); });
      acts.querySelector<HTMLButtonElement>('[data-act="del"]')!.addEventListener('click', (e) => {
        e.stopPropagation();
        this.opts.onDelete(row.handle);
      });

      item.append(idx, badge, name, acts);
      item.addEventListener('click', (e) => this.onRowClick(e, row));
      this.listEl.appendChild(item);
    }
    this.paintSelection();
  }

  /** 画布选中变化 -> 列表高亮，并把选中行滚进可视区 */
  syncSelection(handles: ElementHandle[]): void {
    this.selected = new Set(handles.map((h) => h.element));
    this.paintSelection();
  }

  private rows(): Row[] {
    const panel = this.opts.doc.panelAt(this.opts.currentPanel());
    const out: Row[] = [];
    for (const [index, el] of (panel?.printElements ?? []).entries()) {
      const handle = this.opts.doc.handleOf(el);
      if (!handle) continue;
      const label = this.labelOf(el, index);
      const meta = this.metaOf(el);
      if (this.query && !`${this.typeName(el)} ${label} ${meta}`.toLowerCase().includes(this.query)) continue;
      out.push({ handle, index, label, meta });
    }
    return out;
  }

  private typeName(el: PrintElement): string {
    const type = String(el.printElementType?.type ?? '');
    return this.opts.registry.get(type)?.name ?? type;
  }

  /**
   * 行内显示名：只用「数据绑定字段 field」，没有 field 就用 #行号。
   *
   * 不读 options.title —— 它是模板作者随手写的自由文本（如 "1 text 文本"），
   * 格式因模板而异，解析它等于针对特定模板写死规则。field 是模板数据层的通用
   * 概念，任何模板都能稳定取到；类型已由行首徽章展示，不需要再重复。
   */
  private labelOf(el: PrintElement, index: number): string {
    const field = typeof el.options.field === 'string' ? el.options.field.trim() : '';
    if (!field) return `#${index + 1}`;
    const cn = this.fieldText.get(field);
    return cn && cn !== field ? `${field}（${cn}）` : field;
  }

  private metaOf(el: PrintElement): string {
    const o = el.options;
    const n = (v: unknown): string =>
      typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v)) : '0';
    return `${n(o.left)},${n(o.top)} · ${n(o.width)}×${n(o.height)}`;
  }

  private onRowClick(e: MouseEvent, row: Row): void {
    const visible = this.rows();
    const at = visible.findIndex((r) => r.handle.element === row.handle.element);
    if (e.shiftKey && this.anchor >= 0 && at >= 0) {
      const from = Math.min(this.anchor, at);
      const to = Math.max(this.anchor, at);
      const picked = visible.slice(from, to + 1).map((r) => r.handle);
      this.selected = new Set(picked.map((h) => h.element));
      this.opts.onSelect(picked);
    } else if (e.ctrlKey || e.metaKey) {
      const next = new Set(this.selected);
      if (next.has(row.handle.element)) next.delete(row.handle.element);
      else next.add(row.handle.element);
      this.selected = next;
      this.opts.onSelect(visible.filter((r) => next.has(r.handle.element)).map((r) => r.handle));
      this.anchor = at;
    } else {
      this.selected = new Set([row.handle.element]);
      this.opts.onSelect([row.handle]);
      this.anchor = at;
    }
    this.paintSelection();
  }

  private paintSelection(): void {
    for (const item of this.listEl.querySelectorAll<HTMLElement>('.hp-el-list-item')) {
      const handle = item.dataset.key ? this.opts.doc.findByKey(item.dataset.key) : undefined;
      item.classList.toggle('sel', !!handle && this.selected.has(handle.element));
    }
    this.listEl.querySelector<HTMLElement>('.hp-el-list-item.sel')?.scrollIntoView({ block: 'nearest' });
  }
}

export const ELEMENT_LIST_CSS = `
.hp-designer-right { flex: 0 0 260px; display: flex; flex-direction: column; min-height: 0;
  background: #fff; border-left: 1px solid #e3e6ea; }
/* 宽屏给属性面板更多空间，窄屏保持 260px 让出画布宽度 */
@media (min-width: 1280px) { .hp-designer-right { flex-basis: 320px; } }
.hp-designer-right > .hp-designer-props { width: auto; flex: 1 1 auto; min-height: 0; border-left: 0; }
.hp-el-list { flex: 0 0 auto; border-bottom: 1px solid #e3e6ea; }
.hp-el-list.collapsed .hp-el-list-body { display: none; }
.hp-el-list-head { display: flex; align-items: center; gap: 6px; padding: 7px 10px 4px; cursor: pointer; user-select: none; }
.hp-el-list-head:hover .hp-designer-pane-title, .hp-el-list-head:hover .hp-el-list-caret { color: #1f6feb; }
.hp-el-list-head:focus-visible { outline: 2px solid #1f6feb; outline-offset: -2px; }
.hp-el-list-head .hp-designer-pane-title { flex: 1; margin: 0; }
.hp-el-list-caret { color: #6b7280; font-size: 12px; padding: 0 2px; }
.hp-el-list-count { color: #6b7280; background: #f1f3f5; border-radius: 9px; padding: 0 6px; font-size: 11px; }
.hp-el-list-body { padding: 0 8px 6px; }
.hp-el-list-search { width: 100%; font: inherit; font-size: 11px; padding: 3px 7px; border: 1px solid #d7dce3;
  border-radius: 5px; background: #fff; outline: none; }
.hp-el-list-search:focus { border-color: #1f6feb; }
.hp-el-list-items { max-height: 176px; overflow: auto; margin-top: 5px; }
.hp-el-list-item { display: flex; align-items: center; gap: 5px; padding: 4px 5px; border-radius: 5px; cursor: pointer; }
.hp-el-list-item:hover { background: #f3f6fa; }
.hp-el-list-item.sel { background: #e8f0fe; color: #1f6feb; }
.hp-el-list-idx { flex: 0 0 18px; text-align: right; color: #9aa4b2; font-size: 10px; }
.hp-el-list-badge { flex: 0 0 auto; color: #6b7280; background: #f1f3f5; border-radius: 8px; padding: 0 5px; font-size: 10px; }
.hp-el-list-item.sel .hp-el-list-badge { color: #1f6feb; background: #d7e6fc; }
.hp-el-list-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hp-el-list-acts { display: none; gap: 1px; flex: 0 0 auto; }
.hp-el-list-item:hover .hp-el-list-acts, .hp-el-list-item.sel .hp-el-list-acts { display: inline-flex; }
.hp-el-list-acts button { border: 0; background: none; cursor: pointer; color: #6b7280; font-size: 11px; padding: 0 3px; }
.hp-el-list-acts button:hover:not(:disabled) { color: #1f6feb; }
.hp-el-list-acts button:disabled { opacity: .3; cursor: default; }
.hp-el-list-empty { padding: 14px 6px; color: #9aa4b2; font-size: 11px; text-align: center; }
`;
