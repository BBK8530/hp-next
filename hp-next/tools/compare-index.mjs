/**
 * 生成对比工作台共享的测试数据索引 fixtures/templates/_all.json。
 *
 * 两个设计器（本工程 / 参照版）和对比页都从这里读 fixture 列表，
 * 保证「切换下拉」里的每一项都是真实存在的模板文件。
 *
 * 用法：node tools/compare-index.mjs
 * 也可由 npm run compare 自动调用。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DIR = path.join(ROOT, 'fixtures/templates');
const OUT = path.join(DIR, '_all.json');

const files = fs
  .readdirSync(DIR)
  .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
  .sort((a, b) => a.localeCompare(b, 'zh-CN'));

const list = [];
for (const file of files) {
  try {
    const fx = JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'));
    const panels = Array.isArray(fx.json?.panels) ? fx.json.panels.length : 0;
    const elements = panels
      ? fx.json.panels.reduce((n, p) => n + (Array.isArray(p.printElements) ? p.printElements.length : 0), 0)
      : 0;
    list.push({
      id: fx.id || file.replace(/\.json$/, ''),
      name: fx.name || '',
      desc: fx.desc || '',
      panels,
      elements,
    });
  } catch (e) {
    console.warn(`[compare-index] 跳过 ${file}: ${e.message}`);
  }
}

fs.writeFileSync(OUT, JSON.stringify(list, null, 2) + '\n');
console.log(`[compare-index] 写入 ${path.relative(ROOT, OUT)}（${list.length} 项）`);
