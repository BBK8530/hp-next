import { describe, expect, it } from 'vitest';
import { layoutTemplate, defaultRegistry, type Template } from '@hp/core';
import { renderDesignElement } from '@hp/designer';
import '@hp/elements';

/**
 * 表格边框属性矩阵测试。
 *
 * 边框的三层规则（与参照实现一致）：
 *   横线 + 左右边 → 挂在 <tr>（rowBorder）
 *   竖线（单元格之间）→ 挂在 <th>/<td>（cellBorder）
 *   表格外框 → 挂在 <table>（tableBorder）
 * 交叉点交给 border-collapse:collapse 合并。
 *
 * 覆盖：8 个属性 × 全部取值 × 三区域（表头/表体/表尾），
 * 再加上「外框/行/单元格互不干扰」「颜色贯通」「一行多组」等组合场景。
 */
const panel = (els: unknown[], footer = 780) =>
  ({ panels: [{ index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: footer, printElements: els }] }) as Template;

const tableEl = (options: Record<string, unknown>) => ({
  options: { left: 20, top: 20, width: 500, field: 'rows', fontSize: 8, ...options },
  printElementType: { type: 'table' },
});

const COLS = [[
  { title: '名称', field: 'name', width: 200, checked: true, tableSummary: 'count' },
  { title: '数量', field: 'qty', width: 150, checked: true },
  { title: '单价', field: 'price', width: 150, checked: true },
]];
const ROWS = [{ name: 'A', qty: '1', price: '10' }, { name: 'B', qty: '2', price: '20' }];

async function html(extra: Record<string, unknown> = {}): Promise<string> {
  const t = panel([tableEl({ columns: COLS, ...extra })]);
  const res = await layoutTemplate(t, { rows: ROWS });
  return res.pages[0]!.elements[0]!.html;
}

/** 取某个区域（thead/tbody/tfoot）的 HTML 片段 */
function region(h: string, tag: 'thead' | 'tbody' | 'tfoot'): string {
  const a = h.indexOf(`<${tag}`);
  if (a < 0) return '';
  const b = h.indexOf(`</${tag}>`, a);
  return b < 0 ? h.slice(a) : h.slice(a, b);
}

/** 取区域内第一个 <tr> 的 style 值 */
function trStyle(seg: string): string {
  const tr = /<tr([^>]*)>/.exec(seg);
  if (!tr) return '';
  const s = /style="([^"]*)"/.exec(tr[1]!);
  return s ? s[1]! : '';
}

/** 取区域内第一个 <th>/<td> 的 style 值 */
function cellStyle(seg: string, tag: 'th' | 'td'): string {
  const m = new RegExp(`<${tag}[^>]*style="([^"]*)"`).exec(seg);
  return m ? m[1]! : '';
}

/** 解析出声明了哪些边（border 简写视为四边全有） */
function sides(style: string): Set<string> {
  const s = new Set<string>();
  if (/(?:^|;)border:/.test(style)) return new Set(['top', 'bottom', 'left', 'right']);
  for (const edge of ['top', 'bottom', 'left', 'right']) {
    if (new RegExp(`border-${edge}:`).test(style)) s.add(edge);
  }
  return s;
}

const eqSet = (a: Set<string>, b: string[]) => {
  expect([...a].sort()).toEqual([...b].sort());
};

/** 8 档行边框取值 → 期望的四边集合 */
const ROW_CASES: Array<[string, string[]]> = [
  ['', ['top', 'bottom', 'left', 'right']],
  ['border', ['top', 'bottom', 'left', 'right']],
  ['noBorder', []],
  ['leftBorder', ['left']],
  ['rightBorder', ['right']],
  ['leftRightBorder', ['left', 'right']],
  ['topBorder', ['top']],
  ['bottomBorder', ['bottom']],
  ['topBottomBorder', ['top', 'bottom']],
];

describe('表格边框 · 行边框 <tr>（表头 / 表体 / 表尾）', () => {
  const props: Array<[string, 'thead' | 'tbody' | 'tfoot']> = [
    ['tableHeaderBorder', 'thead'],
    ['tableBodyRowBorder', 'tbody'],
    ['tableFooterBorder', 'tfoot'],
  ];
  for (const [prop, area] of props) {
    for (const [value, expected] of ROW_CASES) {
      it(`${prop}=${JSON.stringify(value)} → ${area} tr 四边=${expected.join('+') || '无'}`, async () => {
        const h = await html({ [prop]: value });
        eqSet(sides(trStyle(region(h, area))), expected);
      });
    }
    it(`${prop} 只作用于 ${area}，不改其它两区域`, async () => {
      const base = await html();
      const changed = await html({ [prop]: 'noBorder' });
      for (const other of ['thead', 'tbody', 'tfoot'] as const) {
        if (other === area) continue;
        expect(trStyle(region(changed, other))).toBe(trStyle(region(base, other)));
      }
    });
  }
});

