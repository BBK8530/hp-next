/**
 * 属性面板：由元素的 `schema` 驱动，写回文档时统一走 SetOptionCommand。
 *
 * 控件类型与 core 的 Control 一一对应；布局属性（位置尺寸）由所有元素共用，
 * 所以单独置顶一组，不要求每个元素在 schema 里重复声明。
 */
import {
  compileSync,
  codeExample,
  DEFAULT_PAGE_NUMBER_FORMAT,
  elementRotateOf,
  type Control,
  type ElementRegistry,
  type SchemaNode,
} from '@hp/core';
import {
  SetOptionCommand,
  SetColumnsCommand,
  SetPanelOptionsCommand,
  type CommandStack,
  type OptionTarget,
} from './commands.js';
import { applySchemaOverride, type SchemaOverrides } from './config.js';
import { clampRotationToPaper } from './constraints.js';
import { COLUMN_PROPS_SCHEMA } from './column-props.js';
import { compressImageFile, type ImageCompressOptions } from './image-compress.js';
import type { ImagePickContext, ImagePickHandler } from './image-pick.js';
import type { DesignerDocument, ElementHandle } from './document.js';
import type { TableHeaderCell } from './canvas.js';

/** 少数属性（如分组/合并函数）既可能写在 printElementType 上，也可能写在 options 上 */
const TYPE_OPTION_KEYS = new Set([
  'groupFields', 'groupFormatter', 'groupFooterFormatter', 'groupFieldsFormatter',
  'rowsColumnsMerge', 'gridColumnsFooterFormatter',
]);

/**
 * 解析「代码型属性」的读写位置：参照实现的面板读 `options[name] || printElementType[name]`，
 * 官方模板（template3/template7/group-demo/biz-edge-dirty）把这些函数写在 `options`，
 * 而设计器自己新建的则写在 `printElementType`。
 *
 * 以「值的实际所在处」为准：哪边有值就读写哪边，两边都没有时落到 typeOptions（沿用旧约定）。
 * 不能只读 typeOptions —— 否则模板自带的合并/分组函数既回显不出来，改了也不会生效
 * （渲染侧 `{...typeOptions, ...options}` 是 options 优先）。
 */
export function optionTargetOf(
  element: { options: Record<string, unknown>; printElementType?: Record<string, unknown> },
  key: string,
): OptionTarget {
  if (!TYPE_OPTION_KEYS.has(key)) return 'options';
  if (element.options[key] !== undefined) return 'options';
  if (element.printElementType && element.printElementType[key] !== undefined) return 'typeOptions';
  return 'typeOptions';
}

/** 按 optionTargetOf 的结果取到实际承载值的那个 bag（必要时创建 printElementType） */
function bagForTarget(
  element: { options: Record<string, unknown>; printElementType?: Record<string, unknown> },
  target: OptionTarget,
): Record<string, unknown> {
  if (target === 'typeOptions') {
    return (element.printElementType ??= { type: '' }) as Record<string, unknown>;
  }
  return element.options;
}

/** 这些字段在输入过程中需要同步预览到画布；commit 仍走 change 事件 */
const LIVE_GEOMETRY_KEYS: ReadonlySet<string> = new Set([
  'left', 'top', 'width', 'height', 'rotate',
]);

/**
 * code 控件写回前的校验：返回 null 表示允许写回，返回字符串是错误提示。
 * 空串是合法的「清空函数」——compileSync('') 会报 empty source，但删除格式化函数
 * 应当被允许（渲染侧对空函数有 () => undefined 兜底），所以此处放行。
 */
export function codeChangeError(source: string): string | null {
  if (source.trim() === '') return null;
  return compileSync(source).error ?? null;
}

/**
 * 填充 <select> 的档位（元素面板与列面板共用）。
 *
 * 有 groups 时按分组渲染 <optgroup>，组内 value 引用自 control.options；
 * 未被任何组收录的档位作为裸 <option> 放在最前（参照里「默认」项就是这种）。
 * 无论是否分组，选项集合都等于 control.options，查找/写回逻辑不受影响。
 */
function fillSelectOptions(sel: HTMLSelectElement, control: Extract<Control, { type: 'select' }>): void {
  const byValue = (v: string | number) => control.options.find((o) => String(o.value) === String(v));
  const groupedValues = new Set<string>();
  if (control.groups) {
    for (const group of control.groups) {
      const og = document.createElement('optgroup');
      og.label = group.label;
      for (const val of group.values) {
        const opt = byValue(val);
        if (!opt) continue;
        groupedValues.add(String(opt.value));
        const o = document.createElement('option');
        o.value = String(opt.value);
        o.textContent = opt.label;
        og.appendChild(o);
      }
      if (og.childElementCount) sel.appendChild(og);
    }
  }
  const ungrouped: HTMLOptionElement[] = [];
  for (const opt of control.options) {
    if (groupedValues.has(String(opt.value))) continue;
    const o = document.createElement('option');
    o.value = String(opt.value);
    o.textContent = opt.label;
    ungrouped.push(o);
  }
  for (let i = ungrouped.length - 1; i >= 0; i--) sel.insertBefore(ungrouped[i]!, sel.firstChild);
}

/**
 * 代码输入框的示例行为（元素面板与列面板共用）：
 * - placeholder 显示该属性的「透明」示例函数（填入不影响渲染，见 core/code.ts）
 * - title 保留函数签名，鼠标悬停可见
 * - 双击输入框且当前为空时，把示例函数填入并触发 change 走正常校验与写回；
 *   非空时不覆盖，避免误改用户已写的代码。
 * change 监听由调用方各自绑定，这里只负责填入后 dispatch，保证撤销语义一致。
 */
