/**
 * 页面 / 页眉页脚线专项 UI 视觉测试 —— 可单独运行、单独维护。
 *
 * 页眉线/页脚线不是元素，而是模板（panel）层属性：paperHeader / paperFooter
 * 及首末奇偶页页脚、页边距、纸张方向、缩放等。它们决定分页容量与内容落点，
 * 必须有多页内容才看得出，所以场景里放一个撑多页的占位长文本 + 一个位置固定的
 * 被测元素（哨兵），扰动模板属性后对比参照与本工程的整页像素。
 *
 *   npx vite-node tools/props/ui/page-lines.mts
 *   npx vite-node tools/props/ui/page-lines.mts --keys=paperHeader,paperFooter
 *
 * 报告：.tmp/props-ui/page-lines/report.html
 */
import { runElement, cliArgs } from './_core.mts';
import { type Scene, type CustomCase } from './_scenes.mts';

const LONG = '这一段长文本用来把页面撑开产生多页，以便观察页眉线页脚线与分页的实际效果。'.repeat(40);
const scene: Scene = {
  options: { left: 20, top: 40, width: 160, height: 30, title: '位置哨兵', field: 'name', fontSize: 9 },
  printData: { name: '张三', veryLong: LONG },
  extra: [{ type: 'longText', options: { left: 20, top: 20, width: 420, height: 700, field: 'veryLong', fontSize: 9 } }],
  note: '多页内容 + 位置哨兵，观察页眉页脚线对分页与落点的影响',
};

const CUSTOM: CustomCase[] = [];
/** 页眉线 / 页脚线位置（pt） */
for (const v of [10, 30, 60]) {
  CUSTOM.push({ key: 'paperHeader', label: `页眉线 paperHeader=${v}`, tab: '页眉页脚线', note: scene.note!, options: scene.options, variantLabel: String(v), why: '页眉线位置', panel: { paperHeader: v } });
}
for (const v of [200, 400, 780]) {
  CUSTOM.push({ key: 'paperFooter', label: `页脚线 paperFooter=${v}`, tab: '页眉页脚线', note: scene.note!, options: scene.options, variantLabel: String(v), why: '页脚线位置（决定分页容量）', panel: { paperFooter: v } });
}
/** 首/末/奇偶页页脚 */
for (const key of ['firstPaperFooter', 'evenPaperFooter', 'oddPaperFooter', 'lastPaperFooter']) {
  for (const v of [200, 400]) {
    CUSTOM.push({ key, label: `${key}=${v}`, tab: '页眉页脚线', note: scene.note!, options: scene.options, variantLabel: String(v), why: '分页页脚线', panel: { [key]: v } });
  }
}
/** 页面边距 / 方向 / 缩放 */
for (const [key, vals] of [
  ['topOffset', [10, 40]],
  ['leftOffset', [10, 40]],
  ['scale', [0.8, 1.2]],
  ['orient', ['landscape']],
  ['fontFamily', ['SimSun']],
] as Array<[string, unknown[]]>) {
  for (const v of vals) {
    CUSTOM.push({ key, label: `${key}=${v}`, tab: '页面设置', note: scene.note!, options: scene.options, variantLabel: String(v), why: '页面级配置', panel: { [key]: v } });
  }
}

// 被测载体用 text（合法元素 type），输出目录用 page-lines 区分；模板层属性走 custom。
await runElement('text', scene, { ...cliArgs(), out: 'page-lines', custom: CUSTOM, customOnly: true });
