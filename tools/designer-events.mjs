/**
 * 设计器实例事件验收。
 *
 * 覆盖 change（含英文 type）/ selectionchange / panelchange / viewchange /
 * undo / redo / preview / save / error，旧回调是否照常触发，多实例是否互不影响。
 *
 * 运行前提：dev server 已在 5178 端口启动。
 *   node tools/designer-events.mjs
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL_FIXTURE
  ?? 'http://localhost:5178/designer.html?fixture=group-demo';
let pass = 0;
let fail = 0;
const report = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`✗ ${name}${detail ? ' — ' + detail : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1680, height: 1100 });
const client = await page.createCDPSession();
await client.send('Browser.setDownloadBehavior', { behavior: 'deny' });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready === true', { timeout: 15000 }).catch(() => {});
await sleep(300);

await page.evaluate(() => {
  const d = window.__designer;
  const log = {
    change: [], selectionchange: [], panelchange: [], viewchange: [],
    undo: 0, redo: 0, preview: 0, save: [], error: [],
    once: 0, legacyDataChanged: [], legacyError: [],
  };
  window.__ev = log;
  window.__beforeJson = d.toJSON();
  d.on('change', (p) => log.change.push({
    type: p.type, json: p.json, same: p.template === d.template,
    matchesTemplate: p.json === JSON.stringify(d.template),
    changed: p.json !== JSON.stringify(JSON.parse(window.__beforeJson)),
  }));
  d.on('selectionchange', (els) => log.selectionchange.push(els.length));
  d.on('panelchange', (i) => log.panelchange.push(i));
  d.on('viewchange', (v) => log.viewchange.push(v));
  d.on('undo', () => log.undo++);
  d.on('redo', () => log.redo++);
  d.on('preview', () => log.preview++);
  d.on('save', (json) => log.save.push(json));
  d.on('error', (e) => log.error.push(String(e)));
  d.once('change', () => log.once++);
  d.onDataChanged = (type, json) => log.legacyDataChanged.push({ type, json });
  d.onError = (e) => log.legacyError.push(String(e));
});

// 1. 改纸张：change 带英文 type，旧回调同步收到
await page.evaluate(() => window.__designer.setPaper(200, 300));
const change = await page.evaluate(() => ({
  ...window.__ev,
  changes: window.__ev.change.length,
}));
report('change 带 type/模板/JSON', change.change.length === 1
  && change.change[0].type === 'paper'
  && change.change[0].same === true
  && change.change[0].matchesTemplate === true
  && change.change[0].changed === true,
JSON.stringify(change.change.map((c) => ({ type: c.type, same: c.same, matchesTemplate: c.matchesTemplate, changed: c.changed }))));
report('once 只触发一次', change.once === 1, `once=${change.once}`);
report('onDataChanged 旧回调收到同样的 type/json',
  change.legacyDataChanged.length === 1
  && change.legacyDataChanged[0].type === 'paper'
  && change.legacyDataChanged[0].json === change.change[0].json,
`types=${change.legacyDataChanged.map((x) => x.type).join(',')}`);

// 2. off 取消订阅，不影响其他监听和旧回调
const beforeOff = await page.evaluate(() => window.__ev.change.length);
await page.evaluate(() => {
  const d = window.__designer;
  const off = d.on('change', () => { window.__ev.offLeak = true; });
  off();
  d.setPaper(210, 297);
});
const afterOff = await page.evaluate(() => window.__ev);
report('off 后新监听不再收到 change', !afterOff.offLeak && afterOff.change.length === beforeOff + 1,
  `changes ${beforeOff}->${afterOff.change.length} offLeak=${!!afterOff.offLeak}`);
report('取消某个监听不影响 onDataChanged', afterOff.legacyDataChanged.length === 2);

// 3. 选中变化
await page.evaluate(() => window.__designer.selectAll());
const sel = await page.evaluate(() => window.__ev.selectionchange);
report('selectionchange 带当前选中元素', sel.length > 0 && sel[sel.length - 1] > 0, JSON.stringify(sel));

// 4. 切页事件
await page.evaluate(() => { window.__designer.addPanel(); window.__designer.setPanel(0); });
const panels = await page.evaluate(() => window.__ev.panelchange);
report('panelchange 带新页码', panels.includes(1) && panels[panels.length - 1] === 0, JSON.stringify(panels));

// 5. 撤销 / 重做事件，change 沿用原命令的 type
await page.evaluate(() => { window.__designer.undo(); window.__designer.redo(); });
const hist = await page.evaluate(() => ({
  undo: window.__ev.undo, redo: window.__ev.redo,
  types: window.__ev.change.map((c) => c.type),
}));
report('undo / redo 事件触发', hist.undo === 1 && hist.redo === 1, JSON.stringify({ undo: hist.undo, redo: hist.redo }));
report('撤销/重做沿用原变更类型', hist.types.slice(-2).join(',') === 'paper,paper', hist.types.join(','));

// 6. 视图设置：只发 viewchange，不发 change
const beforeView = await page.evaluate(() => ({
  changes: window.__ev.change.length, legacy: window.__ev.legacyDataChanged.length,
}));
await page.evaluate(() => {
  window.__designer.setWillOutOfBounds(true);
  window.__designer.setZoom(1.2);
  const grid = document.querySelector('[data-act="grid"]');
  const ruler = document.querySelector('[data-act="ruler"]');
  if (grid) { grid.checked = true; grid.dispatchEvent(new Event('change', { bubbles: true })); }
  if (ruler) { ruler.checked = true; ruler.dispatchEvent(new Event('change', { bubbles: true })); }
});
const view = await page.evaluate(() => ({
  viewchange: window.__ev.viewchange,
  changes: window.__ev.change.length,
  legacy: window.__ev.legacyDataChanged.length,
}));
const lastView = view.viewchange[view.viewchange.length - 1];
report('viewchange 带当前视图设置', !!lastView
  && lastView.willOutOfBounds === true
  && lastView.zoom === 1.2
  && lastView.grid === true
  && lastView.ruler === true, JSON.stringify(lastView));
report('视图设置不发 change / onDataChanged',
  view.changes === beforeView.changes && view.legacy === beforeView.legacy,
  `change ${beforeView.changes}->${view.changes}, legacy ${beforeView.legacy}->${view.legacy}`);

// 7. 错误事件与旧 onError
const beforeErr = await page.evaluate(() => window.__ev.change.length);
await page.evaluate(() => window.__designer.importTemplate('{bad'));
const err = await page.evaluate(() => ({
  ev: window.__ev.error, legacy: window.__ev.legacyError, changes: window.__ev.change.length,
}));
report('error 事件与 onError 都收到', err.ev.length === 1 && err.legacy.length === 1
  && err.ev[0] === err.legacy[0], `ev=${err.ev.length} legacy=${err.legacy.length}`);
report('导入坏 JSON 不触发 change', err.changes === beforeErr, `changes=${err.changes}`);

// 8. 预览与保存按钮
await page.evaluate(() => {
  document.querySelector('[data-act="preview"]')?.click();
  document.querySelector('[data-act="save"]')?.click();
});
await sleep(150);
const actions = await page.evaluate(() => ({
  preview: window.__ev.preview,
  save: window.__ev.save,
  json: window.__designer.toJSON(),
}));
report('preview 事件触发', actions.preview === 1);
report('save 事件带导出的 JSON', actions.save.length === 1 && actions.save[0] === actions.json);

// 9. 多实例互不影响
const isolation = await page.evaluate(async () => {
  const d1ChangeCount = window.__ev.change.length;
  const mod = await import('/packages/designer/src/index.ts');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const d2 = mod.createDesigner({
    container: host,
    template: { panels: [{ width: 210, height: 297, printElements: [] }] },
  });
  d2.setPaper(180, 260);
  const leaked = window.__ev.change.length - d1ChangeCount;
  d2.destroy();
  host.remove();
  return leaked;
});
report('另一个实例的操作不会触发本实例事件', isolation === 0, `leaked=${isolation}`);

report('页面无脚本错误', errors.length === 0, errors.join(' | '));
console.log(`\n通过 ${pass} · 失败 ${fail}`);
await browser.close();
process.exit(fail ? 1 : 0);
