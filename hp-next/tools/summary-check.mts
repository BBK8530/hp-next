import fs from 'node:fs/promises';
import { layoutTemplate, type LegacyTemplate } from '@hp/core';
import '@hp/elements';

const fx = JSON.parse(await fs.readFile('fixtures/templates/template1.json', 'utf8')) as {
  json: LegacyTemplate;
  printData: Record<string, unknown>;
};

async function summarize(label: string, template: LegacyTemplate) {
  const res = await layoutTemplate(template, fx.printData);
  const perPage: Array<{ page: number; count: string; sum: string; rows: number }> = [];
  res.pages.forEach((p, i) => {
    const html = p.elements.map((e) => e.html).join('');
    const count = /计数:(\d+)/.exec(html)?.[1] ?? '-';
    const sum = /合计:([\d.]+)/.exec(html)?.[1] ?? '-';
    const rows = (html.match(/<tr>/g) ?? []).length;
    perPage.push({ page: i + 1, count, sum, rows });
  });
  const totalCount = perPage.reduce((s, x) => s + Number(x.count === '-' ? 0 : x.count), 0);
  const totalSum = perPage.reduce((s, x) => s + Number(x.sum === '-' ? 0 : x.sum), 0);
  console.log(`\n[${label}] 页数=${res.pages.length}`);
  console.table(perPage);
  console.log(`每页计数求和=${totalCount}  每页合计求和=${totalSum.toFixed(2)}`);
}

await summarize('默认 scope=page（按页小计，对齐旧引擎）', fx.json);

const allScope = JSON.parse(JSON.stringify(fx.json)) as LegacyTemplate;
for (const el of allScope.panels[0]!.printElements!) {
  if (el.printElementType?.type === 'table') (el.options as Record<string, unknown>).tableSummaryScope = 'all';
}
await summarize('scope=all（只出总计）', allScope);
