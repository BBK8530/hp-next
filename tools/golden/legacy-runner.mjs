/**
 * 参照实现运行时：起一个静态服务器 + 无头 Chrome，把 vue-plugin-hiprint 加载进 harness，
 * 然后对任意 fixture 当场求一次 HTML。
 *
 * 关键点：**参照实现的结果是临时算出来的，不是从磁盘读的**。
 * 之前的实现把参照实现输出冻结成 fixtures/golden/<id>/full.html，于是「新旧一致率」变成
 * 「本工程 vs 某台机器某一天的输出」；换机器、换字体、换个时间重生成，判据就漂了。
 * 这里把它改成同一次运行的双跑：同一份 fixture，参照实现走浏览器、本工程走 Node，
 * 差异只可能来自代码。
 */
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import { execSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { ensureLegacyBundle, LEGACY_SRC } from './build-legacy.mjs';
import { ensureNewBundle } from './build-new.mjs';

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, '../..');
const HARNESS = path.join(HERE, 'harness.html');
const LEGACY_APP = path.join(LEGACY_SRC, 'src/hiprint');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

/** 按平台猜 Chrome 位置；CHROME_PATH 优先 */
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
    `找不到 Chrome，请设置 CHROME_PATH。已尝试：\n  ${candidates.filter(Boolean).join('\n  ')}`,
  );
}

function resolveRequest(urlPath) {
  if (urlPath === '/' || urlPath === '/index.html') return HARNESS;
  if (urlPath.startsWith('/vendor/')) {
    const name = urlPath.slice('/vendor/'.length);
    if (name === 'hiprint.legacy.js') return path.join(HERE, 'vendor/hiprint.legacy.js');
    if (name === 'hp.golden.js') return path.join(HERE, 'vendor/hp.golden.js');
    if (name === 'print-lock.css') {
      // 打印样式来自已安装的 npm 包；源码里也有同名文件，任一存在即可
      const fromPkg = path.join(ROOT, 'node_modules/vue-plugin-hiprint/dist/print-lock.css');
      return fsSync.existsSync(fromPkg) ? fromPkg : path.join(LEGACY_APP, 'print-lock.css');
    }
    return path.join(LEGACY_APP, name);
  }
  if (urlPath.startsWith('/fixtures/templates/')) {
    return path.join(ROOT, 'fixtures/templates', urlPath.slice('/fixtures/templates/'.length));
  }
  return null;
}

