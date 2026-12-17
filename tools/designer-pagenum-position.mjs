/**
 * 自动页码在设计器的预览位置必须与打印侧一致。
 *
 * 打印侧 layout.ts / 设计器 canvas.ts 共用 pageNumberBox：
 * - paperNumberLeft/Top 用 `0 || default`，即 0 视为未设置；
 * - 未设置时走右下角，宽度贴合文本，**右边缘**距纸右 30pt、顶距底 22pt
 *   （长格式向左延伸，不溢出纸张）；显式坐标仍是文本左上角。
 *
 * 本脚本用浏览器实测设计器页码辅助层的 left/top/width，断言：
 *   1) left/top 均为 0（未设置）→ 右下角（右边缘 w-30, top h-22）
 *   2) 显式非 0 坐标 → 用显式值
 *   3) 只有 left=0、top 显式 → left 回右下、top 用显式值
 */
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome-path.mjs';

const URL = 'http://localhost:5178/designer.html';
const b = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox'] });
const pg = await b.newPage();
await pg.setViewport({ width: 1400, height: 900 });
await pg.goto(URL, { waitUntil: 'networkidle0' });
await pg.waitForFunction(() => !!window.__designer);

const W = 210 * 2.834646; // 595.28pt
const H = 297 * 2.834646; // 841.9pt
const near = (a, b) => Math.abs(a - b) < 1.5;

async function pos(extra) {
  await pg.evaluate((extra) => window.__designer.importTemplate({
    panels: [{ width: 210, height: 297, printElements: [], ...extra }],
  }), extra);
  await new Promise((r) => setTimeout(r, 150));
  return pg.evaluate(() => {
    const n = document.querySelector('.hp-designer-pagenum');
    return {
      left: parseFloat(n.style.left),
      top: parseFloat(n.style.top),
      width: parseFloat(n.style.width),
    };
  });
}

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  ok ? pass++ : fail++;
};

const rightEdge = (p) => p.left + p.width;

// 1) 0/0（fixture all-elements 的真实配置）→ 右下角，右边缘距右 30pt
let p = await pos({ paperNumberLeft: 0, paperNumberTop: 0 });
check('left=0/top=0 视为未设置 → 右下角（右边缘 w-30）',
  near(rightEdge(p), W - 30) && near(p.top, H - 22),
  `实际 右边缘=${rightEdge(p).toFixed(1)} top=${p.top.toFixed(1)}，期望 ${(W - 30).toFixed(1)}/${(H - 22).toFixed(1)}`);

// 2) 缺省 → 右下角
p = await pos({});
check('未配置 → 右下角（右边缘 w-30）', near(rightEdge(p), W - 30) && near(p.top, H - 22),
  `实际 右边缘=${rightEdge(p).toFixed(1)} top=${p.top.toFixed(1)}`);

// 3) 显式非 0 → 用显式值作左上角
p = await pos({ paperNumberLeft: 100, paperNumberTop: 200 });
check('显式非 0 坐标生效（作左上角）', near(p.left, 100) && near(p.top, 200),
  `实际 left=${p.left.toFixed(1)} top=${p.top.toFixed(1)}`);

// 4) left=0、top 显式 → left 回右下、top 用显式
p = await pos({ paperNumberLeft: 0, paperNumberTop: 50 });
check('left=0 回右下、top 显式生效', near(rightEdge(p), W - 30) && near(p.top, 50),
  `实际 右边缘=${rightEdge(p).toFixed(1)} top=${p.top.toFixed(1)}`);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
await b.close();
process.exit(fail ? 1 : 0);
