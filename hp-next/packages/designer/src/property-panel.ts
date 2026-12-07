/**
 * 属性面板：由元素的 `schema` 驱动，写回文档时统一走 SetOptionCommand。
 *
 * 控件类型与 core 的 Control 一一对应；布局属性（位置尺寸）由所有元素共用，
 * 所以单独置顶一组，不要求每个元素在 schema 里重复声明。
 */
import {
  compileSync,
  type Control,
  type ElementRegistry,
  type SchemaNode,
} from '@hp/core';
import { SetOptionCommand, type CommandStack, type OptionTarget } from './commands.js';
import type { DesignerDocument, ElementHandle } from './document.js';

/** 少数旧属性实际写在 printElementType 上（如分组函数），面板按 key 决定写入位置 */
const TYPE_OPTION_KEYS = new Set([
  'groupFields', 'groupFormatter', 'groupFooterFormatter', 'groupFieldsFormatter',
  'rowsColumnsMerge', 'gridColumnsFooterFormatter',
]);

export interface PropertyPanelOptions {
  registry: ElementRegistry;
  stack: CommandStack;
  /** 打印数据的顶层字段，供 field-picker 候选 */
  dataFields: string[];
  /** 属性面板删除按钮 -> 交给画布执行（负责选中态与相邻选中） */
  onDelete?: (handle: ElementHandle) => void;
}

export class PropertyPanel {
  readonly el: HTMLDivElement;
  private current: ElementHandle | null = null;

  constructor(
    private doc: DesignerDocument,
    private opts: PropertyPanelOptions,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'hp-designer-props';
  }

  /** 选中元素变化时重绘面板 */
  show(handle: ElementHandle | null): void {
    this.current = handle;
    this.render();
  }

  render(): void {
    const handle = this.current;
    if (!handle) {
      this.el.innerHTML = `<div class="hp-designer-pane-title">属性</div>
        <div class="hp-designer-props-empty">选中画布中的元素以编辑属性</div>`;
      return;
    }

    const def = this.opts.registry.get(String(handle.element.printElementType?.type ?? ''));
    this.el.innerHTML = `<div class="hp-designer-pane-title">属性</div>
      <div class="hp-designer-props-type">${escapeText(def?.name ?? handle.element.printElementType?.type ?? '')}</div>`;

    // 布局组：所有元素共用，位置/尺寸即可视拖动之外的精确输入
    const layout: SchemaNode = {
      kind: 'group', title: '位置与尺寸', children: [
        { kind: 'field', key: 'left', label: 'X', control: { type: 'number', suffix: 'pt', step: 0.5 } },
        { kind: 'field', key: 'top', label: 'Y', control: { type: 'number', suffix: 'pt', step: 0.5 } },
        { kind: 'field', key: 'width', label: '宽', control: { type: 'number', suffix: 'pt', step: 0.5 } },
        { kind: 'field', key: 'height', label: '高', control: { type: 'number', suffix: 'pt', step: 0.5 } },
        { kind: 'field', key: 'rotate', label: '旋转', control: { type: 'number', suffix: 'deg', step: 1 } },
      ],
    };
    this.el.appendChild(this.groupNode(layout, handle));

    for (const node of def?.schema ?? []) {
      this.el.appendChild(this.groupNode(node, handle));
    }

    const del = document.createElement('button');
    del.className = 'hp-designer-props-delete';
    del.textContent = '删除元素';
    del.addEventListener('click', () => {
      const h = this.current;
      if (!h) return;
      this.current = null;
      // 删除命令由外层通过回调执行（画布负责选中态与相邻选中）
      this.opts.onDelete?.(h);
    });
    this.el.appendChild(del);
  }

  set onDelete(cb: ((handle: ElementHandle) => void) | undefined) {
    this.opts.onDelete = cb;
  }