describe('表格边框 · 单元格竖线 <th>/<td>', () => {
  const props: Array<[string, 'thead' | 'tbody' | 'tfoot', 'th' | 'td']> = [
    ['tableHeaderCellBorder', 'thead', 'th'],
    ['tableBodyCellBorder', 'tbody', 'td'],
    ['tableFooterCellBorder', 'tfoot', 'td'],
  ];
  for (const [prop, area, tag] of props) {
    it(`${prop} 默认/'border' → ${tag} 有左右竖线`, async () => {
      for (const v of ['', 'border']) {
        const h = await html({ [prop]: v });
        eqSet(sides(cellStyle(region(h, area), tag)), ['left', 'right']);
      }
    });
    it(`${prop}='noBorder' → ${tag} 无竖线`, async () => {
      const h = await html({ [prop]: 'noBorder' });
      expect(sides(cellStyle(region(h, area), tag)).size).toBe(0);
    });
    it(`${prop} 不改 tr 的横线`, async () => {
      const base = await html();
      const changed = await html({ [prop]: 'noBorder' });
      expect(trStyle(region(changed, area))).toBe(trStyle(region(base, area)));
    });
  }
});

describe('表格边框 · 外框 <table>', () => {
  const frameOf = (h: string) => /<table[^>]*style="([^"]*)"/.exec(h)?.[1] ?? '';
  it('tableBorder 默认/有边框 → table 有外框', async () => {
    for (const v of ['', 'border']) {
      expect(frameOf(await html({ tableBorder: v }))).toContain('border:');
    }
  });
  it('tableBorder=noBorder → table 无外框', async () => {
    expect(frameOf(await html({ tableBorder: 'noBorder' }))).not.toContain('border:');
  });
  it('外框与行/单元格边框互不干扰', async () => {
    const base = await html();
    const noFrame = await html({ tableBorder: 'noBorder' });
    // 外框去掉后，行横线与单元格竖线仍在
    expect(sides(trStyle(region(noFrame, 'tbody'))).size).toBeGreaterThan(0);
    expect(sides(cellStyle(region(noFrame, 'tbody'), 'td')).size).toBeGreaterThan(0);
    expect(frameOf(noFrame)).not.toBe(frameOf(base));
  });
});

describe('表格边框 · 颜色贯通', () => {
  it('borderColor 作用于外框/行/单元格三层的每条边', async () => {
    const h = await html({ borderColor: '#ff0000' });
    expect(frameOfColor(h)).toBe(true);
    for (const area of ['thead', 'tbody', 'tfoot'] as const) {
      expect(trStyle(region(h, area))).toContain('#ff0000');
      expect(cellStyle(region(h, area), area === 'thead' ? 'th' : 'td')).toContain('#ff0000');
    }
  });
  it('未设 borderColor → 默认黑色', async () => {
    const h = await html();
    expect(trStyle(region(h, 'tbody'))).toContain('#000000');
  });
});

function frameOfColor(h: string): boolean {
  return /<table[^>]*style="[^"]*border:[^;]*#ff0000/.test(h);
}

describe('表格边框 · 特殊场景', () => {
  it('一行多组：每组小表都独立带外框', async () => {
    const h = await html({ gridColumns: 3 });
    const frames = h.match(/<table[^>]*style="[^"]*border:/g) ?? [];
    expect(frames.length).toBe(3);
  });
  it('表头不显示（设计态标红）时行边框不丢', () => {
    const el = {
      options: { left: 20, top: 20, width: 500, height: 60, field: 'rows', fontSize: 8,
        tableHeaderRepeat: 'none', tableHeaderBorder: 'bottomBorder', columns: COLS },
      printElementType: { type: 'table' },
    };
    const h = renderDesignElement(el as never, { registry: defaultRegistry, data: {} }).html;
    expect(trStyle(region(h, 'thead'))).toContain('border-bottom');
  });
  it('合并单元格不破坏边框声明', async () => {
    const t = panel([tableEl({
      columns: COLS,
      rowsColumnsMerge: 'function(row,col,ci,ri){ return ci===0 && ri===0 ? [2,1] : (ci===0 ? [0,1] : [1,1]) }',
    })]);
    const res = await layoutTemplate(t, { rows: ROWS });
    const h = res.pages[0]!.elements[0]!.html;
    expect(h).toContain('rowspan="2"');
    expect(sides(cellStyle(region(h, 'tbody'), 'td')).size).toBeGreaterThan(0);
  });
});
