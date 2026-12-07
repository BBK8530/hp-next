import fs from 'node:fs/promises';
import path from 'node:path';
import { layoutTemplate, type LegacyTemplate } from '@hp/core';
import '@hp/elements';

const DIR = 'fixtures/templates';
const only = process.argv[2];
const files = (await fs.readdir(DIR)).filter((f) => f.endsWith('.json') && !f.startsWith('_') && (!only || f.startsWith(only))).sort();

for (const f of files) {
  const fx = JSON.parse(await fs.readFile(path.join(DIR, f), 'utf8')) as {
    json: LegacyTemplate;
    printData: Record<string, unknown>;
  };
  const res = await layoutTemplate(fx.json, fx.printData);
  const report: string[] = [];
  res.pages.forEach((p) => {
    const els = p.elements.filter((e) => e.type !== 'pageNumber');
    for (let i = 0; i < els.length; i++) {
      for (let j = i + 1; j < els.length; j++) {
        const a = els[i]!;
        const b = els[j]!;
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (ox > 1 && oy > 1) {
          report.push(`p${p.pageNumber} ${a.type}(${a.key}) ∩ ${b.type}(${b.key}) = ${ox.toFixed(0)}×${oy.toFixed(0)}pt`);
        }
      }
    }
  });
  console.log(`${f.replace('.json', '').padEnd(14)} 页数=${String(res.pages.length).padStart(2)}  重叠=${report.length ? report.length : 0}`);
  report.slice(0, 8).forEach((r) => console.log('    ', r));
}
