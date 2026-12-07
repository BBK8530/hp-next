import fs from 'node:fs/promises';
import { layoutTemplate, type LegacyTemplate } from '@hp/core';
import '@hp/elements';
const fx = JSON.parse(await fs.readFile('fixtures/templates/template2.json','utf8')) as {json: LegacyTemplate; printData: Record<string, unknown>};
const res = await layoutTemplate(fx.json, fx.printData);
console.log('页数:', res.pages.length, '警告:', res.warnings.slice(0,2));
res.pages.forEach((p, i) => {
  const t = p.elements.find(e => e.type === 'table');
  if (!t) return;
  const rows = (t.html.match(/<tr>/g) ?? []).length - 1;
  console.log(` p${i+1}: y=${t.y} h=${t.h} 行数=${rows}`);
});
