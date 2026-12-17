/**
 * 统一解析 Chrome 可执行文件路径。
 * 优先级：CHROME_PATH 环境变量 > 按平台探测常见安装位置。
 * 任何 puppeteer-core 脚本都应走这里，避免硬编码单一平台路径。
 */
import fsSync from 'node:fs';
import path from 'node:path';

export function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates =
    process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
          path.join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
          'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
          'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/google-chrome-stable',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/usr/bin/microsoft-edge',
          ];
  const hit = candidates.find((p) => p && fsSync.existsSync(p));
  if (hit) return hit;
  throw new Error(
    `找不到 Chrome，请设置 CHROME_PATH 环境变量指向可执行文件。已尝试：\n  ${candidates.filter(Boolean).join('\n  ')}`,
  );
}