async function startServer() {
  const server = http.createServer(async (req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    if (urlPath === '/favicon.ico') return void res.writeHead(204).end();
    const file = resolveRequest(urlPath);
    if (!file) return void res.writeHead(404).end('not found');
    try {
      const buf = await fs.readFile(file);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(buf);
    } catch {
      res.writeHead(404).end(`not found: ${urlPath}`);
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, port: server.address().port };
}

/**
 * 参照实现的「身份」：版本 + 源码 commit。
 * 参照物是代码，所以必须把这个代码的身份写进报告，否则「和参照实现一致」这句话没有主语。
 */
export function describeLegacySource() {
  let version = 'unknown';
  let commit = null;
  try {
    version = JSON.parse(fsSync.readFileSync(path.join(LEGACY_SRC, 'package.json'), 'utf8')).version ?? 'unknown';
  } catch {
    /* 源码缺失时由 ensureLegacyBundle 报错，这里不重复 */
  }
  try {
    commit = execSync('git rev-parse --short HEAD', {
      cwd: LEGACY_SRC,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    /* 不是 git 副本就只报版本 */
  }
  return { version, commit, label: commit ? `vue-plugin-hiprint ${version}@${commit}` : `vue-plugin-hiprint ${version}`, path: LEGACY_SRC };
}

/**
 * 打开参照实现。
 * @returns {Promise<{
 *   version: string,
 *   render: (fixture: unknown) => Promise<{ ok: true, html: string } | { ok: false, error: string }>,
 *   mount: (html: string) => Promise<{ width: number, height: number }>,
 *   screenshot: (file: string) => Promise<void>,
 *   logs: string[],
 *   close: () => Promise<void>,
 * }>}
 */
export async function openLegacy({ chromePath } = {}) {
  await ensureLegacyBundle();
  // 本工程也在这块浏览器里跑，同样按需构建（源码改过会重建）
  await ensureNewBundle();
  const executablePath = chromePath ?? findChrome();
  const { server, port } = await startServer();
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      // 关掉字形微调，减少跨机器/跨系统字体渲染造成的行高抖动
      '--font-render-hinting=none',
      '--force-device-scale-factor=1',
      '--hide-scrollbars',
    ],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 1400, deviceScaleFactor: 1 });

  const logs = [];
  page.on('console', (m) => logs.push(`[console.${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  // 资源 404 不影响几何，但会掩盖「样式没加载」这类问题，统一记进 logs 便于排查
  page.on('response', (r) => {
    if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`);
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0', timeout: 60_000 });
  try {
    await page.waitForFunction('window.__hp && window.__hp.ready && window.HPGolden', { timeout: 30_000 });
  } catch {
    throw new Error(
      `参照实现 harness 初始化失败（window.__hp / HPGolden 未就绪）。浏览器日志：\n${logs.slice(0, 10).join('\n')}`,
    );
  }

  /**
   * **整个会话都跑在 print 媒体下**：判据的口径是「打印出来是什么样」。
   *
   * 参照实现的 print-lock.css 是 `media="print"` 的，screen 下一条都不生效 ——
   * 表格继承 body 的 16px（=12pt）、td padding 1px、没有 18pt 行高。
   * 也就是说 screen 下的参照实现根本不是在「预览打印结果」，而是在渲染一份
   * 无样式的草稿；拿它的页数当基线，等于用一个用户永远看不到的状态做判据。
   *
   * 切到 print 之后：表格 9pt / 行高 9.75pt / td padding 0 4pt / 行高 18pt，
   * 这些才是纸上的真实尺寸，本工程的默认值也必须按这一套来定。
   */
  await page.emulateMediaType('print');

  const version = describeLegacySource();

  return {
    version: version.label,
    versionInfo: version,
    logs,
    page,
    render: (fixture) => page.evaluate((f) => window.__hp.snapshot(f), fixture),
    /**
     * 本工程的现算结果 —— 在同一块浏览器、同一套字体下得出，
     * 与 `render()` 的参照实现结果处在同一个测量维度，可以直接比。
     */
    renderNew: (fixture) => page.evaluate((f) => window.__hp.renderNew(f), fixture),
    mount: (html, css) => page.evaluate((h, c) => window.__hp.mount(h, c), html, css ?? null),
    /**
     * 挂一段 HTML，按**页**逐张截图。
     *
     * 会话本来就跑在 print 媒体下，这里的 `emulateMediaType('print')` 是幂等的
     * 保险：截图必须看到 print-lock.css 生效的样子（表格 9pt、td 18pt 行高），
     * 否则比出来的是无样式草稿。
     *
     * 逐页而不是整篇：两边页容器的外边距不同（本工程 `.hp-page` 底部 12px 是
     * 屏幕预览留缝），整篇截图会让第二页起整体下移，差异率被容器习惯污染。
     */
    async shootPages(html, css, selector) {
      await page.emulateMediaType('print');
      try {
        await page.evaluate((h, c) => window.__hp.mount(h, c), html, css ?? null);
        const handles = await page.$$(selector);
        const out = [];
        for (const h of handles) {
          const box = await h.boundingBox();
          const png = await h.screenshot({ type: 'png' });
          out.push({
            png,
            width: Math.round(box?.width ?? 0),
            height: Math.round(box?.height ?? 0),
          });
          await h.dispose();
        }
        return out;
      } finally {
        // 媒体类型是全局状态：还原成会话基准（print），别让截图污染后续样本
        await page.emulateMediaType('print');
      }
    },
    /** 像素比对用的空白页：只放 canvas，不干扰 harness 的排版 */
    async scratch() {
      const p = await browser.newPage();
      await p.setViewport({ width: 1200, height: 1600, deviceScaleFactor: 1 });
      await p.goto('about:blank');
      return p;
    },
    async screenshot(file) {
      const stage = await page.$('#stage');
      if (!stage) throw new Error('harness 缺少 #stage');
      await fsSync.promises.mkdir(path.dirname(file), { recursive: true });
      await stage.screenshot({ path: file, captureBeyondViewport: true });
    },
    async close() {
      await browser.close();
      server.close();
    },
  };
}
