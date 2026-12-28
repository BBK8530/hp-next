/**
 * 布局引擎：单面板 -> 1..N 页。
 *
 * 两阶段（沿用 M0 的设计，扩展到分页）：
 *   pass 0  遍历一次模板收集全部代码型属性调用点 -> 一次性批量求值 -> 查表
 *   pass 1  元素按需分段（不可分页的只出一段，可分页的返回 N 段）
 *   pass 2  算出总页数后，生成面板级自动页码（paperNumber*）
 *
 * 页面页码统一由面板自动页码承担，模板里不再有独立的页码元素。
 */
import { mmToPt, pt, type Pt } from './units.js';
import { getField, type Panel, type PanelLayoutOptions, type PrintElement, type Template, type PrintData } from './model.js';
import {
  defaultRegistry,
  type ElementDefinition,
  type ElementRegistry,
  type ElementSegment,
  type RenderContext,
} from './element.js';
import { InlineRunner, collectCodeSources, normalizeCodeValue, type CodeRunner } from './code.js';
import { ApproxMeasurer, TextHtmlMeasurer, type HtmlMeasurer, type TextMeasurer } from './measure.js';
import { boxStyleOf, formatPageNumber, pageNumberBox, watermarkHtml, type WatermarkOptions } from './decorations.js';

export interface PlacedElement {
  key: string;
  type: string;
  /**
   * 元素在所属面板里的下标。
   *
   * 渲染时会写成 `data-hp-i`，让「这段 HTML 属于模板里第几个元素」在 DOM 里可查。
   * 设计器靠 `key` 已经能定位；但打印产物（尤其单元素调试、以及把多元素模板拆开
   * 比对时）只拿得到 HTML，没有这个标记就无法区分同类元素。
   */
  idx?: number;
  x: Pt;
  y: Pt;
  w: Pt;
  h: Pt;
  html: string;
  /**
   * 旋转角度（度）。以 `transform: rotate(Ndeg)` 绘制，**不改变布局盒**，
   * 所以只影响绘制、不影响分页与坐标。
   */
  rotate?: number;
  /** 通用盒样式（背景 / 四边边框 / 内边距 / z-index / 文本修饰） */
  boxStyle?: string;
  /** 文本换行模式：nowrap / clip / ellipsis */
  wrap?: string;
}

export interface LayoutPage {
  index: number;
  /** 该页属于第几个面板（多面板模板用） */
  panelIndex: number;
  width: Pt;
  height: Pt;
  header: Pt;
  footer: Pt;
  pageNumber: number;
  totalPages: number;
  elements: PlacedElement[];
  warnings: string[];
  /** 水印图层 HTML（面板级 watermarkOptions 生成），没有则不输出 */
  watermark?: string;
  /**
   * 面板级字体（`panel.fontFamily`）。
   *
   * 元素自己没设 `fontFamily` 时会写 `font-family:inherit`，靠这个值生效，
   * 所以面板字体必须真的落在页容器上。
   */
  fontFamily?: string;
  /** 纸张方向（来自面板 orient，仅自定义纸质有效） */
  orient?: 'portrait' | 'landscape';
}

/** 异步解析图片地址时传入的上下文（模板保存的是 ID / 相对路径等非直链地址） */
export interface ResolveImageSrcContext {
  /** 模板里的原始图片元素，调用方不要修改它 */
  element: PrintElement;
  /** 合并元素类型默认值后的 options */
  options: Record<string, unknown>;
  /** 本次渲染的打印数据 */
  data: PrintData;
  /** 元素 key（`${panelIndex}:${elementIndex}`） */
  key: string;
  /** 所在面板下标 */
  panelIndex: number;
  /** 是否绑定了 field */
  bound: boolean;
  /** formatter（若有）之后、解析之前的原始地址 */
  raw: string;
}

export interface LayoutOptions {
  runner?: CodeRunner;
  registry?: ElementRegistry;
  measurer?: TextMeasurer;
  /** 任意 HTML 的高度测量函数；不传则元素内部的 renderFormatter 只能改用估算 */
  htmlMeasurer?: HtmlMeasurer;
  /**
   * 偶数页页码切换：开启后偶数页页码水平镜像到右侧。
   *
   * 未传时读取面板字段 `panel.paperNumberToggleInEven`（属性面板可设置）；
   * 开启后页码为偶数的页按 `paperNumberLeft` 从右侧定位，与奇数页形成左右镜像（书刊装订常见排版）；默认关闭。
   */
  paperNumberToggleInEven?: boolean;
  /* ---- 以下为页面设置属性的打印参数覆盖（未传时读取面板字段） ---- */
  /** pt，页面内容整体偏移 */
  leftOffset?: number;
  topOffset?: number;
  /** 打印规则：'' 默认 / 'odd' 保持奇数页 / 'even' 保持偶数页 */
  panelPaperRule?: '' | 'odd' | 'even';
  /** 分页规则：'' 默认 / 'none' 不分页（面板高度随内容增长） */
  panelPageRule?: '' | 'none';
  /** 面板级默认字体 */
  fontFamily?: string;
  /** 纸张方向：'' 默认 / '1' 纵向 / '2' 横向 */
  orient?: '' | '1' | '2';
  /** 多面板排列 */
  panelLayoutOptions?: PanelLayoutOptions;
  /** 尾页页尾阈值（pt） */
  lastPaperFooter?: number;
  /**
   * 异步解析图片地址（例如模板或打印数据里只存资源 ID，渲染时再换取临时签名 URL）。
   *
   * 调用时机：同步 `formatter` 执行之后、分页与元素渲染之前。
   * - `raw` 是取到的原始地址（绑定字段时为 formatter 后的字段值，否则为 `options.src` 经 formatter 后的值）；
   * - 返回地址字符串即写进 `<img src>`，不再二次套 formatter；
   * - 返回 `undefined` / `null` / 空串或抛错时回退原始地址，并把失败记入 `warnings`，不阻断打印；
   * - 相同 `raw` 只解析一次并并发执行，结果复用到所有引用该地址的图片元素。
   *
   * 若解析出的地址跨域且要导出 PDF，建议由本钩子直接返回 dataURL 或带 CORS 的地址，
   * 否则光栅化 PDF 时画布会被污染而回退原图。
   */
  resolveImageSrc?: (
    raw: string,
    ctx: ResolveImageSrcContext,
  ) => string | undefined | null | Promise<string | undefined | null>;
}

