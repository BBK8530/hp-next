/**
 * 参照侧属性在本工程的落点声明。
 *
 * 属性分两类：
 *   - 真实字段：schema field，写进 element.options，由渲染层读取；
 *   - 复合控件：参照面板把一个控件拆成多个 key（如 coordinate 写 left/top），
 *     本工程用 custom 节点声明该 key，面板据此显示对应的编辑入口说明。
 *
 * 注入集中在 compatSchema() 一处，避免每个元素文件重复同一批兼容性声明。
 */
import type { SchemaNode } from '@hp/core';
import { borderWidthOptions, paddingOptions, textBorderOptions } from './legacy-controls.js';

type Tab = Extract<SchemaNode, { kind: 'tabs' }>['children'][number];

/** 复合控件：本工程由基础布局字段承载，节点只负责在面板里标出对应关系 */
const coordinate: SchemaNode = {
  kind: 'custom', key: 'coordinate', label: '位置坐标', component: { kind: 'coordinate' },
};
const widthHeight: SchemaNode = {
  kind: 'custom', key: 'widthHeight', label: '宽高大小', component: { kind: 'widthHeight' },
};
const transform: SchemaNode = {
  kind: 'custom', key: 'transform', label: '旋转角度', component: { kind: 'transform' },
};
const optionsGroup: SchemaNode = {
  kind: 'custom', key: 'optionsGroup', label: '边框设置', component: { kind: 'optionsGroup' },
};

/** 数据类型：参照写 { dataType, format }，本工程渲染层按同样结构读取 */
const dataType: SchemaNode = {
  kind: 'custom', key: 'dataType', label: '数据类型', component: { kind: 'dataType' },
};

/** 通用外壳：core 的 boxStyleOf 已对所有元素渲染，这里补上控制面板入口 */
const wrapperFields: SchemaNode[] = [
  { kind: 'field', key: 'borderLeft', label: '左边框', control: { type: 'select', options: textBorderOptions } },
  { kind: 'field', key: 'borderTop', label: '上边框', control: { type: 'select', options: textBorderOptions } },
  { kind: 'field', key: 'borderRight', label: '右边框', control: { type: 'select', options: textBorderOptions } },
  { kind: 'field', key: 'borderBottom', label: '下边框', control: { type: 'select', options: textBorderOptions } },
  { kind: 'field', key: 'borderWidth', label: '边框宽度', control: { type: 'select', options: borderWidthOptions } },
  { kind: 'field', key: 'borderColor', label: '边框颜色', control: { type: 'color' } },
  { kind: 'field', key: 'contentPaddingLeft', label: '左内边距', control: { type: 'select', options: paddingOptions } },
  { kind: 'field', key: 'contentPaddingTop', label: '上内边距', control: { type: 'select', options: paddingOptions } },
  { kind: 'field', key: 'contentPaddingRight', label: '右内边距', control: { type: 'select', options: paddingOptions } },
  { kind: 'field', key: 'contentPaddingBottom', label: '下内边距', control: { type: 'select', options: paddingOptions } },
  { kind: 'field', key: 'backgroundColor', label: '背景颜色', control: { type: 'color' } },
];

const axis: SchemaNode = {
  kind: 'field', key: 'axis', label: '拖动方向',
  control: {
    type: 'select', options: [
      { label: '默认', value: '' },
      { label: '横向', value: 'h' },
      { label: '竖向', value: 'v' },
    ],
  },
};

const textVerticalAlign: SchemaNode = {
  kind: 'field', key: 'textContentVerticalAlign', label: '上下对齐',
  control: {
    type: 'select', options: [
      { label: '默认', value: '' },
      { label: '垂直居中', value: 'middle' },
      { label: '底部', value: 'bottom' },
    ],
  },
};

interface Compat {
  /** 基础 Tab 追加项 */
  basic?: SchemaNode[];
  /** 样式 Tab 追加项 */
  style?: SchemaNode[];
  /** 高级 Tab 追加项 */
  advanced?: SchemaNode[];
  /** 独立边框 Tab（元素本身没有边框 Tab 时才建） */
  border?: SchemaNode[];
}

const COMMON: Compat = { basic: [coordinate, widthHeight], style: [transform] };

const BY_TYPE: Record<string, Compat> = {
  text: { ...COMMON, style: [transform, dataType], border: [optionsGroup] },
  longText: { ...COMMON, advanced: [axis], border: [optionsGroup, ...wrapperFields] },
  table: { ...COMMON, advanced: [axis] },
  image: COMMON,
  barcode: { ...COMMON, style: [transform, textVerticalAlign] },
  qrcode: { ...COMMON, style: [transform, textVerticalAlign] },
  hline: COMMON,
  vline: COMMON,
  rect: COMMON,
  oval: COMMON,
  html: COMMON,
};

const keyOf = (n: SchemaNode): string => (n.kind === 'field' || n.kind === 'custom' ? n.key : '');

/** 已声明的 key 不再重复注入（元素自身已有同名控件时以元素自身为准） */
function existingKeys(tab: Tab): Set<string> {
  const out = new Set<string>();
  const walk = (nodes: SchemaNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'field' || n.kind === 'custom') out.add(n.key);
      else if (n.kind === 'group') walk(n.children);
      else for (const t of n.children) walk(t.children);
    }
  };
  walk(tab.children);
  return out;
}

/**
 * 给元素 schema 注入兼容属性，返回新数组（不改入参）。
 * 只有 tabs 结构的 schema 参与；非 tabs 的扩展元素保持原样。
 */
export function compatSchema(type: string, schema: SchemaNode[]): SchemaNode[] {
  const compat = BY_TYPE[type];
  if (!compat) return schema;
  return schema.map((node) => {
    if (node.kind !== 'tabs') return node;

    const find = (title: string) => node.children.find((t) => t.title === title);
    const add = (title: string, nodes: SchemaNode[] | undefined) => {
      if (!nodes || !nodes.length) return;
      const tab = find(title);
      if (!tab) return;
      const have = existingKeys(tab);
      const missing = nodes.filter((n) => !have.has(keyOf(n)));
      if (missing.length) tab.children.push(...missing);
    };

    add('基础', compat.basic);
    add('样式', compat.style);
    add('高级', compat.advanced);

    if (compat.border?.length) {
      const tab = find('边框');
      if (tab) {
        const have = existingKeys(tab);
        tab.children.push(...compat.border.filter((n) => !have.has(keyOf(n))));
      } else {
        const have = new Set(node.children.flatMap((t) => [...existingKeys(t)]));
        const missing = compat.border.filter((n) => !have.has(keyOf(n)));
        if (missing.length) {
          const at = node.children.findIndex((t) => t.title === '高级');
          const borderTab: Tab = { title: '边框', children: missing };
          if (at >= 0) node.children.splice(at, 0, borderTab);
          else node.children.push(borderTab);
        }
      }
    }

    return node;
  });
}