function applyCodeExample(ta: HTMLTextAreaElement, key: string, signature: string): void {
  const example = codeExample(key);
  if (example) ta.placeholder = example;
  ta.title = signature;
  ta.addEventListener('dblclick', () => {
    if (ta.value.trim() !== '' || !example) return;
    ta.value = example;
    ta.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/**
 * 面板按两列栅格排布：简单控件各占一半宽度，下列控件独占一行的整宽。
 * 判据是控件本身能不能压缩到半个面板宽 —— 多行、长文本、复合输入都不行。
 */
const ROW_CONTROL_TYPES: ReadonlySet<string> = new Set([
  'textarea', 'field-picker', 'code', 'columns-editor', 'column-props',
  'table', 'seal', 'image', 'html', 'barcode', 'qrcode', 'rect', 'oval', 'hline', 'vline',
]);

/** 复合自定义控件同样独占一行（分组入口只需说明文字，也按整行处理） */
const ROW_COMPONENT_KINDS: ReadonlySet<string> = new Set([
  // dataType 整体占一整行，但内部按「数据类型 / 格式」拆成两个半宽单元
  'coordinate', 'widthHeight', 'dataType', 'optionsGroup',
]);

/** 「数据类型 = 日期时间」时的格式候选，与参照面板的下拉逐项一致 */
const DATETIME_FORMATS: readonly string[] = [
  'M/d', 'MM/dd', 'yy/M/d', 'yy/MM/dd', 'yyyy/M/d', 'yyyy/MM/dd',
  'yy/M/d H:m', 'yy/M/d H:m:s', 'yy/M/d HH:mm', 'yy/M/d HH:mm:ss',
  'yy/MM/dd H:m', 'yy/MM/dd H:m:s', 'yy/MM/dd HH:mm', 'yy/MM/dd HH:mm:ss',
  'yyyy/M/d H:m', 'yyyy/M/d H:m:s', 'yyyy/M/d HH:mm', 'yyyy/M/d HH:mm:ss',
  'yyyy/MM/dd H:m', 'yyyy/MM/dd H:m:s', 'yyyy/MM/dd HH:mm', 'yyyy/MM/dd HH:mm:ss',
  'M-d', 'MM-dd', 'yy-M-d', 'yy-MM-dd', 'yyyy-M-d', 'yyyy-MM-dd',
  'yy-M-d H:m', 'yy-M-d H:m:s', 'yy-M-d HH:mm', 'yy-M-d HH:mm:ss',
  'yy-MM-dd H:m', 'yy-MM-dd H:m:s', 'yy-MM-dd HH:mm', 'yy-MM-dd HH:mm:ss',
  'yyyy-M-d H:m', 'yyyy-M-d H:m:s', 'yyyy-M-d HH:mm', 'yyyy-M-d HH:mm:ss',
  'yyyy-MM-dd H:m', 'yyyy-MM-dd H:m:s', 'yyyy-MM-dd HH:mm', 'yyyy-MM-dd HH:mm:ss',
];

/**
 * 下拉框写回的值：按控件声明的 `valueType` 转成真类型。
 *
 * `<option value>` 只能是字符串，但 `是/否`、`显示/隐藏` 这类档位在模板里存的是
 * JSON 布尔（参照的 `getValue` 也是返回 true）。不转的话 `'false'` 是字符串真值，
 * 渲染侧 `!o.hideTitle` 会把它当成「隐藏」，选显示和隐藏都变成隐藏。
 */
function selectCommitValue(
  control: Extract<Control, { type: 'select' }>,
  raw: string | number,
): unknown {
  if (control.valueType === 'boolean') {
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  }
  return raw;
}

/**
 * 该字段是否独占一行。
 *
 * 判据就是「能不能压到半个面板宽」：多行文本、字段选择、代码编辑、复合输入
 * 放不下一半宽度，统一整行；其余简单控件两列并排。
 */
export function isFullRowNode(node: SchemaNode): boolean {
  if (node.kind === 'group' || node.kind === 'tabs') return true;
  if (node.row === true) return true;
  if (node.kind === 'custom') {
    const kind = (node.component as { kind?: string } | undefined)?.kind ?? '';
    return ROW_COMPONENT_KINDS.has(kind);
  }
  return ROW_CONTROL_TYPES.has(node.control.type);
}

/**
 * 通用几何兜底：位置/尺寸是复合控件（两输入框 + 同步锁），旋转与允许拖动是普通字段。
 * 内置元素在包内 schema 里已声明同 key 的控件，这里只补没声明的元素。
 */
const GEOMETRY_NODES: SchemaNode[] = [
  { kind: 'custom', key: 'coordinate', label: '位置坐标', component: { kind: 'coordinate' } },
  { kind: 'custom', key: 'widthHeight', label: '宽高大小', component: { kind: 'widthHeight' } },
];
const MOTION_NODES: SchemaNode[] = [
  { kind: 'field', key: 'rotate', label: '旋转', control: { type: 'number', suffix: 'deg', step: 1 } },
  { kind: 'field', key: 'draggable', label: '允许拖动', control: { type: 'switch', defaultOn: true } },
];

/** 平铺 schema 里的全部 key（含分组、Tab 内），用于判断元素自己声明了哪些字段 */
function declaredKeys(nodes: SchemaNode[]): Set<string> {
  const out = new Set<string>();
  const walk = (list: SchemaNode[]) => {
    for (const n of list) {
      if (n.kind === 'field' || n.kind === 'custom') out.add(n.key);
      else if (n.kind === 'group') walk(n.children);
      else for (const t of n.children) walk(t.children);
    }
  };
  walk(nodes);
  return out;
}

/**
 * 字段字典项：`field` 是数据 key（写进模板的值），`text` 是面板上显示的名字。
 * 与参照的 `{ field, text }` 结构一致。
 */
export interface FieldOption {
  field: string;
  text?: string;
}

/**
 * 字段候选归一化。
 *
 * 允许直接给字符串（只有一个 key 没有中文名）或字典项；同 field 只保留第一项，
 * 空 field 丢弃。返回项一定带 text，便于直接当 option 文案。
 */
export function normalizeFields(
  list: readonly (string | FieldOption)[] | undefined,
): Required<FieldOption>[] {
  const out: Required<FieldOption>[] = [];
  const seen = new Set<string>();
  for (const item of list ?? []) {
    const field = typeof item === 'string' ? item : item.field;
    if (!field || seen.has(field)) continue;
    seen.add(field);
    const text = typeof item === 'string' ? item : (item.text?.trim() || item.field);
    out.push({ field, text });
  }
  return out;
}

export interface PropertyPanelOptions {
  registry: ElementRegistry;
  stack: CommandStack;
  /**
   * 字段名控件的候选。
   *
   * 传字符串数组时显示的就是 key；传字典项时下拉显示 `text`、写回 `field`，
   * 「字段名」下拉因此可以是中文名（参照的模板字段字典就是这个结构）。
   */
  dataFields: Array<string | FieldOption>;
  /** 字体候选列表，font 控件用 datalist 呈现 */
  fontList?: string[];
  /** 运行时 schema 改写：隐藏/重写/新增属性项 */
  schemaOverrides?: SchemaOverrides;
  /**
   * 图片选择回调。
   * 不选时属性面板内置「选文件 -> 压缩 -> base64 写回」；选了则把 File 交给外部，
   * 外部用 return 或 ctx.setUrl 回填地址。详见 ImagePickHandler。
   */
  onImageChoose?: ImagePickHandler;
  /** 图片压缩默认参数（maxEdge/quality/outputType），无回调或 ctx.toDataUrl() 时生效 */
  imageCompressOptions?: ImageCompressOptions;
  /** 图片压缩/外部处理失败时通知外部（否则只 console.error） */
  onImageError?: (error: unknown) => void;
  /** 属性面板删除按钮 -> 交给画布执行（负责选中态与相邻选中） */
  onDelete?: (handle: ElementHandle) => void;
  /** 多选批量改属性：外层用 MultiSetOptionCommand 落盘 */
  onBatchChange?: (key: string, value: unknown, target: OptionTarget) => void;
  /** number 输入过程中轻量预览画布（不写文档、不进撤销栈） */
  onLivePreview?: (key: string, value: number) => void;
  /** 输入无效时撤销轻量预览，回到文档当前状态 */
  onCancelPreview?: () => void;
  /** 列属性编辑目标变化 -> 通知画布高亮对应表头单元格（key 为表格元素 key，cell 为空表示清除） */
  onColumnFocus?: (key: string, cell: TableHeaderCell | null) => void;
}

export class PropertyPanel {
  readonly el: HTMLDivElement;
  private current: ElementHandle | null = null;
  private currentAll: ElementHandle[] = [];
  /** 图片选择序号：异步回填时用于判定用户是否已切换选中元素 */
  private imagePickSeq = 0;
  /** 当前选中的表头单元格坐标（`columns[row][col]`，列属性面板编辑目标） */
  private selectedCell: TableHeaderCell | null = null;
  /** 当前激活的 Tab 序号（schema 里有 tabs 时用） */
  private activeTab = 0;
  /** 未选中元素时展示的面板序号（页码/水印/页眉页脚线等页面属性） */
  private activePanelIndex = 0;

  constructor(
    private doc: DesignerDocument,
    private opts: PropertyPanelOptions,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'hp-designer-props';
  }

  /** 选中元素变化时重绘面板；传数组表示多选批量面板 */
  show(handle: ElementHandle | null | ElementHandle[]): void {
    const nextAll = Array.isArray(handle) ? handle : handle ? [handle] : [];
    const next = Array.isArray(handle)
      ? (handle.length ? nextAll[nextAll.length - 1]! : null)
      : handle;

    // 同一批元素重复 show（属性写回、拖动/缩放落盘都经 doc.onChange 走到这里）时
    // 保留 Tab 与列选中；只在选中集合真的变了才重置，否则改个属性就被甩回第 0 个 Tab。
    const prev = new Set(this.currentAll.map((h) => h.element));
    const same =
      nextAll.length === prev.size && nextAll.every((h) => prev.has(h.element));

    this.currentAll = nextAll;
    this.current = next;
    if (!same) {
      this.selectedCell = null;
      this.activeTab = 0;
    }
    this.notifyColumnFocus();
    this.render();
  }

  /** 未选中元素时展示当前页面的页面级设置 */
  showPanel(index: number): void {
    this.activePanelIndex = index;
    this.current = null;
    this.currentAll = [];
    this.notifyColumnFocus();
    this.render();
  }

  /**
   * 选中画布上的某个表头单元格（点表头调用）：只记录列焦点并高亮，
   * 不切换 Tab（列属性 Tab 由用户自己点）。坐标是 `columns[row][col]`，
   * 合并表头（colspan/rowspan）也能作为独立单元格被选中和编辑。
   */
  selectColumnCell(cell: TableHeaderCell | null): void {
    this.selectedCell = cell;
    // 取消单元格选择后「列」Tab 会消失；当时正停在列 Tab 上就回落到基础 Tab
    if (!cell && this.activeTab > 0) this.activeTab = 0;
    this.notifyColumnFocus();
    this.render();
  }

  /** 选中叶子列（点列列表 / 右键插入删除后调用）：换算成最后一行的表头单元格 */
  selectColumn(index: number): void {
    if (index < 0) {
      this.selectedCell = null;
    } else {
      const columns = (this.current?.element.options as Record<string, unknown> | undefined)?.columns;
      const rows = columnsOfRows(columns);
      this.selectedCell = { row: Math.max(0, rows.length - 1), col: index };
    }
    this.notifyColumnFocus();
    this.render();
  }

  /** 把当前列编辑目标同步给画布（画布据此高亮对应表头单元格） */
  private notifyColumnFocus(): void {
    if (!this.opts.onColumnFocus) return;
    if (!this.selectedCell || !this.current) {
      this.opts.onColumnFocus('', null);
    } else {
      this.opts.onColumnFocus(this.current.key, this.selectedCell);
    }
  }

  set onColumnFocus(cb: PropertyPanelOptions['onColumnFocus']) {
    this.opts.onColumnFocus = cb;
  }

  set onBatchChange(cb: PropertyPanelOptions['onBatchChange']) {
    this.opts.onBatchChange = cb;
  }

  set onLivePreview(cb: PropertyPanelOptions['onLivePreview']) {
    this.opts.onLivePreview = cb;
  }

  set onCancelPreview(cb: PropertyPanelOptions['onCancelPreview']) {
    this.opts.onCancelPreview = cb;
  }

  /**
   * 画布拖动/resize/旋转时同步输入框显示。
   * 只改 DOM 值，不 render（否则会打断正在拖动的画布与保留的 Tab/列状态）。
   * 正在编辑的输入框不覆盖，避免 "12." 这类中间态被格式化掉。
   */
  updateLiveValues(values: Partial<Record<'left' | 'top' | 'width' | 'height' | 'rotate', number>>): void {
    for (const key of LIVE_GEOMETRY_KEYS) {
      const value = values[key as keyof typeof values];
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const input = this.el.querySelector<HTMLInputElement>(`input[data-prop-key="${key}"]`);
      if (!input || input === document.activeElement) continue;
      input.value = String(Math.round(value * 100) / 100);
    }
  }

  setFontList(fonts: string[]): void {
    this.opts.fontList = fonts;
    this.render();
  }

  /** 运行时替换字段名候选（换打印数据 / 换字段字典后刷新下拉） */
  setDataFields(fields: Array<string | FieldOption>): void {
    this.opts.dataFields = fields;
    this.render();
  }

  render(): void {
    const handle = this.current;
    if (this.currentAll.length > 1) {
      this.renderMulti();
      return;
    }
    if (!handle) {
      this.renderPanelSettings();
      return;
    }

    const def = this.opts.registry.get(String(handle.element.printElementType?.type ?? ''));
    this.el.innerHTML = `<div class="hp-designer-pane-title">属性</div>
      <div class="hp-designer-props-type">${escapeText(def?.name ?? handle.element.printElementType?.type ?? '')}</div>`;

    const schema = applySchemaOverride(
      String(handle.element.printElementType?.type ?? ''),
      def?.schema ?? [],
      this.opts.schemaOverrides,
    );

    const tabsNode = schema.find((n) => n.kind === 'tabs') as
      | Extract<SchemaNode, { kind: 'tabs' }>
      | undefined;

    if (tabsNode) {
      // 激活 Tab 完全由用户点击决定；选中表格列不再强制跳到列属性 Tab。
      // 「列」Tab 与参照一致：只有选中了表头单元格才出现
      // （hiprint option panel: tabs.filter(item => item.list.length || idx == 2 && customOptionsInput)），
      // 没选列时整块列属性都不该占位。
      const allTabs = tabsNode.children;
      const visible = allTabs
        .map((tab, i) => ({ tab, i }))
        .filter(({ tab }) => !(tab.title === '列' && !this.selectedCell));
      const active = visible.some((v) => v.i === this.activeTab) ? this.activeTab : (visible[0]?.i ?? 0);
      this.activeTab = active;
      const activePos = visible.findIndex((v) => v.i === active);

      const bar = document.createElement('div');
      bar.className = 'hp-designer-tabs';
      for (const item of visible) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hp-designer-tab' + (item.i === active ? ' is-active' : '');
        b.textContent = item.tab.title;
        b.addEventListener('click', () => {
          this.activeTab = item.i;
          this.render();
        });
        bar.appendChild(b);
      }
      this.el.appendChild(bar);

      const body = document.createElement('div');
      body.className = 'hp-designer-tab-body hp-designer-grid';
      // 位置坐标/宽高大小由元素 schema 声明（参照把它们放在「基础」Tab 首屏），
      // 元素自己没声明时才兜底补上；旋转角度在「样式」Tab，不再是「高级」里的独立项。
      const tab = allTabs[active]!;
      const declared = declaredKeys(allTabs.flatMap((t) => t.children));
      const leading: SchemaNode[] = [];
      if (activePos === 0 && !declared.has('coordinate')) leading.push(...GEOMETRY_NODES);
      const children = [...leading, ...tab.children];
      for (const node of children) body.appendChild(this.groupNode(node, handle));
      this.el.appendChild(body);
    } else {
      // 非 Tab 结构的扩展元素：几何控件仍按同一套复合控件呈现
      const grid = document.createElement('div');
      grid.className = 'hp-designer-grid';
      grid.appendChild(this.groupNode(
        { kind: 'group', title: '位置与尺寸', children: [...GEOMETRY_NODES, ...MOTION_NODES] },
        handle,
      ));
      for (const node of schema) {
        grid.appendChild(this.groupNode(node, handle));
      }
      this.el.appendChild(grid);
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

  /** 页面级设置：页眉/页脚线、自动页码、水印都是 panel 属性，不是元素 */
  private renderPanelSettings(): void {
    const panel = this.doc.panelAt(this.activePanelIndex);
    if (!panel) {
      this.el.innerHTML = `<div class="hp-designer-pane-title">页面设置</div>
        <div class="hp-designer-props-empty">当前模板没有页面</div>`;
      return;
    }
    const bag = panel as unknown as Record<string, unknown>;
    const wm = (panel.watermarkOptions ?? {}) as Record<string, unknown>;
    const layoutOpts = (panel.panelLayoutOptions ?? {}) as Record<string, unknown>;
    const val = (key: string, fallback: unknown = '') => {
      const v = bag[key];
      return v === undefined || v === null ? String(fallback) : String(v);
    };
    const wmVal = (key: string, fallback: unknown = '') => {
      const v = wm[key];
      return v === undefined || v === null ? String(fallback) : String(v);
    };
    const loVal = (key: string, fallback: unknown = '') => {
      const v = layoutOpts[key];
      return v === undefined || v === null ? String(fallback) : String(v);
    };
    // fontSize 存的是 CSS 长度（如 '14px'），滑块只显示数值部分
    const wmFontSize = parseInt(wmVal('fontSize', '14'), 10) || 14;
    const wmNum = (key: string, fallback: number) => {
      const n = Number(wm[key]);
      return Number.isFinite(n) ? n : fallback;
    };
    // 水印颜色（fillStyle）拆成 #rrggbb + 透明度百分比，供原生拾色器与透明度输入回显
    const parseWmColor = (raw: string): { hex: string; alphaPct: number } => {
      const s = raw.trim();
      const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(s);
      if (m) {
        const hex = '#' + m.slice(1, 4).map((n) =>
          Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, '0')).join('');
        const alpha = m[4] === undefined ? 1 : Number(m[4]);
        return { hex, alphaPct: Math.round(Math.max(0, Math.min(1, alpha)) * 100) };
      }
      if (/^#[0-9a-f]{6}$/i.test(s)) return { hex: s.toLowerCase(), alphaPct: 100 };
      if (/^#[0-9a-f]{3}$/i.test(s)) return { hex: '#' + [...s.slice(1)].map((c) => c + c).join(''), alphaPct: 100 };
      return { hex: '#b8b8b8', alphaPct: 30 };
    };
    const wmColor = parseWmColor(wmVal('fillStyle', 'rgba(184, 184, 184, 0.3)'));
    // 与参照设计器一致：水印数值用滑块（range）+ 当前值显示
    const rangeRow = (key: string, label: string, value: number, min: number, max: number, suffix = '') => {
      const v = Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : min;
      return `<div class="hp-designer-field"><label>${label}</label><div class="hp-designer-range"><input type="range" min="${min}" max="${max}" step="1" value="${v}" data-wm-key="${key}"><span data-wm-show="${key}" data-wm-suffix="${suffix}">${v}${suffix ? ` ${suffix}` : ''}</span></div></div>`;
    };
    // 与参照设计器一致：字体颜色用拾色器（含透明度）
    const colorRow = `<div class="hp-designer-field"><label>字体颜色</label><div class="hp-designer-color">
        <input type="color" data-wm-color value="${wmColor.hex}">
        <input type="number" min="0" max="100" step="1" data-wm-alpha value="${wmColor.alphaPct}"><span>%</span>
      </div></div>`;
    const numRow = (key: string, label: string, value: string, suffix: string, watermark = false, attrs = '') =>
      `<div class="hp-designer-field"><label>${label}</label><div class="hp-designer-num"><input type="number" step="0.5"${attrs ? ` ${attrs}` : ''} value="${escapeText(value)}" ${watermark ? `data-wm-key="${key}"` : `data-panel-key="${key}"`}><span>${suffix}</span></div></div>`;
    const textRow = (key: string, label: string, value: string, watermark = false, placeholder = '') =>
      `<div class="hp-designer-field"><label>${label}</label><input type="text" value="${escapeText(value)}" placeholder="${escapeText(placeholder)}" ${watermark ? `data-wm-key="${key}"` : `data-panel-key="${key}"`}></div>`;
    // 文本枚举下拉（与 0/1 布尔下拉区分：data-panel-kind="string" 写回原始字符串）
    const selectRow = (key: string, label: string, value: string, options: Array<[string, string]>, title = '') =>
      `<div class="hp-designer-field"${title ? ` title="${escapeText(title)}"` : ''}><label${title ? ` title="${escapeText(title)}"` : ''}>${label}</label><select data-panel-key="${key}" data-panel-kind="string">
        ${options.map(([v, t]) => `<option value="${escapeText(v)}"${value === v ? ' selected' : ''}>${escapeText(t)}</option>`).join('')}
      </select></div>`;
    // 与参照设计器一致：标签「显示页码」，选项「显示 / 隐藏」（写回仍是 paperNumberDisabled 布尔值）
    const showNumberRow = (value: string) => {
      const hidden = value === 'true' || value === '1';
      return `<div class="hp-designer-field"><label>显示页码</label><select data-panel-key="paperNumberDisabled">
        <option value="0"${hidden ? '' : ' selected'}>显示</option>
        <option value="1"${hidden ? ' selected' : ''}>隐藏</option>
      </select></div>`;
    };
    // 与参照设计器一致：标签「页码续排」，选项「续排 / 重排」（写回仍是 paperNumberContinue 布尔值）
    const contRow = (value: string) => {
      const reset = value === 'false' || value === '0' || value === 'reset';
      return `<div class="hp-designer-field"><label>页码续排</label><select data-panel-key="paperNumberContinue">
        <option value="1"${reset ? '' : ' selected'}>续排</option>
        <option value="0"${reset ? ' selected' : ''}>重排</option>
      </select></div>`;
    };
    // 偶数页页码切换（参照为打印参数 paperNumberToggleInEven，这里同时提供面板开关并存进面板字段）
    const evenRow = (value: string) => {
      const on = value === 'true' || value === '1';
      return `<div class="hp-designer-field"><label>偶数页切换</label><select data-panel-key="paperNumberToggleInEven">
        <option value="0"${on ? '' : ' selected'}>否</option>
        <option value="1"${on ? ' selected' : ''}>是</option>
      </select></div>`;
    };
    // 水印时间：参照是勾选框
    const checkRow = (key: string, label: string, value: string) => {
      const checked = value === 'true' || value === '1';
      return `<div class="hp-designer-field"><label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" data-wm-key="${key}"${checked ? ' checked' : ''} style="width:16px;height:16px;margin:0;flex:0 0 auto">${label}</label></div>`;
    };
    // 时间格式选项与参照设计器一致；空串表示默认 YYYY-MM-DD HH:mm
    const TIME_FORMATS = ['YYYY-MM-DD HH:mm:ss', 'YYYY-MM-DD HH:mm', 'YYYY-MM-DD HH', 'YYYY-MM-DD', 'YYYY-MMMM', 'YYYY-MM', 'YYYY'];
    const formatRow = (value: string) =>
      `<div class="hp-designer-field"><label>时间格式</label><select data-wm-key="format">
        <option value=""${!value ? ' selected' : ''}>默认（YYYY-MM-DD HH:mm）</option>
        ${TIME_FORMATS.map((f) => `<option value="${f}"${value === f ? ' selected' : ''}>${f}</option>`).join('')}
      </select></div>`;

    this.el.innerHTML = `<div class="hp-designer-pane-title">页面设置（第 ${this.activePanelIndex + 1} 页）</div>
      <div class="hp-designer-props-empty" style="padding:8px">未选中元素，修改的是整页属性</div>
      <div class="hp-designer-field-group"><div class="hp-designer-field-group-title">▾ 纸张</div>
        <div class="hp-designer-grid">
          ${numRow('width', '宽', val('width', 210), 'mm')}
          ${numRow('height', '高', val('height', 297), 'mm')}
          ${numRow('paperHeader', '页眉线', val('paperHeader'), 'pt')}
          ${numRow('paperFooter', '页脚线', val('paperFooter'), 'pt')}
        </div>
        <div class="hp-designer-grid">
          ${selectRow('fontFamily', '字体', val('fontFamily'), [['', '默认'], ['SimSun', '宋体'], ['Microsoft YaHei', '微软雅黑']])}
          ${selectRow('orient', '纸张方向', val('orient'), [['', '默认'], ['1', '纵向'], ['2', '横向']], '仅自定义纸质有效')}
        </div>
      </div>
      <div class="hp-designer-field-group"><div class="hp-designer-field-group-title">▾ 分页与页尾</div>
        <div class="hp-designer-grid">
          ${selectRow('panelPaperRule', '打印规则', val('panelPaperRule'), [['', '默认'], ['odd', '保持奇数'], ['even', '保持偶数']])}
          ${selectRow('panelPageRule', '分页规则', val('panelPageRule'), [['', '默认'], ['none', '不分页']])}
          ${numRow('firstPaperFooter', '首页页尾', val('firstPaperFooter'), 'pt')}
          ${numRow('evenPaperFooter', '偶数页页尾', val('evenPaperFooter'), 'pt')}
          ${numRow('oddPaperFooter', '奇数页页尾', val('oddPaperFooter'), 'pt')}
          ${numRow('lastPaperFooter', '尾页页尾', val('lastPaperFooter'), 'pt')}
          ${numRow('leftOffset', '左偏移', val('leftOffset'), 'pt')}
          ${numRow('topOffset', '顶部偏移', val('topOffset'), 'pt')}
        </div>
      </div>
      <div class="hp-designer-field-group"><div class="hp-designer-field-group-title">▾ 面板排列</div>
        <div class="hp-designer-grid">
          ${selectRow('panelLayoutOptions.layoutType', '排列方式', loVal('layoutType', 'column'), [['column', '纵向'], ['row', '横向']])}
          ${numRow('panelLayoutOptions.layoutRowGap', '垂直间距', loVal('layoutRowGap'), 'mm')}
          ${numRow('panelLayoutOptions.layoutColumnGap', '水平间距', loVal('layoutColumnGap'), 'mm')}
        </div>
      </div>
      <div class="hp-designer-field-group"><div class="hp-designer-field-group-title">▾ 页码</div>
        <div class="hp-designer-grid">
          ${showNumberRow(val('paperNumberDisabled', false))}
          ${contRow(val('paperNumberContinue', true))}
        </div>
        ${textRow('paperNumberFormat', '页码格式', val('paperNumberFormat'), false, DEFAULT_PAGE_NUMBER_FORMAT)}
        <div class="hp-designer-grid">
          ${numRow('paperNumberLeft', '距左', val('paperNumberLeft'), 'pt')}
          ${numRow('paperNumberTop', '距顶', val('paperNumberTop'), 'pt')}
        </div>
        <div class="hp-designer-grid">
          ${evenRow(val('paperNumberToggleInEven', false))}
        </div>
      </div>
      <div class="hp-designer-field-group"><div class="hp-designer-field-group-title">▾ 水印</div>
        ${textRow('content', '水印内容', wmVal('content'), true)}
        ${colorRow}
        <div class="hp-designer-grid">
          ${rangeRow('fontSize', '字体大小', wmFontSize, 10, 80, 'px')}
          ${rangeRow('rotate', '旋转角度', wmNum('rotate', 25), 0, 180, '°')}
          ${rangeRow('width', '水平密度', wmNum('width', 200), 100, 800, 'px')}
          ${rangeRow('height', '垂直密度', wmNum('height', 200), 100, 800, 'px')}
        </div>
        ${checkRow('timestamp', '水印时间', wmVal('timestamp', false))}
        ${formatRow(wmVal('format'))}
      </div>`;

    const parse = (input: HTMLInputElement | HTMLSelectElement, key = ''): unknown => {
      if (input instanceof HTMLSelectElement) {
        // 文本枚举：水印时间格式，以及页面设置里带 data-panel-kind="string" 的下拉
        if (key === 'format' || input.dataset.panelKind === 'string') return input.value;
        // 其余下拉是 0/1 布尔开关
        return input.value === '1';
      }
      if (input instanceof HTMLInputElement && input.type === 'checkbox') return input.checked;
      const raw = input.value;
      if (input instanceof HTMLInputElement && (input.type === 'number' || input.type === 'range')) {
        const n = parseFloat(raw);
        return Number.isFinite(n) ? n : undefined;
      }
      return raw;
    };
    this.el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-panel-key]').forEach((input) => {
      input.addEventListener('change', () => {
        const key = input.dataset.panelKey!;
        const rawValue = parse(input);
        const emptied = input instanceof HTMLInputElement
          && (input.type === 'number' || input.type === 'range')
          && input.value.trim() === '';
        // 可选字段清空（或文本枚举选回「默认」）表示「未设置」：写回 undefined 删除该字段
        const value = rawValue === '' ? undefined : rawValue;
        if (value === undefined && !emptied && rawValue !== '') return;
        if (key.startsWith('panelLayoutOptions.')) {
          const sub = key.slice('panelLayoutOptions.'.length);
          const cur = { ...((this.doc.panelAt(this.activePanelIndex)?.panelLayoutOptions ?? {}) as Record<string, unknown>) };
          if (value === undefined) delete cur[sub];
          else cur[sub] = value;
          this.opts.stack.execute(new SetPanelOptionsCommand(this.doc, panel, { panelLayoutOptions: cur }));
          return;
        }
        this.opts.stack.execute(new SetPanelOptionsCommand(this.doc, panel, { [key]: value }));
      });
    });
    this.el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-wm-key]').forEach((input) => {
      input.addEventListener('change', () => {
        const key = input.dataset.wmKey!;
        let value = parse(input, key);
        if (value === undefined) return;
        // fontSize 以 CSS 长度字符串存储（如 '14px'），与参照模板一致
        if (key === 'fontSize') value = `${value}px`;
        this.opts.stack.execute(new SetPanelOptionsCommand(this.doc, panel, {
          watermarkOptions: { ...wm, [key]: value },
        }));
      });
    });
    // 滑块拖动过程实时更新旁边的当前值（松手 change 才写回模板）
    this.el.querySelectorAll<HTMLInputElement>('input[type="range"][data-wm-key]').forEach((input) => {
      input.addEventListener('input', () => {
        const show = this.el.querySelector<HTMLElement>(`[data-wm-show="${input.dataset.wmKey}"]`);
        if (!show) return;
        const suffix = show.dataset.wmSuffix ?? '';
        show.textContent = `${input.value}${suffix ? ` ${suffix}` : ''}`;
      });
    });
    // 字体颜色：原生拾色器 + 透明度百分比，合并写回 rgba(...)
    const colorInput = this.el.querySelector<HTMLInputElement>('[data-wm-color]');
    const alphaInput = this.el.querySelector<HTMLInputElement>('[data-wm-alpha]');
    const commitColor = () => {
      if (!colorInput || !alphaInput) return;
      const pct = parseFloat(alphaInput.value);
      if (!Number.isFinite(pct)) return;
      const hex = /^#[0-9a-f]{6}$/i.test(colorInput.value) ? colorInput.value : '#b8b8b8';
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      const a = Math.max(0, Math.min(100, pct)) / 100;
      const fillStyle = `rgba(${r}, ${g}, ${b}, ${parseFloat(a.toFixed(2))})`;
      this.opts.stack.execute(new SetPanelOptionsCommand(this.doc, panel, {
        watermarkOptions: { ...wm, fillStyle },
      }));
    };
    colorInput?.addEventListener('change', commitColor);
    alphaInput?.addEventListener('change', commitColor);
  }

  set onDelete(cb: ((handle: ElementHandle) => void) | undefined) {
    this.opts.onDelete = cb;
  }

  /** 多选批量面板：只显示共有属性，改动经 onBatchChange 写回每个元素 */
  private renderMulti(): void {
    const n = this.currentAll.length;
    this.el.innerHTML = `<div class="hp-designer-pane-title">属性（${n} 个元素）</div>
      <div class="hp-designer-props-empty" style="padding:8px">批量修改会应用到全部 ${n} 个元素</div>`;

    const batchFields: Array<{ key: string; label: string; control: Control }> = [
      { key: 'fontSize', label: '字号', control: { type: 'number', step: 1, suffix: 'pt' } },
      { key: 'color', label: '颜色', control: { type: 'color' } },
      { key: 'fontFamily', label: '字体', control: { type: 'font' } },
      { key: 'left', label: 'X', control: { type: 'number', step: 0.5, suffix: 'pt' } },
      { key: 'top', label: 'Y', control: { type: 'number', step: 0.5, suffix: 'pt' } },
    ];
    const box = document.createElement('div');
    box.className = 'hp-designer-field-group';
    for (const f of batchFields) {
      const row = document.createElement('div');
      row.className = 'hp-designer-field';
      const lab = document.createElement('label');
      lab.textContent = f.label;
      row.appendChild(lab);
      // 批量值取第一个元素的当前值作为占位（不改变元素）
      const first = this.currentAll[0]!.element.options as Record<string, unknown>;
      const control = this.controlOf(f.key, f.control, first[f.key], first, this.currentAll[0]!, true);
      row.appendChild(control);
      box.appendChild(row);
    }
    this.el.appendChild(box);

    const del = document.createElement('button');
    del.className = 'hp-designer-props-delete';
    del.textContent = `删除这 ${n} 个元素`;
    del.addEventListener('click', () => this.opts.onDelete?.(this.currentAll[0]!));
    this.el.appendChild(del);
  }

  private groupNode(node: SchemaNode, handle: ElementHandle): HTMLElement {
    if (node.kind === 'group') {
      const box = document.createElement('div');
      box.className = 'hp-designer-field-group';
      const h = document.createElement('div');
      h.className = 'hp-designer-field-group-title hp-designer-foldable';
      h.textContent = `▾ ${node.title}`;
      const children = document.createElement('div');
      children.className = 'hp-designer-field-group-body';
      for (const child of node.children) children.appendChild(this.groupNode(child, handle));
      let folded = false;
      h.addEventListener('click', () => {
        folded = !folded;
        h.textContent = `${folded ? '▸' : '▾'} ${node.title}`;
        children.style.display = folded ? 'none' : '';
      });
      box.appendChild(h);
      box.appendChild(children);
      return box;
    }
    if (node.kind === 'custom') {
      return this.customNodeOf(node, handle);
    }
    if (node.kind === 'tabs') {
      // 嵌在 group 里的 tabs：按普通分组渲染全部子项（顶层 tabs 已在 render() 里分页）
      const box = document.createElement('div');
      box.className = 'hp-designer-field-group';
      for (const tab of node.children) {
        for (const child of tab.children) box.appendChild(this.groupNode(child, handle));
      }
      return box;
    }

    // field
    const bag = this.bagOf(handle, node.key);
    let value = bag[node.key];
    if (node.key === 'rotate') {
      // 旧模板没有 rotate、只有 transform 时，按画布/打印同一口径兜底显示；
      // 一旦在面板编辑就写 rotate，之后以 rotate 为准。
      value = elementRotateOf(handle.element.options, String(handle.element.printElementType?.type ?? ''));
    }
    if (node.when && !node.when({ ...handle.element.options, ...handle.element.printElementType, ...bag })) {
      const hidden = document.createElement('div');
      hidden.style.display = 'none';
      return hidden;
    }

    const row = document.createElement('div');
    this.decorateRow(row, node);
    if (node.label) {
      // label 为空（如表格「列」Tab 的列属性面板）时不生成 label，
      // 否则空 label 仍占据 flex 定宽，把整行控件挤到右侧、左侧留白。
      const lab = document.createElement('label');
      lab.textContent = node.label ?? '';
      row.appendChild(lab);
    }
    row.appendChild(this.controlOf(node.key, node.control, value, bag, handle));
    return row;
  }

  /**
   * 字段行的 class：整行控件加 `is-row`，其余按两列栅格各占一半。
   * 元素也可以在自己的 schema 里用 `row: true` 显式要求整行。
   */
  /**
   * 给面板行加类与标记。
   *
   * `data-key` 是 schema 里的属性 key：属性矩阵要靠它把「目录里的属性」和
   * 「面板上真正渲染出来的那一行」对上，不然只能靠 label 猜（同名的 label 不止一个）。
   */
  private decorateRow(row: HTMLElement, node: SchemaNode): void {
    row.className = isFullRowNode(node) ? 'hp-designer-field is-row' : 'hp-designer-field';
    if ('key' in node && node.key) row.dataset.key = node.key;
  }

  /**
   * custom 节点按 component.kind 分发到具体编辑控件。
   * coordinate / widthHeight / transform 写回基础布局字段，dataType 写回结构化值，
   * optionsGroup 只标注分组入口 —— 对应字段仍由各自的 field 控件编辑。
   */
  private customNodeOf(node: Extract<SchemaNode, { kind: 'custom' }>, handle: ElementHandle): HTMLElement {
    const kind = (node.component as { kind?: string } | undefined)?.kind ?? '';
    if (kind === 'coordinate') return this.xyControl(node, handle, ['left', 'top'], ['X位置(左)', 'Y位置(上)'], 'coordinateSync');
    if (kind === 'widthHeight') return this.xyControl(node, handle, ['width', 'height'], ['宽', '高'], 'widthHeightSync', 0);
    if (kind === 'transform') return this.transformControl(node, handle);
    if (kind === 'dataType') return this.dataTypeControl(node, handle);
    if (kind === 'optionsGroup') {
      // 参照里「边框设置」只是本 Tab 的小节标题，具体属性紧随其后
      const section = document.createElement('div');
      section.className = 'hp-designer-field is-row hp-designer-section';
      const lab = document.createElement('label');
      lab.textContent = node.label ?? '';
      section.appendChild(lab);
      return section;
    }

    const box = document.createElement('div');
    this.decorateRow(box, node);
    if (node.label) {
      const lab = document.createElement('label');
      lab.textContent = node.label ?? '';
      box.appendChild(lab);
    }
    const tip = document.createElement('div');
    tip.className = 'hp-designer-code-tip';
    tip.textContent = '分组入口：对应属性在下方分组中编辑';
    box.appendChild(tip);
    return box;
  }

  /** 位置/宽高复合控件：两个输入框分别写回对应的基础字段，中间锁按钮控制两值同步 */
  private xyControl(
    node: Extract<SchemaNode, { kind: 'custom' }>,
    handle: ElementHandle,
    keys: [string, string],
    labels: [string, string],
    syncKey: string,
    min?: number,
  ): HTMLElement {
    const row = document.createElement('div');
    this.decorateRow(row, node);
    const lab = document.createElement('label');
    lab.textContent = node.label ?? '';
    row.appendChild(lab);

    const wrap = document.createElement('div');
    wrap.className = 'hp-designer-num';
    const bag = handle.element.options as Record<string, unknown>;
    const inputs: HTMLInputElement[] = [];
    let synced = bag[syncKey] === true;

    const lock = document.createElement('button');
    lock.type = 'button';
    lock.className = 'hp-designer-sync-lock';
    const paintLock = () => {
      lock.textContent = synced ? '🔗' : '🔓';
      lock.title = synced ? '同步' : '不同步';
    };
    paintLock();
    lock.addEventListener('click', () => {
      synced = !synced;
      paintLock();
      this.opts.stack.execute(new SetOptionCommand(this.doc, handle.element, syncKey, bag[syncKey], synced, 'options'));
      bag[syncKey] = synced;
    });

    keys.forEach((key, i) => {
      const input = document.createElement('input');
      input.type = 'number';
      input.step = '0.5';
      input.value = bag[key] === undefined || bag[key] === null ? '' : String(bag[key]);
      input.placeholder = labels[i];
      input.dataset.propKey = key;
      // 画布拖动/resize 时两个输入框都要跟着更新（updateLiveValues 按 data-prop-key 命中）
      input.addEventListener('change', () => {
        const raw = Number(input.value);
        if (input.value === '' || !Number.isFinite(raw)) return;
        // 宽/高不允许负值（min=0）；位置坐标不设 min，仍可为负。
        const n = min === undefined ? raw : Math.max(min, raw);
        if (String(n) !== input.value) input.value = String(n);
        this.opts.stack.execute(new SetOptionCommand(this.doc, handle.element, key, bag[key], n, 'options'));
        bag[key] = n;
        if (synced) {
          const other = inputs[1 - i]!;
          const otherKey = keys[1 - i];
          if (other.value !== input.value) {
            other.value = input.value;
            this.opts.stack.execute(new SetOptionCommand(this.doc, handle.element, otherKey, bag[otherKey], n, 'options'));
            bag[otherKey] = n;
          }
        }
      });
      inputs.push(input);
      wrap.appendChild(input);
      if (i === 0) wrap.appendChild(lock);
    });
    row.appendChild(wrap);
    return row;
  }

  /** 旋转角度：写回 transform，渲染层读取该字段绘制 */
  private transformControl(
    node: Extract<SchemaNode, { kind: 'custom' }>,
    handle: ElementHandle,
  ): HTMLElement {
    const row = document.createElement('div');
    this.decorateRow(row, node);
    const lab = document.createElement('label');
    lab.textContent = node.label ?? '';
    row.appendChild(lab);

    const bag = handle.element.options as Record<string, unknown>;
    const input = document.createElement('input');
    input.type = 'number';
    input.step = '1';
    input.value = bag.transform === undefined || bag.transform === null ? '' : String(bag.transform);
    input.dataset.propKey = 'transform';
    input.addEventListener('change', () => {
      const v = Number(input.value);
      if (input.value === '' || !Number.isFinite(v)) return;
      this.opts.stack.execute(new SetOptionCommand(this.doc, handle.element, 'transform', bag.transform, v, 'options'));
      bag.transform = v;
    });
    row.appendChild(input);
    return row;
  }

  /** 数据类型：{ dataType, format } 结构化写回，格式候选随类型切换 */
  /**
   * 数据类型 + 格式：两项各占半列，横行并排（参照里是一个整行容器内并排两个
   * `hiprint-option-item`，各自带 label）。外层用 display:contents 让两个 field
   * 直接成为栅格的单元，不额外产生一层盒子。
   */
  private dataTypeControl(
    node: Extract<SchemaNode, { kind: 'custom' }>,
    handle: ElementHandle,
  ): HTMLElement {
    const holder = document.createElement('div');
    holder.className = 'hp-designer-split';

    const bag = handle.element.options as Record<string, unknown>;
    const raw = bag.dataType;
    const cur = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const kind = String(cur.dataType ?? '');

    const sel = document.createElement('select');
    for (const [label, value] of [['默认', ''], ['日期时间', 'datetime'], ['布尔', 'boolean']]) {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = label;
      sel.appendChild(o);
    }
    sel.value = kind;

    let formatInput: HTMLInputElement | HTMLSelectElement | null = null;
    let commit = () => {};

    /**
     * 格式控件随数据类型切换，与参照一致：
     *   日期时间 → 下拉（预设日期格式）；布尔 → 文本框（true:false）；默认 → 只有「默认」的下拉
     */
    const buildFormat = (type: string, value: unknown): HTMLInputElement | HTMLSelectElement => {
      if (type === 'boolean') {
        const input = document.createElement('input');
        input.type = 'text';
        input.placeholder = 'true:false';
        input.value = value === undefined || value === null ? '' : String(value);
        input.addEventListener('change', () => commit());
        return input;
      }
      const select = document.createElement('select');
      const add = (text: string, v: string) => {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = text;
        select.appendChild(o);
      };
      add('默认', '');
      if (type === 'datetime') for (const f of DATETIME_FORMATS) add(f, f);
      select.value = value === undefined || value === null ? '' : String(value);
      select.addEventListener('change', () => commit());
      return select;
    };

    commit = () => {
      const next = {
        dataType: sel.value || undefined,
        format: formatInput && formatInput.value ? formatInput.value : undefined,
      };
      this.opts.stack.execute(new SetOptionCommand(this.doc, handle.element, 'dataType', bag.dataType, next, 'options'));
      bag.dataType = next;
    };

    formatInput = buildFormat(kind, cur.format);
    sel.addEventListener('change', () => {
      // 换类型时清空格式并重建对应控件（日期格式表 / 布尔文本 / 空）
      const next = buildFormat(sel.value, '');
      if (formatInput) formatInput.replaceWith(next);
      formatInput = next;
      commit();
    });

    const typeField = document.createElement('div');
    typeField.className = 'hp-designer-field';
    const typeLab = document.createElement('label');
    typeLab.textContent = node.label ?? '数据类型';
    typeField.append(typeLab, sel);

    const fmtField = document.createElement('div');
    fmtField.className = 'hp-designer-field';
    const fmtLab = document.createElement('label');
    fmtLab.textContent = '格式';
    fmtField.append(fmtLab, formatInput);

    holder.append(typeField, fmtField);
    return holder;
  }

  private bagOf(handle: ElementHandle, key: string): Record<string, unknown> {
    return bagForTarget(handle.element, optionTargetOf(handle.element, key));
  }

  private controlOf(
    key: string,
    control: Control,
    value: unknown,
    bag: Record<string, unknown>,
    handle: ElementHandle,
    batch = false,
  ): HTMLElement {
    // 与 bagOf 同源：值在 options 就写回 options（template7 等官方模板），
    // 值在 printElementType 才写 typeOptions。否则回显出来的函数一编辑就写错地方。
    const target: OptionTarget = optionTargetOf(handle.element, key);
    const commit = (v: unknown) => {
      if (batch) {
        this.opts.onBatchChange?.(key, v, target);
        return;
      }
      this.opts.stack.execute(new SetOptionCommand(this.doc, handle.element, key, bag[key], v, target));
      bag[key] = v;
    };

    switch (control.type) {
      case 'text':
        // 图片地址：输入框 + 选文件按钮（默认压缩写回，或交给外部回调回填）
        if (key === 'src') {
          return this.imageSrcControlOf(
            value,
            'placeholder' in control ? control.placeholder : undefined,
            handle,
            commit,
          );
        }
      // falls through
      case 'textarea':
      case 'code': {
        const isCode = control.type === 'code';
        const input = isCode
          ? document.createElement('textarea')
          : control.type === 'textarea'
            ? document.createElement('textarea')
            : document.createElement('input');
        if (input instanceof HTMLInputElement) input.type = 'text';
        if ('placeholder' in control && control.placeholder) {
          input.placeholder = control.placeholder;
        }
        (input as HTMLTextAreaElement).value = value === undefined ? '' : String(value);
        if (control.type === 'textarea') {
          // 文本内容（title 字段）用多行编辑
          input.classList.add('hp-designer-textarea');
          if (input instanceof HTMLTextAreaElement) input.rows = 3;
        }
        if (isCode) {
          input.classList.add('hp-designer-code');
          if (input instanceof HTMLTextAreaElement) input.rows = 5;
          input.spellcheck = false;
        }
        input.addEventListener('change', () => {
          let v: string = input.value;
          if (isCode) {
            const err = codeChangeError(v);
            if (err) {
              input.classList.add('is-error');
              input.title = err;
              return; // 代码不合法不写回，错误定位到该字段
            }
            input.classList.remove('is-error');
            input.title = control.signature;
          }
          commit(v);
        });
        // 示例函数占位 + 双击空输入框填入（change 已绑定，dispatch 可正常写回）
        if (isCode && input instanceof HTMLTextAreaElement) applyCodeExample(input, key, control.signature);
        return input;
      }
      case 'number': {
        const input = document.createElement('input');
        input.type = 'number';
        if (control.min !== undefined) input.min = String(control.min);
        if (control.max !== undefined) input.max = String(control.max);
        if (control.step !== undefined) input.step = String(control.step);
        input.value = value === undefined || value === null ? '' : String(value);
        // 画布拖动/resize 时按 key 回写输入框；列属性/普通数值字段不会命中，互不影响。
        input.dataset.propKey = key;
        const live = !batch && LIVE_GEOMETRY_KEYS.has(key);
        if (live) {
          input.addEventListener('input', () => {
            const n = Number(input.value);
            if (input.value === '' || !Number.isFinite(n)) return;
            this.opts.onLivePreview?.(key, n);
          });
        }
        const wrap = document.createElement('div');
        wrap.className = 'hp-designer-num';
        wrap.appendChild(input);
        if (control.suffix) {
          const s = document.createElement('span');
          s.textContent = control.suffix;
          wrap.appendChild(s);
        }
        input.addEventListener('change', () => {
          let n = Number(input.value);
          if (input.value === '') {
            // 几何字段清空会破坏元素尺寸，保持原值；普通数值字段清空写 undefined 回默认（参照 getValue 空返回 undefined）
            if (live) this.opts.onCancelPreview?.();
            else commit(undefined);
            return;
          }
          if (!Number.isFinite(n)) {
            if (live) this.opts.onCancelPreview?.();
            return;
          }
          // 面板直接输入旋转角同样受「不允许越界」约束：按当前元素外接框夹到纸内，
          // 输入框回显实际生效角度（起始已越界时保持原角度）。
          if (key === 'rotate' && !batch && !this.doc.willOutOfBounds) {
            const o = handle.element.options as Record<string, unknown>;
            const numOf = (k: string, d: number): number => {
              const raw = o[k];
              const x = typeof raw === 'string' ? parseFloat(raw) : (raw as number);
              return Number.isFinite(x) ? x : d;
            };
            const prev = elementRotateOf(handle.element.options, String(handle.element.printElementType?.type ?? ''));
            n = clampRotationToPaper({
              left: numOf('left', 0), top: numOf('top', 0),
              width: numOf('width', 100), height: numOf('height', 20),
            }, n, prev, handle.panel);
            input.value = String(n);
          }
          commit(n);
        });
        return wrap;
      }
      case 'select': {
        const sel = document.createElement('select');
        fillSelectOptions(sel, control);
        // 当前值不在档位里（模板里手写了非档位值，如 fontSize=12.5）：
        // prepend 一个 option 保留原值，
        // 否则 sel.value 落空会把用户模板的值悄悄显示成第一项、一改就丢原值。
        // 这个增强对所有 select 都安全：仅在值确实不在列表里时才插入。
        const currentStr = value === undefined || value === null ? '' : String(value);
        if (currentStr !== '' && !control.options.some((o) => String(o.value) === currentStr)) {
          const extra = document.createElement('option');
          extra.value = currentStr;
          extra.textContent = `${currentStr}（自定义）`;
          sel.insertBefore(extra, sel.firstChild);
        }
        sel.value = currentStr;
        sel.addEventListener('change', () => {
          const raw = control.options.find((x) => String(x.value) === sel.value)?.value ?? sel.value;
          // 空值项（value=""）= 未设置：commit undefined，让渲染回到元素默认，
          // 空选项返回 undefined。
          const typed = selectCommitValue(control, raw);
          commit(typed === '' ? undefined : typed);
        });
        return sel;
      }
      case 'color': {
        // 原生 input[type=color] 永远有值，没法表达「未设置」：用户点开拾色器只能换色、
        // 不能清空，删了值也会被浏览器回填成黑色。补一个「清空」按钮把 undefined 写回。
        // 渲染侧对颜色一律 `?? 默认色`，保存时 JSON.stringify 会丢掉 undefined 键，
        // 于是清空 = 回落到默认色（而不是硬塞一个黑色，也不是透明）。
        const wrap = document.createElement('div');
        wrap.className = 'hp-designer-color';
        const input = document.createElement('input');
        input.type = 'color';
        const hasColor = typeof value === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
        input.value = hasColor ? value : '#000000';
        if (!hasColor) input.classList.add('is-empty');
        input.title = hasColor ? String(value) : '默认（未设置颜色）';
        input.addEventListener('change', () => commit(input.value));
        const clear = document.createElement('button');
        clear.type = 'button';
        clear.className = 'hp-designer-color-clear';
        clear.textContent = '清空';
        clear.title = '清空颜色，回落到默认色';
        clear.disabled = !hasColor;
        clear.addEventListener('click', () => commit(undefined));
        wrap.append(input, clear);
        return wrap;
      }
      case 'switch': {
        const wrap = document.createElement('label');
        wrap.className = 'hp-designer-switch';
        const input = document.createElement('input');
        input.type = 'checkbox';
        // undefined 视为默认态：defaultOn=true 的字段（如 draggable）显示勾选
        input.checked = value === undefined
          ? control.defaultOn === true
          : (value === true || value === 'true');
        input.addEventListener('change', () => commit(input.checked));
        wrap.appendChild(input);
        return wrap;
      }
      case 'font': {
        // 参照实现的字体是下拉：候选来自宿主注册的字体列表，未注册时退回内置的宋体/微软雅黑
        const fonts = this.opts.fontList?.length ? this.opts.fontList : ['SimSun', 'Microsoft YaHei'];
        const cur = value === undefined || value === null ? '' : String(value);
        const sel = document.createElement('select');
        const add = (text: string, v: string) => {
          const o = document.createElement('option');
          o.value = v;
          o.textContent = text;
          sel.appendChild(o);
        };
        add('默认', '');
        for (const f of fonts) add(f === 'SimSun' ? '宋体' : f === 'Microsoft YaHei' ? '微软雅黑' : f, f);
        // 模板里存了候选之外的字族时补一项，避免下拉把它显示成「默认」而静默丢掉
        if (cur && !fonts.includes(cur)) add(cur, cur);
        sel.value = cur;
        sel.addEventListener('change', () => commit(sel.value));
        const wrap = document.createElement('div');
        wrap.className = 'hp-designer-font-wrap';
        wrap.appendChild(sel);
        return wrap;
      }
      case 'field-picker':
        return this.fieldPickerOf(value, commit);
      case 'columns-editor': {
        // columns 控件：复选显示/隐藏 + 拖拽排序 + 点选进入列属性
        return this.columnsEditorOf(handle, value);
      }
      case 'column-props': {
        // 渲染当前选中列的全部列级属性
        return this.columnPropsOf(handle);
      }
    }
  }

  /**
   * 字段名控件：有字段字典时给下拉（显示 text、写回 field），无字典时退回手填。
   * 元素面板与列属性面板共用同一套候选与回填逻辑。
   */
  private fieldPickerOf(value: unknown, commit: (v: unknown) => void): HTMLElement {
    const fields = normalizeFields(this.opts.dataFields);
    const cur = value === undefined || value === null ? '' : String(value);
    if (fields.length) {
      const sel = document.createElement('select');
      const add = (text: string, v: string) => {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = text;
        sel.appendChild(o);
      };
      add('请选择字段', '');
      for (const f of fields) add(f.text, f.field);
      // 模板里的字段可能不在当前字典里，补一项以免被静默清空
      if (cur && !fields.some((f) => f.field === cur)) add(cur, cur);
      sel.value = cur;
      sel.addEventListener('change', () => commit(sel.value));
      return sel;
    }
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = '请输入字段名';
    input.value = cur;
    input.addEventListener('change', () => commit(input.value));
    return input;
  }

  /**
   * 图片地址控件：地址输入框 + 「选择图片」按钮。
   * 零配置：选文件 -> 内置压缩 -> base64 写回；配置了 onImageChoose：交给外部，
   * 外部通过 return / ctx.setUrl 回填。两条路都经过 commit（SetOptionCommand，可撤销）。
   */
  private imageSrcControlOf(
    value: unknown,
    placeholder: string | undefined,
    handle: ElementHandle,
    commit: (v: unknown) => void,
  ): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'hp-designer-src-wrap';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value === undefined || value === null ? '' : String(value);
    if (placeholder) input.placeholder = placeholder;
    input.addEventListener('change', () => commit(input.value));
    wrap.appendChild(input);

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.style.display = 'none';

    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'hp-designer-pick';
    pick.textContent = '选择图片…';
    pick.title = '选择本地图片：默认压缩为 base64；也可由外部回调处理';

    // 每次「发起选择」分配一个序号；异步回填时若用户已切到别的元素/别的选择，判定过期不写回
    let seq = -1;
    // seq 取到的是自增前的值，分配后 imagePickSeq = seq+1；
    // 若期间又发起新的选择，imagePickSeq 会继续增长，> seq+1 即为过期。
    const isStale = () => seq < 0 || this.imagePickSeq > seq + 1 || this.current !== handle;
    const setStatus = (text: string, busy = false) => {
      pick.textContent = text;
      pick.disabled = busy;
    };
    const apply = (url: string) => {
      if (typeof url !== 'string' || !url || isStale()) return;
      input.value = url;
      commit(url);
    };

    pick.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = ''; // 允许重复选同一文件
      if (!file) return;

      seq = this.imagePickSeq++; // 本次选择分配序号，异步回填据此判定是否过期
      const currentSrc = input.value;
      const ctx: ImagePickContext = {
        file,
        element: handle.element as unknown as ImagePickContext['element'],
        currentSrc,
        setUrl: apply,
        toDataUrl: (options?: ImageCompressOptions) => compressImageFile(file, options ?? this.opts.imageCompressOptions)
          .then((r) => r.dataUrl),
      };

      const handler = this.opts.onImageChoose;
      if (!handler) {
        // 默认路径：内置压缩 -> base64 写回
        setStatus('压缩中…', true);
        void ctx.toDataUrl()
          .then((url) => { setStatus('选择图片…'); apply(url); })
          .catch((e: unknown) => {
            setStatus('选择图片…');
            console.error('图片压缩失败', e);
            this.opts.onImageError?.(e);
          });
        return;
      }

      // 外部接管：return 优先，未返回时用 ctx.setUrl 异步回填；都不给则取消
      setStatus('处理中…', true);
      try {
        void Promise.resolve(handler(ctx))
          .then((url) => {
            setStatus('选择图片…');
            if (typeof url === 'string' && url) apply(url);
            // 否则外部可能已调用 ctx.setUrl；都没调就是取消
          })
          .catch((e: unknown) => {
            setStatus('选择图片…');
            console.error('图片处理失败', e);
            this.opts.onImageError?.(e);
          });
      } catch (e) {
        setStatus('选择图片…');
        this.opts.onImageError?.(e);
      }
    });

    wrap.append(input, fileInput, pick);
    return wrap;
  }

  /** 列列表：复选（checked）+ 拖拽排序 + 点击行选中该列 */
  private columnsEditorOf(handle: ElementHandle, value: unknown): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'hp-designer-cols';
    const cols = leafColumnsOf(value);

    const list = document.createElement('ul');
    list.className = 'hp-designer-col-list';
    let dragFrom = -1;

    cols.forEach((col, i) => {
      const li = document.createElement('li');
      const leafRow = Math.max(0, columnsOfRows(value).length - 1);
      const active = this.selectedCell?.row === leafRow && this.selectedCell?.col === i;
      li.className = 'hp-designer-col-item' + (active ? ' is-active' : '');
      li.draggable = true;
      li.dataset.idx = String(i);

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = col.checked !== false; // checked 默认 true
      cb.addEventListener('change', () => {
        const next = cols.map((c, j) => (j === i ? { ...c, checked: cb.checked } : c));
        this.opts.stack.execute(new SetColumnsCommand(this.doc, handle.element, value, withLeafColumns(value, next)));
        this.render();
      });

      const title = document.createElement('span');
      title.className = 'hp-designer-col-title';
      title.textContent = String(col.title ?? col.field ?? `列${i + 1}`);
      title.title = '点击编辑该列属性';
      title.addEventListener('click', () => this.selectColumn(i));

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'hp-designer-col-del';
      del.textContent = '×';
      del.title = '删除该列';
      del.addEventListener('click', () => {
        const next = cols.slice();
        next.splice(i, 1);
        this.opts.stack.execute(new SetColumnsCommand(this.doc, handle.element, value, withLeafColumns(value, next)));
        if (this.selectedCell?.row === leafRow && this.selectedCell?.col === i) this.selectedCell = null;
        this.notifyColumnFocus();
        this.render();
      });

      li.append(cb, title, del);

      li.addEventListener('dragstart', () => {
        dragFrom = i;
        li.classList.add('is-dragging');
      });
      li.addEventListener('dragover', (e) => {
        e.preventDefault();
        li.classList.add('is-drop-target');
      });
      li.addEventListener('dragleave', () => li.classList.remove('is-drop-target'));
      li.addEventListener('drop', (e) => {
        e.preventDefault();
        li.classList.remove('is-drop-target');
        if (dragFrom < 0 || dragFrom === i) return;
        const next = cols.slice();
        const [moved] = next.splice(dragFrom, 1);
        next.splice(i, 0, moved!);
        dragFrom = -1;
        this.opts.stack.execute(new SetColumnsCommand(this.doc, handle.element, value, withLeafColumns(value, next)));
        if (this.selectedCell?.row === leafRow && this.selectedCell.col >= 0) this.selectedCell = { row: leafRow, col: i };
        this.notifyColumnFocus();
        this.render();
      });
      li.addEventListener('dragend', () => {
        dragFrom = -1;
        li.classList.remove('is-dragging');
        list.querySelectorAll('.is-drop-target').forEach((n) => n.classList.remove('is-drop-target'));
      });

      list.appendChild(li);
    });

    wrap.appendChild(list);

    /**
     * 添加列按钮：与画布右键菜单「向右方插入列」同一语义（插到选中列右侧、
     * 无选中追加末尾），给习惯在属性面板操作的用户留一个入口。
     * 新列结构：title/field 留空、width 继承相邻列、
     * checked=true。列数组增删/形状变化统一走 SetColumnsCommand（可撤销）。
     */
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'hp-designer-col-add';
    add.textContent = '+ 添加列';
    add.addEventListener('click', () => {
      const leafRow = Math.max(0, columnsOfRows(value).length - 1);
      const at = this.selectedCell?.row === leafRow ? this.selectedCell.col : -1;
      const { columns, index } = insertTableColumn(value, at);
      this.opts.stack.execute(new SetColumnsCommand(this.doc, handle.element, value, columns));
      this.selectedCell = { row: leafRow, col: index }; // 自动选中新列，直接接着编辑它的列属性
      this.notifyColumnFocus();
      this.render();
    });
    wrap.appendChild(add);

    const tip = document.createElement('div');
    tip.className = 'hp-designer-code-tip';
    tip.textContent = '勾选=显示；拖拽排序；点列名编辑列属性；也可在画布表格单元格右键插入/删除列';
    wrap.appendChild(tip);
    return wrap;
  }

  /**
   * 列属性：把 COLUMN_PROPS_SCHEMA 渲染成表单，编辑 `options.columns[row][col]`。
   * 选中目标是表头单元格而不是「叶子列下标」，所以合并表头（colspan/rowspan 的上层）
   * 也能选中并编辑自己的属性。
   */
  private columnPropsOf(handle: ElementHandle): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'hp-designer-col-props';
    const colsValue = (handle.element.options as Record<string, unknown>).columns;
    const rows = columnsOfRows(colsValue);
    const cell = this.selectedCell;

    if (!cell || !rows[cell.row]?.[cell.col]) {
      wrap.innerHTML = '<div class="hp-designer-code-tip">点击上方列表或画布表头选择一个表头单元格，编辑它的属性</div>';
      return wrap;
    }

    const col = rows[cell.row]![cell.col] as Record<string, unknown>;
    const head = document.createElement('div');
    head.className = 'hp-designer-col-props-head';
    const name = String(col.title ?? col.field ?? `列${cell.col + 1}`);
    const isLeaf = cell.row === rows.length - 1;
    head.textContent = `${name} - 列属性${isLeaf ? '' : '（合并表头）'}`;
    wrap.appendChild(head);

    // 与元素面板同一套排布：标签在上、控件在下，两列栅格，多行/复合控件整行
    const grid = document.createElement('div');
    grid.className = 'hp-designer-grid';

    // 写回该表头单元格：整份 columns 复制一份替换这一格，一次撤销可完整还原
    const writeCell = (next: Record<string, unknown>) => {
      const nextRow = (rows[cell.row] ?? []).slice();
      nextRow[cell.col] = next;
      const nested = Array.isArray(colsValue) && Array.isArray((colsValue as unknown[])[0]);
      const nextColumns = nested
        ? rows.map((r, i) => (i === cell.row ? nextRow : r))
        : nextRow;
      this.opts.stack.execute(new SetColumnsCommand(this.doc, handle.element, colsValue, nextColumns));
      this.render();
    };

    for (const node of COLUMN_PROPS_SCHEMA) {
      if (node.kind !== 'field') continue;
      // 条件字段（条码/二维码专有项）按列当前值判定
      if (node.when && !node.when(col)) continue;

      const row = document.createElement('div');
      this.decorateRow(row, node);
      const lab = document.createElement('label');
      lab.textContent = node.label ?? '';
      row.appendChild(lab);

      const commit = (v: unknown) => {
        // title 支持 列名#字段 语法：一次写回 title + field/columnId
        if (node.key === 'title' && typeof v === 'string' && v.includes('#') && !v.trim().startsWith('#') && !v.trim().endsWith('#')) {
          const [t, f] = v.split('#');
          writeCell({ ...col, title: t, field: f, columnId: f });
          return;
        }
        // 字段名与其他元素同源：写回 field 并同步 columnId，单条命令可一次撤销
        if (node.key === 'field') {
          const f = v === undefined || v === null ? '' : String(v);
          writeCell({ ...col, field: f, columnId: f });
          return;
        }
        writeCell({ ...col, [node.key]: v });
      };

      row.appendChild(this.columnControlOf(node.control, col[node.key], commit, node.key));
      grid.appendChild(row);
    }
    wrap.appendChild(grid);
    return wrap;
  }

  /** 列属性用的控件（复用 controlOf 的视觉，但 commit 整体替换该表头单元格） */
  private columnControlOf(control: Control, value: unknown, commit: (v: unknown) => void, key = ''): HTMLElement {
    switch (control.type) {
      case 'text': {
        const input = document.createElement('input');
        input.type = 'text';
        if (control.placeholder) input.placeholder = control.placeholder;
        input.value = value === undefined || value === null ? '' : String(value);
        input.addEventListener('change', () => commit(input.value));
        return input;
      }
      case 'textarea': {
        const ta = document.createElement('textarea');
        ta.className = 'hp-designer-textarea';
        ta.rows = 3;
        if ('placeholder' in control && control.placeholder) ta.placeholder = control.placeholder;
        ta.value = value === undefined || value === null ? '' : String(value);
        ta.addEventListener('change', () => commit(ta.value));
        return ta;
      }
      case 'field-picker':
        return this.fieldPickerOf(value, commit);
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
          // 清空写 undefined 回默认（参照 getValue 空返回 undefined），不再直接忽略
          if (input.value === '') { commit(undefined); return; }
          if (!Number.isFinite(n)) return;
          commit(n);
        });
        return wrap;
      }
      case 'select': {
        const sel = document.createElement('select');
        fillSelectOptions(sel, control);
        sel.value = value === undefined || value === null ? '' : String(value);
        sel.addEventListener('change', () => {
          const raw = control.options.find((x) => String(x.value) === sel.value)?.value ?? sel.value;
          const typed = selectCommitValue(control, raw);
          commit(typed === '' ? undefined : typed);
        });
        return sel;
      }
      case 'code': {
        const ta = document.createElement('textarea');
        ta.className = 'hp-designer-code';
        ta.rows = 4;
        ta.spellcheck = false;
        ta.value = value === undefined || value === null ? '' : String(value);
        ta.addEventListener('change', () => {
          const err = codeChangeError(ta.value);
          if (err) {
            ta.classList.add('is-error');
            ta.title = err;
            return;
          }
          ta.classList.remove('is-error');
          ta.title = control.signature;
          commit(ta.value);
        });
        // 示例函数占位 + 双击空输入框填入（与元素面板一致）
        applyCodeExample(ta, key, control.signature);
        return ta;
      }
      default: {
        const input = document.createElement('input');
        input.type = 'text';
        input.value = value === undefined || value === null ? '' : String(value);
        input.addEventListener('change', () => commit(input.value));
        return input;
      }
    }
  }
}

