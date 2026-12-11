/**
 * 代码型属性（formatter / styler / footerFormatter …）的求值层。
 *
 * 设计要点：
 * 1. 存储格式不变：模板 JSON 里仍是「函数源码字符串」，存量模板零改动。
 * 2. 执行位置可换：引擎只依赖 CodeRunner 接口，不直接 eval。
 * 3. 编译结果按源码缓存：参照实现每次渲染都重新 eval 一遍，这里只编译一次。
 * 4. 编译失败不静默：返回 { error } 让调用方把错误贴到具体元素上，
 *    而不是像参照实现那样 catch 后打印原始值。
 */

export type CompiledFn = (...args: unknown[]) => unknown;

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
 * 主 realm 编译。
 * 与参照实现的 `eval("formatter=" + src)` 相比：
 *   - 语义等价（源码本身就是函数表达式）
 *   - 但切断了对外层闭包（n / t / e / this）的访问，参照版直接 eval 能摸到这些。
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

/** 模板里所有「代码型属性」的 key（含参照实现 13 个 + 多组脚函数） */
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