export interface LayoutResult {
  pages: LayoutPage[];
  warnings: string[];
  /** 代码型属性的编译/执行错误，按元素定位 */
  codeErrors: Array<{ key: string; prop: string; error: string }>;
  /** 多面板排列设置（取首面板，可被打印参数覆盖） */
  layoutOptions?: PanelLayoutOptions;
}

interface CallSite {
  key: string;
  prop: 'formatter' | 'styler';
  src: string;
  args: unknown[];
}

/**
 * 告警里指代元素：与元素标题用同一种取法 —— `options.title` → `printElementType.title` → 注册类型中文名，
 * 有字段名时以 `（field）` 补充（如「表格（items）」）。
 */
function warningElementLabel(el: PrintElement, def: ElementDefinition | undefined): string {
  const own = typeof el.options.title === 'string' ? el.options.title.trim() : '';
  const typeTitle = typeof el.printElementType?.title === 'string' ? el.printElementType.title.trim() : '';
  const base = own || typeTitle || def?.name || el.printElementType?.type || 'unknown';
  const field = typeof el.options.field === 'string' ? el.options.field.trim() : '';
  return field ? `${base}（${field}）` : base;
}

export async function layoutTemplate(
  template: Template,
  data: PrintData = {},
  opts: LayoutOptions = {},
): Promise<LayoutResult> {
  const registry = opts.registry ?? defaultRegistry;
  const runner = opts.runner ?? new InlineRunner();
  const measurer = opts.measurer ?? new ApproxMeasurer();
  /**
   * 没有 DOM 时（Node / 打印服务端）也要准备一个量 HTML 的办法，
   * 否则 `renderFormatter` 返回的自定义 HTML 一律按一行算，整张表的分页全偏。
   * 调用方显式传 `DomHtmlMeasurer` 时以传入的为准。
   */
  const htmlMeasurer = opts.htmlMeasurer ?? new TextHtmlMeasurer(measurer);

  const warnings: string[] = [];
  const codeErrors: LayoutResult['codeErrors'] = [];
  const sites: CallSite[] = [];
  const panels = template?.panels ?? [];

  // ---------- pass 0：收集调用点 ----------
  // 元素内部（如表格 columns 里的 renderFormatter / rowsColumnsMerge）也要一并编译，
  // 这样元素在 render 里可以同步取用，而 core 不必知道它们的参数形状。
  const innerSources = new Set<string>();

  panels.forEach((panel, pi) => {
    (panel.printElements ?? []).forEach((el, ei) => {
      const key = `${pi}:${ei}`;
      const raw = getField(data, el.options.field);
      if (typeof el.options.formatter === 'string' && el.options.formatter.trim()) {
        sites.push({ key, prop: 'formatter', src: el.options.formatter, args: [raw, el.options, data] });
      }
      if (typeof el.options.styler === 'string' && el.options.styler.trim()) {
        // styler 的参数依次是 value / options / $el / templateData。
        // 渲染时不提供活 DOM，第 3 参传 undefined，第 4 参传模板数据。
        sites.push({ key, prop: 'styler', src: el.options.styler, args: [raw, el.options, undefined, data] });
      }
      collectCodeSources(el.options, innerSources);
      /**
       * `printElementType` 上也有代码型属性，设计器会把它们写到那里：
       * 分组函数（groupFields / groupFormatter / groupFooterFormatter /
       * groupFieldsFormatter）、合并函数（rowsColumnsMerge）、多组脚函数
       * （gridColumnsFooterFormatter）。这些源码也要进编译表，
       * 否则 `ctx.compile` 取不到函数，元素侧 `if (fn)` 会跳过。
       */
      collectCodeSources(el.printElementType, innerSources);
    });
  });

  const uniqueSources = [...new Set([...sites.map((s) => s.src), ...innerSources])];
  const compiled = await runner.compile(uniqueSources);
  const fnBySource = new Map(uniqueSources.map((src, i) => [src, compiled[i]]));


  const formatted = new Map<string, unknown>();
  const styleByKey = new Map<string, string>();
  /** 异步解析成功的图片地址，按元素 key 存；仅图片元素读取 */
  const resolvedImageSrc = new Map<string, string>();
  const env = {
    measurer,
    htmlMeasurer,
    data,
    formatted,
    styleByKey,
    resolvedImageSrc,
    compile: (src: string) => fnBySource.get(src),
    /** 当前面板的字体（元素未设 fontFamily 时，测量要用它而不是通用 sans-serif） */
    panelFontFamily: undefined as string | undefined,
  };

  for (const site of sites) {
    const fn = fnBySource.get(site.src);
    if (!fn) continue;
    try {
      const out = fn(...site.args);
      if (site.prop === 'formatter') formatted.set(site.key, normalizeCodeValue(out));
      else styleByKey.set(site.key, cssToInline(out));
    } catch (e) {
      codeErrors.push({ key: site.key, prop: site.prop, error: (e as Error).message });
    }
  }

  // ---------- pass 0.5：异步解析图片地址（去重 + 并发，失败回退原值） ----------
  if (opts.resolveImageSrc) {
    const imageDef = registry.get('image');
    /** 相同原始地址只解析一次，结果回填给所有引用它的元素 */
    const byRaw = new Map<string, ResolveImageSrcContext[]>();
    panels.forEach((panel, pi) => {
      (panel.printElements ?? []).forEach((el, ei) => {
        if (el.printElementType?.type !== 'image') return;
        const key = `${pi}:${ei}`;
        const bound = typeof el.options.field === 'string' && el.options.field.trim() !== '';
        let raw: string;
        if (bound) {
          // 绑定字段时 pass 0 已应用 formatter（见 sites 收集）
          const v = formatted.has(key) ? formatted.get(key) : getField(data, el.options.field);
          raw = v === undefined || v === null ? '' : String(v);
        } else {
          let src = el.options.src === undefined || el.options.src === null ? '' : String(el.options.src);
          const fn = typeof el.options.formatter === 'string' ? fnBySource.get(el.options.formatter) : undefined;
          if (fn) {
            try {
              const out = normalizeCodeValue(fn(el.options.src ?? '', el.options, data));
              if (out !== undefined && out !== null) src = String(out);
            } catch {
              // 与 imageElement.render 一致：formatter 失败保留原 src
            }
          }
          raw = src;
        }
        if (!raw) return;
        const ctx: ResolveImageSrcContext = {
          element: el,
          options: { ...(imageDef?.defaultOptions ?? {}), ...el.options },
          data,
          key,
          panelIndex: pi,
          bound,
          raw,
        };
        const list = byRaw.get(raw) ?? [];
        list.push(ctx);
        byRaw.set(raw, list);
      });
    });

    await Promise.all(
      [...byRaw.entries()].map(async ([raw, list]) => {
        try {
          const out = await opts.resolveImageSrc!(raw, list[0]!);
          if (typeof out === 'string' && out.trim()) {
            for (const c of list) resolvedImageSrc.set(c.key, out.trim());
          } else {
            warnings.push(`图片地址 "${raw}" 异步解析未返回地址，已回退原始值`);
          }
        } catch (e) {
          warnings.push(`图片地址 "${raw}" 异步解析失败：${(e as Error).message}，已回退原始值`);
        }
      }),
    );
  }

  // ---------- pass 1 / 2：分段 -> 拼页 ----------
  const pages: LayoutPage[] = [];
  /** 不分页模式下每页因正文增长而下移页脚带/页码的距离（按全局页 index） */
  const pageShifts = new Map<number, number>();

  for (let pi = 0; pi < panels.length; pi++) {
    const panel = panels[pi]!;
    const width = mmToPt(panel.width ?? 210);
    const height = mmToPt(panel.height ?? 297);
    const header = pt(numOr(panel.paperHeader, 0));
    const footer = pt(numOr(panel.paperFooter, height as number));

    /**
     * 每页页脚（用**全局页索引**）：
     *   索引 0      → firstPaperFooter ?? oddPaperFooter ?? paperFooter
     *   索引偶数    → oddPaperFooter   ?? paperFooter    // 全局第 1/3/5… 页
     *   索引奇数    → evenPaperFooter  ?? paperFooter    // 全局第 2/4/6… 页
     * 命名反直觉但自洽：索引 0 是第 1 页，索引偶数 = 奇数页。
     * `lastPaperFooter` 是死属性，不实现。
     */
    const pAny = panel as {
      firstPaperFooter?: number;
      oddPaperFooter?: number;
      evenPaperFooter?: number;
    };
    const globalStart = pages.length;
    const footerAt = (globalPageIndex: number): number => {
      const base = footer as number;
      if (globalPageIndex === 0) return numOr(pAny.firstPaperFooter, numOr(pAny.oddPaperFooter, base));
      return globalPageIndex % 2 === 0 ? numOr(pAny.oddPaperFooter, base) : numOr(pAny.evenPaperFooter, base);
    };

    // 打印规则 / 分页规则 / 尾页页尾：打印参数优先，未传时读取面板字段
    const panelPaperRule = opts.panelPaperRule ?? (panel as { panelPaperRule?: '' | 'odd' | 'even' }).panelPaperRule ?? '';
    const panelPageRule = opts.panelPageRule ?? (panel as { panelPageRule?: '' | 'none' }).panelPageRule ?? '';
    /** 不分页（连续纸）：不换页，面板高度随内容增长 */
    const pageless = panelPageRule === 'none';
    const lastPaperFooter = opts.lastPaperFooter ?? (panel as { lastPaperFooter?: number }).lastPaperFooter;

    // 面板级整体偏移（left/top 偏移等效于所有元素平移；打印参数可覆盖）
    const offsetX = numOr(opts.leftOffset ?? (panel as { leftOffset?: number }).leftOffset, 0);
    const offsetY = numOr(opts.topOffset ?? (panel as { topOffset?: number }).topOffset, 0);

    // 水印是面板级属性：整个面板的每一页共用同一份图层
    const panelWatermark = watermarkHtml((panel as { watermarkOptions?: WatermarkOptions }).watermarkOptions);

    // 面板级字体：元素没设 fontFamily 时靠它生效（元素侧写 font-family:inherit）；打印参数可覆盖
    const fontSource = opts.fontFamily ?? (panel as { fontFamily?: unknown }).fontFamily;
    const panelFontFamily =
      typeof fontSource === 'string' ? fontSource.trim() || undefined : undefined;
    env.panelFontFamily = panelFontFamily;

    // 纸张方向（仅自定义纸质有效，透传给打印 @page 与渲染元信息）
    const orientRaw = String(opts.orient ?? (panel as { orient?: unknown }).orient ?? '').trim();
    const pageOrient: 'portrait' | 'landscape' | undefined =
      orientRaw === '2' ? 'landscape' : orientRaw === '1' ? 'portrait' : undefined;

    // 页码元素已移除，统一用面板自动页码（paperNumber*）。旧模板里残留的
    // pageNumber 元素直接忽略：既不渲染成占位块，也不参与分页占位。
    const els = (panel.printElements ?? []).filter(
      (el) => el.printElementType?.type !== 'pageNumber',
    );
    const segments = new Map<string, ElementSegment[]>();
    /** 首段所在页（0-based），只有正文流元素才有 */
    const startPageOf = new Map<string, number>();
    /** 首段 y（续页统一从 paperHeader 开始，所以只记首段） */
    const firstYOf = new Map<string, number>();
    /**
     * 元素实际宽度 —— 只在元素自报 `RenderResult.width` 且大于声明宽度时才有值。
     * 目前唯一来源是条码的 `barAutoWidth`：符号的自然宽度撑开元素框。
     * 只放大不缩小，且不写回模板（模板对象保持用户给的原样，重复渲染幂等）。
     */
    const widthOf = new Map<string, number>();
    let pageCount = 1;

    /**
     * 元素分区 —— 规则按元素在页面上的落点归纳：
     *
     *   header  页眉带（top + height ≤ paperHeader）→ 每页在声明位置重复
     *   footer  页脚带（top ≥ paperFooter）        → 每页在声明位置重复
     *   fixed   显式 fixed                        → 每页在声明位置重复
     *   body    其余                              → 串成一条纵向流
     *
     * 例：续页只重复了 top=10.5/27（10.5+27、27+13 都 ≤ paperHeader 49.5）、
     * fixed 的 vline(57) 与 text(346.5)、以及 784.5/786/790.5/810 这几个 ≥ paperFooter(780) 的页脚带；
     * 而从 61.5 起的图片、标题、表格都只在正文流里出现一次。
     */
    type Zone = 'header' | 'footer' | 'fixed' | 'body';
    const zones: Zone[] = els.map((el) => {
      /**
       * `fixed` 的真值判断要宽松：设计器是下拉框，存下来的是字符串 `'true'`；
       * 存量模板里也大量是字符串。只认布尔 `true` 时，面板选了「是」也照样不生效。
       */
      if (el.options.fixed === true || String(el.options.fixed) === 'true') return 'fixed';
      const top = numOr(el.options.top, 0);
      const h = numOr(el.options.height, 0);
      if ((header as number) > 0 && top + Math.max(h, 1) <= (header as number) + 0.5) return 'header';
      if (top >= (footer as number) - 0.5) return 'footer';
      return 'body';
    });

    const bodyOrder = zones.map((z, idx) => (z === 'body' ? idx : -1)).filter((idx) => idx >= 0);
    /**
     * 正文流按**视觉位置**而非数组添加顺序处理（先 top、再 left 稳定排序）。
     *
     * 设计器里元素是「后加的排在数组末尾」，但作者可能把它拖到中间位置。
     * 若按数组顺序排版，这个后加元素会在所有元素之后才处理：
     *  - 它的 pageBreak 会甩到最后一页，而不是它视觉位置对应的那一页；
     *  - 它参与 delta 的高度差也会算错位置。
     * 典型：入库表(top56)、出库表(top332)、后加的「文本」(top197, pageBreak)，
     * 期望文本在第一个表格后触发分页，按数组顺序却跑到两个表格之后。
     *
     * 这里只排序「处理顺序」，元素本身仍用原始索引 ei 作 key，不影响引用与显示。
     */
    bodyOrder.sort((a, b) => {
      const ea = els[a]!, eb = els[b]!;
      const ta = numOr(ea.options.top, 0), tb = numOr(eb.options.top, 0);
      if (Math.abs(ta - tb) > 0.01) return ta - tb;
      const la = numOr(ea.options.left, 0), lb = numOr(eb.options.left, 0);
      if (Math.abs(la - lb) > 0.01) return la - lb;
      return a - b; // 稳定：top/left 相同保持添加顺序
    });

    const bodyTop = header as number;
    // 不分页模式：内容区不限高，不触发自然换页
    const bodyBottom = pageless ? Number.POSITIVE_INFINITY : (footer as number);
    const fullBody = pageless ? 1e6 : Math.max(1, bodyBottom - bodyTop);

    let cursorPage = 0;
    /**
     * 整块平移量（两种情形共用一个变量）：
     *   - 静态元素：delta += 实际高度 − 声明高度，差值传给后面所有元素。
     *     template4 的表格声明 126pt、实际 468.75pt，后续元素整体 +342.75 就是这么来的。
     *     注意**不做重叠避让** —— 允许作者把文字叠在图片上，
     *     强行避让会把本来就该重叠的元素推开。
     *   - 跨页元素：它的高度取决于分页结果，声明高度没有意义，所以改为把后续整块
     *     锚定到它末页的下沿。template1 实测 +69.25 = 表格末页下沿 424.25 − 后续块最小 top 355。
     */
    let delta = 0;

    /**
     * 前一个正文元素的声明盒，用于判定「并排」。
     *
     * 每个元素维护一个 `referenceElement`。并排时它的 y 只继承参考元素的位置偏移；
     * 上下排列时还要吃高度差。判定并排的条件是当前元素的 top 落在参考元素的垂直区间里。
     *
     * 全局 `delta` 会把每个元素的高度差无条件往后传，表格/长文本占满整行时可行，
     * 但「左侧客户信息 / 右侧单号日期」这种并排布局不行：
     * 左侧长文本比声明高度矮时，右侧元素会被整体推上去。
     */
    let prevBox: { top: number; height: number } | null = null;

    /**
     * 当前并排组的起始页（0-based）。
     *
     * 左侧跨页元素会把全局 `cursorPage` 推到末页（例如 longText 占 3 页），
     * 但同一排的右侧元素仍应落在并排组的起点页，不能跟着跑到末页。
     * 每进入一个新组（不与前一个元素并排）时记录当时的 `cursorPage`。
     */
    let rowStartPage = 0;

    /** 当前元素是否与上一个元素并排（声明 top 落在上一个元素的声明盒内） */
    const sideBySideWith = (declaredTop: number): boolean =>
      prevBox !== null && declaredTop >= prevBox.top && declaredTop < prevBox.top + prevBox.height;

    for (let bi = 0; bi < bodyOrder.length; bi++) {
      const ei = bodyOrder[bi]!;
      const el = els[ei]!;
      const key = `${pi}:${ei}`;
      const type = el.printElementType?.type ?? 'unknown';
      const def = registry.get(type);
      const declaredTop = numOr(el.options.top, 0);
      const declaredH = numOr(el.options.height, 0);
      /** 与上一个元素并排时，本元素的高度差不往后传（见 prevBox 的说明） */
      const sideBySide = sideBySideWith(declaredTop);
      if (!sideBySide) rowStartPage = cursorPage;
      /** 进入本元素处理前的页码，用于识别本元素自身造成的换页（自然溢出 / 强制分页） */
      const pageAtStart = cursorPage;
      /**
       * 与下一个元素并排时，本元素同样不传播高度差 —— 并排组共享进入组前的位移，
       * 组内任一元素的实际高度差都不该污染组的基准位移，否则先处理的元素改了 delta，
       * 后处理的同排元素会吃到被改过的 delta 而错位（并排组不影响纵向流）。
       */
      const nextEi = bodyOrder[bi + 1];
      const nextTop = nextEi === undefined ? NaN : numOr(els[nextEi]!.options.top, 0);
      const sideBySideWithNext = Number.isFinite(nextTop) && nextTop >= declaredTop && nextTop < declaredTop + Math.max(declaredH, 1);

      /** 掉页：整块挪到下一页顶部，本元素成为新的分页起点 */
      const breakPage = () => {
        cursorPage += 1;
        delta = bodyTop - declaredTop;
      };

      /**
       * 强制分页（面板「强制分页」，模板键 `pageBreak`）。
       *
       * 先让元素按正常流落位（可能已经因溢出自己换过页），再在它前面插入一个空页、把元素顶到 paperHeader。
       * 也就是说 pageBreak 的空页和自然换页是**叠加**的。
       *
       * 因此这里不能在循环开头就 breakPage() —— 那会先把 delta 重置使 y=bodyTop，
       * 后面的自然换页判据（y>bodyTop）就不再成立，两次换页被合并成一次，
       * 于是「两个跨页表格中间的文本设了强制分页」看起来毫无变化。
       * 正确做法是在各分支算出自然落位 y 之后，再叠加 pageBreak 的空页。
       */
      const wantBreak = el.options.pageBreak === true || String(el.options.pageBreak) === 'true';
      /** 在元素自然落位之后叠加强制分页的空页：额外换一页并把元素锚到正文顶部 */
      const applyPageBreak = () => {
        if (!wantBreak || pageless) return;
        cursorPage += 1;
        delta = bodyTop - declaredTop;
      };

      if (!def) {
        const h = Math.max(declaredH, 1);
        let y = declaredTop + delta;
        if (y + h > bodyBottom + 0.5 && y > bodyTop + 0.5) {
          breakPage();
          y = declaredTop + delta;
        }
        applyPageBreak();
        y = declaredTop + delta;
        segments.set(key, [{ html: placeholderHtml(type), height: pt(h) }]);
        startPageOf.set(key, sideBySide ? rowStartPage + (cursorPage - pageAtStart) : cursorPage);
        firstYOf.set(key, y);
        if (!sideBySide && !sideBySideWithNext) delta += h - declaredH;
        prevBox = { top: declaredTop, height: declaredH };
        warnings.push(`未注册的元素类型 "${type}"，已显示占位块`);
        continue;
      }

      const ctx = buildCtx(el, key, def, env);
      try {
        if (def.paginate) {
          let y = declaredTop + delta;
          // 首页剩余空间太小（不足正文区两成）就直接换页，否则会排出
          // 「一页只放一行表头」这种残页。已经贴在正文区顶部时无处可退，只能照排。
          if (y > bodyTop + 0.5 && bodyBottom - y < Math.max(24, fullBody * 0.2)) {
            breakPage();
            y = declaredTop + delta;
          }
          applyPageBreak();
          y = declaredTop + delta;

          // 并排时落在组起点页；不能沿用已被左侧跨页元素推后的 cursorPage
          // （本元素自身触发的换页 pageAtStart→cursorPage 仍要叠加，如强制分页）
          const startPage = sideBySide ? rowStartPage + (cursorPage - pageAtStart) : cursorPage;
          const pageBase = globalStart + startPage;
          const segs = await def.paginate(ctx, {
            usableHeight: pt(pageless ? 1e6 : Math.max(0, footerAt(pageBase) - y)),
            continuationHeight: pt(fullBody),
            continuationHeightAt: (i) => pt(pageless ? 1e6 : Math.max(0, footerAt(pageBase + 1 + i) - (header as number))),
          });
          if (!segs.length) segs.push({ html: '', height: pt(0) });

          const lastSeg = segs[segs.length - 1]!;
          // 排版占位高度：lHeight 抬高它（后续元素落点），但元素可视盒高仍是 height。
          const lastH = (lastSeg.flowHeight ?? lastSeg.height) as number;
          // 续页从 paperHeader 开始
          const segBottom = segs.length === 1 ? y + lastH : bodyTop + lastH;

          if (segs.length === 1) {
            if (!sideBySide && !sideBySideWithNext) delta += lastH - declaredH;
          } else if (!sideBySide && !sideBySideWithNext) {
            /**
             * 跨页元素之后的整块锚定。
             *
             * 计算式为 `y = ref.bottomInLastPaper + (el.top - ref.top - ref.height)`，
             * 换成「全局位移」就是 `delta = bottom - ref.top - ref.height`。
             * 位移按元素自身的声明盒计算，后续块保留模板中声明的 top 间距。
             */
            delta = segBottom - declaredTop - declaredH;
          }

          segments.set(key, segs);
          startPageOf.set(key, startPage);
          firstYOf.set(key, y);
          prevBox = { top: declaredTop, height: declaredH };
          cursorPage = Math.max(cursorPage, startPage + segs.length - 1);
          pageCount = Math.max(pageCount, cursorPage + 1);
        } else {
          const res = await def.render(ctx);
          const h = (res.height ?? ctx.height) as number;
          if (res.width && res.width > ctx.width + 0.01) widthOf.set(key, res.width);
          let y = declaredTop + delta;
          if (y + h > bodyBottom + 0.5 && y > bodyTop + 0.5) {
            breakPage();
            y = declaredTop + delta;
          }
          applyPageBreak();
          y = declaredTop + delta;
          if (!pageless && y + h > bodyBottom + 0.5) {
            warnings.push(
              `${warningElementLabel(el as PrintElement, def)}高 ${h.toFixed(1)}pt，从 ${y.toFixed(1)}pt 起排会超出页脚 ${(y + h - bodyBottom).toFixed(1)}pt`,
            );
          }
          segments.set(key, [{ html: res.html, height: pt(h) }]);
          startPageOf.set(key, sideBySide ? rowStartPage + (cursorPage - pageAtStart) : cursorPage);
          firstYOf.set(key, y);
          if (!sideBySide && !sideBySideWithNext) delta += h - declaredH;
          prevBox = { top: declaredTop, height: declaredH };
        }
      } catch (e) {
        warnings.push(`${warningElementLabel(el as PrintElement, def)}渲染失败：${(e as Error).message}`);
        segments.set(key, [{ html: placeholderHtml(type), height: ctx.height }]);
        startPageOf.set(key, sideBySide ? rowStartPage + (cursorPage - pageAtStart) : cursorPage);
        firstYOf.set(key, declaredTop + delta);
        prevBox = { top: declaredTop, height: declaredH };
      }
    }

    /**
     * 页眉带 / 页脚带 / fixed：与正文流无关，只渲染一次，然后在每页的声明位置重复。
     * （第一版重写时漏了这一段，导致这三类元素整块消失 —— 已补。）
     */
    for (let ei = 0; ei < els.length; ei++) {
      const zone = zones[ei]!;
      if (zone === 'body') continue;
      const el = els[ei]!;
      const key = `${pi}:${ei}`;
      const type = el.printElementType?.type ?? 'unknown';
      const def = registry.get(type);
      if (!def) {
        segments.set(key, [{ html: placeholderHtml(type), height: pt(Math.max(numOr(el.options.height, 1), 1)) }]);
        warnings.push(`未注册的元素类型 "${type}"，已显示占位块`);
        continue;
      }
      const ctx = buildCtx(el, key, def, env);
      try {
        const res = await def.render(ctx);
        if (res.width && res.width > ctx.width + 0.01) widthOf.set(key, res.width);
        segments.set(key, [{ html: res.html, height: res.height ?? ctx.height }]);
      } catch (e) {
        warnings.push(`${warningElementLabel(el as PrintElement, def)}渲染失败：${(e as Error).message}`);
        segments.set(key, [{ html: placeholderHtml(type), height: ctx.height }]);
      }
    }

    const basePageCount = Math.max(pageCount, cursorPage + 1);

    /**
     * 生成一个面板的页面列表。
     * 补页（打印规则 / 尾页页尾）需要重算页数：先按基础页数生成一次拿到末页内容底边，
     * 再按最终页数重建（补页只增加空白页，不影响已有页的布局）。
     */
    const buildPanelPages = (
      count: number,
    ): { list: LayoutPage[]; lastBottom: number; shifts: Map<number, number> } => {
      const list: LayoutPage[] = [];
      const shifts = new Map<number, number>();
      let lastPageBottom = 0;
      for (let p = 0; p < count; p++) {
        const page = {
          index: pages.length + p,
          panelIndex: pi,
          width,
          height,
          header,
          footer: pt(footerAt(globalStart + p)),
          pageNumber: p + 1,
          totalPages: count,
          elements: [] as PlacedElement[],
          warnings: [] as string[],
          watermark: panelWatermark,
          ...(panelFontFamily ? { fontFamily: panelFontFamily } : {}),
          ...(pageOrient ? { orient: pageOrient } : {}),
        } satisfies LayoutPage;

        // 第一遍：算出本页每个可见元素的分段与 y，正文底边用来决定不分页时的增长量。
        // 输出顺序按视觉位置（先 top、再 left 稳定排序），
        // DOM 中后出现的元素盖住先出现的。
        const placed: Array<{ ei: number; y: number; seg: ElementSegment }> = [];
        const outputOrder = els.map((_, i) => i).sort((a, b) => {
          const ea = els[a]!, eb = els[b]!;
          const ta = numOr(ea.options.top, 0), tb = numOr(eb.options.top, 0);
          if (Math.abs(ta - tb) > 0.01) return ta - tb;
          const la = numOr(ea.options.left, 0), lb = numOr(eb.options.left, 0);
          if (Math.abs(la - lb) > 0.01) return la - lb;
          return a - b;
        });
        let bodyBottomOnPage = 0;
        for (const ei of outputOrder) {
          const el = els[ei]!;
          const key = `${pi}:${ei}`;
          const zone = zones[ei]!;
          const segs = segments.get(key);
          if (!segs?.length) continue;

          /**
           * 正文流元素的「显示规则」只有 `none`（始终隐藏）生效。
           *
           * 对齐原版 hiprint：它在 `getHtml()` **之后**才判
           * `"none" != options.showInPage`，所以隐藏元素不追加 DOM，但仍已参与
           * 分页、delta 位移与后续元素定位。`first/odd/even/last` 对正文流无效
           * —— 正文流元素只在自己的落点页出现一次，不像 fixed/页眉/页脚那样每页重复。
           */
          if (zone === 'body' && String(el.options.showInPage ?? '') === 'none') continue;

          let seg: ElementSegment | undefined;
          let y = numOr(el.options.top, 0);
          if (zone === 'body') {
            // 正文流：第 idx 段落在 startPage + idx 页；续页从 paperHeader 开始
            const idx = p - (startPageOf.get(key) ?? 0);
            if (idx < 0 || idx >= segs.length) continue;
            seg = segs[idx];
            y = idx === 0 ? (firstYOf.get(key) ?? y) : (header as number);
          } else {
            // 页眉带 / 页脚带 / fixed：每页都在声明位置重复，只取首段
            // 但「显示规则 / 隐藏规则」会按页把它们排掉
            if (!visibleInPage(el.options, p, count)) continue;
            seg = segs[0];
          }
          if (!seg) continue;
          placed.push({ ei, y, seg });
          if (zone === 'body') {
            bodyBottomOnPage = Math.max(bodyBottomOnPage, y + ((seg.flowHeight ?? seg.height) as number));
          }
        }

        /**
         * 不分页（连续纸）：正文不受页脚边界限制，页高随内容增长。
         *
         * 正文越过页脚边界后，页脚带元素和自动页码整体跟着下移同样的距离，
         * 原纸张底部的留白（height - paperFooter）保持不变，避免正文和页脚/页码重叠。
         */
        const shift =
          pageless && bodyBottomOnPage > (footer as number)
            ? bodyBottomOnPage - (footer as number)
            : 0;
        shifts.set(page.index, shift);

        let pageBottom = 0;
        for (const { ei, y: placedY, seg } of placed) {
          const el = els[ei]!;
          const key = `${pi}:${ei}`;
          const zone = zones[ei]!;
          // 页脚带元素（含放在页脚区且勾了位置固定的）随纸张增长一起下移
          const inFooterBand =
            zone === 'footer' ||
            (zone === 'fixed' && numOr(el.options.top, 0) >= (footer as number) - 0.5);
          const y = pageless && inFooterBand ? placedY + shift : placedY;

          if (seg.warnings?.length) {
            const elDef = registry.get(el.printElementType?.type ?? 'unknown');
            const label = warningElementLabel(el as PrintElement, elDef);
            page.warnings.push(...seg.warnings.map((w) => `${label}：${w}`));
          }

          const rot = elementRotateOf(el.options, String(el.printElementType?.type ?? ''));
          page.elements.push({
            key,
            idx: ei,
            type: el.printElementType?.type ?? 'unknown',
            x: pt(numOr(el.options.left, 0) + offsetX),
            y: pt(y + offsetY),
            w: pt(widthOf.get(key) ?? numOr(el.options.width, 100)),
            h: seg.height,
            html: seg.html,
            ...(rot ? { rotate: rot } : {}),
            ...elementBoxStyleOf(el.options, String(el.printElementType?.type ?? 'unknown')),
          });
          // 内容底边（页面局部 y，不含 offset）：用于不分页高度增长与 lastPaperFooter 判断。
          // 用占位高度（含 lHeight）增长面板高度。
          pageBottom = Math.max(pageBottom, y + ((seg.flowHeight ?? seg.height) as number));
        }

        if (pageless) {
          // 连续纸：面板高度随内容增长，页脚带下移后留白与原始纸张一致
          page.height = pt(Math.max(height as number + shift, pageBottom));
          if (shift > 0) page.footer = pt(footerAt(globalStart + p) + shift);
        }
        lastPageBottom = pageBottom;
        list.push(page);
      }
      return { list, lastBottom: lastPageBottom, shifts };
    };

    const baseBuilt = buildPanelPages(basePageCount);
    let finalPageCount = basePageCount;
    // 尾页页尾：末页内容底边超过阈值则再加一页
    if (
      lastPaperFooter !== undefined &&
      Number.isFinite(Number(lastPaperFooter)) &&
      baseBuilt.lastBottom > Number(lastPaperFooter)
    ) {
      finalPageCount += 1;
    }
    // 打印规则：保持奇数 / 保持偶数页
    if (panelPaperRule === 'odd' && finalPageCount % 2 === 0) finalPageCount += 1;
    if (panelPaperRule === 'even' && finalPageCount % 2 === 1) finalPageCount += 1;
    const built = finalPageCount === basePageCount ? baseBuilt : buildPanelPages(finalPageCount);
    for (const pg of built.list) {
      if (pg.warnings.length) warnings.push(...pg.warnings);
    }
    for (const [idx, d] of built.shifts) pageShifts.set(idx, d);
    pages.push(...built.list);
  }

  // ---------- pass 3：页码 ----------
  /**
   * 页码必须等所有面板排完再算：每页的自动页码要按 paperNumberContinue
   * 决定是跨面板续编还是每个面板重新从 1 开始，都要依赖全局页数。
   */
  const totalPages = pages.length;
  const panelFirstPage = new Map<number, number>();
  const panelPages = new Map<number, number>();
  for (const pg of pages) {
    if (!panelFirstPage.has(pg.panelIndex)) panelFirstPage.set(pg.panelIndex, pg.index);
    panelPages.set(pg.panelIndex, (panelPages.get(pg.panelIndex) ?? 0) + 1);
  }

  for (const pg of pages) {
    const panel = (panels[pg.panelIndex] ?? {}) as {
      paperNumberLeft?: number;
      paperNumberTop?: number;
      paperNumberDisabled?: boolean;
      paperNumberContinue?: boolean;
      paperNumberFormat?: string;
    };
    // 默认 true：多面板时页码跨面板连续
    const cont = panel.paperNumberContinue !== false;
    pg.pageNumber = cont ? pg.index + 1 : pg.index - (panelFirstPage.get(pg.panelIndex) ?? 0) + 1;
    pg.totalPages = cont ? totalPages : (panelPages.get(pg.panelIndex) ?? 1);
  }

  /**
   * 面板级自动页码：每页右下角输出一个 `<span class="hiprint-paperNumber">`，
   * 不是模板元素。
   */
  for (const pg of pages) {
    const panel = (panels[pg.panelIndex] ?? {}) as {
      paperNumberLeft?: number;
      paperNumberTop?: number;
      paperNumberDisabled?: boolean;
      paperNumberFormat?: string;
      paperNumberToggleInEven?: boolean;
    };
    if (panel.paperNumberDisabled) continue;
    const text = formatPageNumber(panel.paperNumberFormat, pg.pageNumber, pg.totalPages);
    // 设计器与打印共用同一套定位/宽度计算，所见即所得。
    // 0 等于「未设置」：右下角、宽度贴合文本、右边缘距右 30pt，长格式向左延伸不溢出纸张。
    // 偶数页切换：页码为偶数的页改从右侧定位。
    // 打印参数优先，未传时读取属性面板写入的面板字段。
    const toggleInEven = opts.paperNumberToggleInEven ?? panel.paperNumberToggleInEven;
    const mirror = Boolean(toggleInEven) && pg.pageNumber % 2 === 0;
    const box = pageNumberBox(panel, text, pg.width as number, pg.height as number, mirror);
    // 不分页且页高增长时：显式 paperNumberTop 原本相对原纸张定位，跟着纸张一起下移；
    // 未设置时 pageNumberBox 已按新页高取底边，无需再加。
    const pageShift = pageShifts.get(pg.index) ?? 0;
    if (pageShift > 0 && panel.paperNumberTop) box.top += pageShift;
    pg.elements.push({
      key: `paperNumber:${pg.index}`,
      type: 'pageNumber',
      x: pt(box.left),
      y: pt(box.top),
      w: pt(box.width),
      h: pt(box.height),
      html: `<span style="font-size:9pt;white-space:nowrap">${escapeHtml(text)}</span>`,
    });
  }

  const layoutOptions = opts.panelLayoutOptions ?? panels[0]?.panelLayoutOptions;
  return {
    pages,
    warnings,
    codeErrors,
    ...(layoutOptions ? { layoutOptions } : {}),
  };
}

