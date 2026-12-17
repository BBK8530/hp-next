/**
 * 把**本工程**打成一个可在 harness 页里运行的 IIFE。
 *
 * 参照实现的输出只能靠浏览器算（它整条链路都依赖真实 DOM），所以对比必须在
 * Chrome 里进行；如果本工程留在 Node 里算，两边就不在同一个测量维度上，
 * 页面边界差一行会被误读成「分页算法不一致」。这个产物让本工程也进同一块浏览器。
 *
 * 产物 `vendor/hp.golden.js` 不入库，按需构建；源码改动后自动重建。
 *
 * 用法：
 *   node tools/golden/build-new.mjs [--force]
 */
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, '../..');
const VENDOR = path.join(HERE, 'vendor');
export const NEW_BUNDLE_OUT = path.join(VENDOR, 'hp.golden.js');
const ENTRY = path.join(HERE, 'golden-entry.ts');

const force = process.argv.includes('--force');

/** 参与打包的源码：改动任意一个就要重建 */
const SOURCE_DIRS = ['packages/core/src', 'packages/elements/src', 'packages/render-html/src'];
const SOURCE_FILES = ['tools/golden/golden-entry.ts', 'package.json'];

function newestMtime() {
  let newest = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else newest = Math.max(newest, fs.statSync(p).mtimeMs);
    }
  };
  for (const d of SOURCE_DIRS) {
    const abs = path.join(ROOT, d);
    if (fs.existsSync(abs)) walk(abs);
  }
  for (const f of SOURCE_FILES) {
    const abs = path.join(ROOT, f);
    if (fs.existsSync(abs)) newest = Math.max(newest, fs.statSync(abs).mtimeMs);
  }
  return newest;
}

export function newBundleFresh() {
  if (!fs.existsSync(NEW_BUNDLE_OUT)) return false;
  return fs.statSync(NEW_BUNDLE_OUT).mtimeMs >= newestMtime();
}

export async function buildNew() {
  fs.mkdirSync(VENDOR, { recursive: true });
  await esbuild.build({
    entryPoints: [ENTRY],
    bundle: true,
    format: 'iife',
    globalName: 'HPGolden',
    target: 'es2020',
    platform: 'browser',
    outfile: NEW_BUNDLE_OUT,
    logLimit: 3,
  });
  const size = fs.statSync(NEW_BUNDLE_OUT).size;
  console.log(`[new] 打包完成 -> ${path.relative(ROOT, NEW_BUNDLE_OUT)} (${(size / 1024).toFixed(0)}KB)`);
  return NEW_BUNDLE_OUT;
}

/** 按需构建：产物缺失、源码更新过、或 --force 时重建 */
export async function ensureNewBundle() {
  if (!force && newBundleFresh()) return NEW_BUNDLE_OUT;
  return buildNew();
}

if (import.meta.filename === process.argv[1]) {
  ensureNewBundle().catch((e) => {
    console.error(`\n✗ ${e.message}`);
    process.exit(1);
  });
}
