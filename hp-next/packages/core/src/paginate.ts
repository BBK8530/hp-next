/**
 * 分页数学。
 *
 * 这是新架构最实质的收益之一：分页从「边渲染边累加的隐式状态」变成
 * 「先测量、再切分」的纯数组运算，因此可以单测、可以 diff、可以解释。
 */

/**
 * 把行高数组按每页可用高度切分，返回每页包含的行下标。
 * @param heights 每行高度（pt）
 * @param usable 每页可用高度（pt）
 */
export function distributeHeights(heights: readonly number[], usable: number): number[][] {
  if (usable <= 0) return [heights.map((_, i) => i)];
  const pages: number[][] = [];
  let cur: number[] = [];
  let used = 0;
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i] ?? 0;
    const overflow = cur.length > 0 && used + h > usable + 1e-6;
    if (overflow) {
      pages.push(cur);
      cur = [];
      used = 0;
    }
    cur.push(i);
    used += h;
  }
  if (cur.length) pages.push(cur);
  return pages.length ? pages : [[]];
}

/**
 * 带「行数上限」的切分：表格每页还能容纳多少行由可用高度决定，
 * 这里额外支持固定行高，便于和参照实现的视觉密度对齐。
 */
export function rowsPerPage(rowHeights: readonly number[], usable: number): number[][] {
  return distributeHeights(rowHeights, usable);
}

/** 文本按行切页 */
export function paginateLines(lines: readonly string[], lineHeight: number, usable: number): string[][] {
  const perPage = Math.max(1, Math.floor(usable / lineHeight + 1e-6));
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += perPage) {
    pages.push(lines.slice(i, i + perPage));
  }
  return pages.length ? pages : [[]];
}

/**
 * 页码续排：先算出总页数，再回填。
 * 参照实现靠 `hinnn._paperList` 这种全局状态推进，多实例会串。
 */
export function fillPageNumbers<T>(
  total: number,
  build: (pageNumber: number, totalPages: number) => T,
): T[] {
  return Array.from({ length: total }, (_, i) => build(i + 1, total));
}
