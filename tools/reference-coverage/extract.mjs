import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT = process.env.REF_COVERAGE_OUT || '.tmp/reference-coverage';
const ref = fs.readFileSync(path.join(ROOT, 'compare/legacy/vendor/vue-plugin-hiprint.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(ROOT, 'compare/legacy/hiprint.config.js'), 'utf8');

// 1. 参照 i18n 文案及每处出现位置
const i18n = [];
for (const m of ref.matchAll(/i18n\.__\("([^"]+)"\)/g)) {
  i18n.push({ text: m[1], at: m.index, before: ref.slice(Math.max(0, m.index - 150), m.index), after: ref.slice(m.index, m.index + 150) });
}

// 2. 参照原型方法
const methods = [];
for (const m of ref.matchAll(/([A-Za-z0-9_$]+)\.prototype\.([A-Za-z0-9_$]+)\s*=\s*function/g)) {
  methods.push({ cls: m[1], name: m[2], at: m.index });
}

// 3. 参照事件名
const events = [...new Set([
  ...[...ref.matchAll(/event\.(?:on|trigger)\("([^"]+)"/g)].map(m => m[1]),
  ...[...ref.matchAll(/"(hiprint[A-Za-z0-9_]+)/g)].map(m => m[1]),
  ...[...ref.matchAll(/"(updateTable[^"]*)"/g)].map(m => m[1]),
])].sort();

// 4. 参照配置（执行 hiprint.config.js）
const sandbox = { window: {} };
new Function('window', cfgSrc)(sandbox.window);
const config = sandbox.window.HIPRINT_CONFIG;

// 5. 本工程源码行索引
const srcFiles = [];
const walk = (dir) => {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === 'dist-lib') continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p);
    else if (/\.(ts|mts|mjs|js|html|css)$/.test(ent.name) && !p.includes('/.tmp/')) {
      srcFiles.push({ file: path.relative(ROOT, p), text: fs.readFileSync(p, 'utf8') });
    }
  }
};
walk(path.join(ROOT, 'packages'));
for (const f of ['index.html', 'designer.html']) {
  srcFiles.push({ file: f, text: fs.readFileSync(path.join(ROOT, f), 'utf8') });
}

fs.writeFileSync(`${OUT}/ref-i18n.json`, JSON.stringify(i18n, null, 2));
fs.writeFileSync(`${OUT}/ref-methods.json`, JSON.stringify(methods, null, 2));
fs.writeFileSync(`${OUT}/ref-events.json`, JSON.stringify(events, null, 2));
fs.writeFileSync(`${OUT}/ref-config.json`, JSON.stringify(config, null, 2));
fs.writeFileSync(`${OUT}/mine-files.json`, JSON.stringify(srcFiles));

console.log('i18n occurrences', i18n.length, 'unique', new Set(i18n.map(x => x.text)).size);
console.log('methods', methods.length, 'events', events.length, 'mine files', srcFiles.length);
