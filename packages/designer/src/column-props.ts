/**
 * 表格列属性面板，包含 23 个列级属性。
 *
 * 交互为「点画布表头 → 右侧出现该列的属性」，
 * 每项都是一个手写控件类。新实现把字段收敛成一份 schema，由 PropertyPanel
 * 的 `column-props` 控件统一渲染，写回走 SetColumnOptionCommand（目标是
 * `options.columns[i]` 这个列对象，不是元素顶层 options）。
 *
 * 顺序与文案按参照的 tableColumn 面板排：标题、字段名、对齐三项、字段类型、
 * 条码相关、内边距、底部聚合一组、转换与四个函数项。
 */
import type { SchemaNode } from '@hp/core';
import { paddingOptions } from '@hp/elements';

const CODE = (signature: string) => ({ type: 'code' as const, lang: 'js' as const, signature });

/** 24 个列级属性 */
export const COLUMN_PROPS_SCHEMA: SchemaNode[] = [
  {
    // 标题保留现状：多行文本，可写 `列名#字段` 同时改绑定字段
    kind: 'field', key: 'title', label: '标题',
    control: { type: 'textarea', placeholder: '列名；用 列名#字段 可同时改绑定字段' },
  },
  {
    // 字段名与其他元素一致：有字段字典给下拉（显示中文名、写回 key），无字典手填
    kind: 'field', key: 'field', label: '字段名',
    control: { type: 'field-picker' },
  },
  {
    kind: 'field', key: 'align', label: '单元格左右对齐',
    control: {
      type: 'select', options: [
        { label: '默认', value: '' },
        { label: '居左', value: 'left' },
        { label: '居中', value: 'center' },
        { label: '居右', value: 'right' },
        { label: '两端对齐', value: 'justify' },
      ],
    },
  },
  {
    kind: 'field', key: 'halign', label: '表格头单元格左右对齐',
    control: {
      type: 'select', options: [
        { label: '默认', value: '' },
        { label: '居左', value: 'left' },
        { label: '居中', value: 'center' },
        { label: '居右', value: 'right' },
        { label: '两端对齐', value: 'justify' },
      ],
    },
  },
  {
    kind: 'field', key: 'vAlign', label: '单元格上下对齐',
    control: {
      type: 'select', options: [
        { label: '默认', value: '' },
        { label: '居顶', value: 'top' },
        { label: '居中', value: 'middle' },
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
    kind: 'field', key: 'tableColumnHeight', label: '单元格高度',
    control: { type: 'number', suffix: 'pt', min: 0, max: 200, step: 1 },
    when: (o) => o.tableTextType === 'barcode' || o.tableTextType === 'qrcode' || o.tableTextType === 'image',
  },
  {
    kind: 'field', key: 'showCodeTitle', label: '显示码值',
    control: {
      type: 'select', valueType: 'boolean', options: [
        { label: '默认', value: '' },
        { label: '显示', value: 'true' },
        { label: '隐藏', value: 'false' },
      ],
    },
    when: (o) => o.tableTextType === 'barcode' || o.tableTextType === 'qrcode',
  },
  { kind: 'field', key: 'paddingLeft', label: '左内边距', control: { type: 'select', options: paddingOptions } },
  { kind: 'field', key: 'paddingRight', label: '右内边距', control: { type: 'select', options: paddingOptions } },
  {
    kind: 'field', key: 'tableSummaryTitle', label: '底部聚合标题',
    control: {
      type: 'select', valueType: 'boolean', options: [
        { label: '默认', value: '' },
        { label: '显示', value: 'true' },
        { label: '隐藏', value: 'false' },
      ],
    },
  },
  {
    kind: 'field', key: 'tableSummaryText',
    label: '底部聚合文本',
    control: { type: 'text', placeholder: 'tableSummary=text 时显示的文本' },
    when: (o) => o.tableSummary === 'text',
  },
  { kind: 'field', key: 'tableSummaryColspan', label: '底部聚合合并列数', control: { type: 'number', min: 1, max: 20, step: 1 } },
  {
    kind: 'field', key: 'tableSummary', label: '底部聚合类型',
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
    kind: 'field', key: 'tableSummaryAlign', label: '底部聚合类型左右对齐',
    control: {
      type: 'select', options: [
        { label: '默认', value: '' },
        { label: '居左', value: 'left' },
        { label: '居中', value: 'center' },
        { label: '居右', value: 'right' },
        { label: '两端对齐', value: 'justify' },
      ],
    },
  },
  {
    // 参照是 select：默认 / 整数(0) / 保留1~6位，value 为字符串 '0'~'6'（bundle L4737-4745）
    kind: 'field', key: 'tableSummaryNumFormat', label: '底部聚合小数',
    control: {
      type: 'select', options: [
        { label: '默认', value: '' },
        { label: '整数', value: '0' },
        { label: '保留1位', value: '1' },
        { label: '保留2位', value: '2' },
        { label: '保留3位', value: '3' },
        { label: '保留4位', value: '4' },
        { label: '保留5位', value: '5' },
        { label: '保留6位', value: '6' },
      ],
    },
  },
  {
    kind: 'field', key: 'tableSummaryFormatter', label: '底部聚合格式化函数',
    control: CODE('(options, rows, data, pageRows) => HTML'),
  },
  {
    kind: 'field', key: 'upperCase', label: '转大小写',
    control: {
      type: 'select', options: [
        { label: '默认', value: '' },
        { label: '「小写」十点八', value: '0' },
        { label: '「小写」一十点八', value: '1' },
        { label: '「大写」拾点捌', value: '2' },
        { label: '「大写」壹拾点捌', value: '3' },
        { label: '「金额」人民币拾元捌角', value: '4' },
        { label: '「金额」人民币壹拾元捌角', value: '5' },
        { label: '「金额」人民币壹拾元捌角零分', value: '6' },
        { label: '「金额」壹拾元捌角零分', value: '7' },
      ],
    },
  },
  { kind: 'field', key: 'renderFormatter', label: '单元格渲染函数', control: CODE('(value, row, index, options) => HTML') },
  { kind: 'field', key: 'formatter2', label: '单元格格式化函数', control: CODE('(value, row, index, options) => any') },
  { kind: 'field', key: 'styler2', label: '单元格样式函数', control: CODE('(value, row, index, options) => CSS') },
  { kind: 'field', key: 'stylerHeader', label: '表格头样式函数', control: CODE('(value, options) => CSS') },
];
