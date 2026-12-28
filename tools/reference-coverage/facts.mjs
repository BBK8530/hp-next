import fs from 'node:fs';
import vm from 'node:vm';

// 直接执行参照配置，拿到全部属性声明
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync('compare/legacy/hiprint.config.js', 'utf8'), ctx);
export const refConfig = ctx.window.HIPRINT_CONFIG;

// 按类名把参照控件类与 createTarget / getValue / setValue 对上
const bundle = fs.readFileSync('compare/legacy/vendor/vue-plugin-hiprint.js', 'utf8');
const classes = [...bundle.matchAll(/function ([A-Za-z0-9_$]+)\(\)\{this\.name="([A-Za-z0-9_]+)"\}/g)]
  .map(m => ({ cls: m[1], name: m[2] }));
const defs = [...bundle.matchAll(/([A-Za-z0-9_$]+)\.prototype\.(createTarget|getValue|setValue|destroy)=function/g)]
  .map(m => ({ cls: m[1], fn: m[2], at: m.index }));

const restore = (s) => s
  .replace(/'\)\.concat\(i18n\.__\("([^"]*)"\),'/g, '$1')
  .replace(/'\)\.concat\(i18n\.__\("([^"]*)"\),"/g, '$1')
  .replace(/'\)\.concat\(i18n\.__\("([^"]*)"\)/g, '$1')
  .replace(/'\)\.concat\(/g, '')
  .replace(/,"\)/g, '');

export const refOptions = {};
for (const c of classes) {
  const ct = defs.find(d => d.cls === c.cls && d.fn === 'createTarget' && d.at > 90000 && d.at < 250000);
  if (!ct) continue;
  const next = defs.filter(d => d.cls === c.cls && d.at > ct.at && ['getValue', 'setValue', 'destroy'].includes(d.fn))
    .map(d => d.at).sort((a, b) => a - b)[0] ?? ct.at + 6000;
  const gv = defs.find(d => d.cls === c.cls && d.fn === 'getValue' && d.at > ct.at && d.at < next + 100);
  const sv = defs.find(d => d.cls === c.cls && d.fn === 'setValue' && d.at > ct.at && d.at < next + 100);
  const html = restore(bundle.slice(ct.at, next));
  let control = 'unknown';
  if (/<select\b/.test(html)) control = 'select';
  else if (/<textarea\b/.test(html)) control = 'textarea';
  else if (/type="checkbox"/.test(html)) control = 'checkbox';
  else if (/<input\b[^>]*type="number"/.test(html)) control = 'number';
  else if (/<input\b/.test(html)) control = 'text';
  const options = control === 'select'
    ? [...html.matchAll(/<option\s+value="([^"]*)"[^>]*>([\s\S]*?)<\/option>/g)]
        .map(m => ({ value: m[1], label: m[2].replace(/\s+/g, ' ').trim() }))
        .filter(o => !/['"`]|["']\+|\+["']|concat|i18n/.test(o.value) && !/['"`]|["']\+|\+["']|concat|i18n/.test(o.label))
    : [];
  const getValue = gv ? bundle.slice(gv.at, (sv && sv.at > gv.at ? sv.at : gv.at + 1200)) : '';
  refOptions[c.name] = {
    cls: c.cls, at: ct.at, control, options,
    getValue: getValue.replace(/,[A-Za-z0-9_$]+=\(/, ''),
  };
}

function extractFn(src) {
  const i = src.indexOf('=function(){');
  if (i < 0) return null;
  const start = i + '=function(){'.length - 1;
  let depth = 0, inStr = null, esc = false;
  for (let p = start; p < src.length; p++) {
    const ch = src[p];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (!depth) return src.slice(start, p + 1); }
  }
  return null;
}

// 实际执行参照 getValue，算出每个下拉选项保存进模板的值
export function savedValueOf(optName, val) {
  const o = refOptions[optName];
  if (!o?.getValue) return undefined;
  const body = extractFn(o.getValue);
  if (!body) return undefined;
  try {
    const fn = new Function(`return function()${body}`)();
    return fn.call({ target: { find: () => ({ val: () => val, is: () => false }) } });
  } catch { return undefined; }
}

export const fmtSaved = (v) => v === undefined ? '未设置' : (v === null ? 'null' : String(v));

export const CONTROL_LABEL = {
  select: '下拉', input: '输入框', text: '输入框', number: '数字输入框', textarea: '多行文本框',
  checkbox: '勾选框', color: '颜色选择器', font: '字体选择', 'field-picker': '字段选择',
  switch: '开关', code: '代码编辑器', custom: '自定义控件', 'columns-editor': '列编辑器',
  'column-props': '列属性控件', 'field-multi-select': '多选下拉', group: '一组控件',
};