/** 盒样式与换行模式（空值不写，避免污染 DOM）；设计器与打印共用同一套 */
/**
 * 「显示规则 / 隐藏规则」判定。
 *
 * 含义（`pageIndex` 从 0 起）：
 *   showInPage = 'none'   → 始终隐藏
 *   showInPage = 'first'  → 第一页
 *   showInPage = 'odd'    → 第 1、3、5… 页（0-based 偶数下标）
 *   showInPage = 'even'   → 第 2、4、6… 页（0-based 奇数下标）
 *   showInPage = 'last'   → 末页
 *   unShowInPage = 'first' / 'last' → 在上述结果上再排掉首页 / 末页
 *
 * 两处特例：
 *   - `odd` 且 `unShowInPage='first'` 时首页已被排除；
 *   - `showInPage` 命中 `last` 分支之前，先过一道「末页且 unShowLast」的排除。
 */
export function visibleInPage(
  options: Record<string, unknown>,
  pageIndex: number,
  totalPages: number,
): boolean {
  const show = String(options.showInPage ?? '');
  const hide = String(options.unShowInPage ?? '');
  if (show === 'none') return false;
  if (show) {
    if (show === 'first') return pageIndex === 0;
    if (pageIndex === totalPages - 1 && hide === 'last') return false;
    if (show === 'odd') return (pageIndex !== 0 || hide !== 'first') && pageIndex % 2 === 0;
    if (show === 'even') return pageIndex % 2 === 1;
    if (show === 'last') return pageIndex === totalPages - 1;
  }
  return (pageIndex !== 0 || hide !== 'first') && (pageIndex !== totalPages - 1 || hide !== 'last');
}

