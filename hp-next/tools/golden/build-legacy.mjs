/**
 * 把旧引擎（vue-plugin-hiprint）源码打成一个可在浏览器里当全局库用的 IIFE。
 *
 * 为什么需要它：`golden:diff --live` 要在一块**同一台机器、同一次运行**里把旧引擎
 * 跑起来，才能拿到「与代码同时代的参照结果」。仓库里不存旧引擎产物（LGPL 第三方源码
 * 且体积 4.6MB），所以每次装好源码后本地打一次。
 *
 * 前置：
 *   git clone https://github.com/CcSimple/vue-plugin-hiprint.git ../hiprint-src
 *   cd ../hiprint-src && npm install --omit=dev
 *
 * 用法：
 *   node tools/golden/build-legacy.mjs [--force]
 *   LEGACY_SRC=/path/to/vue-plugin-hiprint node tools/golden/build-legacy.mjs
 *
 * 三个必须处理的源码问题（都不是我们的 bug，是 webpack 语法 + 包 exports 限制）：
 *   1. `require.context("../i18n", ...)` 是 webpack 专属 API，esbuild 下会直接
 *      `__require.context is not a function` → 构建时把 i18n json 内联成等价模块表；
 *   2. `import "nzh/dist/nzh.min.js"` 被 nzh 的 `exports` 字段拦截（只暴露 . / ./cn / ./hk）
 *      → 用 alias 指向真实文件；
 *   3. 源码 CSS 里有 `url(image/*.svg)`，esbuild 没有对应 loader
 *      → 图片/字体用 dataurl，CSS 用 empty（几何比对不依赖这些图）。
 */
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, '../..');
const VENDOR = path.join(HERE, 'vendor');
export const BUNDLE_OUT = path.join(VENDOR, 'hiprint.legacy.js');

/** 旧引擎源码位置：默认与仓库同级（hiprint-src 被 .gitignore 忽略） */
export const LEGACY_SRC = process.env.LEGACY_SRC || path.resolve(ROOT, '../hiprint-src');

const force = process.argv.includes('--force');

export function legacySourceReady() {
  return (
    fs.existsSync(path.join(LEGACY_SRC, 'src/hiprint/hiprint.bundle.js')) &&
    fs.existsSync(path.join(LEGACY_SRC, 'src/hiprint/hiprint.config.js'))
  );
}

export function bundleReady() {
  return fs.existsSync(BUNDLE_OUT) && fs.statSync(BUNDLE_OUT).size > 100_000;
}

export const MISSING_SOURCE_HINT = `缺少旧引擎源码：${LEGACY_SRC}

同一次运行里跑旧引擎是 golden 对比的判据，所以必须能拿到源码（不入库，LGPL）：

  git clone https://github.com/CcSimple/vue-plugin-hiprint.git "${LEGACY_SRC}"
  cd "${LEGACY_SRC}" && npm install --omit=dev

或用 LEGACY_SRC 环境变量指向已有副本。`;

export async function buildLegacy() {
  if (!legacySourceReady()) throw new Error(MISSING_SOURCE_HINT);

  const entry = path.join(LEGACY_SRC, 'src/hiprint/hiprint.bundle.js');
  const i18nDir = path.join(LEGACY_SRC, 'src/i18n');
  const nzh = path.join(LEGACY_SRC, 'node_modules/nzh/dist/nzh.min.js');

  if (!fs.existsSync(nzh)) {
    throw new Error(`缺少旧引擎运行依赖：${nzh}\n请在 ${LEGACY_SRC} 里执行 npm install --omit=dev`);
  }

  // 1) 把 webpack 的 require.context 换成等价的模块表
  let code = fs.readFileSync(entry, 'utf8');
  const entries = fs
    .readdirSync(i18nDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => `    "./${f}": ${fs.readFileSync(path.join(i18nDir, f), 'utf8')}`);

  const shim = `const ctx = (function () {
  const m = {
${entries.join(',\n')}
  };
  const f = (k) => m[k];
  f.keys = () => Object.keys(m);
  return f;
})();`;

  const patched = code.replace(/const ctx = require\.context\("\.\.\/i18n"[^\n]*/, shim);
  if (patched === code) {
    throw new Error('require.context 补丁未命中：旧引擎源码结构变了，请检查 hiprint.bundle.js');
  }

  // 补丁文件必须与原文同目录（保留相对 import 的解析基准），构建完删除
  const patchedPath = path.join(path.dirname(entry), 'hiprint.bundle.__hpnext.js');
  fs.writeFileSync(patchedPath, patched, 'utf8');

  fs.mkdirSync(VENDOR, { recursive: true });
  try {
    // 2) nzh 的 exports 字段会拦截深路径 import → alias；3) 资源 loader
    await esbuild.build({
      stdin: {
        contents: `import { hiprint, defaultElementTypeProvider } from ${JSON.stringify(patchedPath.replace(/\\/g, '/'))};\nexport { hiprint, defaultElementTypeProvider };`,
        resolveDir: VENDOR,
        loader: 'js',
      },
      bundle: true,
      format: 'iife',
      globalName: 'HiprintLib',
      target: 'es2020',
      alias: { 'nzh/dist/nzh.min.js': nzh },
      loader: {
        '.svg': 'dataurl',
        '.png': 'dataurl',
        '.jpg': 'dataurl',
        '.gif': 'dataurl',
        '.css': 'empty',
        '.woff': 'dataurl',
        '.woff2': 'dataurl',
        '.ttf': 'dataurl',
        '.eot': 'dataurl',
      },
      logLimit: 3,
      outfile: BUNDLE_OUT,
    });
  } finally {
    fs.existsSync(patchedPath) && fs.unlinkSync(patchedPath);
  }

  const size = fs.statSync(BUNDLE_OUT).size;
  console.log(`[legacy] 打包完成 -> ${path.relative(ROOT, BUNDLE_OUT)} (${(size / 1024 / 1024).toFixed(1)}MB)`);
  return BUNDLE_OUT;
}

/** 按需构建：产物缺失或 --force 时才重建 */
export async function ensureLegacyBundle() {
  if (bundleReady() && !force) return BUNDLE_OUT;
  return buildLegacy();
}

if (import.meta.filename === process.argv[1]) {
  ensureLegacyBundle().catch((e) => {
    console.error(`\n✗ ${e.message}`);
    process.exit(1);
  });
}
