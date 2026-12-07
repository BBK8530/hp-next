import fs from 'node:fs/promises';
import { layoutTemplate, type LegacyTemplate } from '@hp/core';
import '@hp/elements';
for (const id of ['template1','template3']) {
  const fx = JSON.parse(await fs.readFile(`fixtures/templates/${id}.json`,'utf8')) as {json: LegacyTemplate; printData: Record<string, unknown>};
  const res = await layoutTemplate(fx.json, fx.printData);
  const info = res.pages.map((p, i) => {
    const t = p.elements.find(e => e.type === 'table');
    return t ? `p${i+1}:${(t.html.match(/<tr>/g) ?? []).length - 1}行` : null;
  }).filter(Boolean);
  console.log(id, '页数', res.pages.length, info.join(' '));
}
