import fs from 'node:fs/promises';
import { layoutTemplate, type LegacyTemplate } from '@hp/core';
import '@hp/elements';

const fx = JSON.parse(await fs.readFile('fixtures/templates/group-demo.json', 'utf8')) as {
  json: LegacyTemplate; printData: Record<string, unknown>;
};
const res = await layoutTemplate(fx.json, fx.printData);
console.log('页数:', res.pages.length, '警告:', res.warnings);
const html = res.pages[0]!.elements.find((e) => e.type === 'table')!.html;
const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(html)?.[1] ?? '';
const rows = [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]!);
rows.forEach((r, i) => {
  const cells = [...r.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map((c) => {
    const cs = /colspan="(\d+)"/.exec(c[1]!);
    return (cs ? `[${cs[1]}]` : '') + c[2]!.replace(/<[^>]+>/g, '').trim();
  });
  console.log(String(i).padStart(2), cells.join(' | '));
});
const tf = /<tfoot>([\s\S]*?)<\/tfoot>/.exec(html)?.[1] ?? '(无)';
console.log('tfoot:', tf.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
