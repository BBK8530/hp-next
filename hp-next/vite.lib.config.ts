import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const fromRoot = (p: string) => resolve(rootDir, p);

/**
 * library 构建：把四个内部包打成一个可被外部安装的 ESM 包。
 *
 * 与 vite.config.ts（多页应用站点）分开，两者输出目录不同，互不覆盖：
 *   - vite.config.ts     -> dist/       站点
 *   - vite.lib.config.ts -> dist-lib/   可发布库
 *
 * 内部包之间的 @hp/* 解析通过 alias 指向源码，打包后这些边界会消失，
 * 产物只有单一入口，外部不需要知道内部包结构。
 */
export default defineConfig({
  resolve: {
    // 内部包在源码里以 @hp/* 互相引用；库构建把它们指回源码，
    // 打包后这些边界消除，产物只有单一入口。
    alias: {
      '@hp/core': fromRoot('packages/core/src/index.ts'),
      '@hp/elements': fromRoot('packages/elements/src/index.ts'),
      '@hp/render-html': fromRoot('packages/render-html/src/index.ts'),
      '@hp/designer': fromRoot('packages/designer/src/index.ts'),
      '@hp/compat': fromRoot('packages/compat/src/index.ts'),
    },
  },
  build: {
    outDir: 'dist-lib',
    emptyOutDir: true,
    target: 'es2022',
    lib: {
      entry: fromRoot('packages/lib-entry.ts'),
      formats: ['es'],
      fileName: () => 'hp-next.js',
    },
    rollupOptions: {
      // 第三方库不内联：由 package.json 的 dependencies 提供，避免产物体积膨胀
      // 和同一依赖被打包两份（使用者项目里往往已有其中几个）。
      external: ['bwip-js', 'nzh/cn', 'html2canvas', 'jspdf'],
    },
  },
  plugins: [
    dts({
      include: ['packages/core/src/**/*.ts', 'packages/elements/src/**/*.ts', 'packages/render-html/src/**/*.ts', 'packages/designer/src/**/*.ts', 'packages/compat/src/**/*.ts', 'packages/lib-entry.ts'],
      rollupTypes: false,
      insertTypesEntry: true,
      outDir: 'dist-lib',
    }),
  ],
});
