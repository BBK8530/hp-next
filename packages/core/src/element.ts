/**
 * 元素插件契约 —— 整个重构的价值就在这里。
 *
 * 一个自定义元素由四样东西组成：一个对象、一个 render 纯函数、一个 schema 数组，
 * 以及可选的 paginate（需要跨页时）。render 返回 HTML 字符串
 * （不返回活 DOM、不碰全局），因此能在 Node 里运行、做 diff、直接交给打印客户端。
 */
import type { Pt } from './units.js';
import type { PrintData } from './model.js';
import type { TextMeasurer } from './measure.js';

/**
 * 属性提示文案：静态字符串，或按当前属性上下文动态生成。
 * 动态函数返回 undefined 表示当前条件下无提示（回退到通用提示）。
 * ctx 与 `when` 同源，是 options / printElementType / 当前 bag 的合并。
 */
export type HintText = string | ((ctx: Record<string, unknown>) => string | undefined);

export type SchemaNode =
  | { kind: 'group'; title: string; children: SchemaNode[]; row?: boolean }
  /** Tab 分页（基础/样式/列/高级）；children 为每个 Tab 的内容 */
  | { kind: 'tabs'; children: Array<{ title: string; children: SchemaNode[] }> }
  | { kind: 'field'; key: string; label: string; control: Control; when?: (o: Record<string, unknown>) => boolean; row?: boolean; hint?: HintText }
  | { kind: 'custom'; key: string; label?: string; component: unknown; row?: boolean; hint?: HintText };

export type Control =
  | { type: 'text'; placeholder?: string; maxLength?: number }
  | { type: 'textarea'; placeholder?: string }
  | { type: 'number'; min?: number; max?: number; step?: number; suffix?: 'pt' | 'mm' | '%' | 'deg' }
  | {
      type: 'select';
      /** 完整扁平档位表——所有读写（含查找、校验、工具脚本）都只看这里 */
      options: Array<{ label: string; value: string | number }>;
      /**
       * 可选分组展示：每组按 `values` 引用上面 `options` 里的 value，渲染成 <optgroup>。
       * 不在任何组里的 option 会作为裸 <option> 排在最前面（如「默认(Code 128)」）。
       * 只影响 UI 分组，不参与写回——barcodeType 的 90+ 档位靠它对照参照的分组。
       */
      groups?: Array<{ label: string; values: Array<string | number> }>;
      /**
       * 写回时把档位值转成真类型。
       *
       * `<option value>` 只能是字符串，但布尔属性（是/否、显示/隐藏）在模板里存的是
       * JSON 布尔：不转的话 `'false'` 是字符串真值，`!o.hideTitle` 会被判成隐藏。
       */
      valueType?: 'boolean';
    }
  | { type: 'color' }
  | { type: 'switch'; /** undefined 时复选框的默认态（如 draggable 默认 true） */ defaultOn?: boolean }
  | { type: 'font' }
  | { type: 'field-picker' }
  /**
   * 通用下拉多选：触发器显示已选项，点开浮层勾选，写回 string[]。
   *
   * 候选项两个来源：
   * - `options`：静态候选（与 select 同构，label 显示、value 写回）；
   * - `source: 'columns'`：动态取当前表格叶子列，value=col.field、label=col.title。
   *
   * `labelMode` 决定候选项与触发器如何显示：
   * - `key`：只写 value（如 dept）；
   * - `label`：只写 label（如「部门」）；
   * - `both`（默认）：`label（value）`。
   * 没有 label 的候选项一律退化为 value。
   */
  | {
      type: 'field-multi-select';
      source?: 'columns' | 'options';
      options?: Array<{ label: string; value: string | number }>;
      labelMode?: 'key' | 'label' | 'both';
      placeholder?: string;
    }
  | { type: 'code'; lang: 'js'; signature: string }
  /** 列编辑器：复选显示/隐藏 + 拖拽排序 + 点选进入列属性 */
  | { type: 'columns-editor' }
  /** 列属性：编辑当前选中列的 23 个列级属性 */
  | { type: 'column-props' };

