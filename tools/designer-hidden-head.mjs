/**
 * 隐藏表头（tableHeaderRepeat:'none'）的表格，设计态仍须可选中列（真实鼠标，template4）。
 *
 * 参照 getTableHtml 里只有 isNotDesign 才移除 thead；设计态保留表头（重复 none/first 时
 * 甚至标红提示），用户才能点选列、右键列菜单、拖列宽。我们之前设计态也一起隐藏了表头，
 * 导致 template4 的「产品资料」表格没法选中列。
 *
 * 断言：
 *   1. template4 里 repeat:'none' 的表格，设计态有 thead（其它正常表格也有）；
 *   2. 点表头单元格 → 出现「列」Tab、选中 1 个表头单元格；
 *   3. 右键表头 → 插入/删除行、列菜单可用（不再全灰）；
 *   4. 打印侧不受影响：把 repeat:'none' 传进 render，输出无 thead（见单测）；
 *   5. 改成 repeat:'first'、'page' 后设计态仍可选列。
 *
 * 运行：node tools/designer-hidden-head.mjs
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL_FIXTURE
  ?? 'http://localhost:5178/designer.html?fixture=template4';
const results = [];
const report = (name, ok, extra = '') => {
  results.push({ name, ok });
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950 });
const errors = [];
page.on('pageerror', (m) => errors.push(m.message));
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction('window.__ready===true');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(400);

/** 找到 repeat:'none' 且列标题含「类型」的表格（template4 的产品资料） */
const findHidden = () => page.evaluate(() => {
  const hosts = [...document.querySelectorAll('.hp-designer-layer .hp-el[data-key]')];
  for (const h of hosts) {
    const th = h.querySelector('thead th');
    if (th && th.textContent.includes('类型')) {
      const r = th.getBoundingClientRect();
      return {
        key: h.dataset.key,
        thead: h.querySelector('thead')?.textContent?.trim() ?? '',
        grips: h.querySelectorAll('[data-col-grip]').length,
        x: Math.round(r.left + Math.min(r.width * 0.55, 60)),
        y: Math.round(r.top + r.height / 2),
      };
    }
  }
  return null;
});

const state = () => page.evaluate(() => {
  const props = document.querySelector('.hp-designer-props');
  return {
    tabs: [...(props?.querySelectorAll('.hp-designer-tab') ?? [])].map((t) => t.textContent.trim()),
    active: props?.querySelector('.hp-designer-tab.is-active')?.textContent?.trim(),
    selected: window.__designer.getSelected?.()?.length ?? -1,
  };
});

// 先确认 fixture 里那张表的 repeat 确实是 none
const repeat = await page.evaluate(() => {
  const j = JSON.parse(window.__designer.toJSON());
  for (const p of j.panels) for (const e of p.printElements ?? []) {
    if (e.printElementType?.type === 'table' && e.options?.tableHeaderRepeat === 'none') return 'none';
  }
  return '?';
});
report('template4 含 tableHeaderRepeat:none 的表格', repeat === 'none', repeat);

const hidden = await findHidden();
report('隐藏表头的表格设计态仍渲染 thead', !!hidden && hidden.thead.includes('类型'), JSON.stringify(hidden?.thead));

