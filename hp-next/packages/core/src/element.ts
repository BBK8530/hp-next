/**
 * 元素插件契约 —— 整个重构的价值就在这里。
 *
 * 参照实现加一个自定义元素要：继承内部类 + 实现 css/createTarget/getValue/setValue/destroy
 * + 手写属性面板控件类 + registerItems 塞进 HIPRINT_CONFIG，全程无文档、无类型、无 hook。
 *
 * 新契约只有四样东西：一个对象、一个 render 纯函数、一个 schema 数组，
 * 以及可选的 paginate（需要跨页时）。render 返回 HTML 字符串
 * （不返回活 DOM、不碰全局），所以它能在 Node 里跑、能 diff、能直接塞给打印客户端。
 */
import type { Pt } from './units.js';
import type { PrintData } from './model.js';
import type { TextMeasurer } from './measure.js';

export type SchemaNode =
  | { kind: 'group'; title: string; children: SchemaNode[] }
  /** Tab 分页（对齐旧设计器 基础/样式/列/高级）；children 为每个 Tab 的内容 */
  | { kind: 'tabs'; children: Array<{ title: string; children: SchemaNode[] }> }
  | { kind: 'field'; key: string; label: string; control: Control; when?: (o: Record<string, unknown>) => boolean }
  | { kind: 'custom'; key: string; label?: string; component: unknown };

export type Control =
  | { type: 'text'; placeholder?: string; maxLength?: number }
  | { type: 'textarea'; placeholder?: string }
  | { type: 'number'; min?: number; max?: number; step?: number; suffix?: 'pt' | 'mm' | '%' | 'deg' }
  | { type: 'select'; options: Array<{ label: string; value: string | number }> }
  | { type: 'color' }
  | { type: 'switch'; /** undefined 时复选框的默认态（如 draggable 默认 true） */ defaultOn?: boolean }
  | { type: 'font' }
  | { type: 'field-picker' }
  | { type: 'code'; lang: 'js'; signature: string }
  /** 列编辑器：复选显示/隐藏 + 拖拽排序 + 点选进入列属性（参照实现 columns 控件） */
  | { type: 'columns-editor' }
  /** 列属性：编辑当前选中列的 23 个列级属性（参照实现 tableColumn 选项集） */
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
  /** 当前页页码，从 1 开始；仅在 repeat='each' 的元素上保证有值 */
  pageNumber?: number;
  totalPages?: number;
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
   * 元素类型级配置（旧模板的 `printElementType`）。
   * 参照实现把 `groupFields` / `groupFormatter` / `groupFooterFormatter` 挂在**这里**，
   * 而不是 `options` —— 实测：只写在 options 里参照实现完全不分组，写到 printElementType 才生效。
   */
  typeOptions?: Record<string, unknown>;
  /** 测量任意 HTML 的高度（pt）。Node 环境为 undefined，元素必须自备降级。 */
  measureHtml?: (html: string, width: number, fontSize?: number) => number | undefined;
  /**
   * 逐行测量表格高度（pt），顺序与 `tbody > tr` 一致。
   *
   * 传进去的表格必须是**没有写死 height** 的那一版 —— 这一版只用来量，不用于输出。
   * Node 环境为 undefined，表格必须退化为 `行数 × lineHeight + cellExtra` 估算。
   */
  measureRows?: (tableHtml: string, width: number, fontSize?: number) => number[] | undefined;
}

/**
 * 元素标题（参照实现 `getTitle()`）：`options.title`，没设时退回元素类型的标题。
 *
 * 退回这一步不是可选的礼貌行为，而是旧模板的实际依赖：设计器导出的模板里
 * 大多数元素**不写** `options.title`，标题只存在于 `printElementType.title`
 * （拖一个长文本进去就是 `{type:'longText', title:'长文本'}`）。参照实现
 * `getTitle() = options.title || printElementType.title`，于是纸面上真的会打出
 * 「长文本：」「自定义文本：」这类前缀 —— 官方样本 template1 的快照里就是
 * `长文：浙江在线3月29日讯…`，template4 是 `自定义文本：`。
 *
 * 我们原来只读 `options.title`，结果是：**凡是靠元素类型标题的元素，前缀一律丢失**。
 * 只在模拟样本上暴露过（biz-* 六个样本全部命中），17 份历史样本里只有 template1
 * 一个受影响，所以一直没被 golden 抓到。
 *
 * 注意 `text` 元素的参照实现还会把标题里的换行/制表符去掉（`replaceEnterAndNewlineAndTab`），
 * 长文本不会 —— 这个差异保留在各元素自己处理。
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
   * `barAutoWidth`：条码符号按内容算出来的自然宽度超过元素宽度时，
   * 参照实现会把元素宽度直接改成自然宽度（`this.options.width = svgWidth`）。
   * 引擎取 `max(声明宽度, 本字段)`，只放大不缩小。
   */
  width?: Pt;
  /** 是否允许跨页切分 */
  breakable?: boolean;
}

/** 分页片段：一个元素在一页上的呈现 */
export interface ElementSegment {
  html: string;
  /** 该片段占用的高度，pt */
  height: Pt;
  /**
   * 该页的告警（如「单行高于整页，已溢出」）。
   * 元素自己最清楚哪一行排不下，由它报出来，core 只负责汇总到 layout 结果里，
   * 这样既不用 core 理解表格语义，也不会出现「静默溢出」。
   */
  warnings?: string[];
}

export interface ElementDefinition {
  /** 与旧模板 printElementType.type 对齐 */
  type: string;
  name: string;
  group?: string;
  defaultOptions?: Record<string, unknown>;
  /**
   * 从组件库拖入画布时的初始尺寸（pt）。
   *
   * 设计器不硬编码任何元素尺寸——新增元素只要在这里声明，拖入即得到正确的外框。
   * 不填时设计器按 type 用一套兜底尺寸，但自定义组件建议显式给出。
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
   *   continuationHeight  续页可用高度（= 页脚 − 页眉）。参照实现的续页从 paperHeader 开始，
   *                       实测 template1 的 table 第 2 页 top=49.5，而不是声明值 285。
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
       * 的场景 —— 参照实现每页页脚可以不同，可用高度也就逐页不同。
       * 给了它就优先于 `continuationHeight`。
       */
      continuationHeightAt?: (continuationIndex: number) => Pt;
    },
  ) => ElementSegment[] | Promise<ElementSegment[]>;
  /** 'each' = 每页都出现（页码、水印）；默认 'first' */
  repeat?: 'first' | 'each';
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
