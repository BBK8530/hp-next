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
import { ApproxMeasurer, type HtmlMeasurer, type TextMeasurer } from './measure.js';

export interface PlacedElement {
  key: string;
  type: string;
  x: Pt;
  y: Pt;
  w: Pt;
  h: Pt;
  html: string;
}

export interface LayoutPage {
  index: number;
  width: Pt;
  height: Pt;
  header: Pt;
  footer: Pt;
  pageNumber: number;
  totalPages: number;
  elements: PlacedElement[];
  warnings: string[];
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
  /** 代码型属性的编译/执行错误，按元素定位 —— 旧引擎这里是静默 console.log */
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
  const htmlMeasurer = opts.htmlMeasurer;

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

  for (let pi = 0; pi < panels.length; pi++) {
    const panel = panels[pi]!;
    const width = mmToPt(panel.width ?? 210);
    const height = mmToPt(panel.height ?? 297);
    const header = pt(numOr(panel.paperHeader, 0));
    const footer = pt(numOr(panel.paperFooter, height as number));

    const els = panel.printElements ?? [];
    const segments = new Map<string, ElementSegment[]>();
    const yByKey = new Map<string, number>();
    const eachEls: Array<{ ei: number; def: NonNullable<ReturnType<ElementRegistry['get']>> }> = [];
    let pageCount = 1;

    /**
     * 自动高度补偿（旧引擎实测行为）：
     * 非 fixed 元素按 JSON 顺序串成一条纵向流，某个元素「实际高度 ≠ 声明高度」时，
     * 这个差值会累加到它后面所有元素的 top 上。
     * template4 的第二张表声明 126pt、实际渲染 468.75pt，就是这么把后面元素下推 342.75 的。
     */
    let delta = 0;

    for (let ei = 0; ei < els.length; ei++) {
      const el = els[ei]!;
      const key = `${pi}:${ei}`;
      const type = el.printElementType?.type ?? 'unknown';
      const def = registry.get(type);
      const isFixed = el.options.fixed === true;
      const declaredTop = numOr(el.options.top, 0);
      const declaredH = numOr(el.options.height, 0);
      const y = isFixed ? declaredTop : declaredTop + delta;
      yByKey.set(key, y);

      if (!def) {
        const h = numOr(el.options.height, 20);
        segments.set(key, [{ html: placeholderHtml(type), height: pt(h) }]);
        warnings.push(`panel[${pi}] 未注册的元素类型 "${type}"（${key}），已降级为占位块`);
        if (!isFixed) delta += h - declaredH;
        continue;
      }
      if (def.repeat === 'each') {
        eachEls.push({ ei, def });
        yByKey.set(key, declaredTop);
        continue;
      }

      const ctx = buildCtx(el, key, def, env);
      const usable = pt(Math.max(0, (footer as number) - y));
      try {
        if (def.paginate) {
          const segs = await def.paginate(ctx, { usableHeight: usable });
          if (!segs.length) segs.push({ html: '', height: pt(0) });
          segments.set(key, segs);
          pageCount = Math.max(pageCount, segs.length);
          /**
           * 自动高度补偿只对「单页装得下」的元素累加。
           *
           * 跨页元素不能用它的段高去推后续元素：元素被推低 → 可用高度变小 → 分页变多
           * → 段高再变 → 正反馈，实测页数会从 3 页涨到 7 页。
           * 跨页元素下方的元素现在由「落页归属」保证排在它的最后一页，
           * 残余的十几~几十 pt 重叠来自行高模型与旧引擎不同（作者是按旧高度画的），
           * 等行高模型对齐后自然消失 —— 已记录在 README 的已知差距里。
           */
          if (!isFixed && segs.length === 1) {
            delta += (segs[0]!.height as number) - declaredH;
          }
        } else {
          const res = await def.render(ctx);
          const h = (res.height ?? ctx.height) as number;
          segments.set(key, [{ html: res.html, height: pt(h) }]);
          if (!isFixed) delta += h - declaredH;
        }
      } catch (e) {
        warnings.push(`panel[${pi}] 元素 "${type}"（${key}）渲染失败：${(e as Error).message}`);
        segments.set(key, [{ html: placeholderHtml(type), height: ctx.height }]);
      }
    }

    /**
     * pass 1.4：流内纵向避让（整体平移）。
     *
     * 为什么整体平移而不是逐个下推：逐个推会破坏作者设计的相对布局，
     * 还可能把上面的元素推进下方长文本的位置，制造新的重叠（踩过）。
     * 整体平移保持相对关系，只把「跨页元素下方那一整段」一起挪下去。
     *
     * 位置是分段之后才修的，因此不会回头影响分页，不会出现
     * 「推低 → 可用高度变小 → 段变多 → 再推低」的正反馈（3 页涨到 7 页那个坑）。
     */
    {
      const first = firstMultiPass(segments, `${pi}`);
      if (first >= 0) {
        const flowSegs = segments.get(`${pi}:${first}`)!;
        const flowEl = els[first]!;
        const flowY = yByKey.get(`${pi}:${first}`) ?? numOr(flowEl.options.top, 0);
        const flowBottom = flowY + (flowSegs[flowSegs.length - 1]!.height as number);

        const trailing: Array<{ key: string; y: number; h: number }> = [];
        for (let ei = first + 1; ei < els.length; ei++) {
          const key = `${pi}:${ei}`;
          const segs = segments.get(key);
          if (!segs?.length) continue;
          trailing.push({
            key,
            y: yByKey.get(key) ?? numOr(els[ei]!.options.top, 0),
            h: segs.length === 1 ? (segs[0]!.height as number) : (segs[segs.length - 1]!.height as number),
          });
        }

        if (trailing.length) {
          const minTop = Math.min(...trailing.map((t) => t.y));
          const maxBottom = Math.max(...trailing.map((t) => t.y + t.h));
          const wanted = Math.max(0, flowBottom + 2 - minTop);
          const capacity = Math.max(0, (footer as number) - maxBottom - 2);
          const shift = Math.min(wanted, capacity);
          if (shift > 0.5) for (const t of trailing) yByKey.set(t.key, t.y + shift);
          if (wanted > capacity + 0.5) {
            warnings.push(
              `panel[${pi}] 表格下方内容需要下移 ${wanted.toFixed(1)}pt 才能避开表格，` +
                `但页脚只容得下 ${capacity.toFixed(1)}pt，已按可用空间平移 ${shift.toFixed(1)}pt`,
            );
          }
        }
      }
    }

    /**
     * pass 1.5：决定每个元素落哪几页。
     *
     * 旧引擎的行为（实测 template1）：表格上方的标题/页眉线在每页重复，
     * 表格下方的备注只跟在表格**最后**一页上。之前我们让所有元素在每页重复，
     * 结果是「多页表格之后的元素压在表格上」——这是这次要修的缺陷。
     *
     * 规则：
     *   1) 第一个跨页元素之前的元素 → 每页重复（页眉/标题）
     *   2) 从它开始按顺序串成一条流：跨 N 页就占 N 页，后面的元素接在它最后一页
     */
    const firstMulti = els.findIndex((_, i) => (segments.get(`${pi}:${i}`)?.length ?? 1) > 1);

    interface Placement {
      from: number;
      to: number;
      /** true = 每页都出现（页眉类），忽略 from/to */
      repeat: boolean;
    }
    const placement = new Map<string, Placement>();
    let cursor = 0;
    for (let ei = 0; ei < els.length; ei++) {
      const key = `${pi}:${ei}`;
      const segs = segments.get(key);
      if (!segs) continue;
      if (firstMulti >= 0 && ei < firstMulti) {
        placement.set(key, { from: 0, to: 0, repeat: true });
        continue;
      }
      const from = cursor;
      const to = from + segs.length - 1;
      placement.set(key, { from, to, repeat: false });
      cursor = to;
    }
    {
      const flowEnd = [...placement.values()].filter((v) => !v.repeat).reduce((m, v) => Math.max(m, v.to), -1);
      pageCount = Math.max(1, flowEnd + 1);
    }

    for (let p = 0; p < pageCount; p++) {
      const page = {
        index: pages.length,
        width,
        height,
        header,
        footer,
        pageNumber: p + 1,
        totalPages: pageCount,
        elements: [] as PlacedElement[],
        warnings: [] as string[],
      } satisfies LayoutPage;

      for (let ei = 0; ei < els.length; ei++) {
        const el = els[ei]!;
        const key = `${pi}:${ei}`;
        const segs = segments.get(key);
        const place = placement.get(key);
        if (!segs || !place) continue;
        if (!place.repeat && (p < place.from || p > place.to)) continue;

        const segIdx = place.repeat ? Math.min(p, segs.length - 1) : Math.min(p - place.from, segs.length - 1);
        const seg = segs[segIdx];
        if (!seg) continue;
        if (seg.warnings?.length) {
          const elType = el.printElementType?.type ?? 'unknown';
          page.warnings.push(...seg.warnings.map((w) => `${elType}（${key}）：${w}`));
        }

        page.elements.push({
          key,
          type: el.printElementType?.type ?? 'unknown',
          x: pt(numOr(el.options.left, 0)),
          y: pt(yByKey.get(key) ?? numOr(el.options.top, 0)),
          w: pt(numOr(el.options.width, 100)),
          h: seg.height,
          html: seg.html,
        });
      }

      // repeat='each' 的元素：此时总页数已知，逐页渲染
      for (const { ei, def } of eachEls) {
        const el = els[ei]!;
        const key = `${pi}:${ei}`;
        const ctx = buildCtx(el, key, def, env);
        ctx.pageNumber = p + 1;
        ctx.totalPages = pageCount;
        try {
          const res = await def.render(ctx);
          page.elements.push({
            key,
            type: def.type,
            x: pt(numOr(el.options.left, 0)),
            y: pt(numOr(el.options.top, 0)),
            w: pt(numOr(el.options.width, 100)),
            h: res.height ?? ctx.height,
            html: res.html,
          });
        } catch (e) {
          warnings.push(`panel[${pi}] 元素 "${def.type}"（${key}）渲染失败：${(e as Error).message}`);
        }
      }

      if (page.warnings.length) warnings.push(...page.warnings.map((w) => `panel[${pi}] ${w}`));
      pages.push(page);
    }
  }

