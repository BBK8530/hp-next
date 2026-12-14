/**
 * 表格表头双击原地编辑回归（puppeteer）。
 * 断言：
 *   1) 无字段字典 → 双击表头出文本框，回车改标题；
 *   2) 有字段字典（all-elements options.fields）→ 双击出下拉，选字段同时改 title 与 field；
 *   3) 两步写回合并后一次撤销还原标题与字段。
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = process.env.DESIGNER_URL ?? 'http://localhost:5178/designer.html';
const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });
const results = [];
const report = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};

let page;
try {
  page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 950 });
  page.on('dialog', async (d) => { await d.accept(); });
  await page.goto(URL, { waitUntil: 'networkidle0' });
  await page.waitForFunction('window.__ready === true', { timeout: 30000 });

  // ---- 场景 1：无字段字典 → 文本框改标题 ----
  const noFieldsTpl = {
    panels: [{
      index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 840,
      printElements: [{
        options: {
          left: 10, top: 10, width: 180, height: 60,
          testData: JSON.stringify([{ name: '张三', qty: 1 }]),
          columns: [[
            { title: '姓名', field: 'name', width: 90, checked: true },
            { title: '数量', field: 'qty', width: 90, checked: true },
          ]],
        },
        printElementType: { type: 'table', title: '表格' },
      }],
    }],
  };
  await page.evaluate((t) => window.__designer.importTemplate(t), noFieldsTpl);
  await new Promise((r) => setTimeout(r, 150));

  const dblFirstTh = () => page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer th[data-col="0"]');
    if (!th) return false;
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
      th.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
    return true;
  });
  report('双击第一列表头', await dblFirstTh());
  await new Promise((r) => setTimeout(r, 120));
  const kind1 = await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-layer th[data-col="0"] .hp-designer-header-editor');
    return el ? el.tagName : '(none)';
  });
  report('无字段字典出文本框', kind1 === 'INPUT', kind1);

  await page.evaluate(() => {
    const input = document.querySelector('.hp-designer-layer th[data-col="0"] .hp-designer-header-editor');
    if (input) {
      input.value = '新标题';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
  });
  await new Promise((r) => setTimeout(r, 150));
  const title1 = await page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer th[data-col="0"]');
    return th ? th.textContent.trim() : '(none)';
  });
  report('回车写回标题', title1 === '新标题', title1);
  report('field 未被改动', await page.evaluate(() => {
    const tpl = window.__designer.toJSON();
    const cols = JSON.parse(tpl).panels[0].printElements[0].options.columns[0];
    return cols[0].field === 'name';
  }));

  // ---- 场景 1b：文本框输入后点别处 → 提交保存（未改内容则还原） ----
  await page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer th[data-col="0"]');
    if (!th) return;
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
      th.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
  });
  await new Promise((r) => setTimeout(r, 80));
  const inputKind = await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-layer th[data-col="0"] .hp-designer-header-editor');
    return el?.tagName;
  });
  report('再次双击出文本框', inputKind === 'INPUT', inputKind);
  await page.evaluate(() => {
    const input = document.querySelector('.hp-designer-layer th[data-col="0"] .hp-designer-header-editor');
    if (input) input.value = '临时标题';
  });
  await page.mouse.click(1500, 900);
  await new Promise((r) => setTimeout(r, 100));
  const afterInputOutside = await page.evaluate(() => ({
    editor: !!document.querySelector('.hp-designer-layer th[data-col="0"] .hp-designer-header-editor'),
    text: document.querySelector('.hp-designer-layer th[data-col="0"]')?.textContent.trim(),
  }));
  report('文本框输入后点别处提交保存', !afterInputOutside.editor && afterInputOutside.text === '临时标题', JSON.stringify(afterInputOutside));
  const inputAgain = await page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer th[data-col="0"]');
    if (!th) return false;
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
      th.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
    return document.querySelector('.hp-designer-layer th[data-col="0"] .hp-designer-header-editor')?.tagName === 'INPUT';
  });
  report('提交后可再次双击编辑', inputAgain);
  await page.evaluate(() => {
    const input = document.querySelector('.hp-designer-layer th[data-col="0"] .hp-designer-header-editor');
    input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  // ---- 场景 2：有字段字典（all-elements）→ 下拉选字段同时改标题 ----
  await page.evaluate(async () => {
    const res = await fetch('/fixtures/templates/all-elements.json');
    const f = await res.json();
    window.__designer.importTemplate(JSON.stringify(f.json));
  });
  await new Promise((r) => setTimeout(r, 200));
  // all-elements 的表格是第 4 个元素；定位带 fields 的表格
  const hasFieldTable = await page.evaluate(() => {
    const tpl = JSON.parse(window.__designer.toJSON());
    return tpl.panels.some((p) => (p.printElements ?? []).some((e) => e.printElementType?.type === 'table' && Array.isArray(e.options.fields) && e.options.fields.length));
  });
  report('all-elements 含字段字典表格', hasFieldTable);

  const dblFieldTh = await page.evaluate(() => {
    // all-elements 当前页只有一个表格（带字段字典），直接双击其第一列表头
    const th = document.querySelector('.hp-designer-layer th[data-col="0"]');
    if (!th) return { ok: false };
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
      th.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
    return { ok: true };
  });
  report('双击带字段字典的表格表头', dblFieldTh.ok);
  await new Promise((r) => setTimeout(r, 120));
  const kind2 = await page.evaluate(() => {
    const el = document.querySelector('.hp-designer-layer th[data-col="0"] .hp-designer-header-editor')
      ?? document.querySelector('.hp-designer-header-editor');
    return el ? el.tagName : '(none)';
  });
  report('有字段字典出下拉', kind2 === 'SELECT', kind2);
  const opts2 = await page.evaluate(() => {
    const sel = document.querySelector('.hp-designer-header-editor');
    return sel ? [...sel.options].map((o) => `${o.value}:${o.textContent}`) : [];
  });
  report('下拉含字段选项', opts2.length >= 2, opts2.join(' | '));

  // 选「姓名 / name」（all-elements fields 第二项）
  await page.evaluate(() => {
    const sel = document.querySelector('.hp-designer-header-editor');
    if (sel) {
      sel.value = 'name';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await new Promise((r) => setTimeout(r, 180));
  const after = await page.evaluate(() => {
    const tpl = JSON.parse(window.__designer.toJSON());
    for (const p of tpl.panels) {
      for (const e of p.printElements ?? []) {
        if (e.printElementType?.type === 'table' && Array.isArray(e.options.fields) && e.options.fields.length) {
          const cols = Array.isArray(e.options.columns[0]) ? e.options.columns[e.options.columns.length - 1] : e.options.columns;
          return { title: cols[0].title, field: cols[0].field };
        }
      }
    }
    return null;
  });
  report('选字段同时改标题', after?.title === '姓名', JSON.stringify(after));
  report('选字段同时改 field', after?.field === 'name', JSON.stringify(after));

  // 撤销还原
  await page.evaluate(() => window.__designer.undo());
  await new Promise((r) => setTimeout(r, 150));
  const undone = await page.evaluate(() => {
    const tpl = JSON.parse(window.__designer.toJSON());
    for (const p of tpl.panels) {
      for (const e of p.printElements ?? []) {
        if (e.printElementType?.type === 'table' && Array.isArray(e.options.fields) && e.options.fields.length) {
          const cols = Array.isArray(e.options.columns[0]) ? e.options.columns[e.options.columns.length - 1] : e.options.columns;
          return { title: cols[0].title, field: cols[0].field };
        }
      }
    }
    return null;
  });
  report('撤销完全还原标题与字段', undone?.title === 'id' && undone?.field === 'id', JSON.stringify(undone));

  // ---- 场景 2b：打开下拉不选，直接点别处 → 还原且仍能再编辑 ----
  const reopen = await page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer th[data-col="0"]');
    if (!th) return false;
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
      th.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
    return !!document.querySelector('.hp-designer-header-editor');
  });
  report('再次双击表头出下拉', reopen);
  await page.mouse.click(1500, 900);
  await new Promise((r) => setTimeout(r, 120));
  const afterOutside = await page.evaluate(() => ({
    editor: !!document.querySelector('.hp-designer-header-editor'),
    text: document.querySelector('.hp-designer-layer th[data-col="0"]')?.textContent.trim(),
  }));
  report('点别处关闭下拉并还原标题', !afterOutside.editor && afterOutside.text === 'id', JSON.stringify(afterOutside));
  const thirdOpen = await page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer th[data-col="0"]');
    if (!th) return false;
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
      th.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
    return !!document.querySelector('.hp-designer-header-editor');
  });
  report('关闭后可再次双击进入编辑', thirdOpen);
  await page.evaluate(() => {
    const sel = document.querySelector('.hp-designer-header-editor');
    sel?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  // ---- 场景 3：嵌套表头 → data-col 落在最后一行，仍改对叶子列 ----
  const nestedTpl = {
    panels: [{
      index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: 840,
      printElements: [{
        options: {
          left: 10, top: 10, width: 180, height: 60,
          columns: [
            [{ title: '客户信息', colspan: 2, checked: true }, { title: '金额', rowspan: 2, checked: true }],
            [
              { title: '姓名', field: 'name', width: 60, checked: true },
              { title: '电话', field: 'tel', width: 60, checked: true },
              { title: '金额数值', field: 'amount', width: 60, checked: true },
            ],
          ],
        },
        printElementType: { type: 'table', title: '表格' },
      }],
    }],
  };
  await page.evaluate((t) => window.__designer.importTemplate(t), nestedTpl);
  await new Promise((r) => setTimeout(r, 150));
  const nestedOk = await page.evaluate(() => {
    // 最后一行叶子表头 data-col=1（电话列）
    const th = document.querySelector('.hp-designer-layer th[data-col="1"]');
    if (!th || !th.textContent.includes('电话')) return { ok: false, txt: th?.textContent };
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) th.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    const input = document.querySelector('.hp-designer-layer th[data-col="1"] .hp-designer-header-editor');
    if (!input) return { ok: false, phase: 'no-input' };
    input.value = '联系电话';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return { ok: true };
  });
  await new Promise((r) => setTimeout(r, 150));
  const nestedAfter = await page.evaluate(() => {
    const tpl = JSON.parse(window.__designer.toJSON());
    const e = tpl.panels[0].printElements[0];
    const leaf = e.options.columns[e.options.columns.length - 1];
    return { title: leaf[1].title, field: leaf[1].field, upper: e.options.columns[0][0].title };
  });
  report('嵌套表头改叶子列', nestedOk.ok && nestedAfter.title === '联系电话' && nestedAfter.field === 'tel', JSON.stringify(nestedAfter));
  report('嵌套表头上层未受影响', nestedAfter.upper === '客户信息', nestedAfter.upper);

  // ---- 场景 4：合并表头（上层 colspan / rowspan）也能双击编辑 ----
  const mergedInfo = await page.evaluate(() => {
    const ths = [...document.querySelectorAll('.hp-designer-layer th')];
    return ths.map((t) => ({ text: t.textContent.trim(), col: t.dataset.col ?? null, row: t.dataset.hrow ?? null }));
  });
  report('合并表头已渲染', mergedInfo.some((t) => t.text === '客户信息') && mergedInfo.some((t) => t.text === '金额'), JSON.stringify(mergedInfo));

  const editMerged = async (text, nextTitle) => page.evaluate(({ text, nextTitle }) => {
    const th = [...document.querySelectorAll('.hp-designer-layer th')].find((t) => t.textContent.trim() === text);
    if (!th) return { ok: false, phase: 'no-th' };
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
      th.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
    const input = th.querySelector('.hp-designer-header-editor');
    if (!input) return { ok: false, phase: 'no-editor' };
    input.value = nextTitle;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return { ok: true };
  }, { text, nextTitle });

  const upper = await editMerged('客户信息', '客户资料');
  await new Promise((r) => setTimeout(r, 120));
  report('上层 colspan 表头可双击编辑', upper.ok, JSON.stringify(upper));
  const afterUpper = await page.evaluate(() => {
    const e = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0];
    return { upper: e.options.columns[0][0].title, leaf: e.options.columns[1][0].title };
  });
  report('改上层合并表头只动上层列', afterUpper.upper === '客户资料' && afterUpper.leaf === '姓名', JSON.stringify(afterUpper));

  const rowspan = await editMerged('金额', '合计金额');
  await new Promise((r) => setTimeout(r, 120));
  report('rowspan 表头可双击编辑', rowspan.ok, JSON.stringify(rowspan));
  const afterRowspan = await page.evaluate(() => {
    const e = JSON.parse(window.__designer.toJSON()).panels[0].printElements[0];
    return { upper: e.options.columns[0][1].title, leaf1: e.options.columns[1][1].title, leaf2: e.options.columns[1][2].title };
  });
  report('改 rowspan 表头只动该列', afterRowspan.upper === '合计金额' && afterRowspan.leaf1 === '联系电话' && afterRowspan.leaf2 === '金额数值', JSON.stringify(afterRowspan));

  // ---- 场景 5：编辑中点别的列 → 原列编辑态结束 ----
  await page.evaluate((t) => window.__designer.importTemplate(t), noFieldsTpl);
  await new Promise((r) => setTimeout(r, 150));
  const startEditFirst = await page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer th[data-col="0"]');
    if (!th) return false;
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
      th.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
    const input = th.querySelector('.hp-designer-header-editor');
    if (!input) return false;
    input.value = '改名中';
    return true;
  });
  report('第一列进入编辑', startEditFirst);
  await page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer th[data-col="1"]');
    th?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 150));
  const afterOtherCol = await page.evaluate(() => ({
    editors: document.querySelectorAll('.hp-designer-layer .hp-designer-header-editor').length,
    title: document.querySelector('.hp-designer-layer th[data-col="0"]')?.textContent.trim(),
  }));
  report('点别的列结束原列编辑', afterOtherCol.editors === 0 && afterOtherCol.title === '改名中', JSON.stringify(afterOtherCol));

  // 下拉：编辑中点别的列 → 取消还原
  await page.evaluate(async () => {
    const res = await fetch('/fixtures/templates/all-elements.json');
    const f = await res.json();
    window.__designer.importTemplate(JSON.stringify(f.json));
  });
  await new Promise((r) => setTimeout(r, 180));
  await page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer th[data-col="0"]');
    if (!th) return;
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
      th.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
  });
  await page.evaluate(() => {
    const th = document.querySelector('.hp-designer-layer th[data-col="1"]');
    th?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 150));
  const afterOtherColSelect = await page.evaluate(() => ({
    editors: document.querySelectorAll('.hp-designer-layer .hp-designer-header-editor').length,
    title: document.querySelector('.hp-designer-layer th[data-col="0"]')?.textContent.trim(),
  }));
  report('下拉编辑中点别的列取消还原', afterOtherColSelect.editors === 0 && afterOtherColSelect.title === 'id', JSON.stringify(afterOtherColSelect));

  // 从编辑态直接双击另一列 → 旧编辑收尾，新列进入编辑
  await page.evaluate((t) => window.__designer.importTemplate(t), noFieldsTpl);
  await new Promise((r) => setTimeout(r, 150));
  const switchByDblclick = await page.evaluate(() => {
    const first = document.querySelector('.hp-designer-layer th[data-col="0"]');
    const second = document.querySelector('.hp-designer-layer th[data-col="1"]');
    if (!first || !second) return false;
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
      first.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
    const input = first.querySelector('.hp-designer-header-editor');
    if (!input) return false;
    input.value = '旧标题';
    // 第一次 mousedown 会提交旧编辑并触发重绘，之后要重新取节点（真实浏览器也是在新节点上继续派发）
    second.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    const freshSecond = document.querySelector('.hp-designer-layer th[data-col="1"]');
    if (!freshSecond) return false;
    for (const type of ['mouseup', 'click', 'dblclick']) {
      freshSecond.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
    const editors = document.querySelectorAll('.hp-designer-layer .hp-designer-header-editor');
    const currentSecond = document.querySelector('.hp-designer-layer th[data-col="1"]');
    return editors.length === 1 && editors[0].closest('th') === currentSecond
      && currentSecond?.querySelector('.hp-designer-header-editor')?.value === '数量';
  });
  report('编辑中双击别的列直接进入新编辑', switchByDblclick);
  await page.evaluate(() => {
    const input = document.querySelector('.hp-designer-layer .hp-designer-header-editor');
    input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  // ---- 场景 6：合并表头点击能选中对应叶子列 ----
  await page.evaluate((t) => window.__designer.importTemplate(t), nestedTpl);
  await new Promise((r) => setTimeout(r, 150));
  const mergedPoint = await page.evaluate((text) => {
    const th = [...document.querySelectorAll('.hp-designer-layer th')].find((t) => t.textContent.trim() === text);
    if (!th) return null;
    const r = th.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, '客户信息');
  report('合并表头可定位', !!mergedPoint);
  if (mergedPoint) {
    await page.mouse.click(mergedPoint.x, mergedPoint.y);
    await new Promise((r) => setTimeout(r, 120));
  }
  const activeAfterMerged = await page.evaluate(() => [...document.querySelectorAll('.hp-designer-layer th.is-column-active')].map((t) => t.dataset.col));
  report('点 colspan 合并表头选中列', activeAfterMerged.length === 1, JSON.stringify(activeAfterMerged));

  const rowspanPoint = await page.evaluate((text) => {
    const th = [...document.querySelectorAll('.hp-designer-layer th')].find((t) => t.textContent.trim() === text);
    if (!th) return null;
    const r = th.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, '金额');
  if (rowspanPoint) {
    await page.mouse.click(rowspanPoint.x, rowspanPoint.y);
    await new Promise((r) => setTimeout(r, 120));
  }
  const activeAfterRowspan = await page.evaluate(() => [...document.querySelectorAll('.hp-designer-layer th.is-column-active')].map((t) => t.dataset.col));
  report('点 rowspan 合并表头选中列', activeAfterRowspan.length === 1 && activeAfterRowspan[0] === '2', JSON.stringify(activeAfterRowspan));

  const passed = results.filter(Boolean).length;
  console.log(`\n结果：${passed}/${results.length} 通过`);
  if (passed !== results.length) process.exitCode = 1;
} finally {
  await browser.close();
}
