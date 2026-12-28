import fs from 'node:fs';
import * as els from '../../packages/elements/src/index.ts';
import { COLUMN_PROPS_SCHEMA } from '../../packages/designer/src/column-props.ts';

const defs = [
  els.textElement, els.longTextElement, els.tableElement, els.imageElement,
  els.barcodeElement, els.qrcodeElement, els.lineElement, els.vlineElement,
  els.rectElement, els.ovalElement, els.htmlElement, els.sealElement,
];

const flat = (nodes: any[], out: Map<string, any>) => {
  for (const n of nodes) {
    if (n.kind === 'tabs') for (const tab of n.children) flat(tab.children, out);
    else if (n.kind === 'group') flat(n.children, out);
    else if (n.kind === 'field') out.set(n.key, { label: n.label, control: n.control, when: !!n.when });
    else if (n.kind === 'custom') out.set(n.key, { label: n.label, custom: n.component?.kind });
  }
};

const result: Record<string, Record<string, any>> = {};
for (const def of defs) {
  const m = new Map<string, any>();
  flat(def.schema ?? [], m);
  result[def.type] = Object.fromEntries(m);
}
const cols = new Map<string, any>();
flat(COLUMN_PROPS_SCHEMA as any[], cols);
(result as any).tableColumn = Object.fromEntries(cols);

const OUT = process.env.REF_COVERAGE_OUT || '.tmp/reference-coverage';
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(`${OUT}/mine-schema.json`, JSON.stringify(result, null, 2));
console.log('本工程 schema 已导出:', Object.keys(result).length, '类');
