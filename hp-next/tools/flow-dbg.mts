import fs from 'node:fs/promises';
import { layoutTemplate, type LegacyTemplate } from '@hp/core';
import '@hp/elements';

const fx = JSON.parse(await fs.readFile('fixtures/templates/template1.json', 'utf8')) as {
  json: LegacyTemplate;
  printData: Record<string, unknown>;
};
const res = await layoutTemplate(fx.json, fx.printData);
console.log('页数:', res.pages.length);
res.pages.forEach((p) => {
  console.log(`\n--- page ${p.pageNumber} ---`);
  for (const e of p.elements) {
    console.log(`  ${e.type.padEnd(9)} key=${e.key.padEnd(5)} y=${(e.y as number).toFixed(1).padStart(7)} h=${(e.h as number).toFixed(1).padStart(7)} bottom=${((e.y as number) + (e.h as number)).toFixed(1)}`);
  }
});
console.log('\n警告:', res.warnings);
