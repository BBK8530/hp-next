/**
 * 电子印章（seal）元素 UI 视觉测试 —— 可单独运行、单独维护。
 *
 *   npx vite-node tools/props/ui/seal.mts                 # 跑本元素全部属性
 *   npx vite-node tools/props/ui/seal.mts --keys=key1,key2 # 只跑指定属性
 *   npx vite-node tools/props/ui/seal.mts --strict        # 有差异则退出码非 0
 *
 * 场景在 _scenes.mts 的 SCENES['seal']；改本元素场景只需改那里对应一项。
 * 共用内核 _core.mts：双引擎渲染 + 逐像素 diff + 独立报告（.tmp/props-ui/seal/report.html）。
 */
import { runElement, cliArgs } from './_core.mts';
import { SCENES } from './_scenes.mts';

// 电子印章是本工程新增元素，参照实现无对应类型，无法做双引擎像素对比。
// 这里只渲染本工程供人工核对，报告标注「参照不支持」，不判为差异。
await runElement('seal', SCENES['seal']!, { ...cliArgs(), refMode: 'new-only' });
