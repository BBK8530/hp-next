import fs from 'node:fs/promises';
import { layoutTemplate, type LegacyTemplate } from '@hp/core';
import '@hp/elements';
const fx = JSON.parse(await fs.readFile('fixtures/templates/template7.json','utf8')) as {json: LegacyTemplate; printData: Record<string, unknown>};
const res = await layoutTemplate(fx.json, fx.printData);
let total = 0;
const perPage: number[] = [];
for (const p of res.pages) {
  const html = p.elements.find(e=>e.type==='table')!.html;
  const n = (html.match(/<tr>/g) ?? []).length - 1;
  perPage.push(n); total += n;
}
console.log('新引擎 页数:', res.pages.length, '每页行数:', perPage.join('/'), '总计:', total);