if (hidden) {
  await page.mouse.click(hidden.x, hidden.y);
  await sleep(220);
  const s = await state();
  report('点隐藏表头的单元格：出现「列」Tab', s.tabs.includes('列'), s.tabs.join('|'));
  report('点隐藏表头的单元格：选中表头单元格', s.selected >= 1, `selected=${s.selected}`);

  await page.mouse.click(hidden.x, hidden.y, { button: 'right' });
  await sleep(220);
  const menu = await page.evaluate(() => {
    const m = document.querySelector('.hp-designer-ctxmenu');
    return m ? [...m.querySelectorAll('button,.has-sub')].map((b) => ({
      text: b.textContent.trim(),
      disabled: b.disabled || b.className.includes('is-disabled'),
    })) : [];
  });
  report('隐藏表头右键：菜单可用', menu.length > 0, `${menu.length} 项`);
  report('隐藏表头右键：插入列可用', menu.some((i) => i.text.includes('插入列') && !i.disabled), menu.map((i) => `${i.text}${i.disabled ? '(灰)' : ''}`).join(' '));
  await page.keyboard.press('Escape');
  await sleep(120);

  // 把 repeat 改成 first / page / true，设计态都应保持可选列
  for (const v of ['first', 'page', 'true']) {
    await page.evaluate((v) => {
      const j = JSON.parse(window.__designer.toJSON());
      for (const p of j.panels) for (const e of p.printElements ?? []) {
        if (e.printElementType?.type === 'table' && e.options?.tableHeaderRepeat === 'none') e.options.tableHeaderRepeat = v;
      }
      window.__designer.importTemplate(j);
    }, v);
    await sleep(280);
    const h = await findHidden();
    if (h) {
      await page.mouse.click(h.x, h.y);
      await sleep(200);
    }
    const st = await state();
    report(`tableHeaderRepeat=${v}：设计态仍可选列`, !!h && st.tabs.includes('列'), `tabs=${st.tabs.join('|')}`);
    // 恢复 none 供下一轮
    await page.evaluate(() => {
      const j = JSON.parse(window.__designer.toJSON());
      for (const p of j.panels) for (const e of p.printElements ?? []) {
        if (e.printElementType?.type === 'table' && e.options?.tableHeaderRepeat !== 'none') e.options.tableHeaderRepeat = 'none';
      }
      window.__designer.importTemplate(j);
    });
    await sleep(250);
  }
}

// —— 表尾三态：设计态也要尊重 tableFooterRepeat:'no'（参照 getTableHtml 不区分设计/打印）——
await page.evaluate(() => window.__designer.importTemplate({ panels: [{ width: 210, height: 297, paperFooter: 780, printElements: [{
  options: {
    left: 20, top: 30, width: 400, height: 80, field: 'rows', fontSize: 9,
    columns: [[
      { title: '名称', field: 'name', width: 200, checked: true },
      { title: '金额', field: 'amount', width: 200, checked: true, tableSummary: 'sum', tableSummaryTitle: true },
    ]],
    testData: JSON.stringify([{ name: '甲', amount: 10 }, { name: '乙', amount: 20 }]),
  },
  printElementType: { type: 'table', title: '表格' },
}] }] }));
await sleep(300);
const footerState = async (repeat) => {
  await page.evaluate((repeat) => {
    const j = JSON.parse(window.__designer.toJSON());
    const t = j.panels[0].printElements[0];
    if (repeat === undefined) delete t.options.tableFooterRepeat;
    else t.options.tableFooterRepeat = repeat;
    window.__designer.importTemplate(j);
  }, repeat);
  await sleep(220);
  return page.evaluate(() => {
    const t = document.querySelector('.hp-designer-layer .hp-el[data-key] table');
    return { hasTfoot: !!t?.querySelector('tfoot'), text: t?.querySelector('tfoot')?.textContent?.trim() ?? '' };
  });
};
let f = await footerState('no');
report('设计态 tableFooterRepeat=no 不出表尾', !f.hasTfoot, JSON.stringify(f));
f = await footerState('last');
report('设计态 tableFooterRepeat=last 出表尾（含合计）', f.hasTfoot && f.text.includes('合计'), JSON.stringify(f));
f = await footerState('page');
report('设计态 tableFooterRepeat=page 出表尾', f.hasTfoot && f.text.includes('合计'), JSON.stringify(f));
f = await footerState(undefined);
report('设计态 默认出表尾', f.hasTfoot && f.text.includes('合计'), JSON.stringify(f));

report('无页面异常', errors.length === 0, errors.slice(0, 2).join(' | '));
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} 通过`);
await browser.close();
process.exit(passed === results.length ? 0 : 1);
