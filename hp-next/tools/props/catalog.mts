/**
 * 属性清单：把每个元素 schema 里声明的 (type, key, control) 全部展平。
 *
 * 这是「逐属性测试」的输入。schema 是唯一权威 —— 面板渲染什么、能改什么，
 * 都由它决定；所以「schema 里有、渲染不认识」就等于「点了没反应」。
 *
 * 输出 `.tmp/props/catalog.json`：既存展平后的全量项（含 control 细节，
 * 供矩阵测试自动挑扰动值），也存按 key 归并的视图（供审计工具用）。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  textElement, sealElement, longTextElement, tableElement, pageNumberElement,
  barcodeElement, qrcodeElement, imageElement, lineElement, vlineElement,
  rectElement, ovalElement, htmlElement,
} from '@hp/elements';
import { COLUMN_PROPS_SCHEMA } from '@hp/designer';
import type { Control, ElementDefinition, SchemaNode } from '@hp/core';

const DEFS: ElementDefinition[] = [
  textElement, sealElement, longTextElement, tableElement, pageNumberElement,
  barcodeElement, qrcodeElement, imageElement, lineElement, vlineElement,
  rectElement, ovalElement, htmlElement,
];

export interface PropEntry {
  type: string;
  key: string;
  label: string;
  control: Control | { type: 'custom' };
  tab: string;
  /** when 条件源码；有它说明控件只在特定前提下出现 */
  when?: string;
  /** 元素类型默认值（同 key 不同类型可能不同） */
  def: unknown;
}

function walk(nodes: SchemaNode[], tab: string, out: PropEntry[], def: ElementDefinition) {
  for (const n of nodes) {
    if (n.kind === 'group') walk(n.children, tab || n.title, out, def);
    else if (n.kind === 'tabs') {
      for (const t of n.children) walk(t.children, t.title, out, def);
    } else if (n.kind === 'field') {
      out.push({
        type: def.type,
        key: n.key,
        label: n.label,
        control: n.control,
        tab,
        when: n.when?.toString(),
        def: def.defaultOptions?.[n.key],
      });
    } else if (n.kind === 'custom') {
      out.push({ type: def.type, key: n.key, label: n.label ?? '', control: { type: 'custom' }, tab, def: undefined });
    }
  }
}

const all: PropEntry[] = [];
const meta: Array<{ type: string; name: string; group?: string; defaultSize?: unknown; defaultOptions: unknown }> = [];
for (const d of DEFS) {
  walk(d.schema ?? [], '', all, d);
  meta.push({ type: d.type, name: d.name, group: d.group, defaultSize: d.defaultSize, defaultOptions: d.defaultOptions ?? {} });
}

// 表格列属性面板：不是独立元素，但同样由 schema 驱动，按 tableColumn 收录，
// 与参照的 `tableColumn.supportOptions` 逐项对照。
// 只进 props，不进 elements / byKey —— 它不是可用元素，也不参与元素级审计。
const columnProps: PropEntry[] = [];
for (const n of COLUMN_PROPS_SCHEMA) {
  if (n.kind !== 'field') continue;
  columnProps.push({
    type: 'tableColumn',
    key: n.key,
    label: n.label,
    control: n.control,
    tab: '列',
    when: n.when?.toString(),
    def: undefined,
  });
}

const byKey = new Map<string, { control: string; types: string[]; tabs: string[]; labels: string[]; conditional: boolean }>();
for (const p of all) {
  const ctlType = (p.control as { type: string }).type;
  const e = byKey.get(p.key) ?? { control: ctlType, types: [], tabs: [], labels: [], conditional: false };
  if (!e.types.includes(p.type)) e.types.push(p.type);
  if (p.tab && !e.tabs.includes(p.tab)) e.tabs.push(p.tab);
  if (p.label && !e.labels.includes(p.label)) e.labels.push(p.label);
  if (p.when) e.conditional = true;
  byKey.set(p.key, e);
}

const dir = path.resolve(import.meta.dirname, '../../.tmp/props');
fs.mkdirSync(dir, { recursive: true });
const props = [...all, ...columnProps];
fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({ props, byKey: [...byKey], elements: meta }, null, 1));

const byType = new Map<string, number>();
for (const p of props) byType.set(p.type, (byType.get(p.type) ?? 0) + 1);
console.log(`元素 ${DEFS.length} 个，schema 项 ${all.length} 条，列属性 ${columnProps.length} 条，唯一 key ${byKey.size} 个`);
console.log('每元素属性数：' + [...byType].map(([t, c]) => `${t}=${c}`).join(' '));