  private groupNode(node: SchemaNode, handle: ElementHandle): HTMLElement {
    if (node.kind === 'group') {
      const box = document.createElement('div');
      box.className = 'hp-designer-field-group';
      const h = document.createElement('div');
      h.className = 'hp-designer-field-group-title';
      h.textContent = node.title;
      box.appendChild(h);
      for (const child of node.children) box.appendChild(this.groupNode(child, handle));
      return box;
    }
    if (node.kind === 'custom') {
      const box = document.createElement('div');
      box.className = 'hp-designer-field';
      if (node.label) {
        const lab = document.createElement('label');
        lab.textContent = node.label;
        box.appendChild(lab);
      }
      const tip = document.createElement('div');
      tip.className = 'hp-designer-code-tip';
      tip.textContent = '自定义控件（设计器暂不编辑）';
      box.appendChild(tip);
      return box;
    }

    // field
    const bag = this.bagOf(handle, node.key);
    const value = bag[node.key];
    if (node.when && !node.when({ ...handle.element.options, ...handle.element.printElementType, ...bag })) {
      const hidden = document.createElement('div');
      hidden.style.display = 'none';
      return hidden;
    }

    const row = document.createElement('div');
    row.className = 'hp-designer-field';
    const lab = document.createElement('label');
    lab.textContent = node.label;
    row.appendChild(lab);
    row.appendChild(this.controlOf(node.key, node.control, value, bag, handle));
    return row;
  }

  private bagOf(handle: ElementHandle, key: string): Record<string, unknown> {
    if (TYPE_OPTION_KEYS.has(key)) {
      return (handle.element.printElementType ??= { type: '' }) as Record<string, unknown>;
    }
    return handle.element.options as Record<string, unknown>;
  }

  private controlOf(
    key: string,
    control: Control,
    value: unknown,
    bag: Record<string, unknown>,
    handle: ElementHandle,
  ): HTMLElement {
    const target: OptionTarget = TYPE_OPTION_KEYS.has(key) ? 'typeOptions' : 'options';
    const commit = (v: unknown) => {
      this.opts.stack.execute(new SetOptionCommand(this.doc, handle.element, key, bag[key], v, target));
      bag[key] = v;
    };

    switch (control.type) {
      case 'text':
      case 'textarea':
      case 'code': {
        const isCode = control.type === 'code';
        const input = isCode
          ? document.createElement('textarea')
          : control.type === 'textarea'
            ? document.createElement('textarea')
            : document.createElement('input');
        if (input instanceof HTMLInputElement) input.type = 'text';
        if ('placeholder' in control && control.placeholder && input instanceof HTMLInputElement) {
          input.placeholder = control.placeholder;
        }
        (input as HTMLTextAreaElement).value = value === undefined ? '' : String(value);
        if (isCode) {
          input.classList.add('hp-designer-code');
          if (input instanceof HTMLTextAreaElement) input.rows = 5;
          input.spellcheck = false;
        }
        input.addEventListener('change', () => {
          let v: string = input.value;
          if (isCode) {
            const check = compileSync(v);
            if (check.error) {
              input.classList.add('is-error');
              input.title = check.error;
              return; // 代码不合法不写回，错误定位到该字段
            }
            input.classList.remove('is-error');
            input.title = control.signature;
          }
          commit(v);
        });
        return input;
      }
      case 'number': {
        const input = document.createElement('input');
        input.type = 'number';
        if (control.min !== undefined) input.min = String(control.min);
        if (control.max !== undefined) input.max = String(control.max);
        if (control.step !== undefined) input.step = String(control.step);
        input.value = value === undefined || value === null ? '' : String(value);
        const wrap = document.createElement('div');
        wrap.className = 'hp-designer-num';
        wrap.appendChild(input);
        if (control.suffix) {
          const s = document.createElement('span');
          s.textContent = control.suffix;
          wrap.appendChild(s);
        }
        input.addEventListener('change', () => {
          const n = Number(input.value);
          if (input.value === '' || !Number.isFinite(n)) return;
          commit(n);
        });
        return wrap;
      }
      case 'select': {
        const sel = document.createElement('select');
        for (const opt of control.options) {
          const o = document.createElement('option');
          o.value = String(opt.value);
          o.textContent = opt.label;
          sel.appendChild(o);
        }
        sel.value = String(value ?? '');
        sel.addEventListener('change', () => {
          const raw = control.options.find((x) => String(x.value) === sel.value)?.value ?? sel.value;
          commit(raw);
        });
        return sel;
      }
      case 'color': {
        const input = document.createElement('input');
        input.type = 'color';
        input.value = typeof value === 'string' && /^#/.test(value) ? value : '#000000';
        input.addEventListener('change', () => commit(input.value));
        return input;
      }
      case 'switch': {
        const wrap = document.createElement('label');
        wrap.className = 'hp-designer-switch';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = value === true || value === 'true';
        input.addEventListener('change', () => commit(input.checked));
        wrap.appendChild(input);
        return wrap;
      }
      case 'font': {
        const input = document.createElement('input');
        input.type = 'text';
        input.value = value === undefined ? '' : String(value);
        input.placeholder = '如 Microsoft YaHei, sans-serif';
        input.addEventListener('change', () => commit(input.value));
        return input;
      }
      case 'field-picker': {
        const input = document.createElement('input');
        input.type = 'text';
        input.setAttribute('list', 'hp-designer-fields');
        input.value = value === undefined ? '' : String(value);
        input.addEventListener('change', () => commit(input.value));
        return input;
      }
      case 'columns-editor': {
        // 第一版用 JSON 文本编辑，够用且零依赖；后续可换成表格化编辑器
        const ta = document.createElement('textarea');
        ta.className = 'hp-designer-code';
        ta.rows = 8;
        ta.value = value === undefined ? '' : JSON.stringify(value, null, 2);
        ta.spellcheck = false;
        ta.addEventListener('change', () => {
          try {
            commit(JSON.parse(ta.value));
            ta.classList.remove('is-error');
          } catch {
            ta.classList.add('is-error');
          }
        });
        return ta;
      }
    }
  }
}