export interface RenderContext {
  /** 已解析的字段值（若配置了 formatter，这里已经是格式化后的结果） */
  value: unknown;
  /** 整个打印数据，供元素内部再取值 */
  data: PrintData;
  /** 元素的全部 options（已合并元素类型默认值） */
  options: Record<string, unknown>;
  /** 元素外框尺寸，pt */
  width: Pt;
  height: Pt;
  /** 由 styler 计算出的内联样式，元素应原样拼到根节点上（已含 font-family） */
  style: string;
  /**
   * 解析后的实际字体名，只用于**测量**。
   *
   * 渲染侧写的是 `font-family:inherit`（元素没设时），浏览器会去继承面板字体；
   * 但 Canvas 的 `font` 属性不接受 `inherit`，所以量宽必须拿到具体字体名。
   * 取值顺序：元素 fontFamily > 面板 fontFamily > undefined（测量器用默认族）。
   */
  fontFamily?: string;
  /** 文本测量器：需要折行的元素（长文本/表格）用它，而不是直接碰 DOM */
  measurer: TextMeasurer;
  /**
   * 取用「预取阶段已批量编译好」的函数（同步）。
   *
   * 这是元素内部代码（表格列级 renderFormatter、rowsColumnsMerge 等）的唯一入口：
   * core 负责批量编译一次，参数由元素自己决定，新增代码型属性不必改 core。
   * 限制：仅在 InlineRunner 隔离下成立；worker/wasm 下元素内部无法同步执行代码，
   * 需改走异步 plan/resolve（M4 预留）。
   */
  compile?: (source: string) => ((...args: unknown[]) => unknown) | undefined;
  /**
   * 元素类型级配置（`printElementType`）。
   * `groupFields` / `groupFormatter` / `groupFooterFormatter` 挂在这里，而不是 `options`。
   */
  typeOptions?: Record<string, unknown>;
  /** 测量任意 HTML 的高度（pt）。Node 环境为 undefined，元素必须自备降级。 */
  measureHtml?: (html: string, width: number, fontSize?: number, lineHeight?: number) => number | undefined;
  /**
   * 设计态画布渲染（打印/预览不设置）。
   *
   * 元素可用它保留「仅供编辑」的结构：例如表格 `tableHeaderRepeat:'none'` 在打印时
   * 不输出 thead，但设计态必须保留表头，用户才能点选列、右键列菜单、拖列宽。
   * 参照实现同样在设计态保留表头（getTableHtml 里只有 isNotDesign 才移除）。
   */
  design?: boolean;
  /**
   * 异步解析后的图片地址（由 `layoutTemplate` 的 `resolveImageSrc` 钩子写入）。
   *
   * 仅图片元素使用，存在时优先于绑定字段值、`options.src` 与同步 `formatter` 结果；
   * 设计态画布不设置该字段。
   */
  resolvedImageSrc?: string;
  /**
   * 逐行测量表格高度（pt），顺序与 `tbody > tr` 一致。
   *
   * 传进去的表格必须是**没有写死 height** 的那一版 —— 这一版只用来量，不用于输出。
   * Node 环境为 undefined，表格必须退化为 `行数 × lineHeight + cellExtra` 估算。
   */
  measureRows?: (tableHtml: string, width: number, fontSize?: number) => number[] | undefined;
}

/**
 * 元素标题取 `options.title`，没设时退回元素类型的标题（`printElementType.title`）。
 *
 * 退回是实际模板的依赖：设计器导出的模板里大多数元素不写 `options.title`，
 * 标题只存在于 `printElementType.title`（如 `{type:'longText', title:'长文本'}`），
 * 因此输出会带「长文本：」「自定义文本：」这类前缀。
 *
 * `text` 元素会把标题里的换行/制表符去掉（`replaceEnterAndNewlineAndTab`），
 * 长文本不去 —— 这个差异由各元素自己处理。
 */
export function elementTitle(ctx: RenderContext): string {
  const own = ctx.options.title;
  const typeLevel = ctx.typeOptions?.title;
  const raw = own === undefined || own === null || own === '' ? typeLevel : own;
  return raw === undefined || raw === null ? '' : String(raw);
}

