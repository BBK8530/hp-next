/**
 * 布局引擎：单面板 -> 1..N 页。
 *
 * 两阶段（沿用 M0 的设计，扩展到分页）：
 *   pass 0  遍历一次模板收集全部代码型属性调用点 -> 一次性批量求值 -> 查表
 *   pass 1  元素按需分段（不可分页的只出一段，可分页的返回 N 段）
 *   pass 2  算出总页数后，再渲染 repeat='each' 的元素（页码），此时页码已知
 *
 * 元素只知道「本页可用高度」，不知道总页数；页码由引擎回填。
 */
import { mmToPt, pt, type Pt } from './units.js';
import { getField, type LegacyPanel, type LegacyTemplate, type PrintData } from './model.js';
import {
  defaultRegistry,
  type ElementRegistry,
  type ElementSegment,
  type RenderContext,
} from './element.js';
import { InlineRunner, collectCodeSources, type CodeRunner } from './code.js';
import { ApproxMeasurer, TextHtmlMeasurer, type HtmlMeasurer, type TextMeasurer } from './measure.js';
import { boxStyleOf, formatPageNumber, watermarkHtml, type WatermarkOptions } from './decorations.js';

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
   * 旋转角度（度）。参照实现是 `transform: rotate(Ndeg)`，**不改变布局盒**，
   * 所以它只影响绘制、不影响分页与坐标。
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
   * 面板级字体（参照实现 `panel.fontFamily`）。
   *
   * 元素自己没设 `fontFamily` 时会写 `font-family:inherit`，靠这个值生效 ——
   * 参照实现的 `fontFamily.css()` 在无值时刻意写 `inherit` 并留了注释
   * 「从父元素继承字体, 否则模板字体无效」，所以面板字体必须真的落在页容器上。
   */
  fontFamily?: string;
}

export interface LayoutOptions {
  runner?: CodeRunner;
  registry?: ElementRegistry;
  measurer?: TextMeasurer;
  /** 任意 HTML 的高度测量能力；不传则元素内部的 renderFormatter 只能降级估算 */
  htmlMeasurer?: HtmlMeasurer;
}

export interface LayoutResult {
  pages: LayoutPage[];
  warnings: string[];
  /** 代码型属性的编译/执行错误，按元素定位 —— 参照实现这里是静默 console.log */
  codeErrors: Array<{ key: string; prop: string; error: string }>;
}

interface CallSite {
  key: string;
  prop: 'formatter' | 'styler';
  src: string;
  args: unknown[];
}