export function elementBoxStyleOf(
  options: Record<string, unknown>,
  type: string,
): { boxStyle?: string; wrap?: string } {
  /**
   * 字体写在**元素外框**上，而不是元素内部的根节点。
   *
   * 无值时写 `inherit` 让子元素继承，有值时写元素自己的字体。放在外框上，
   * 元素内部的表格 td / 长文本行 / 条码明文会自动继承，不用各自拼一遍。
   */
  const own = typeof options.fontFamily === 'string' ? options.fontFamily.trim() : '';
  const font = `font-family:${own || 'inherit'}`;
  /**
   * 椭圆的外框也要带圆角：外框承载背景色、内层 div 承载边框和圆角，
   * 外框不加圆角就会把整个矩形涂满。外框补上圆角后背景才被裁成椭圆。
   */
  const ovalClip = type === 'oval' ? 'border-radius:50%' : '';
  const boxStyle = [boxStyleOf(options, type), font, ovalClip].filter(Boolean).join(';');
  const wrap = typeof options.textContentWrap === 'string' ? options.textContentWrap : '';
  return {
    boxStyle,
    ...(wrap ? { wrap } : {}),
  };
}

function buildCtx(
  el: { options: Record<string, unknown>; printElementType?: Record<string, unknown> },
  key: string,
  def: { defaultOptions?: Record<string, unknown> },
  env: {
    measurer: TextMeasurer;
    htmlMeasurer?: HtmlMeasurer;
    data: PrintData;
    formatted: Map<string, unknown>;
    styleByKey: Map<string, string>;
    resolvedImageSrc: Map<string, string>;
    compile: (src: string) => ((...args: unknown[]) => unknown) | undefined;
    panelFontFamily?: string;
  },
): RenderContext {
  const ownFont = typeof el.options.fontFamily === 'string' ? el.options.fontFamily.trim() : '';
  /**
   * 字体按两级规则取值：
   *   元素设了 → 用它
   *   元素没设 → `inherit`，实际生效的是面板字体（页容器上的 font-family）
   *
   * 渲染与测量必须用同一个值：测量拿不到 `inherit`（Canvas 的 font 属性不接受），
   * 所以 ctx.fontFamily 给的是**解析后的具体字体名**，只用于量宽；
   * 内联样式里写的仍是 inherit / 元素值。
   */
  const baseStyle = env.styleByKey.get(key) ?? '';
  return {
    value: env.formatted.has(key) ? env.formatted.get(key) : getField(env.data, el.options.field as string | undefined),
    data: env.data,
    options: { ...(def.defaultOptions ?? {}), ...el.options },
    width: pt(numOr(el.options.width, 100)),
    height: pt(numOr(el.options.height, 20)),
    style: baseStyle,
    resolvedImageSrc: env.resolvedImageSrc.get(key),
    fontFamily: ownFont || env.panelFontFamily || undefined,
    typeOptions: el.printElementType,
    measurer: env.measurer,
    compile: env.compile,
    measureHtml: env.htmlMeasurer
      ? (html: string, width: number, fontSize?: number, lineHeight?: number) => {
          // 带上解析后的字体：字体不同 → 折行不同 → 高度不同
          const h = env.htmlMeasurer!.height(html, width, fontSize, ownFont || env.panelFontFamily, lineHeight);
          return h === undefined ? undefined : (h as number);
        }
      : undefined,
    measureRows:
      env.htmlMeasurer?.rowHeights
        ? (tableHtml: string, width: number, fontSize?: number) =>
            env.htmlMeasurer!.rowHeights!(tableHtml, width, fontSize ?? 9, ownFont || env.panelFontFamily)
        : undefined,
  };
}