export interface RenderResult {
  /** 元素内部 HTML（不含外层定位容器） */
  html: string;
  /** 元素自身报告的高度，用于分页推算；不填则用 options.height */
  height?: Pt;
  /**
   * 元素自身报告的宽度，pt。
   *
   * 只用于「内容比声明宽度更宽、必须撑开」的场景 —— 目前唯一来源是条码的
   * `barAutoWidth`：条码符号按内容算出的自然宽度超过元素宽度时，
   * 引擎取 `max(声明宽度, 本字段)`，只放大不缩小。
   */
  width?: Pt;
  /** 是否允许跨页切分 */
  breakable?: boolean;
}

/** 分页片段：一个元素在一页上的呈现 */
export interface ElementSegment {
  html: string;
  /** 该片段的可视盒高，pt。元素自身盒子的实际高度（内容自然高度） */
  height: Pt;
  /**
   * 该片段的排版占位高度，pt。
   *
   * 与 `height` 分离是为了对齐参照：长文本的「最低高度 lHeight」抬高的是
   * `printLine`（后续元素的落点、页底判断），而元素自身盒子仍由内容自然撑开、
   * 不写 height / min-height。不填时等同 `height`（绝大多数元素两种高度一致）。
   */
  flowHeight?: Pt;
  /**
   * 该页的告警（如「单行高于整页，已溢出」）。
   * 元素自己最清楚哪一行排不下，由它报出来，core 只负责汇总到 layout 结果里，
   * 这样既不用 core 理解表格语义，也不会出现「静默溢出」。
   */
  warnings?: string[];
}

export interface ElementDefinition {
  /** 元素类型标识（模板 printElementType.type） */
  type: string;
  name: string;
  group?: string;
  defaultOptions?: Record<string, unknown>;
  /**
   * 从组件库拖入画布时的初始尺寸（pt）。
   *
   * 设计器不硬编码任何元素尺寸——新增元素只要在这里声明，拖入即得到正确的外框。
   * 不填时设计器按 type 给一套默认尺寸，但自定义组件建议显式给出。
   */
  defaultSize?: { width: number; height: number };
  schema?: SchemaNode[];
  render: (ctx: RenderContext) => RenderResult | Promise<RenderResult>;
  /**
   * 分段渲染：返回每页一个片段。不实现 = 不可分页（整块只在第一页出现）。
   * 实现它的元素由引擎按页拼接，元素内部不需要知道总页数。
   */
  /**
   * 跨页分段。两档容量必须分开给：
   *   usableHeight        首页可用高度（= 页脚 − 元素起点）
   *   continuationHeight  续页可用高度（= 页脚 − 页眉），续页从 paperHeader 开始。
   * 不给 continuationHeight 时退化为与首页相同。
   */
  paginate?: (
    ctx: RenderContext,
    opts: {
      usableHeight: Pt;
      continuationHeight?: Pt;
      /**
       * 按「续页序号」取可用高度（0 = 第 2 页）。
       * 用于面板设置了 `firstPaperFooter` / `oddPaperFooter` / `evenPaperFooter`
       * 的场景 —— 每页页脚可以不同，可用高度也就逐页不同。
       * 给了它就优先于 `continuationHeight`。
       */
      continuationHeightAt?: (continuationIndex: number) => Pt;
    },
  ) => ElementSegment[] | Promise<ElementSegment[]>;
}

export class ElementRegistry {
  private map = new Map<string, ElementDefinition>();

  register(def: ElementDefinition): this {
    if (!def.type) throw new Error('defineElement: 缺少 type');
    if (typeof def.render !== 'function') throw new Error(`defineElement(${def.type}): render 必须是函数`);
    if (this.map.has(def.type)) {
      console.warn(`defineElement: 覆盖已注册的元素类型 "${def.type}"`);
    }
    this.map.set(def.type, def);
    return this;
  }

  get(type: string): ElementDefinition | undefined {
    return this.map.get(type);
  }

  has(type: string): boolean {
    return this.map.has(type);
  }

  list(): ElementDefinition[] {
    return [...this.map.values()];
  }
}

/** 全局默认注册表：`defineElement(...)` 即插即用 */
export const defaultRegistry = new ElementRegistry();

export function defineElement(def: ElementDefinition): ElementDefinition {
  defaultRegistry.register(def);
  return def;
}
