/**
 * 验收「分组字段下拉多选控件」（做法 B：触发器 + 挂 body 浮层）：
 *  1. 高级 tab 出现下拉触发器，显示「中文（key）」（labelMode=both）
 *  2. 点触发器展开浮层，候选来自当前表格列字段（dept/team/name/amount）
 *  3. 已选字段显示（groupFields=dept/team）
 *  4. 浮层勾选写回 groupFields，并清掉互斥的 groupFieldsFormatter
 *  5. 点外部 / Esc 关闭浮层
 *  6. 签名提示为真实参数
 * 运行前提：dev server 5178。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL_FIXTURE ?? 'http://localhost:5178/designer.html?fixture=group-multi-field';
let pass = 0, fail = 0;
const report = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`✗ ${name}${detail ? ' — ' + detail : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1680, height: 1100 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready === true', { timeout: 15000 }).catch(() => {});
await sleep(400);

// 选中表格元素
await page.evaluate(() => {
  const el = document.querySelector('.hp-designer-layer .hp-el[data-key] table')
    ?? document.querySelector('.hp-designer-layer .hp-el[data-key]');
  if (el) el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 100 }));
});
await sleep(220);
// 切到高级 tab
await page.evaluate(() => {
  [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')]
    .find((t) => t.textContent.trim() === '高级')?.click();
});
await sleep(260);

const fieldOf = (labelPrefix) => page.evaluate((p) => {
  const f = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')]
    .find((x) => x.querySelector('label')?.textContent.trim().startsWith(p));
  return f ? { trigger: !!f.querySelector('.hp-designer-multi-trigger'), text: f.querySelector('.hp-designer-multi-trigger')?.textContent ?? '' } : null;
}, labelPrefix);

const trigger = await fieldOf('分组字段（多选）');
report('高级 tab 出现下拉触发器', !!trigger?.trigger, JSON.stringify(trigger));
report('触发器显示「中文（key）」', !!trigger && trigger.text.includes('部门（dept）') && trigger.text.includes('小组（team）'), `text=${trigger?.text}`);

const sig = await page.evaluate(() => [...document.querySelectorAll('.hp-designer-props .hp-designer-field')]
  .find((x) => x.querySelector('label')?.textContent.trim() === '分组头格式化函数')
  ?.querySelector('textarea')?.title ?? null);
report('签名提示为真实参数', (sig ?? '').includes('colTotal') && (sig ?? '').includes('groupData'), `sig=${sig}`);

// 分组字段函数有提示图标，且文案含返回数组示例与互斥说明
const fieldsHint = await page.evaluate(() => {
  const f = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')]
    .find((x) => x.querySelector('label')?.textContent.trim().startsWith('分组字段函数'));
  return f?.querySelector('.hp-designer-hint')?.dataset.hint ?? null;
});
report('分组字段函数带动态提示（示例取当前列字段）', !!fieldsHint && fieldsHint.includes('["dept","team"]') && fieldsHint.includes('互斥') && fieldsHint.includes('function(rows'), `hint=${fieldsHint}`);
report('提示示例不是写死的占位字段名', !!fieldsHint && !fieldsHint.includes('"字段名"'), `hint=${fieldsHint}`);

// 展开浮层：点触发器
const openPop = async () => {
  await page.evaluate(() => {
    const f = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')]
      .find((x) => x.querySelector('label')?.textContent.trim().startsWith('分组字段（多选）'));
    f?.querySelector('.hp-designer-multi-trigger')?.click();
  });
  await sleep(140);
};
const readPop = () => page.evaluate(() => {
  const pop = document.querySelector('.hp-designer-multi-pop');
  const cbs = pop ? [...pop.querySelectorAll('input[type=checkbox]')] : [];
  return {
    open: !!pop,
    options: cbs.map((c) => c.value),
    checked: cbs.filter((c) => c.checked).map((c) => c.value),
    labels: cbs.map((c) => c.closest('label')?.textContent.trim()),
    // 文字分层渲染：中文主色 span + 灰色 key span
    parts: cbs.map((c) => {
      const l = c.closest('label');
      return { name: l?.querySelector('.hp-designer-multi-opt-label')?.textContent ?? '', key: l?.querySelector('.hp-designer-multi-opt-key')?.textContent ?? '' };
    }),
  };
});
const toggleInPop = async (value) => {
  await page.evaluate((v) => {
    const cb = [...document.querySelectorAll('.hp-designer-multi-pop input[type=checkbox]')].find((c) => c.value === v);
    cb?.click();
  }, value);
  await sleep(180);
};

await openPop();
const pop = await readPop();
report('点触发器展开浮层', pop.open, JSON.stringify(pop));
report('候选来自表格列字段', JSON.stringify(pop.options) === JSON.stringify(['dept', 'team', 'name', 'amount']), `options=${pop.options.join(',')}`);
report('候选项中文+key 分层显示', !!pop.parts?.find((p) => p.name === '部门' && p.key === 'dept'), `parts=${JSON.stringify(pop.parts)}`);
report('已选字段显示（dept/team）', JSON.stringify(pop.checked) === JSON.stringify(['dept', 'team']), `checked=${pop.checked.join(',')}`);
report('浮层挂在 body 上（不被面板裁切）', await page.evaluate(() => document.querySelector('.hp-designer-multi-pop')?.parentElement === document.body));

// 点外部关闭浮层（关闭逻辑监听 mousedown，需派发真实 mousedown 而非 click）
await page.evaluate(() => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
await sleep(120);
report('点外部关闭浮层', (await readPop()).open === false);

// Esc 关闭浮层
await openPop();
await page.keyboard.press('Escape');
await sleep(120);
report('Esc 关闭浮层', (await readPop()).open === false);

// 多选交互：连续勾选 dept 取消、amount 勾选，浮层应保持打开（点一下不收起）
await openPop();
await toggleInPop('dept');
report('勾选一项后浮层仍打开（不收起）', (await readPop()).open === true);
await toggleInPop('amount');
const midPop = await readPop();
report('连续勾选两项后浮层仍打开', midPop.open === true && JSON.stringify(midPop.checked) === JSON.stringify(['team', 'amount']), JSON.stringify(midPop.checked));
// 关闭浮层时才一次性写回
await page.evaluate(() => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
await sleep(220);
const afterClick = await page.evaluate(() => {
  const j = JSON.parse(window.__designer.toJSON());
  for (const p of j.panels) for (const e of p.printElements ?? []) {
    if (e.printElementType?.groupFields) return { typeFields: e.printElementType.groupFields, optFields: e.options?.groupFields ?? null };
  }
  return null;
});
report('关闭浮层后写回 groupFields（team+amount）', !!afterClick && JSON.stringify(afterClick.typeFields) === JSON.stringify(['team', 'amount']), JSON.stringify(afterClick));

// 互斥：注入一个 groupFieldsFormatter，再勾一次，验证被清掉
await page.evaluate(() => {
  const ta = [...document.querySelectorAll('.hp-designer-props .hp-designer-field')]
    .find((x) => x.querySelector('label')?.textContent.trim() === '分组字段函数')?.querySelector('textarea');
  if (ta) { ta.value = 'function(rows, options, printData){ return ["dept"] }'; ta.dispatchEvent(new Event('change', { bubbles: true })); }
});
await sleep(220);
// 注入 formatter 后 when 会隐藏多选控件，从文档层重新选中元素刷新面板
await page.evaluate(() => {
  const el = document.querySelector('.hp-designer-layer .hp-el[data-key] table')
    ?? document.querySelector('.hp-designer-layer .hp-el[data-key]');
  if (el) el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 100 }));
});
await sleep(180);
await page.evaluate(() => {
  [...document.querySelectorAll('.hp-designer-props .hp-designer-tab')]
    .find((t) => t.textContent.trim() === '高级')?.click();
});
await sleep(200);
const hasTriggerAfterFmt = await fieldOf('分组字段（多选）');
if (hasTriggerAfterFmt?.trigger) {
  await openPop();
  await toggleInPop('dept');
}
const mutual = await page.evaluate(() => {
  const j = JSON.parse(window.__designer.toJSON());
  for (const p of j.panels) for (const e of p.printElements ?? []) {
    return { fields: e.printElementType?.groupFields ?? e.options?.groupFields, fmt: e.options?.groupFieldsFormatter ?? e.printElementType?.groupFieldsFormatter ?? null };
  }
  return null;
});
report('选字段时清掉互斥的分组字段函数', !!mutual && mutual.fmt === null, JSON.stringify(mutual));

report('无页面异常', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(`\n${pass}/${pass + fail} 通过`);
if (fail) process.exitCode = 1;