  return { pages, warnings, codeErrors };
}

/** 第一个「跨页元素」的下标；-1 表示没有 */
function firstMultiPass(segments: Map<string, ElementSegment[]>, panelKey: string): number {
  for (let i = 0; ; i++) {
    const segs = segments.get(`${panelKey}:${i}`);
    if (!segs) return -1;
    if (segs.length > 1) return i;
  }
}

function buildCtx(
  el: { options: Record<string, unknown> },
  key: string,
  def: { defaultOptions?: Record<string, unknown> },
  env: {
    measurer: TextMeasurer;
    htmlMeasurer?: HtmlMeasurer;
    data: PrintData;
    formatted: Map<string, unknown>;
    styleByKey: Map<string, string>;
    compile: (src: string) => ((...args: unknown[]) => unknown) | undefined;
  },
): RenderContext {
  return {
    value: env.formatted.has(key) ? env.formatted.get(key) : getField(env.data, el.options.field as string | undefined),
    data: env.data,
    options: { ...(def.defaultOptions ?? {}), ...el.options },
    width: pt(numOr(el.options.width, 100)),
    height: pt(numOr(el.options.height, 20)),
    style: env.styleByKey.get(key) ?? '',
    measurer: env.measurer,
    compile: env.compile,
    measureHtml: env.htmlMeasurer
      ? (html: string, width: number, fontSize?: number) => {
          const h = env.htmlMeasurer!.height(html, width, fontSize);
          return h === undefined ? undefined : (h as number);
        }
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