export async function layoutTemplate(
  template: LegacyTemplate,
  data: PrintData = {},
  opts: LayoutOptions = {},
): Promise<LayoutResult> {
  const registry = opts.registry ?? defaultRegistry;
  const runner = opts.runner ?? new InlineRunner();
  const measurer = opts.measurer ?? new ApproxMeasurer();
  /**
   * 没有 DOM 时（Node / 打印服务端）也要给一个量 HTML 的兜底，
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
        // 旧签名 (value, options, $el, templateData)：第 3 参是真实 jQuery 元素。
        // 我们的 render 是纯函数、拿不到活 DOM，这里显式传 undefined，
        // 保证第 4 参 templateData 落在正确位置（之前错位是真实 bug）。
        sites.push({ key, prop: 'styler', src: el.options.styler, args: [raw, el.options, undefined, data] });
      }
      collectCodeSources(el.options, innerSources);
      /**
       * `printElementType` 上也有代码型属性 —— 而且是最常被设计器写到那里的一批：
       * 分组函数（groupFields / groupFormatter / groupFooterFormatter /
       * groupFieldsFormatter）、合并函数（rowsColumnsMerge）、多组脚函数
       * （gridColumnsFooterFormatter）。只扫 `options` 时这些源码进不了编译表，
       * `ctx.compile` 一律返回 undefined，元素那边 `if (fn)` 直接跳过 ——
       * 面板里设了函数、纸面毫无变化，且没有任何报错。矩阵测试就是被这条绊住的。
       */
      collectCodeSources(el.printElementType, innerSources);
    });
  });

  const uniqueSources = [...new Set([...sites.map((s) => s.src), ...innerSources])];
  const compiled = await runner.compile(uniqueSources);
  const fnBySource = new Map(uniqueSources.map((src, i) => [src, compiled[i]]));


  const formatted = new Map<string, unknown>();
  const styleByKey = new Map<string, string>();
  const env = {
    measurer,
    htmlMeasurer,
    data,
    formatted,
    styleByKey,
    compile: (src: string) => fnBySource.get(src),
    /** 当前面板的字体（元素未设 fontFamily 时，测量要用它而不是通用 sans-serif） */
    panelFontFamily: undefined as string | undefined,
  };

  for (const site of sites) {
    const fn = fnBySource.get(site.src);
    if (!fn) continue;
    try {
      const out = fn(...site.args);
      if (site.prop === 'formatter') formatted.set(site.key, normalizeValue(out));
      else styleByKey.set(site.key, cssToInline(out));
    } catch (e) {
      codeErrors.push({ key: site.key, prop: site.prop, error: (e as Error).message });
    }
  }

  // ---------- pass 1 / 2：分段 -> 拼页 ----------
  const pages: LayoutPage[] = [];
  /** repeat='each'（页码）延后渲染：需要全局总页数 */
  const deferredEach: Array<{
    page: LayoutPage;
    el: { options: Record<string, unknown>; printElementType?: Record<string, unknown> };
    def: NonNullable<ReturnType<ElementRegistry['get']>>;
    key: string;
    /** 元素在面板里的下标，渲染成 data-hp-i（与正文流元素保持一致） */
    idx: number;
    offsetX: number;
    offsetY: number;
  }> = [];

  for (let pi = 0; pi < panels.length; pi++) {
    const panel = panels[pi]!;
    const width = mmToPt(panel.width ?? 210);
    const height = mmToPt(panel.height ?? 297);
    const header = pt(numOr(panel.paperHeader, 0));
    const footer = pt(numOr(panel.paperFooter, height as number));

    /**
     * 每页页脚（参照实现 `getPaperFooter`，用**全局页索引**）：
     *   索引 0      → firstPaperFooter ?? oddPaperFooter ?? paperFooter
     *   索引偶数    → oddPaperFooter   ?? paperFooter    // 全局第 1/3/5… 页
     *   索引奇数    → evenPaperFooter  ?? paperFooter    // 全局第 2/4/6… 页
     * 命名反直觉但自洽：索引 0 是第 1 页，索引偶数 = 奇数页。
     * `lastPaperFooter` 在参照实现里从未被引用，是死属性，不实现。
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

    // 面板级整体偏移（参照实现把 .hiprint-printPaper-content 整体 left/top，等效于所有元素平移）
    const offsetX = numOr((panel as { leftOffset?: number }).leftOffset, 0);
    const offsetY = numOr((panel as { topOffset?: number }).topOffset, 0);

    // 水印是面板级属性：整个面板的每一页共用同一份图层
    const panelWatermark = watermarkHtml((panel as { watermarkOptions?: WatermarkOptions }).watermarkOptions);

    // 面板级字体：元素没设 fontFamily 时靠它生效（元素侧写 font-family:inherit）
    const panelFontFamily =
      typeof (panel as { fontFamily?: unknown }).fontFamily === 'string'
        ? String((panel as { fontFamily?: unknown }).fontFamily).trim() || undefined
        : undefined;
    env.panelFontFamily = panelFontFamily;

    const els = panel.printElements ?? [];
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
     * 元素分区 —— 规则是从参照实现的 3 页输出里逐元素反推出来的（template1）：
     *
     *   header  页眉带（top + height ≤ paperHeader）→ 每页在声明位置重复
     *   footer  页脚带（top ≥ paperFooter）        → 每页在声明位置重复
     *   fixed   显式 fixed                        → 每页在声明位置重复
     *   each    repeat='each'（页码）              → 每页单独渲染，页码由引擎回填
     *   body    其余                              → 串成一条纵向流
     *
     * 证据：参照实现第 2/3 页只重复了 top=10.5/27（10.5+27、27+13 都 ≤ paperHeader 49.5）、
     * fixed 的 vline(57) 与 text(346.5)、以及 784.5/786/790.5/810 这几个 ≥ paperFooter(780) 的页脚带；
     * 而从 61.5 起的图片、标题、表格都只在正文流里出现一次。
     */
    type Zone = 'header' | 'footer' | 'fixed' | 'each' | 'body';
    const zones: Zone[] = els.map((el) => {
      const def = registry.get(el.printElementType?.type ?? 'unknown');
      if (def?.repeat === 'each') return 'each';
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

    const bodyTop = header as number;
    const bodyBottom = footer as number;
    const fullBody = Math.max(1, bodyBottom - bodyTop);

    let cursorPage = 0;
    /**
     * 整块平移量（参照实现实测行为，两种情形共用一个变量）：
     *   - 静态元素：delta += 实际高度 − 声明高度，差值传给后面所有元素。
     *     template4 的表格声明 126pt、实际 468.75pt，后续元素整体 +342.75 就是这么来的。
     *     注意**不做重叠避让** —— 参照实现允许作者把文字叠在图片上（template1 就是这样），
     *     强行避让会把本来就该重叠的元素推开（踩过：模板里 3 个元素被推开 45~69pt）。
     *   - 跨页元素：它的高度取决于分页结果，声明高度没有意义，所以改为把后续整块
     *     锚定到它末页的下沿。template1 实测 +69.25 = 表格末页下沿 424.25 − 后续块最小 top 355。
     */
    let delta = 0;

    /**
     * 前一个正文元素的**声明盒**，用于判定「并排」。
     *
     * 参照实现给每个元素维护一个 `referenceElement`，它的 y 是这么来的
     * （`getBeginPrintTopInPaperByReferenceElement`）：
     *
     * ```js
     * t.referenceElement.isPositionLeftOrRight(e)          // e 是当前元素的声明 top
     *   ? referenceElement.printTopInPaper + (e - referenceElement.top)               // 并排：只继承位置偏移
     *   : referenceElement.bottomInLastPaper + (e - (referenceElement.top + referenceElement.height))  // 上下：吃高度差
     * ```
     *
     * 而 `isPositionLeftOrRight(t)` 的实现是 `this.top <= t && this.top + this.height > t`
     * —— **当前元素的 top 落在参照元素的垂直区间里，就算并排**。
     *
     * 我们原先只有一个全局 `delta`，把每个元素的高度差无条件往后传。表格/长文本占满整行时
     * 看不出区别，但真实单据全是「左侧客户信息 / 右侧单号日期」这种并排布局：
     * 左侧长文本比声明高度矮 6.75pt，右侧三个字段就被整体推上去 6.75pt
     * （biz-delivery-note 实测 Δy=6.75，几何一致率从 100% 掉到 44%）。
     */
    let prevBox: { top: number; height: number } | null = null;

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

      /** 掉页：整块挪到下一页顶部，本元素成为新的锚点 */
      const breakPage = () => {
        cursorPage += 1;
        delta = bodyTop - declaredTop;
      };

      /**
       * 强制分页（面板「强制分页」/ 旧属性 `pageBreak`）。
       *
       * 参照实现在 `getHtml2` 里把该元素直接顶到 `paperHeader`，并把后续元素
       * 的参照高度归零 —— 效果就是「这个元素和它后面的所有东西，从新的一页开始」。
       * 已经贴在正文区顶部时不做处理（否则会凭空多出一张空白页）。
       *
       * 之前这个属性**完全没实现**：面板里勾了「是」，纸面毫无变化，也没有告警。
       */
      const wantBreak = el.options.pageBreak === true || String(el.options.pageBreak) === 'true';
      if (wantBreak && declaredTop + delta > bodyTop + 0.5) {
        breakPage();
      }

      if (!def) {
        const h = Math.max(declaredH, 1);
        let y = declaredTop + delta;
        if (y + h > bodyBottom + 0.5 && y > bodyTop + 0.5) {
          breakPage();
          y = declaredTop + delta;
        }
        segments.set(key, [{ html: placeholderHtml(type), height: pt(h) }]);
        startPageOf.set(key, cursorPage);
        firstYOf.set(key, y);
        if (!sideBySide) delta += h - declaredH;
        prevBox = { top: declaredTop, height: declaredH };
        warnings.push(`panel[${pi}] 未注册的元素类型 "${type}"（${key}），已降级为占位块`);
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

          const pageBase = globalStart + cursorPage;
          const segs = await def.paginate(ctx, {
            usableHeight: pt(Math.max(0, footerAt(pageBase) - y)),
            continuationHeight: pt(fullBody),
            continuationHeightAt: (i) => pt(Math.max(0, footerAt(pageBase + 1 + i) - (header as number))),
          });
          if (!segs.length) segs.push({ html: '', height: pt(0) });

          const lastH = segs[segs.length - 1]!.height as number;
          // 续页从 paperHeader 开始（参照实现实测：template1 的 table 第 2 页 top=49.5）
          const segBottom = segs.length === 1 ? y + lastH : bodyTop + lastH;

          if (segs.length === 1) {
            if (!sideBySide) delta += lastH - declaredH;
          } else if (!sideBySide) {
            /**
             * 跨页元素之后的整块锚定。
             *
             * 参照实现的式子是 `y = ref.bottomInLastPaper + (el.top - ref.top - ref.height)`，
             * 换成「全局位移」就是 `delta = bottom - ref.top - ref.height`。
             *
             * 之前写的是 `delta = bottom - 后续块的最小声明 top`（让后续块**贴着**元素下沿），
             * 两者只有在「作者正好把下一个元素的 top 放在元素声明盒的下沿」时才相等 ——
             * template1 就是这种情况，所以一直没暴露。真实单据里表格和下方金额之间留了 12pt 空隙，
             * 贴边会把这段空隙吃掉（biz-delivery-note 实测少 12pt）。
             */
            delta = segBottom - declaredTop - declaredH;
          }

          segments.set(key, segs);
          startPageOf.set(key, cursorPage);
          firstYOf.set(key, y);
          prevBox = { top: declaredTop, height: declaredH };
          cursorPage += segs.length - 1;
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
          if (y + h > bodyBottom + 0.5) {
            warnings.push(
              `panel[${pi}] 元素 "${type}"（${key}）高 ${h.toFixed(1)}pt，从 ${y.toFixed(1)}pt 起排会超出页脚 ${(y + h - bodyBottom).toFixed(1)}pt`,
            );
          }
          segments.set(key, [{ html: res.html, height: pt(h) }]);
          startPageOf.set(key, cursorPage);
          firstYOf.set(key, y);
          if (!sideBySide) delta += h - declaredH;
          prevBox = { top: declaredTop, height: declaredH };
        }
      } catch (e) {
        warnings.push(`panel[${pi}] 元素 "${type}"（${key}）渲染失败：${(e as Error).message}`);
        segments.set(key, [{ html: placeholderHtml(type), height: ctx.height }]);
        startPageOf.set(key, cursorPage);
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
      if (zone === 'body' || zone === 'each') continue;
      const el = els[ei]!;
      const key = `${pi}:${ei}`;
      const type = el.printElementType?.type ?? 'unknown';
      const def = registry.get(type);
      if (!def) {
        segments.set(key, [{ html: placeholderHtml(type), height: pt(Math.max(numOr(el.options.height, 1), 1)) }]);
        warnings.push(`panel[${pi}] 未注册的元素类型 "${type}"（${key}），已降级为占位块`);
        continue;
      }
      const ctx = buildCtx(el, key, def, env);
      try {
        const res = await def.render(ctx);
        if (res.width && res.width > ctx.width + 0.01) widthOf.set(key, res.width);
        segments.set(key, [{ html: res.html, height: res.height ?? ctx.height }]);
      } catch (e) {
        warnings.push(`panel[${pi}] 元素 "${type}"（${key}）渲染失败：${(e as Error).message}`);
        segments.set(key, [{ html: placeholderHtml(type), height: ctx.height }]);
      }
    }

    pageCount = Math.max(pageCount, cursorPage + 1);

    for (let p = 0; p < pageCount; p++) {
      const page = {
        index: pages.length,
        panelIndex: pi,
        width,
        height,
        header,
        footer: pt(footerAt(globalStart + p)),
        pageNumber: p + 1,
        totalPages: pageCount,
        elements: [] as PlacedElement[],
        warnings: [] as string[],
        watermark: panelWatermark,
        ...(panelFontFamily ? { fontFamily: panelFontFamily } : {}),
      } satisfies LayoutPage;

      for (let ei = 0; ei < els.length; ei++) {
        const el = els[ei]!;
        const key = `${pi}:${ei}`;
        const zone = zones[ei]!;
        if (zone === 'each') continue;
        const segs = segments.get(key);
        if (!segs?.length) continue;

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
          // 但「显示规则 / 隐藏规则」会按页把它们排掉（参照实现在 fillPaperHeaderAndFooter 里也是这么筛的）
          if (!visibleInPage(el.options, p, pageCount)) continue;
          seg = segs[0];
        }
        if (!seg) continue;

        if (seg.warnings?.length) {
          const elType = el.printElementType?.type ?? 'unknown';
          page.warnings.push(...seg.warnings.map((w) => `${elType}（${key}）：${w}`));
        }

        page.elements.push({
          key,
          idx: ei,
          type: el.printElementType?.type ?? 'unknown',
          x: pt(numOr(el.options.left, 0) + offsetX),
          y: pt(y + offsetY),
          w: pt(widthOf.get(key) ?? numOr(el.options.width, 100)),
          h: seg.height,
          html: seg.html,
          ...(numOr(el.options.transform, 0) ? { rotate: numOr(el.options.transform, 0) } : {}),
          ...elementBoxStyleOf(el.options, String(el.printElementType?.type ?? 'unknown')),
        });
      }

      // repeat='each'（页码）只登记，等所有面板排完、总页数确定后再渲染
      for (let ei = 0; ei < els.length; ei++) {
        if (zones[ei] !== 'each') continue;
        const def = registry.get(els[ei]!.printElementType?.type ?? 'unknown');
        if (!def) continue;
        deferredEach.push({ page, el: els[ei]!, def, key: `${pi}:${ei}`, idx: ei, offsetX, offsetY });
      }

      if (page.warnings.length) warnings.push(...page.warnings.map((w) => `panel[${pi}] ${w}`));
      pages.push(page);
    }
  }

  // ---------- pass 3：页码 ----------
  /**
   * 页码必须等所有面板排完再算，两件事都依赖「全局页数」：
   *   1) repeat='each' 的元素（模板里显式放的页码）要拿到全局总页数
   *   2) 面板级自动页码（参照实现每页右下角一个 span）要按 paperNumberContinue
   *      决定是跨面板续编还是每个面板重新从 1 开始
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
    // 参照实现 PrintTemplate 的默认值是 true：多面板时页码跨面板连续
    const cont = panel.paperNumberContinue !== false;
    pg.pageNumber = cont ? pg.index + 1 : pg.index - (panelFirstPage.get(pg.panelIndex) ?? 0) + 1;
    pg.totalPages = cont ? totalPages : (panelPages.get(pg.panelIndex) ?? 1);

  }

  // 页码元素在面板循环外渲染，宽度撑开只能就地记
  const eachWidth = new Map<string, number>();
  for (const d of deferredEach) {
    const el = d.el;
    const ctx = buildCtx(el, d.key, d.def, env);
    ctx.pageNumber = d.page.pageNumber;
    ctx.totalPages = d.page.totalPages;
    try {
      const res = await d.def.render(ctx);
      if (res.width && res.width > ctx.width + 0.01) eachWidth.set(d.key, res.width);
      d.page.elements.push({
        key: d.key,
        idx: d.idx,
        type: d.def.type,
        x: pt(numOr(el.options.left, 0) + d.offsetX),
        y: pt(numOr(el.options.top, 0) + d.offsetY),
        w: pt(eachWidth.get(d.key) ?? numOr(el.options.width, 100)),
        h: res.height ?? ctx.height,
        html: res.html,
        ...(numOr(el.options.transform, 0) ? { rotate: numOr(el.options.transform, 0) } : {}),
        ...elementBoxStyleOf(el.options, String(el.printElementType?.type ?? 'unknown')),
      });
    } catch (e) {
      warnings.push(`元素 "${d.def.type}"（${d.key}）渲染失败：${(e as Error).message}`);
    }
  }

  /**
   * 面板级自动页码：参照实现每页右下角输出一个 `<span class="hiprint-paperNumber">`，
   * 不是模板元素。放在最后追加，这样模板里显式放的页码元素仍排在前面。
   */
  for (const pg of pages) {
    const panel = (panels[pg.panelIndex] ?? {}) as {
      paperNumberLeft?: number;
      paperNumberTop?: number;
      paperNumberDisabled?: boolean;
      paperNumberFormat?: string;
    };
    if (panel.paperNumberDisabled) continue;
    /**
     * 0 在参照实现里等于「未设置」，不是「放在左上角」。
     *
     * 参照实现构造时写的是 `this.paperNumberLeft = a || parseInt(this.width - 30)`，
     * `a` 为 0 时走默认值（右下角）；保存出来的模板里常见 `paperNumberLeft: 0`。
     * 这里必须按同样的真值判断，否则页码会跑到页面左上角（渲染层比对就是这么发现的）。
     */
    const left = panel.paperNumberLeft || (pg.width as number) - 30;
    const top = panel.paperNumberTop || (pg.height as number) - 22;
    const text = formatPageNumber(panel.paperNumberFormat, pg.pageNumber, pg.totalPages);
    pg.elements.push({
      key: `paperNumber:${pg.index}`,
      type: 'pageNumber',
      x: pt(left),
      y: pt(top),
      w: pt(80),
      h: pt(12),
      html: `<span style="font-size:9pt;white-space:nowrap">${escapeHtml(text)}</span>`,
    });
  }

  return { pages, warnings, codeErrors };
}

