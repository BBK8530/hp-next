/**
 * 一键启动参照设计器（离线内置的基准实现页面）。
 *
 * 做三件事：
 *   1. 刷新测试数据索引（fixtures/templates/_all.json）；
 *   2. 用 Vite dev server 服务整个项目根：hp-next 设计器（TS/ESM，需 Vite 编译）
 *      与参照设计器（纯静态 HTML + UMD 脚本）都挂在同一个源下；
 *   3. 打印参照设计器地址并尝试用系统默认浏览器打开。
 *
 * 用法：npm run compare
 *   PORT=xxxx npm run compare   自定义端口
 *   NO_OPEN=1 npm run compare   不自动开浏览器
 */
import { createServer } from 'vite';
import { execFile } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// 1) 刷新索引
await import('./compare-index.mjs');

// 2) 启动 Vite
const port = Number(process.env.PORT || 5188);
const server = await createServer({
  root: ROOT,
  configFile: path.join(ROOT, 'vite.config.ts'),
  server: {
    port,
    strictPort: false,
    open: false,
    host: '127.0.0.1',
    fs: { allow: [ROOT] },
  },
  clearScreen: false,
});
await server.listen();

const base = `http://127.0.0.1:${server.httpServer.address().port}`;
const url = `${base}/compare/legacy-designer.html`;

console.log('\n  参照设计器已启动');
console.log(`  参照设计器 ${url}`);
console.log(`  设计器     ${base}/designer.html`);
console.log('  测试数据   fixtures/templates/*.json（顶部下拉切换）\n');
console.log('  按 Ctrl+C 停止\n');

// 3) 自动打开浏览器（失败也不影响服务）
if (!process.env.NO_OPEN) {
  const opener =
    process.platform === 'win32'
      ? { cmd: 'cmd', args: ['/c', 'start', '', url] }
      : process.platform === 'darwin'
        ? { cmd: 'open', args: [url] }
        : { cmd: 'xdg-open', args: [url] };
  try {
    execFile(opener.cmd, opener.args, () => {});
  } catch {
    /* 无桌面环境时忽略 */
  }
}
