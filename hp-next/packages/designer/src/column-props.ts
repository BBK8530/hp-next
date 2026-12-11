/**
 * 表格列属性面板 —— 对齐参照实现 `tableColumn.supportOptions` 的 23 项。
 *
 * 参照实现的列属性是「点画布表头 → 右侧出现该列的属性」（customOptionsInput），
 * 每项都是一个手写控件类。新实现把字段收敛成一份 schema，由 PropertyPanel
 * 的 `column-props` 控件统一渲染，写回走 SetColumnOptionCommand（目标是
 * `options.columns[i]` 这个列对象，不是元素顶层 options）。
 */
import type { SchemaNode } from '@hp/core';

const CODE = (signature: string) => ({ type: 'code' as const, lang: 'js' as const, signature });

/** 参照实现 tableColumn 的 23 个属性，顺序与旧配置保持一致 */
export const COLUMN_PROPS_SCHEMA: SchemaNode[] = [
  {
    kind: 'field', key: 'title', label: '列名',
    control: { type: 'text', placeholder: '列名；用 列名#字段 可同时改绑定字段' },
  },
  {
    kind: 'field', key: 'align', label: '水平对齐',
    control: {
      type: 'select', options: [
        { label: '默认', value: '' },
        { label: '居左', value: 'left' },
        { label: '居中', value: 'center' },
        { label: '居右', value: 'right' },
      ],
    },
  },
  {
    kind: 'field', key: 'halign', label: '表头对齐',
    control: {
      type: 'select', options: [
        { label: '跟随水平对齐', value: '' },
        { label: '居左', value: 'left' },
        { label: '居中', value: 'center' },
        { label: '居右', value: 'right' },
      ],
    },
  },
  {
    kind: 'field', key: 'vAlign', label: '垂直对齐',
    control: {
      type: 'select', options: [
        { label: '居中', value: 'middle' },
        { label: '居顶', value: 'top' },
        { label: '居底', value: 'bottom' },
      ],
    },
  },
  {
    kind: 'field', key: 'tableTextType', label: '字段类型',
    control: {
      type: 'select', options: [
        { label: '默认(文本)', value: '' },
        { label: '文本', value: 'text' },
        { label: '序号', value: 'sequence' },
        { label: '条形码', value: 'barcode' },
        { label: '二维码', value: 'qrcode' },
        { label: '图片', value: 'image' },
      ],
    },
  },
  {
    kind: 'field', key: 'tableBarcodeMode', label: '条形码格式',
    control: {
      type: 'select', options: [
        { label: '默认(CODE128A)', value: '' },
        { label: 'CODE128A', value: 'CODE128A' },
        { label: 'CODE128B', value: 'CODE128B' },
        { label: 'CODE128C', value: 'CODE128C' },
        { label: 'CODE39', value: 'CODE39' },
        { label: 'EAN-13', value: 'EAN-13' },
        { label: 'EAN-8', value: 'EAN-8' },
        { label: 'EAN-5', value: 'EAN-5' },
        { label: 'EAN-2', value: 'EAN-2' },
        { label: 'UPC（A）', value: 'UPC（A）' },
        { label: 'ITF', value: 'ITF' },
        { label: 'ITF-14', value: 'ITF-14' },
        { label: 'MSI', value: 'MSI' },
        { label: 'MSI10', value: 'MSI10' },
        { label: 'MSI11', value: 'MSI11' },
        { label: 'MSI1010', value: 'MSI1010' },
        { label: 'MSI1110', value: 'MSI1110' },
        { label: 'Pharmacode', value: 'Pharmacode' },
      ],
    },
    when: (o) => o.tableTextType === 'barcode',
  },
  {
    kind: 'field', key: 'tableQRCodeLevel', label: '二维码容错率',
    control: {
      type: 'select', options: [
        { label: '默认', value: '' },
        { label: '7% L', value: 1 },
        { label: '15% M', value: 0 },
        { label: '25% Q', value: 3 },
        { label: '30% H', value: 2 },
      ],
    },
    when: (o) => o.tableTextType === 'qrcode',
  },
  {
    kind: 'field', key: 'tableColumnHeight', label: '列高',
    control: { type: 'number', suffix: 'pt', min: 0, max: 200, step: 1 },
    when: (o) => o.tableTextType === 'barcode' || o.tableTextType === 'qrcode' || o.tableTextType === 'image',
  },
  {
    kind: 'field', key: 'showCodeTitle', label: '码值显示',
    control: {
      type: 'select', options: [
        { label: '默认', value: '' },
        { label: '显示', value: 'true' },
        { label: '隐藏', value: 'false' },
      ],
    },
    when: (o) => o.tableTextType === 'barcode' || o.tableTextType === 'qrcode',
  },
  { kind: 'field', key: 'paddingLeft', label: '左内边距', control: { type: 'number', suffix: 'pt', min: 0, max: 20, step: 0.75 } },
  { kind: 'field', key: 'paddingRight', label: '右内边距', control: { type: 'number', suffix: 'pt', min: 0, max: 20, step: 0.75 } },
  {
    kind: 'field', key: 'tableSummary', label: '汇总方式',
    control: {
      type: 'select', options: [
        { label: '无', value: '' },
        { label: '计数', value: 'count' },
        { label: '求和', value: 'sum' },
        { label: '平均', value: 'avg' },
        { label: '最小', value: 'min' },
        { label: '最大', value: 'max' },
        { label: '文本', value: 'text' },
      ],
    },
  },
  {
    kind: 'field', key: 'tableSummaryTitle', label: '汇总标题',
    control: { type: 'text', placeholder: '空=默认（计数:/合计:），false=隐藏' },
  },
  {
    kind: 'field', key: 'tableSummaryText',
    label: '汇总文本',
    control: { type: 'text', placeholder: 'tableSummary=text 时显示的文本' },
    when: (o) => o.tableSummary === 'text',
  },
  { kind: 'field', key: 'tableSummaryColspan', label: '汇总跨列', control: { type: 'number', min: 1, max: 20, step: 1 } },
  {
    kind: 'field', key: 'tableSummaryAlign', label: '汇总对齐',
    control: {
      type: 'select', options: [
        { label: '默认', value: '' },
        { label: '居左', value: 'left' },
        { label: '居中', value: 'center' },
        { label: '居右', value: 'right' },
      ],
    },
  },
  {
    kind: 'field', key: 'tableSummaryNumFormat', label: '汇总小数位',
    control: { type: 'number', min: 0, max: 6, step: 1 },
  },
  {
    kind: 'field', key: 'tableSummaryFormatter', label: '汇总函数',
    control: CODE('(options, rows, data, pageRows) => HTML'),
  },
  {
    kind: 'field', key: 'upperCase', label: '转中文大写',
    control: {
      type: 'select', options: [
        { label: '否', value: '' },
        { label: '人民币大写', value: 'upperCaseRMB' },
        { label: '中文大写', value: 'chinese' },
        { label: '中文数字', value: 'chineseNumber' },
      ],
    },
  },
  { kind: 'field', key: 'renderFormatter', label: '渲染函数', control: CODE('(value, row, index, options) => HTML') },
  { kind: 'field', key: 'formatter2', label: '取值函数', control: CODE('(value, row, index, options) => any') },
  { kind: 'field', key: 'styler2', label: '单元格样式', control: CODE('(value, row, index, options) => CSS') },
  { kind: 'field', key: 'stylerHeader', label: '表头样式', control: CODE('(value, options) => CSS') },
];
