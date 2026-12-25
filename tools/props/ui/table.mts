/**
 * 表格（table）元素 UI 视觉测试 —— 可单独运行、单独维护。
 *
 *   npx vite-node tools/props/ui/table.mts                 # 跑本元素全部属性
 *   npx vite-node tools/props/ui/table.mts --keys=key1,key2 # 只跑指定属性
 *   npx vite-node tools/props/ui/table.mts --strict        # 有差异则退出码非 0
 *
 * 场景在 _scenes.mts 的 SCENES['table']；改本元素场景只需改那里对应一项。
 * 共用内核 _core.mts：双引擎渲染 + 逐像素 diff + 独立报告（.tmp/props-ui/table/report.html）。
 */
import { runElement, cliArgs, type CustomCase } from './_core.mts';
import { SCENES, CODE_PROBES } from './_scenes.mts';

const tableScene = SCENES['table']!;
const mergeByKey = tableScene.byKey!['rowsColumnsMerge']!;
const mergeFn = CODE_PROBES['rowsColumnsMerge']!;
const groupByKey = tableScene.byKey!['groupFormatter']!;

/** 分组头/组尾返回内容的各种写法，统一用 3 列分组表 */
const groupCase = (
  key: string,
  label: string,
  prop: 'groupFormatter' | 'groupFooterFormatter',
  fn: string,
  why: string,
): CustomCase => ({
  key,
  label,
  tab: '高级',
  note: '3 列分组表，分组函数返回不同写法',
  options: { ...tableScene.options, [prop]: fn },
  variantLabel: why,
  why,
  printData: groupByKey.printData,
  typeOptions: groupByKey.typeOptions,
  paperFooter: 840,
});

const groupCases: CustomCase[] = [
  // 普通文字（短）已由 schema 里的 groupFormatter 用例覆盖，这里补长文字与各种 HTML 写法
  groupCase(
    'groupFormatter@longText',
    '分组头·长文字',
    'groupFormatter',
    `function(colTotal, rows, data, groupData){ return '分组头长文字：' + (groupData.grp || '') + '，用来观察第一列宽度内折行后行高怎么变化' }`,
    '返回普通长文字，按第一列宽度折行',
  ),
  groupCase(
    'groupFormatter@td',
    '分组头·返回 td',
    'groupFormatter',
    `function(colTotal, rows, data, groupData){ return '<td>组头td::' + groupData.grp + '</td>' }`,
    '返回 <td> 不写 colspan，只占第一列',
  ),
  groupCase(
    'groupFormatter@td-full',
    '分组头·返回 td colspan=3',
    'groupFormatter',
    `function(colTotal){ return '<td colspan="' + colTotal + '">整行td::' + colTotal + '</td>' }`,
    '返回 <td colspan=3>，占整行',
  ),
  groupCase(
    'groupFormatter@td-half',
    '分组头·返回 td colspan=2 长文字',
    'groupFormatter',
    `function(colTotal){ return '<td colspan="2">两列td::' + '较长文字用来观察两列宽度内折行'.repeat(2) + '</td>' }`,
    '返回 <td colspan=2>，按两列宽度折行',
  ),
  groupCase(
    'groupFormatter@tr',
    '分组头·返回 tr colspan=3',
    'groupFormatter',
    `function(colTotal){ return '<tr><td colspan="' + colTotal + '">整行tr::' + colTotal + '</td></tr>' }`,
    '返回整个 <tr>，原样输出',
  ),
  groupCase(
    'groupFormatter@tr-cells',
    '分组头·返回 tr 多个 td',
    'groupFormatter',
    `function(){ return '<tr><td>头一</td><td>头二</td><td>头三</td></tr>' }`,
    '返回整个 <tr> 且自带三格，原样输出',
  ),
  groupCase(
    'groupFooterFormatter@td-full',
    '分组脚·返回 td colspan=3',
    'groupFooterFormatter',
    `function(colTotal, rows, data, groupData){ return '<td colspan="' + colTotal + '">组尾整行::' + groupData.grp + '</td>' }`,
    '组尾返回 <td colspan=3>，占整行',
  ),
];

await runElement('table', tableScene, {
  // 保留原 rowsColumnsMerge 用例（探针在 printElementType 上），
  // 另加一条探针写在 options 的用例，覆盖模板实际保存的位置。
  custom: [{
    key: 'rowsColumnsMerge@options',
    label: '行/列合并函数（探针在 options）',
    tab: '高级',
    note: '与原 rowsColumnsMerge 同一探针函数，但写在 options；原用例保留测 printElementType 写法',
    options: { ...tableScene.options, rowsColumnsMerge: mergeFn },
    variantLabel: String(mergeFn).slice(0, 30),
    why: '探针函数写在 options',
    printData: mergeByKey.printData,
    typeOptions: mergeByKey.typeOptions,
    keepInOptions: ['rowsColumnsMerge'],
    paperFooter: 840,
  }, ...groupCases],
  ...cliArgs(),
});