/** 盒样式与换行模式（空值不写，避免污染 DOM）；设计器与打印共用同一套 */
/**
 * 「显示规则 / 隐藏规则」判定 —— 参照实现 `BasePrintElement.prototype.showInPage` 的逐行移植。
 *
 * 语义（`pageIndex` 从 0 起）：
 *   showInPage = 'none'   → 始终隐藏
 *   showInPage = 'first'  → 第一页
 *   showInPage = 'odd'    → 第 1、3、5… 页（0-based 偶数下标）
 *   showInPage = 'even'   → 第 2、4、6… 页（0-based 奇数下标）
 *   showInPage = 'last'   → 末页
 *   unShowInPage = 'first' / 'last' → 在上述结果上再排掉首页 / 末页
 *
 * 两个特例必须照抄，否则「奇数页 + 隐藏首页」会得到自相矛盾的结果：
 *   - `odd` 且 `unShowInPage='first'` 时首页本来就被排掉了；
 *   - `showInPage` 有值但命中 `last` 分支之前，要先过一道「末页且 unShowLast」的排除。
 *
 * 这个属性此前完全没有实现：面板能选、模板能存，渲染端一个字都没读。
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
   * 参照实现的 `fontFamily.css()` 无值时写 `inherit`（注释：「从父元素继承字体,
   * 否则模板字体无效」），有值时写元素自己的字体。放在外框上的好处是元素内部的
   * 表格 td / 长文本行 / 条码明文全都自动继承，不用每个元素各自拼一遍。
   */
  const own = typeof options.fontFamily === 'string' ? options.fontFamily.trim() : '';
  const font = `font-family:${own || 'inherit'}`;
  const boxStyle = [boxStyleOf(options, type), font].filter(Boolean).join(';');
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
    compile: (src: string) => ((...args: unknown[]) => unknown) | undefined;
    panelFontFamily?: string;
  },
): RenderContext {
  const ownFont = typeof el.options.fontFamily === 'string' ? el.options.fontFamily.trim() : '';
  /**
   * 字体沿用参照实现的两级规则：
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
    fontFamily: ownFont || env.panelFontFamily || undefined,
    typeOptions: el.printElementType,
    measurer: env.measurer,
    compile: env.compile,
    measureHtml: env.htmlMeasurer
      ? (html: string, width: number, fontSize?: number) => {
          // 带上解析后的字体：字体不同 → 折行不同 → 高度不同
          const h = env.htmlMeasurer!.height(html, width, fontSize, ownFont || env.panelFontFamily);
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

/** formatter 可能返回 DOM 节点（旧模板里很常见，如 canvas/script），统一归一化 */
function normalizeValue(v: unknown): unknown {
  if (v && typeof v === 'object') {
    const anyV = v as { outerHTML?: string; nodeType?: number };
    if (typeof anyV.outerHTML === 'string') return anyV.outerHTML;
  }
  return v;
}

function numOr(v: unknown, fallback: number): number {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : fallback;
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
