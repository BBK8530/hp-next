/**
 * 库构建收尾：为 dist-lib 生成一份可发布的 package.json，并做产物自检。
 *
 * vite 只负责产出 JS 与 .d.ts；发布元数据单独生成，原因有三：
 *   1. 根 package.json 是 private 的 workspace 根，不能作为发布清单；
 *   2. 根依赖里含对比工作台用的参照实现，库产物不应带上它；
 *   3. 发布名、版本、exports、files 需要与站点构建解耦。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'dist-lib');

const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));

const publishPkg = {
  name: 'hp-next-print',
  version: '0.1.0',
  description: '模板驱动的打印渲染与设计器内核（全新开发）',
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
    'font-subset.generated-*.js',
    'core',
    'elements',
    'render-html',
    'designer',
    'compat',
  ],
  sideEffects: false,
  // 渲染实际依赖的外部库：库产物不内联它们，由使用者安装时一并带入。
  // 对比工作台用的参照实现不进入库产物。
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
fs.writeFileSync(
  path.join(OUT, 'README.md'),
  '# hp-next-print\n\n模板驱动的打印渲染与设计器内核。\n\n' +
    "```js\nimport { layoutTemplate, renderHTML, textElement } from 'hp-next-print';\n```\n\n" +
    '设计器入口通过 `designer` 命名空间导出。\n',
  'utf-8',
);

// 自检：入口 JS 与类型声明必须存在，发布清单不能带对比工作台依赖。
const required = ['hp-next.js', 'hp-next.d.ts', 'lib-entry.d.ts', 'package.json', 'README.md'];
const missing = required.filter((f) => !fs.existsSync(path.join(OUT, f)));
if (missing.length) {
  console.error('库产物缺少文件：' + missing.join(', '));
  process.exit(1);
}
if ('vue-plugin-hiprint' in (publishPkg.dependencies || {})) {
  console.error('发布清单不应包含对比工作台依赖 vue-plugin-hiprint');
  process.exit(1);
}

console.log('库构建完成：dist-lib/');
console.log('  入口  ' + publishPkg.main);
console.log('  类型  ' + publishPkg.types);
console.log('  依赖  ' + Object.keys(publishPkg.dependencies).join(', '));