function escapeText(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export const PROPS_CSS = `
.hp-designer-props { width: 260px; flex: 0 0 260px; overflow: auto; padding: 10px; background: #fff; border-left: 1px solid #e3e6ea; font-size: 12px; }
.hp-designer-pane-title { font-weight: 600; font-size: 13px; margin: 2px 0 10px; }
.hp-designer-props-empty { color: #9aa4b2; padding: 24px 8px; text-align: center; }
.hp-designer-props-type { color: #6b7280; margin-bottom: 8px; }
.hp-designer-field-group { border-top: 1px solid #eef0f2; padding: 8px 0; }
.hp-designer-field-group-title { color: #6b7280; font-weight: 600; margin-bottom: 6px; }
.hp-designer-field { display: flex; align-items: center; gap: 8px; margin: 6px 0; }
.hp-designer-field > label { flex: 0 0 62px; color: #4b5563; }
.hp-designer-field input[type=text], .hp-designer-field input[type=number], .hp-designer-field select,
.hp-designer-field textarea { flex: 1; min-width: 0; padding: 4px 6px; border: 1px solid #d7dce3; border-radius: 4px; font: inherit; }
.hp-designer-field textarea { resize: vertical; }
.hp-designer-field input.is-error, .hp-designer-field textarea.is-error { border-color: #e5484d; }
.hp-designer-num { flex: 1; display: flex; align-items: center; gap: 4px; }
.hp-designer-num input { flex: 1; min-width: 0; }
.hp-designer-num span { color: #9aa4b2; }
.hp-designer-code { font-family: ui-monospace, Menlo, Consolas, monospace !important; font-size: 11px !important; }
.hp-designer-code-tip { color: #9aa4b2; font-size: 11px; }
.hp-designer-switch input { width: 16px; height: 16px; }
.hp-designer-props-delete { width: 100%; margin-top: 16px; padding: 7px; border: 1px solid #e5484d; color: #e5484d;
  background: #fff; border-radius: 6px; cursor: pointer; font: inherit; }
.hp-designer-props-delete:hover { background: #e5484d; color: #fff; }
`;
