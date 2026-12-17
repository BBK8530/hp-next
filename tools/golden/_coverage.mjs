/**
 * 属性覆盖率分析：参照实现 config 里声明了 124 个 option，8 个官方 demo 实际用到了几个？
 * 没被用到的「渲染相关」属性，就是模拟模板必须补测的面。
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const src = fs.readFileSync(
  path.resolve(root, '../hiprint-src/src/hiprint/hiprint.config.js'),
  'utf8',
);

// 从 config 里抓 name: 'xxx' —— supportOptions 的写法
const declared = new Set();
for (const m of src.matchAll(/name:\s*'([A-Za-z_$][\w$]*)'/g)) declared.add(m[1]);
// 顶层直接写 key: 的（movingDistance 一类）不算元素属性，忽略

// 逐元素类型收集 supportOptions
const elemBlock = src.slice(src.indexOf('printElementTypes') >= 0 ? src.indexOf('printElementTypes') : 0);

// 8 个官方 demo 里实际出现的 option key
const used = new Map(); // key -> 出现次数
const templates = fs
  .readdirSync(path.resolve(root, 'fixtures/templates'))
  .filter((f) => f.endsWith('.json'));

const FRAME = new Set([
  'left', 'top', 'width', 'height', 'fixed', 'zIndex', 'transform',
  'printElementType', 'printElements', 'panels', 'paperType', 'paperFooter',
  'paperHeader', 'paperNumberLeft', 'paperNumberTop', 'pageWidth', 'pageHeight',
  'columns', 'field', 'title', 'text', 'options', 'json', 'printData',
]);

function walk(node, cb) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach((n) => walk(n, cb));
  for (const [k, v] of Object.entries(node)) {
    cb(k, v);
    walk(v, cb);
  }
}

let elementCount = 0;
for (const f of templates) {
  const t = JSON.parse(fs.readFileSync(path.resolve(root, 'fixtures/templates', f), 'utf8'));
  for (const p of t.json?.panels ?? []) {
    // 面板级选项也在这个统计里（watermarkOptions / paperNumberFormat / 页脚三态 …）
    walk(p, (k) => {
      if (k === 'printElements' || FRAME.has(k)) return;
      used.set(k, (used.get(k) ?? 0) + 1);
    });
    for (const el of p.printElements ?? []) {
      elementCount++;
      walk({ ...el.options, ...el.printElementType }, (k) => {
        if (FRAME.has(k)) return;
        used.set(k, (used.get(k) ?? 0) + 1);
      });
    }
  }
}

const unused = [...declared].filter((k) => !used.has(k)).sort();
console.log(`样本 ${templates.length} 份、元素 ${elementCount} 个`);
console.log(`config 声明 option：${declared.size}`);
console.log(`demo 实际用到：${[...declared].filter((k) => used.has(k)).length}`);
console.log(`\n=== 从未出现过的 ${unused.length} 个 ===`);
console.log(unused.join(' '));

console.log('\n=== 只出现 1 次的（等价于「只用一次就没人再试」）===');
console.log(
  [...used.entries()].filter(([k, v]) => v === 1 && declared.has(k)).map(([k]) => k).join(' '),
);
