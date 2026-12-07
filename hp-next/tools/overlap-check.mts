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
  const overflow: string[] = [];
  res.pages.forEach((p) => {
    // 越界：元素底边超出页脚（页脚带元素本身就声明在页脚之下，跳过）
    for (const e of p.elements) {
      if ((e.y as number) >= (p.footer as number) - 0.5) continue;
      const over = (e.y as number) + (e.h as number) - (p.footer as number);
      if (over > 0.5) overflow.push(`p${p.pageNumber} ${e.type}(${e.key}) 超出页脚 ${over.toFixed(1)}pt → ${((e.y as number) + (e.h as number)).toFixed(1)}`);
    }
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
  console.log(
    `${f.replace('.json', '').padEnd(14)} 页数=${String(res.pages.length).padStart(2)}  重叠=${String(report.length).padStart(2)}  越界=${String(overflow.length).padStart(2)}`,
  );
  overflow.slice(0, 8).forEach((r) => console.log('  ! ', r));
  report.slice(0, 8).forEach((r) => console.log('    ', r));
}