function numOr(v: unknown, fallback: number): number {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 元素旋转角度：画布、属性面板与打印/PDF 共用这一规则（单一来源，避免两边漂移）。
 *
 * - 表格不支持旋转：分页排版的内容块旋转后会与表头/续页/分页框错位。
 *   旧模板残留的 rotate / transform 一律忽略（画布与打印都不转）。
 * - 横线/竖线只认 rotate：面板不提供 transform，旧模板残留的 transform 若参与绘制，
 *   会出现「画布是平的、打印是斜的」。
 * - 其它元素：rotate 有效时优先（显式写 0 也算有效，用于覆盖旧 transform 实现「取消旋转」）；
 *   只有 rotate 缺失/无效时才用旧模板的 transform 补上，旧数据不丢旋转。
 */
export function elementRotateOf(o: Record<string, unknown>, type = ''): number {
  if (type === 'table') return 0;
  if (type === 'hline' || type === 'vline') return numOr(o.rotate, 0);
  const raw = o.rotate;
  if (raw !== undefined && raw !== null && raw !== '') {
    const r = typeof raw === 'string' ? parseFloat(raw) : Number(raw);
    if (Number.isFinite(r)) return r;
  }
  return numOr(o.transform, 0);
}

const UNITLESS = new Set([
  'font-weight', 'opacity', 'z-index', 'line-height', 'flex', 'flex-grow', 'flex-shrink',
  'border-width', 'letter-spacing', 'word-spacing',
]);

/** styler 返回的 CSS 对象 → 内联样式字符串 */
export function cssToInline(css: unknown): string {
  if (!css || typeof css !== 'object') return '';
  return Object.entries(css as Record<string, unknown>)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => {
      const prop = k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
      const val = typeof v === 'number' && !UNITLESS.has(prop) ? `${v}pt` : String(v);
      return `${prop}:${val}`;
    })
    .join(';');
}

function placeholderHtml(type: string): string {
  return `<div style="width:100%;height:100%;border:1px dashed #d04b4b;color:#d04b4b;font-size:9pt;display:flex;align-items:center;justify-content:center;box-sizing:border-box">未支持：${escapeHtml(type)}</div>`;
}

export function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
