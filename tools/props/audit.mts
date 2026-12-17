/**
 * 静态消费审计：schema 声明的属性，代码里到底有没有读。
 *
 * 判据比「搜字符串」严一点：
 *   1. 先剔除 schema 声明本身（`key: 'xxx'`），否则每个属性都能「命中」自己；
 *   2. 再剔除只出现在 `when:` 条件里的命中 —— when 只决定控件显隐，不代表渲染读它；
 *   3. 剩下的命中按文件归属：core / render-html = 通用层消费，elements = 元素层消费，
 *      都没有 = **死属性**（面板能改、渲染不认，就是「点了没反应」）。
 *
 * 局限：这是启发式而非类型系统级别，用来**发现可疑项**，结论必须由动态矩阵
 * （`matrix.mts`，真实 DOM + 像素）确认。静态审计的价值是秒级、可进 CI 当闸门。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, '.tmp/props/catalog.json'), 'utf8')) as {
  props: Array<{ type: string; key: string; control: { type: string } | string }>;
};

const SRC_DIRS = ['packages/core/src', 'packages/elements/src', 'packages/render-html/src'];
const files: Array<{ rel: string; text: string }> = [];
for (const d of SRC_DIRS) {
  for (const f of fs.readdirSync(path.join(ROOT, d))) {
    if (!f.endsWith('.ts')) continue;
    files.push({ rel: d + '/' + f, text: fs.readFileSync(path.join(ROOT, d, f), 'utf8') });
  }
}

const RE_FIELD_OBJ = /\{\s*kind:\s*'field'[^{}]*\}/g;
const RE_KEY_DECL = /key:\s*'[^']*'/g;
const RE_WHEN = /when:[\s\S]{0,160}?(?:=>[^\n]*|,\n)/g;

function liveText(src: string): string {
  return src.replace(RE_FIELD_OBJ, ' ').replace(RE_KEY_DECL, ' ').replace(RE_WHEN, ' ');
}

const live = files.map((f) => ({ rel: f.rel, text: liveText(f.text) }));

interface Row {
  key: string;
  control: string;
  types: string[];
  layer: 'none' | 'elements' | 'core';
  hits: string[];
}

const rows: Row[] = [];
const seen = new Set<string>();
for (const p of catalog.props) {
  const { key, type } = p;
  const control = typeof p.control === 'string' ? p.control : (p.control as { type: string }).type;
  let row = rows.find((r) => r.key === key);
  if (!row) {
    const re = new RegExp('\\b' + key + '\\b');
    const hits: string[] = [];
    for (const f of live) if (re.test(f.text)) hits.push(f.rel);
    const layer: Row['layer'] =
      hits.length === 0
        ? 'none'
        : hits.every((h) => h.includes('/elements/'))
          ? 'elements'
          : 'core';
    row = { key, control, types: [], layer, hits };
    rows.push(row);
  }
  if (!row.types.includes(type)) row.types.push(type);
  seen.add(key);
}

// 列属性（type=tableColumn）的消费只可能落在 table.ts。按 key 去重后，
// upperCase 这类「元素与列同名」的属性会被 text.ts 的命中掩盖列级消费缺失。
// 这里单独审计列属性：若 table.ts 的活代码没命中该 key，即为「列级可疑」。
const tableLive = live.find((f) => f.rel.endsWith('/table.ts'))?.text ?? '';
const columnKeys = [...new Set(catalog.props.filter((p) => p.type === 'tableColumn').map((p) => p.key))];
const columnSuspicious = columnKeys.filter((key) => !new RegExp('\\b' + key + '\\b').test(tableLive));

const dead = rows.filter((r) => r.layer === 'none');
const both = rows.filter((r) => r.layer === 'elements' && r.types.length >= 3);

console.log('唯一属性 ' + rows.length + ' 个');
console.log('  core 通用层消费 ' + rows.filter((r) => r.layer === 'core').length);
console.log('  仅元素层消费     ' + rows.filter((r) => r.layer === 'elements').length);
console.log('  无人消费         ' + dead.length);
if (dead.length) {
  console.log('\n== 无人消费（面板可改、渲染不读）==');
  for (const d of dead) console.log('  ' + d.key.padEnd(24) + d.control.padEnd(12) + d.types.join(','));
}
if (both.length) {
  console.log('\n== 多类型元素共用、但只有元素层实现（每个类型都要各自实现一次）==');
  for (const w of both) console.log('  ' + w.key.padEnd(24) + w.types.join(','));
}
console.log('\n== 列属性消费审计（tableColumn 必须落在 table.ts，避免按 key 去重掩盖）==');
console.log('  列属性共 ' + columnKeys.length + ' 个，其中 table.ts 未命中的可疑项 ' + columnSuspicious.length);
for (const key of columnSuspicious) console.log('  ⚠ ' + key + '（列面板可改，但 table.ts 活代码无此 key）');

fs.writeFileSync(path.join(ROOT, '.tmp/props/audit.json'), JSON.stringify({
  rows,
  columnSuspicious,
}, null, 1));
