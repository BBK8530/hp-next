/**
 * 代码型属性（formatter / styler / footerFormatter …）的求值层。
 *
 * 设计要点：
 * 1. 存储格式不变：模板 JSON 里仍是「函数源码字符串」，存量模板零改动。
 * 2. 执行位置可换：引擎只依赖 CodeRunner 接口，不直接 eval。
 * 3. 编译结果按源码缓存，避免重复编译。
 * 4. 编译失败不静默：返回 { error }，让调用方把错误贴到具体元素上。
 */

export type CompiledFn = (...args: unknown[]) => unknown;

/**
 * 代码型属性返回值归一化：formatter 允许返回 DOM 节点（参照模板常见做法），
 * 统一取 outerHTML 变成字符串后再交给元素渲染，避免 String(node) 得到
 * `[object HTMLSpanElement]`。打印态与画布态必须共用这一份，否则同一函数
 * 在预览和打印里表现不一致。
 */
export function normalizeCodeValue(v: unknown): unknown {
  if (v && typeof v === 'object') {
    const anyV = v as { outerHTML?: string; nodeType?: number };
    if (typeof anyV.outerHTML === 'string') return anyV.outerHTML;
  }
  return v;
}

export interface CodeRunner {
  /** 隔离级别：none=主 realm；worker=独立 worker；wasm=quickjs */
  readonly isolation: 'none' | 'worker' | 'wasm';
  /** 批量编译，按 source 去重；返回顺序与入参一致 */
  compile(sources: string[]): Promise<CompiledFn[]>;
}

export interface CompileResult {
  fn?: CompiledFn;
  error?: string;
}

/**
 * 主 realm 编译。源码本身是函数表达式，编译后语义不变；
 * 用 new Function 构造，因此不捕获外层闭包（n / t / e / this）。
 */
export function compileSync(source: string): CompileResult {
  const src = source.trim();
  if (!src) return { error: 'empty source' };
  try {
    // 兼容 `function(){}`、`() => {}`、`async () => {}`，以及裸表达式
    const fn = new Function(`"use strict"; return (${src});`)() as CompiledFn;
    if (typeof fn !== 'function') {
      // 不是函数就当作表达式包装：常见于 styler 直接写 `{color:'red'}`
      const exprFn = new Function('value', 'options', 'data', `"use strict"; return (${src});`);
      return { fn: exprFn as CompiledFn };
    }
    return { fn };
  } catch (e) {
    return { error: `编译失败：${(e as Error).message}` };
  }
}

export class InlineRunner implements CodeRunner {
  readonly isolation = 'none' as const;
  private cache = new Map<string, CompileResult>();

  async compile(sources: string[]): Promise<CompiledFn[]> {
    return sources.map((src) => {
      const hit = this.cache.get(src);
      if (hit) return hit.fn ?? (() => undefined);
      const res = compileSync(src);
      this.cache.set(src, res);
      return res.fn ?? (() => undefined);
    });
  }

  /** 需要拿到错误信息时用这个（保存时校验、渲染时定位） */
  compileOne(source: string): CompileResult {
    const hit = this.cache.get(source);
    if (hit) return hit;
    const res = compileSync(source);
    this.cache.set(source, res);
    return res;
  }

  get size() {
    return this.cache.size;
  }
}

/** 模板里所有「代码型属性」的 key（13 个核心 key + 多组脚函数） */
export const CODE_OPTION_KEYS = [
  'formatter',
  'styler',
  'footerFormatter',
  'gridColumnsFooterFormatter',
  'groupFormatter',
  'groupFooterFormatter',
  'groupFieldsFormatter',
  'rowStyler',
  'rowsColumnsMerge',
  'formatter2',
  'styler2',
  'stylerHeader',
  'renderFormatter',
  'tableSummaryFormatter',
] as const;

export type CodeOptionKey = (typeof CODE_OPTION_KEYS)[number];

/**
 * 代码型属性的「透明」示例函数：作为面板输入框的 placeholder，双击空输入框时填入。
 *
 * 关键约束：示例函数必须**不影响渲染** —— 行为等同于没有配置该函数。
 * 因此示例只返回该函数的中性值（formatter 原样返回值、styler 空样式、
 * 接管型函数返回空串/空数组/默认 span 让渲染走原路径），不含任何可见副作用。
 * 参数名与各属性 signature 一致，用户填入后可照着参数直接改函数体。
 */
const CODE_EXAMPLES: Record<CodeOptionKey, string> = {
  formatter: 'function(value, options, data){ return value; }',
  styler: 'function(value, options, data){ return {}; }',
  footerFormatter: "function(options, rows, data, pageRows, pageIndex){ return ''; }",
  gridColumnsFooterFormatter: "function(options, rows, printData, pageRows){ return ''; }",
  groupFormatter: "function(colTotal, tableData, printData, groupData, options){ return ''; }",
  groupFooterFormatter: "function(colTotal, tableData, printData, groupData, options){ return ''; }",
  groupFieldsFormatter: 'function(rows, options, printData){ return []; }',
  rowStyler: 'function(row, index, options){ return {}; }',
  rowsColumnsMerge: 'function(row, col, colIndex, rowIndex, tableData, printData){ return [1, 1]; }',
  formatter2: 'function(value, row, index, options){ return value; }',
  styler2: 'function(value, row, index, options){ return {}; }',
  stylerHeader: 'function(value, options){ return {}; }',
  renderFormatter: "function(value, row, index, options){ return ''; }",
  tableSummaryFormatter: "function(options, rows, data, pageRows){ return ''; }",
};

/** 取某代码属性的透明示例函数；非代码 key 返回空串 */
export function codeExample(key: string): string {
  return CODE_EXAMPLES[key as CodeOptionKey] ?? '';
}

const CODE_KEY_SET = new Set<string>(CODE_OPTION_KEYS);

/**
 * 递归收集一棵 options 树里所有「代码型属性」的源码。
 *
 * 为什么需要它：表格的 `renderFormatter` / `rowsColumnsMerge` 挂在 `columns[][]` 里，
 * 不是元素顶层 options，元素级预取看不到。但它们的参数（value,row,index,options）
 * 只有元素自己知道，core 不该替它构造调用点。
 * 折中方案：core 只负责**批量编译**（一次往返），元素在 render 里通过 ctx.compile
 * 同步取用已编译好的函数并自己决定传什么参数 —— 新增代码型属性不再需要改 core。
 */
export function collectCodeSources(node: unknown, out: Set<string> = new Set()): Set<string> {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectCodeSources(item, out);
    return out;
  }
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (CODE_KEY_SET.has(k) && typeof v === 'string' && v.trim()) out.add(v);
    else collectCodeSources(v, out);
  }
  return out;
}
