/**
 * 二维码（qrcode）元素 UI 视觉测试 —— 可单独运行、单独维护。
 *
 *   npx vite-node tools/props/ui/qrcode.mts                 # 跑本元素全部属性
 *   npx vite-node tools/props/ui/qrcode.mts --keys=key1,key2 # 只跑指定属性
 *   npx vite-node tools/props/ui/qrcode.mts --strict        # 有差异则退出码非 0
 *
 * 场景在 _scenes.mts 的 SCENES['qrcode']；改本元素场景只需改那里对应一项。
 * 共用内核 _core.mts：双引擎渲染 + 逐像素 diff + 独立报告（.tmp/props-ui/qrcode/report.html）。
 */
import { runElement, cliArgs } from './_core.mts';
import { SCENES } from './_scenes.mts';

await runElement('qrcode', SCENES['qrcode']!, cliArgs());
