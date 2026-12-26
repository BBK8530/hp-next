/**
 * 库构建收尾：为 dist-lib 生成一份可发布的 package.json，并做产物自检。
 *
 * vite 只负责产出 JS 与 .d.ts；发布元数据单独生成，原因有三：
 *   1. 根 package.json 面向 workspace 开发，包含站点脚本与研发依赖，不适合直接作为发布清单；
 *   2. 根依赖里含 golden 校验用的参照实现，库产物不应带上它；
 *   3. 发布名、版本、exports、files 需要与站点构建解耦。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'dist-lib');

const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
// Worker 内联脚本被 Vite 拆成一个按需加载的小块，发布时要一起带上，
// 否则库使用者导 PDF 时会找不到 Worker 文件。
const workerChunks = fs.readdirSync(OUT).filter((f) => /^pdf-worker-[A-Za-z0-9_-]+\.js$/.test(f));

const publishPkg = {
  name: 'hp-next-print',
  version: rootPkg.version ?? '0.1.0',
  description: '面向单据、标签与票据的打印模板引擎与可视化设计器',
  license: 'MIT',
  author: 'BBK',
  homepage: 'https://github.com/BBK8530/hp-next#readme',
  bugs: {
    url: 'https://github.com/BBK8530/hp-next/issues',
  },
  repository: {
    type: 'git',
    url: 'git+https://github.com/BBK8530/hp-next.git',
  },
  keywords: [
    'print-designer',
    'template-editor',
    'print-template',
    'report-designer',
    'label-designer',
    'printing',
    'browser-print',
    'pdf-export',
    'html-to-pdf',
    'barcode',
    'qrcode',
    'watermark',
    'typescript',
    'vite',
    'hiprint',
    'electron-hiprint',
  ],
  type: 'module',
  main: './hp-next.js',
  module: './hp-next.js',
  types: './hp-next.d.ts',
  exports: {
    '.': {
      types: './hp-next.d.ts',
      import: './hp-next.js',
    },
  },
  files: [
    'hp-next.js',
    'hp-next.d.ts',
    'lib-entry.d.ts',
    ...workerChunks,
    'core',
    'elements',
    'render-html',
    'designer',
    'README.md',
    'LICENSE',
  ],
  sideEffects: false,
  publishConfig: {
    access: 'public',
  },
  // 渲染实际依赖的外部库：库产物不内联它们，由使用者安装时一并带入。
  // golden 校验用的参照实现不进入库产物。
  dependencies: {
    'bwip-js': rootPkg.dependencies?.['bwip-js'] ?? '^4.11.4',
    nzh: '^1.0.14',
    html2canvas: '^1.4.1',
    jspdf: '^4.2.1',
  },
  engines: { node: '>=18' },
};

// dts 插件生成的入口是 `export * from './lib-entry'`（无扩展名），
// nodenext 解析下会失败；补成 .js 指向实际生成的 lib-entry.d.ts。
const dtsEntry = path.join(OUT, 'hp-next.d.ts');
if (fs.existsSync(dtsEntry)) {
  const fixed = fs
    .readFileSync(dtsEntry, 'utf-8')
    .replace(/from '\.\/lib-entry'/g, "from './lib-entry.js'");
  fs.writeFileSync(dtsEntry, fixed, 'utf-8');
}

fs.writeFileSync(path.join(OUT, 'package.json'), JSON.stringify(publishPkg, null, 2) + '\n', 'utf-8');
fs.copyFileSync(path.join(ROOT, 'packages/lib-README.md'), path.join(OUT, 'README.md'));
fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(OUT, 'LICENSE'));

// 自检：入口 JS 与类型声明、说明与许可必须存在，发布清单不能带参照实现依赖。
const required = [
  'hp-next.js',
  'hp-next.d.ts',
  'lib-entry.d.ts',
  ...workerChunks,
  'package.json',
  'README.md',
  'LICENSE',
];
if (!workerChunks.length) {
  console.error('库产物缺少 PDF Worker 文件');
  process.exit(1);
}
const missing = required.filter((f) => !fs.existsSync(path.join(OUT, f)));
if (missing.length) {
  console.error('库产物缺少文件：' + missing.join(', '));
  process.exit(1);
}
if ('vue-plugin-hiprint' in (publishPkg.dependencies || {})) {
  console.error('发布清单不应包含参照实现依赖 vue-plugin-hiprint');
  process.exit(1);
}

console.log('库构建完成：dist-lib/');
console.log('  入口  ' + publishPkg.main);
console.log('  类型  ' + publishPkg.types);
console.log('  依赖  ' + Object.keys(publishPkg.dependencies).join(', '));
