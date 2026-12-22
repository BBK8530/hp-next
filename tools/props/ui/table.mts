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
import { runElement, cliArgs } from './_core.mts';
import { SCENES, CODE_PROBES } from './_scenes.mts';

const tableScene = SCENES['table']!;
const mergeByKey = tableScene.byKey!['rowsColumnsMerge']!;
const mergeFn = CODE_PROBES['rowsColumnsMerge']!;

await runElement('table', tableScene, {
  // 保留原 rowsColumnsMerge 用例（探针在 printElementType 上，参照不读），
  // 另加一条探针写在 options 的用例，测参照实际读取位置上的合并函数行为。
  custom: [{
    key: 'rowsColumnsMerge@options',
    label: '行/列合并函数（探针在 options）',
    tab: '高级',
    note: '与原 rowsColumnsMerge 同一探针函数，但写在 options（参照实际读取位置）；原用例保留测 printElementType 写法',
    options: { ...tableScene.options, rowsColumnsMerge: mergeFn },
    variantLabel: String(mergeFn).slice(0, 30),
    why: '探针函数写在 options（参照读取位置）',
    printData: mergeByKey.printData,
    typeOptions: mergeByKey.typeOptions,
    keepInOptions: ['rowsColumnsMerge'],
    paperFooter: 840,
  }],
  ...cliArgs(),
});
