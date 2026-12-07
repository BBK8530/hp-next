import { layoutTemplate, type LegacyTemplate } from '@hp/core';
import '@hp/elements';

const panel = (els: any[], footer = 200): LegacyTemplate =>
  ({ panels: [{ index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: footer, printElements: els }] });

const longText = '超长内容'.repeat(400); // 单格内容极长，行高必然超过一页

const mk = (rows: any[]) =>
  panel([
    {
      options: {
        left: 20, top: 20, width: 500, field: 'rows', fontSize: 8,
        columns: [[
          { title: '序号', width: 50, checked: true },
          { title: '内容', field: 'v', width: 450, checked: true },
        ]],
      },
      printElementType: { type: 'table' },
    },
  ]);

async function run(name: string, rows: any[]) {
  const res = await layoutTemplate(mk(rows), { rows });
  const usable = 200 - 20; // footer - top
  console.log(`\n=== ${name} ===  可用高度=${usable}pt  页数=${res.pages.length}  warnings=${res.warnings.length}`);
  res.pages.forEach((p, i) => {
    const el = p.elements[0]!;
    const trs = (el.html.match(/<tr>/g) ?? []).length;
    const rowsInBody = (el.html.match(/<tr>/g) ?? []).length - 1; // 减表头
    const overflow = (el.y as number) + (el.h as number) - (p.footer as number);
    console.log(`  page${i + 1}: 表格高=${(el.h as number).toFixed(1)}pt 底边距页脚=${overflow.toFixed(1)}pt 数据行=${rowsInBody}`);
  });
  res.warnings.forEach((w) => console.log('  warn:', w));
}

// 情况 A：单个数据行高于整页
await run('A 单行高于整页', [{ v: '短' }, { v: longText }, { v: '短2' }]);
// 情况 B：单行不高于整页（约 150pt），但大于当前页剩余空间（约 164pt）
await run('B 行高于剩余空间', [{ v: '短' }, { v: '中等'.repeat(385) }, { v: '短2' }]);
