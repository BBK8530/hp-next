import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type ViteDevServer } from 'vite';

const LEGACY_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)), 'compare/legacy');

/** legacy 目录下的静态资源 MIME（浏览器直接加载，不经 Vite 转换） */
const LEGACY_MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.eot': 'application/vnd.ms-fontobject',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

/** 浏览器直接打开的文档若不带 charset，Chrome 会按 GBK 解码中文 */
const DOC_MIME: Record<string, string> = {
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const rootDir = resolve(fileURLToPath(new URL('.', import.meta.url)));
const fromRoot = (p: string) => resolve(rootDir, p);

export default defineConfig({
  server: { port: 5178, open: false },
  build: {
    outDir: 'dist',
    // 浏览器兼容基线 Chrome 97：构建产物不得包含 97 无法解析的语法
    target: 'chrome97',
    // bwip-js 自带全部条码/二维码编码器，单独拆块后约 960KB（gzip 263KB），
    // 无法再拆细；其余业务与依赖块均低于 500KB。阈值只放到刚好容纳它，
    // 其它块再膨胀仍会告警。
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        // bwip-js 自带全部 100+ 条码/二维码编码器，体积大但内容稳定：
        // 单独成块后，改业务代码不会让浏览器缓存失效。
        manualChunks(id: string) {
          if (id.includes('/node_modules/bwip-js/')) return 'vendor-barcode';
        },
      },
      input: {
        nav: fromRoot('index.html'),
        designer: fromRoot('designer.html'),
        legacyDesigner: fromRoot('compare/legacy-designer.html'),
        docsUsage: fromRoot('docs/usage.html'),
        docsHandbook: fromRoot('docs/property-handbook.html'),
        docsDevelopment: fromRoot('docs/development.html'),
        docsPropertyDeps: fromRoot('docs/property-deps.html'),
        docsManualCases: fromRoot('docs/manual-test-cases.html'),
      },
    },
  },
  plugins: [
    {
      // 部分校验脚本在运行时直接 fetch('/fixtures/templates/*.json')，
      // 页面还引用 /compare/legacy/{vendor,css,fonts}。这些不是 JS 模块，
      // Vite 不会自动打包，需要在构建结束后原样拷进 dist，保持线上路径和开发时一致。
      name: 'copy-compare-static-assets',
      // 第三方 legacy 资源（UMD 脚本、bootstrap 等）在 dev 下也原样直出：
      // 它们不需要 Vite 转换，且部分文件尾部带 sourceMappingURL 但仓库不带对应 .map，
      // 走 Vite 转换会在终端反复输出「Failed to load source map」报错。
      configureServer(server: ViteDevServer) {
        server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') return next();
          const pathname = (req.url ?? '').split('?')[0] ?? '';
          const mime = DOC_MIME[extname(pathname).toLowerCase()];
          if (!mime) return next();
          let decoded = pathname;
          try {
            decoded = decodeURIComponent(pathname);
          } catch {
            return next();
          }
          const file = resolve(rootDir, '.' + decoded);
          if (!file.startsWith(rootDir + sep)) return next();
          if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
          res.statusCode = 200;
          res.setHeader('Content-Type', mime);
          res.setHeader('Cache-Control', 'no-cache');
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          res.end(fs.readFileSync(file));
        });
        server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') return next();
          const raw = req.url ?? '';
          const pathname = raw.split('?')[0] ?? '';
          if (!pathname.startsWith('/compare/legacy/')) return next();
          let decoded = pathname;
          try {
            decoded = decodeURIComponent(pathname);
          } catch {
            return next();
          }
          const file = resolve(LEGACY_DIR, decoded.slice('/compare/legacy/'.length));
          if (!file.startsWith(LEGACY_DIR + sep)) return next();
          if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
          res.statusCode = 200;
          res.setHeader('Content-Type', LEGACY_MIME[extname(file).toLowerCase()] ?? 'application/octet-stream');
          res.setHeader('Cache-Control', 'no-cache');
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          res.end(fs.readFileSync(file));
        });
      },
      closeBundle() {
        fs.cpSync(fromRoot('fixtures/templates'), fromRoot('dist/fixtures/templates'), { recursive: true });
        fs.cpSync(fromRoot('compare/legacy'), fromRoot('dist/compare/legacy'), { recursive: true });
        // 文档页里有指向 docs/*.md 的链接，打包时一并带出去
        fs.mkdirSync(fromRoot('dist/docs'), { recursive: true });
        for (const f of fs.readdirSync(fromRoot('docs'))) {
          if (f.endsWith('.md')) fs.copyFileSync(fromRoot(`docs/${f}`), fromRoot(`dist/docs/${f}`));
        }
      },
    },
  ],
  test: {
    environment: 'node',
    include: ['packages/**/*.test.ts', 'tests/**/*.test.ts'],
  },
} as any);
