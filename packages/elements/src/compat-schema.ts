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
const optionsGroup: SchemaNode = {
  kind: 'custom', key: 'optionsGroup', label: '边框设置', component: { kind: 'optionsGroup' },
};

/** 数据类型：参照写 { dataType, format }，本工程渲染层按同样结构读取 */
const dataType: SchemaNode = {
  kind: 'custom', key: 'dataType', label: '数据类型', component: { kind: 'dataType' },
};

/**
 * 旋转放「样式」Tab；允许拖动放「高级」Tab 末尾（元素自己已声明时不重复注入）。
 * 旧模板里的 transform 只由渲染侧兜底读取；印章是新增元素，不兼容旧 rotation。两者都不再进入面板。
 */
const rotate: SchemaNode = {
  kind: 'field', key: 'rotate', label: '旋转', control: { type: 'number', suffix: 'deg', step: 1 },
};
const draggable: SchemaNode = {
  kind: 'field', key: 'draggable', label: '允许拖动', control: { type: 'switch', defaultOn: true },
};

/** 通用外壳：core 的 boxStyleOf 已对所有元素渲染，这里补上控制面板入口 */
const wrapperFields: SchemaNode[] = [
  { kind: 'field', key: 'borderLeft', label: '左边框', control: { type: 'select', options: textBorderOptions } },
  { kind: 'field', key: 'borderTop', label: '上边框', control: { type: 'select', options: textBorderOptions } },
  { kind: 'field', key: 'borderRight', label: '右边框', control: { type: 'select', options: textBorderOptions } },
  { kind: 'field', key: 'borderBottom', label: '下边框', control: { type: 'select', options: textBorderOptions } },
  { kind: 'field', key: 'borderWidth', label: '边框大小', control: { type: 'select', options: borderWidthOptions } },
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

const COMMON: Compat = {
  basic: [coordinate, widthHeight],
  // 旋转入口只在「样式」Tab 出现一次（rotate）；旧模板里的 transform 仍由
  // 渲染侧兜底读取，但不再给面板重复一个「旋转角度」控件。
  style: [rotate],
  advanced: [draggable],
};

/**
 * 横线/竖线与其它元素一样：旋转走「样式」Tab 的 rotate。
 * 旧 transform 不再进面板，避免画布只读 rotate、打印读 transform 造成两处不一致。
 */
const LINE_COMPAT: Compat = COMMON;

/**
 * 表格：不提供旋转。
 *
 * 表格是分页排版的内容块，外壳旋转后会让表头/续页/分页位置与打印框错位，
 * 参照实现也没有这个能力。样式页与高级页的旋转控件都不注入；
 * 画布与打印侧还会主动忽略旧模板里残留的这两个字段（见 canvas/rotateOf）。
 */
const TABLE_COMPAT: Compat = { ...COMMON, style: [], advanced: [axis, draggable] };

const BY_TYPE: Record<string, Compat> = {
  // text 的四个 Tab 已在 text.ts 里逐项声明（含边框分组）；旋转入口放到样式 Tab，
  // 「允许拖动」放高级 Tab 末尾（text.ts 未声明，由这里补注入）。
  text: { basic: [coordinate, widthHeight], style: [dataType, rotate], advanced: [draggable], border: [optionsGroup] },
  longText: { ...COMMON, advanced: [axis, draggable], border: [optionsGroup, ...wrapperFields] },
  table: TABLE_COMPAT,
  image: COMMON,
  barcode: { ...COMMON, style: [rotate, textVerticalAlign] },
  qrcode: { ...COMMON, style: [rotate, textVerticalAlign] },
  hline: LINE_COMPAT,
  vline: LINE_COMPAT,
  rect: COMMON,
  oval: COMMON,
  html: COMMON,
  // seal 没有「高级」Tab，由下面按需新建，保证面板结构与其它元素一致
  seal: { basic: [coordinate, widthHeight], style: [rotate], advanced: [draggable] },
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
 * 基础 Tab 的排布：数据字段在前，几何控件紧随其后，其余开关置后。
 * 这组 key 就是「数据字段」——用来定位几何控件的插入点。
 */
const LEADING_DATA_KEYS = new Set([
  'title', 'field', 'testData', 'src', 'format', 'text', 'bottomText',
]);

/** 插到开头那段数据字段之后；一个都没有时放到最前面 */
function insertAfterData(tab: Tab, nodes: SchemaNode[]): void {
  const list = tab.children;
  let at = 0;
  list.forEach((n, i) => {
    if (LEADING_DATA_KEYS.has(keyOf(n))) at = i + 1;
  });
  list.splice(at, 0, ...nodes);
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
    const missingOf = (tab: Tab, nodes: SchemaNode[]) => {
      const have = existingKeys(tab);
      return nodes.filter((n) => !have.has(keyOf(n)));
    };
    /** 目标 Tab 不存在时按需新建（只用于「高级」） */
    const add = (title: string, nodes: SchemaNode[] | undefined, create = false) => {
      if (!nodes || !nodes.length) return;
      const tab = find(title);
      if (tab) {
        const missing = missingOf(tab, nodes);
        if (!missing.length) return;
        if (title === '基础') insertAfterData(tab, missing);
        else tab.children.push(...missing);
        return;
      }
      if (!create) return;
      node.children.push({ title, children: nodes });
    };

    add('基础', compat.basic);
    add('样式', compat.style);
    add('高级', compat.advanced, true);

    if (compat.border?.length) {
      const tab = find('边框');
      if (tab) {
        tab.children.push(...missingOf(tab, compat.border));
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
