import fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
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
        docsChecklist: fromRoot('docs/replacement-checklist.html'),
        docsPropertyCompare: fromRoot('docs/property-compare.html'),
        docsPropertyDeps: fromRoot('docs/property-deps.html'),
        docsManualCases: fromRoot('docs/manual-test-cases.html'),
      },
    },
  },
  plugins: [
    {
      // 参照设计器与部分校验脚本在运行时直接 fetch('/fixtures/templates/*.json')，
      // 参照设计器还引用 /compare/legacy/{vendor,css,fonts}。这些不是 JS 模块，
      // Vite 不会自动打包，需要在构建结束后原样拷进 dist，保持线上路径和开发时一致。
      name: 'copy-compare-static-assets',
      closeBundle() {
        fs.cpSync(fromRoot('fixtures/templates'), fromRoot('dist/fixtures/templates'), { recursive: true });
        fs.cpSync(fromRoot('compare/legacy'), fromRoot('dist/compare/legacy'), { recursive: true });
      },
    },
  ],
  test: {
    environment: 'node',
    include: ['packages/**/*.test.ts', 'tests/**/*.test.ts'],
  },
} as any);