function escapeText(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * 取「叶子列」数组：单层 columns 就是它本身；嵌套表头（ColDef[][]）取最后一行。
 * 列编辑器/列属性编辑的都是叶子列（真正出数据的列）。
 */
function leafColumnsOf(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  const arr = value as unknown[];
  if (!arr.length) return [];
  return Array.isArray(arr[0]) ? ((arr[arr.length - 1] as unknown[]) as Record<string, unknown>[]) : (arr as Record<string, unknown>[]);
}

/**
 * 把 columns 统一成「表头行数组」：嵌套表头（ColDef[][]）每项是一行，
 * 单层表头（ColDef[]）只有一行。表头单元格坐标 `columns[row][col]` 依赖这个形状。
 */
function columnsOfRows(value: unknown): Array<Array<Record<string, unknown>>> {
  if (!Array.isArray(value)) return [];
  const arr = value as unknown[];
  if (!arr.length) return [];
  if (Array.isArray(arr[0])) {
    return (arr as unknown[][]).map((row) => (Array.isArray(row) ? (row as Record<string, unknown>[]) : []));
  }
  return [arr as Record<string, unknown>[]];
}

/** 叶子列数量（单层 columns 的长度，或嵌套表头最后一行的长度） */
export function countLeafColumns(value: unknown): number {
  return leafColumnsOf(value).length;
}

/** 把新的叶子列数组写回 columns 结构（保持嵌套形状） */
function withLeafColumns(value: unknown, leaf: Record<string, unknown>[]): unknown[] {
  if (Array.isArray(value) && value.length && Array.isArray(value[0])) {
    const rows = (value as unknown[][]).slice();
    rows[rows.length - 1] = leaf;
    return rows;
  }
  return leaf;
}

/**
 * 插入一列，返回写回后的完整 columns 结构与新列位置。
 *
 * 向左方插入列 / 向右方插入列：
 *   - `side='right'`（默认）：新列插到第 `atIndex` 列右侧（atIndex + 1）；
 *   - `side='left'`：新列插到第 `atIndex` 列左侧（atIndex）；
 *   - `atIndex` 无效（无选中）→ 追加到末尾；
 *   - 新列 title/field 留空、checked=true，width 继承参考列。
 * 单层与嵌套表头都支持：只往叶子行插入，外层表头形状保持不变。
 * 纯函数、不碰文档，供属性面板按钮与画布右键菜单共用，也便于单测。
 */
export function insertTableColumn(
  value: unknown,
  atIndex: number,
  side: 'left' | 'right' = 'right',
): { columns: unknown[]; index: number; column: Record<string, unknown> } {
  const cols = leafColumnsOf(value);
  const valid = atIndex >= 0 && atIndex < cols.length;
  // width 继承：优先用参考列，否则用最后一列；都没有取默认 100
  const ref = cols[valid ? atIndex : cols.length - 1];
  const column: Record<string, unknown> = { title: '', field: '', width: ref?.width ?? 100, checked: true };
  const index = valid ? (side === 'left' ? atIndex : atIndex + 1) : cols.length;
  const next = cols.slice();
  next.splice(index, 0, column);
  return { columns: withLeafColumns(value, next), index, column };
}

/**
 * 删除一列，返回写回后的完整 columns 结构与删除后的选中列位置。
 *
 * 删除列：删掉第 `atIndex` 个叶子列。
 * 只有一列时拒绝删除（`columns.length <= 1` 时菜单禁用），
 * 返回 `ok:false` 且 columns 保持原样。
 * 单层与嵌套表头都支持：只删叶子行的一列，外层表头形状保持不变。
 */
export function deleteTableColumn(
  value: unknown,
  atIndex: number,
): { columns: unknown[]; index: number; ok: boolean } {
  const cols = leafColumnsOf(value);
  if (atIndex < 0 || atIndex >= cols.length || cols.length <= 1) {
    return { columns: Array.isArray(value) ? value : [], index: -1, ok: false };
  }
  const next = cols.slice();
  next.splice(atIndex, 1);
  // 删后选中：优先原位置的下一列（现 atIndex），没有则退到最后一列
  const index = Math.min(atIndex, next.length - 1);
  return { columns: withLeafColumns(value, next), index, ok: true };
}

export const PROPS_CSS = `
.hp-designer-props { width: 260px; flex: 0 0 260px; overflow: auto; padding: 10px; background: #fff; border-left: 1px solid #e3e6ea; font-size: 12px; }
.hp-designer-pane-title { font-weight: 600; font-size: 13px; margin: 2px 0 10px; }
.hp-designer-props-empty { color: #9aa4b2; padding: 24px 8px; text-align: center; }
.hp-designer-props-type { color: #6b7280; margin-bottom: 8px; }
.hp-designer-field-group { border-top: 1px solid #eef0f2; padding: 8px 0; }
.hp-designer-field-group-title { color: #6b7280; font-weight: 600; margin-bottom: 6px; }
.hp-designer-field-group-title.hp-designer-foldable { cursor: pointer; user-select: none; }
.hp-designer-font-wrap { width: 100%; display: flex; min-width: 0; }
.hp-designer-font-wrap input { flex: 1; min-width: 0; }
.hp-designer-src-wrap { width: 100%; display: flex; gap: 4px; min-width: 0; }
.hp-designer-src-wrap input { flex: 1; min-width: 0; }
.hp-designer-pick { padding: 3px 6px; font: inherit; border: 1px solid #d7dce3; border-radius: 4px; background: #fafbfc; cursor: pointer; white-space: nowrap; }
/* 字段行：标签在上、控件在下并占满整行 */
.hp-designer-field { display: flex; flex-direction: column; align-items: stretch; gap: 3px; margin: 0 0 9px; }
.hp-designer-field > label { color: #4b5563; }
.hp-designer-field input[type=text], .hp-designer-field input[type=number], .hp-designer-field select,
.hp-designer-field textarea { width: 100%; box-sizing: border-box; padding: 4px 6px; border: 1px solid #d7dce3;
  border-radius: 3px; font: inherit; }
.hp-designer-field textarea { resize: vertical; }
.hp-designer-field textarea.hp-designer-textarea { min-height: 54px; line-height: 1.5; }
/* 两列栅格：简单控件各占一半，复合/多行控件整行 */
.hp-designer-grid { display: flex; flex-wrap: wrap; align-items: flex-start; margin: 0 -4px; }
.hp-designer-grid > .hp-designer-field { width: 50%; padding: 0 4px; box-sizing: border-box; }
.hp-designer-grid > .hp-designer-field.is-row { width: 100%; }
.hp-designer-grid > .hp-designer-field-group { width: 100%; padding-left: 4px; padding-right: 4px; box-sizing: border-box; }
.hp-designer-grid > .hp-designer-field-group > .hp-designer-field-group-body { display: flex; flex-wrap: wrap; align-items: flex-start; margin: 0 -4px; }
.hp-designer-grid > .hp-designer-field-group > .hp-designer-field-group-body > .hp-designer-field { width: 50%; padding: 0 4px; box-sizing: border-box; }
.hp-designer-grid > .hp-designer-field-group > .hp-designer-field-group-body > .hp-designer-field.is-row { width: 100%; }
/* 颜色控件：原生拾色器 + 清空按钮（原生 color 无法表达空值，靠按钮写回 undefined） */
.hp-designer-color { display: flex; align-items: center; gap: 4px; width: 100%; }
.hp-designer-color input[type=color] { flex: 1; min-width: 0; height: 27px; box-sizing: border-box;
  padding: 1px 2px; border: 1px solid #d7dce3; border-radius: 3px; background: #fff; cursor: pointer; }
.hp-designer-color input[type=color].is-empty { opacity: .55; }
.hp-designer-color-clear { flex: 0 0 auto; padding: 4px 6px; font: inherit; font-size: 12px;
  border: 1px solid #d7dce3; border-radius: 3px; background: #fafbfc; color: #6b7280; cursor: pointer; white-space: nowrap; }
.hp-designer-color-clear:hover:not(:disabled) { border-color: #1f6feb; color: #1f6feb; }
.hp-designer-color-clear:disabled { opacity: .45; cursor: default; }
.hp-designer-color input[type=number] { flex: 0 0 56px; width: 56px; box-sizing: border-box; padding: 4px 6px;
  border: 1px solid #d7dce3; border-radius: 3px; font: inherit; }
.hp-designer-color > span { color: #9aa4b2; flex: 0 0 auto; }
/* 滑块字段：滑块 + 当前值（水印字体大小/旋转角度/水平密度/垂直密度） */
.hp-designer-range { width: 100%; display: flex; align-items: center; gap: 6px; }
.hp-designer-range input[type=range] { flex: 1; min-width: 0; width: 100%; margin: 0; accent-color: #1f6feb; }
.hp-designer-range > span { flex: 0 0 auto; min-width: 34px; text-align: right; color: #9aa4b2; font-size: 11px; white-space: nowrap; }
.hp-designer-field input.is-error, .hp-designer-field textarea.is-error { border-color: #e5484d; }
/* 一个属性拆成多个单元格时用：外层只做分组，不参与栅格布局 */
.hp-designer-split { display: contents; }
.hp-designer-split > .hp-designer-field { width: 50%; padding: 0 4px; box-sizing: border-box; }
/* 焦点统一成蓝色描边，避免默认黑色粗框看起来像另一个控件 */
.hp-designer-field select:focus, .hp-designer-field input:focus, .hp-designer-field textarea:focus {
  outline: 2px solid rgba(31, 111, 235, .35); outline-offset: 0; }
/* 小节标题（如「边框设置」）：整行、下方一条分隔线，不带控件 */
.hp-designer-section { margin: 6px 0 8px; padding: 0 0 4px; border-bottom: 1px solid #e3e6ea; }
.hp-designer-section > label { font-weight: 600; color: #374151; }
.hp-designer-num { width: 100%; display: flex; align-items: center; gap: 4px; }
.hp-designer-num input { flex: 1; min-width: 0; }
.hp-designer-num span { color: #9aa4b2; }
.hp-designer-sync-lock { flex: 0 0 auto; width: 20px; padding: 2px 0; border: none; background: none;
  cursor: pointer; font-size: 12px; line-height: 1; text-align: center; }
.hp-designer-code { font-family: ui-monospace, Menlo, Consolas, monospace !important; font-size: 11px !important; }
.hp-designer-code-tip { color: #9aa4b2; font-size: 11px; }
.hp-designer-switch input { width: 16px; height: 16px; }
.hp-designer-props-delete { width: 100%; margin-top: 16px; padding: 7px; border: 1px solid #e5484d; color: #e5484d;
  background: #fff; border-radius: 6px; cursor: pointer; font: inherit; }
.hp-designer-props-delete:hover { background: #e5484d; color: #fff; }
/* Tab 分页（基础/样式/列/高级） */
.hp-designer-tabs { display: flex; gap: 2px; margin: 8px 0 0; border-bottom: 1px solid #e3e6ea; }
.hp-designer-tab { flex: 1; padding: 6px 4px; border: none; background: none; cursor: pointer; font: inherit;
  color: #6b7280; border-bottom: 2px solid transparent; }
.hp-designer-tab.is-active { color: #1f6feb; border-bottom-color: #1f6feb; font-weight: 600; }
.hp-designer-tab-body { padding-top: 4px; }
/* 列编辑器 */
.hp-designer-cols { margin: 6px 0; }
.hp-designer-col-list { list-style: none; margin: 0 0 6px; padding: 0; border: 1px solid #e3e6ea; border-radius: 6px; max-height: 180px; overflow: auto; }
.hp-designer-col-item { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-bottom: 1px solid #f3f4f6; cursor: grab; }
.hp-designer-col-item:last-child { border-bottom: none; }
.hp-designer-col-item.is-active { background: #e8f0fe; }
.hp-designer-col-item.is-dragging { opacity: .5; }
.hp-designer-col-item.is-drop-target { border-top: 2px solid #1f6feb; }
.hp-designer-col-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.hp-designer-col-del { border: none; background: none; color: #e5484d; cursor: pointer; font-size: 14px; padding: 0 4px; }
.hp-designer-col-add { width: 100%; margin-top: 2px; padding: 5px; border: 1px dashed #1f6feb; color: #1f6feb;
  background: #fff; border-radius: 6px; cursor: pointer; font: inherit; }
.hp-designer-col-add:hover { background: #e8f0fe; }
/* 列属性 */
.hp-designer-col-props { flex: 1; min-width: 0; margin: 6px 0; }
.hp-designer-col-props-head { font-weight: 600; color: #1f6feb; margin-bottom: 8px; padding: 4px 6px; background: #e8f0fe; border-radius: 4px; }
/* 列面板标签较长（10 字会在半列折两行）：同一行的两个字段等高、标签顶部对齐、控件底部对齐，
   避免折行那一侧的控件被推下去 */
.hp-designer-col-props .hp-designer-grid { align-items: stretch; }
.hp-designer-col-props .hp-designer-field { justify-content: space-between; }
`;
