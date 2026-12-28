import fs from 'node:fs';
import { refConfig, refOptions, savedValueOf, fmtSaved, CONTROL_LABEL } from './facts.mjs';

const ROOT = process.cwd();
const OUT = process.env.REF_COVERAGE_OUT || '.tmp/reference-coverage';
const PROPS = process.env.PROPS_OUT || '.tmp/props';
const cfg = refConfig;
const mineSchema = JSON.parse(fs.readFileSync(`${OUT}/mine-schema.json`, 'utf8'));
const mineFiles = JSON.parse(fs.readFileSync(`${OUT}/mine-files.json`, 'utf8'));
const cat = JSON.parse(fs.readFileSync(`${PROPS}/catalog.json`, 'utf8'));

const locate = (name) => {
  const found = [];
  for (const f of mineFiles) {
    const lines = f.text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes(name)) {
        found.push(`${f.file}:${i + 1}`);
        if (found.length >= 6) return found;
      }
    }
  }
  return found;
};

const fmtVal = (o) => {
  const v = String(o.value ?? '');
  const l = String(o.label ?? '').trim();
  if (!v) return l || '默认';
  return l && l !== v ? `${l}(${v})` : (l || v);
};

// 页面设置不在元素属性表里，直接从页面设置面板的控件调用读出取值
const panelSrc = fs.readFileSync(`${ROOT}/packages/designer/src/property-panel.ts`, 'utf8');
const CONTROL_TYPE = { numRow: 'number', selectRow: 'select', textRow: 'text', checkRow: 'checkbox' };
const BOOL_PANEL_KEYS = new Set(['paperNumberDisabled', 'paperNumberContinue', 'paperNumberToggleInEven']);
const withSaved = (control, boolSelect = false) => {
  if (!control) return control;
  const savedMap = {};
  for (const o of control.options ?? []) {
    const v = String(o.value ?? '');
    savedMap[v] = boolSelect && (v === '0' || v === '1')
      ? (v === '1' ? 'true' : 'false')
      : (v === '' ? '未设置' : v);
  }
  return { ...control, savedMap };
};
const pageControls = new Map();
for (const m of panelSrc.matchAll(/\$\{(numRow|selectRow|textRow|checkRow)\('([^']+)',\s*'([^']+)'([\s\S]*?)\)\}/g)) {
  const [, fn, key, label, rest] = m;
  const control = { type: CONTROL_TYPE[fn], options: [] };
  if (fn === 'selectRow') {
    const arr = rest.match(/\[\[[\s\S]*?\]\]/);
    if (arr) control.options = [...arr[0].matchAll(/\['([^']*)',\s*'([^']*)'\]/g)].map(o => ({ value: o[1], label: o[2] }));
  }
  pageControls.set(key, { type: 'panel', key, label, control, tab: '页面设置' });
}
for (const [fn, key, label, tab] of [
  ['showNumberRow', 'paperNumberDisabled', '显示页码', '页面设置'],
  ['contRow', 'paperNumberContinue', '页码续排', '页面设置'],
  ['evenRow', 'paperNumberToggleInEven', '偶数页切换', '页面设置'],
  ['formatRow', 'format', '时间格式', '页面设置 · 水印'],
]) {
  const def = panelSrc.match(new RegExp('const ' + fn + '\\s*=[\\s\\S]*?return `([\\s\\S]*?)`;'));
  if (!def) continue;
  const options = [...def[1].matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)]
    .map(o => ({ value: o[1], label: o[2] }));
  pageControls.set(key, { type: 'panel', key, label, control: { type: 'select', options }, tab });
}
const layoutType = pageControls.get('panelLayoutOptions.layoutType');
if (layoutType) pageControls.set('panelLayoutOptions', {
  type: 'panel', key: 'panelLayoutOptions', label: '面板排列',
  control: { type: 'group', options: layoutType.control.options }, tab: '页面设置',
});
pageControls.set('watermarkOptions', {
  type: 'panel', key: 'watermarkOptions', label: '水印',
  control: { type: 'group', options: [] }, tab: '页面设置 · 水印',
});

const rows = [];
for (const [type, obj] of Object.entries(cfg)) {
  if (typeof obj !== 'object' || !obj.supportOptions) continue;
  for (const opt of obj.supportOptions) {
    const name = opt.name;
    const ro = refOptions[name];
    const refValues = [...new Map((ro?.options ?? []).map(o => {
      const display = fmtVal(o);
      return [display, {
        value: o.value, label: o.label, display,
        saved: fmtSaved(savedValueOf(name, o.value)),
      }];
    })).values()];
    const mineNode = mineSchema[type]?.[name];
    const mineProp = cat.props.find(p => p.type === type && p.key === name)
      ?? (type === 'panel' ? pageControls.get(name) : null);
    const rawControl = type === 'panel'
      ? (mineProp?.control ?? null)
      : (mineNode?.custom ? { type: 'custom', options: [] } : (mineNode?.control ?? mineProp?.control ?? null));
    const mineControl = withSaved(rawControl, BOOL_PANEL_KEYS.has(name));
    const savedMap = mineControl?.savedMap ?? mineProp?.savedMap ?? {};
    const mineValues = (mineControl?.options ?? []).map(o => ({
      value: o.value, label: o.label, display: fmtVal(o),
      saved: savedMap[String(o.value ?? '')],
    }));
    rows.push({
      type, name, hidden: opt.hidden === true,
      refControl: ro?.control ?? 'unknown',
      refValues,
      mineControl,
      mineValues,
      key: mineProp?.key ?? name,
      mineKey: mineProp?.key ?? null,
      mineTab: mineProp?.tab ?? null,
      locs: locate(name),
    });
  }
}
fs.writeFileSync(`${OUT}/props-audit.json`, JSON.stringify(rows, null, 2));
console.log('rows', rows.length, 'no mineKey', rows.filter(r => !r.mineKey).length);
