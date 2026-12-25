/**
 * 渲染层比对（S3）：DOM 文本结构 diff + 像素 diff。
 *
 * 为什么要有这一层：几何一致率只比「元素声明的落点」，看不出
 *   - 文字有没有少一段、顺序有没有变（表格里某一行丢了、小计写错）；
 *   - 边框粗细、颜色、对齐、条码/二维码的图案；
 *   - 元素内部溢出、被裁、压在别的元素上。
 *
 * 判据仍然是「参照物是代码」：两边都在同一块 Chrome、同一次运行里现渲染，
 * 不读任何存盘的 HTML 或截图。换机器换字体会让**绝对**像素值变，但两边一起变，
 * 差异率不受影响。
 *
 * 三条约束必须同时满足，否则比出来的东西没有意义：
 *   1. **同一个媒体环境**。参照实现的样式表是 `media="print"` 的 print-lock.css，
 *      不切到 print 媒体它根本不生效，参照实现会渲染成一堆无样式的裸 div。
 *   2. **各带各的样式**。参照实现靠 print-lock.css，本工程靠 BASE_CSS + extendCss。
 *   3. **按页比，不按整篇比**。两边页容器的外边距不同（本工程 `.hp-page` 有
 *      `margin-bottom:12px` 给屏幕预览留缝），整篇截图会让第二页起全体下移 12px，
 *      差异率被这种「容器习惯」污染成 18%，掩盖真正的差异。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { stitchPages } from './stitch-pages.mjs';

/** 文本行位置误差容忍（pt）。±1pt 是排版上肉眼不可见的量级 */
const LINE_SHIFT_PT = 1;

/** 像素容差：单通道差 <= 12/255 视为相同（抗锯齿、次像素灰阶抖动） */
const CHANNEL_TOLERANCE = 12;

/** 两边页容器的选择器：参照实现每页一个 .hiprint-printPaper，本工程是 .hp-page */
export const OLD_PAGE_SELECTOR = '.hiprint-printPaper';
export const NEW_PAGE_SELECTOR = '.hp-page';

/**
 * 把 DOM 归一化成「可见文本行 + 落点」。
 *
 * 按**行**而不是按文本节点：同一个「姓名：黄磊」，参照实现是一个文本节点，
 * 本工程拆成「姓名：」+「黄磊」两个 span。按节点比会把每一处标签/值拆分
 * 都算成「少一段 + 多两段」，全是假差异。行是用户真正看到的单位。
 *
 * 归一化掉的东西（正是两套实现天然不同的地方）：标签名、类名、包装层级、空格。
 */
async function extractLines(page, selector) {
  return page.evaluate(
    ({ selector, pageEls }) => {
      const PX_PER_PT = 0.75; // CSS px -> pt（96dpi / 72dpi）
      const round = (n) => Math.round(n * 100) / 100;
      const clean = (s) => s.replace(/\s+/g, ' ').trim();

      const pages = Array.from(document.querySelectorAll(selector));
      const out = [];

      pages.forEach((pageEl, pageIndex) => {
        const origin = pageEl.getBoundingClientRect();
        /** 收集该页所有可见文字片段（含它们在页内的坐标，pt） */
        const frags = [];
        const walker = document.createTreeWalker(pageEl, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const text = clean(node.nodeValue || '');
          if (!text) continue;
          const el = node.parentElement;
          if (!el) continue;
          const cs = getComputedStyle(el);
          if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const r = range.getBoundingClientRect();
          if (!r.width && !r.height) continue;
          frags.push({
            text,
            x: (r.left - origin.left) * PX_PER_PT,
            y: (r.top - origin.top) * PX_PER_PT,
            right: (r.right - origin.left) * PX_PER_PT,
            bottom: (r.bottom - origin.top) * PX_PER_PT,
            h: r.height * PX_PER_PT,
          });
        }

        // 按 y 聚类成行：容差 = 半个字高，字号不同的片段也能落到同一行
        const lines = [];
        for (const f of frags.sort((a, b) => a.y - b.y)) {
          const tol = Math.max(2, f.h * 0.5);
          let line = lines.find((l) => Math.abs(l.y - f.y) <= tol);
          if (!line) {
            line = { y: f.y, x: f.x, right: f.right, bottom: f.bottom, parts: [] };
            lines.push(line);
          }
          line.parts.push(f);
          line.y = Math.min(line.y, f.y);
          line.x = Math.min(line.x, f.x);
          line.right = Math.max(line.right, f.right);
          line.bottom = Math.max(line.bottom, f.bottom);
        }

        for (const l of lines) {
          const parts = l.parts.sort((a, b) => a.x - b.x);
          /**
           * 同一行里再按**水平间隙**切段：只有紧挨着的片段才算同一段文字。
           *
           * 只按 y 聚类是不够的：一行里可能并排放着「无图片」「姓名：」「黄磊」三个
           * 不同元素，全连起来就会得到「无图片 姓名： 黄磊」这种谁也对不上的字符串。
           * 间隙阈值取 2pt —— 相邻的标签/值是 0 缝，不同元素之间有内边距。
           */
          let seg = null;
          const flush = () => {
            if (!seg) return;
            out.push({
              page: pageIndex,
              text: seg.parts.map((p) => p.text).join(' '),
              x: round(seg.x),
              y: round(seg.y),
              w: round(seg.right - seg.x),
              h: round(seg.bottom - seg.y),
            });
            seg = null;
          };
          for (const p of parts) {
            if (seg && p.x - seg.right <= 2) {
              seg.parts.push(p);
              seg.right = Math.max(seg.right, p.right);
              seg.bottom = Math.max(seg.bottom, p.bottom);
            } else {
              flush();
              seg = { x: p.x, y: p.y, right: p.right, bottom: p.bottom, parts: [p] };
            }
          }
          flush();
        }
      });

      return { lines: out, pages: pageEls, pageCount: pages.length };
    },
    { selector, pageEls: 0 },
  );
}

/**
 * 逐页像素 diff。
 *
 * 同尺寸页直接叠；页高不同（参照实现 1119px vs 本工程 1123px，差在页容器边框的算法）
 * 时用白底补齐再比 —— 打印纸本来就是白的，补白不会掩盖内容差异。
 */
async function comparePagePixels(page, aBuf, bBuf, { tolerance = CHANNEL_TOLERANCE } = {}) {
  // puppeteer 本工程本 screenshot 返回 Uint8Array 而不是 Buffer，
  // 直接 toString('base64') 会得到 "[object Uint8Array]"，图片自然解不出来
  const toUrl = (b) => `data:image/png;base64,${Buffer.from(b).toString('base64')}`;
  return page.evaluate(
    async ({ a, b, tol }) => {
      const load = (src) =>
        new Promise((res, rej) => {
          const img = new Image();
          img.onload = () => res(img);
          img.onerror = () => rej(new Error('图片解码失败'));
          img.src = src;
        });
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      const w = Math.max(ia.width, ib.width);
      const h = Math.max(ia.height, ib.height);
      const raster = (img) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.fillStyle = '#fff';
        g.fillRect(0, 0, w, h);
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, w, h).data;
      };
      const da = raster(ia);
      const db = raster(ib);

      const out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      const og = out.getContext('2d');
      const od = og.createImageData(w, h);
      let diff = 0;
      let minX = w;
      let minY = h;
      let maxX = -1;
      let maxY = -1;
      for (let i = 0; i < da.length; i += 4) {
        const d =
          Math.abs(da[i] - db[i]) > tol ||
          Math.abs(da[i + 1] - db[i + 1]) > tol ||
          Math.abs(da[i + 2] - db[i + 2]) > tol ||
          Math.abs(da[i + 3] - db[i + 3]) > tol;
        if (d) {
          diff++;
          const p = i / 4;
          const x = p % w;
          const y = (p / w) | 0;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
          // 差异像素涂红，其余压成浅灰，一眼看到差异在哪
          od.data[i] = 255;
          od.data[i + 1] = 40;
          od.data[i + 2] = 40;
          od.data[i + 3] = 255;
        } else {
          const g = (da[i] * 0.299 + da[i + 1] * 0.587 + da[i + 2] * 0.114) * 0.25 + 190;
          od.data[i] = g;
          od.data[i + 1] = g;
          od.data[i + 2] = g;
          od.data[i + 3] = 255;
        }
      }
      og.putImageData(od, 0, 0);
      out.id = 'hp-diff-canvas';
      out.style.cssText = 'position:fixed;left:0;top:0;z-index:-1';
      const prev = document.getElementById('hp-diff-canvas');
      if (prev) prev.remove();
      document.body.appendChild(out);

      return {
        width: w,
        height: h,
        sizeMismatch: ia.width !== ib.width || ia.height !== ib.height,
        oldSize: [ia.width, ia.height],
        newSize: [ib.width, ib.height],
        diff,
        ratio: diff / (w * h),
        bbox: diff ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null,
      };
    },
    { a: toUrl(aBuf), b: toUrl(bBuf), tol: tolerance },
  );
}

/**
 * 文本内容比对（按页）。
 *
 * 标准：**这一页上的字，一个不多一个不少**。
 *
 * 为什么按「字符多重集」而不是按行/按顺序比：
 *   - 按行比：换行位置由字体度量决定，两套实现差 0.1pt 就换行不同，
 *     于是每一行的字符串都对不上 —— 878 段的样本能报出 1017 处「差异」，全是假的。
 *   - 按拼接顺序比：一个单元格换行位置变了，它在「按 y 排序」里的位置就变了，
 *     整段文字顺序错位，同样是假差异。
 *   - 按字符多重集比：忽略顺序与切分，只回答「内容对不上」。真正的错误
 *     （少渲染一行、截图截断、占位符多出来）都会改变字符集合。
 *
 * 顺序错乱、切分不同这类差异交给像素比对 —— 字换了位置一定会在像素上留下痕迹，
 * 而像素分不清「少了一个字」和「字被挪了」。
 *
 * 位置偏移仍然统计，只作诊断（`moved`），不参与判定。
 */
function comparePages(oldLines, newLines) {
  const group = (lines) => {
    const m = new Map();
    for (const l of lines) {
      if (!m.has(l.page)) m.set(l.page, []);
      m.get(l.page).push(l);
    }
    return m;
  };
  const oldPages = group(oldLines);
  const newPages = group(newLines);
  const charsOf = (lines) => lines.map((l) => l.text).join('').replace(/\s+/g, '');

  const contentBad = [];
  let contentSame = 0;
  const totalPages = Math.max(oldPages.size, newPages.size);
  for (let p = 0; p < totalPages; p++) {
    const a = charsOf(oldPages.get(p) ?? []);
    const b = charsOf(newPages.get(p) ?? []);

    // 计数相减得到「旧有新无 / 新有旧无」的字符
    const count = new Map();
    for (const ch of a) count.set(ch, (count.get(ch) ?? 0) + 1);
    for (const ch of b) count.set(ch, (count.get(ch) ?? 0) - 1);
    const onlyOld = [];
    const onlyNew = [];
    for (const [ch, n] of count) {
      for (let i = 0; i < Math.abs(n); i++) (n > 0 ? onlyOld : onlyNew).push(ch);
    }
    if (!onlyOld.length && !onlyNew.length) {
      contentSame++;
      continue;
    }
    contentBad.push({
      page: p,
      oldLen: a.length,
      newLen: b.length,
      onlyOld: onlyOld.slice(0, Number(process.env.HP_TEXT_CHARS || 30)).join(''),
      onlyNew: onlyNew.slice(0, Number(process.env.HP_TEXT_CHARS || 30)).join(''),
      onlyOldCount: onlyOld.length,
      onlyNewCount: onlyNew.length,
    });
  }

  // 位置偏移只做诊断：同一段文字在两边的落点差多少
  const pool = new Map();
  for (const r of newLines) {
    const k = `${r.page}|${r.text.replace(/\s+/g, '')}`;
    if (!pool.has(k)) pool.set(k, []);
    pool.get(k).push(r);
  }
  let movedCount = 0;
  let maxShift = 0;
  const moved = [];
  for (const a of oldLines) {
    const cands = pool.get(`${a.page}|${a.text.replace(/\s+/g, '')}`) ?? [];
    if (!cands.length) continue;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < cands.length; i++) {
      const d = Math.abs(cands[i].x - a.x) + Math.abs(cands[i].y - a.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const b = cands.splice(best, 1)[0];
    const dx = Math.abs(a.x - b.x);
    const dy = Math.abs(a.y - b.y);
    if (dx > LINE_SHIFT_PT || dy > LINE_SHIFT_PT) {
      movedCount++;
      maxShift = Math.max(maxShift, dx, dy);
      if (moved.length < 5) moved.push({ text: a.text, page: a.page, old: a, new: b, dx, dy });
    }
  }

  return {
    pages: totalPages,
    contentSame,
    contentBadCount: contentBad.length,
    contentBad: contentBad.slice(0, 5),
    segments: oldLines.length,
    movedCount,
    maxShift,
    moved,
  };
}

/**
 * 跑一个样本的渲染层比对。
 *
 * @param deps.runner  legacy-runner 实例（mount / shootPages / scratch / page）
 * @param deps.oldHtml 参照实现输出
 * @param deps.newHtml 本工程输出
 * @param deps.newCss  本工程的 BASE_CSS + extendCss（参照实现用 print-lock.css）
 * @param deps.refCss  参照侧要补的模板自带 extendCss（剥掉 <style> 标签的纯 CSS）。
 *                     官方 demo 靠 styleHandler 注入它，harness 的 getHtml 不吃 styleHandler，
 *                     所以这里手工挂上；不挂则带 .products 等自定义类的模板参照是裸渲染。
 * @param deps.diffPng 差异图输出路径；给 undefined 则不写文件
 */
export async function visualDiff({ runner, id, oldHtml, newHtml, newCss, refCss, diffPng }) {
  // 1. 参照实现：print-lock.css（link）+ 模板自带 extendCss（官方 demo 的 styleHandler 注入），
  //    两者叠加才是参照在真实 demo 里的样子；本工程的 BASE_CSS 绝不塞给参照。
  const oldShots = await runner.shootPages(oldHtml, refCss ?? null, OLD_PAGE_SELECTOR);
  const oldLines = await extractLines(runner.page, OLD_PAGE_SELECTOR);

  // 2. 本工程：只挂它自己的 BASE_CSS（硬塞旧样式就是伪造环境）
  const newShots = await runner.shootPages(newHtml, newCss, NEW_PAGE_SELECTOR);
  const newLines = await extractLines(runner.page, NEW_PAGE_SELECTOR);
  // 清掉挂载状态：mount() 会把本工程的 BASE_CSS 写进共享 harness 页的 #hp-css，
  // 残留到下一个样本会让旧引擎量行高时吃到这份样式（two-tables 的旧引擎分页 38→34 行）。
  await runner.mount('', null);

  // 3. 文本内容
  const dom = comparePages(oldLines.lines, newLines.lines);

  // 4. 像素（逐页，取总面积与总差异）
  const scratch = await runner.scratch();
  const pages = [];
  const diffPages = [];
  let diffSum = 0;
  let areaSum = 0;
  let worst = null;
  try {
    const n = Math.min(oldShots.length, newShots.length);
    for (let i = 0; i < n; i++) {
      const p = await comparePagePixels(scratch, oldShots[i].png, newShots[i].png);
      pages.push({ page: i, ratio: p.ratio, diff: p.diff, bbox: p.bbox, sizeMismatch: p.sizeMismatch });
      diffSum += p.diff;
      areaSum += p.width * p.height;
      if (!worst || p.ratio > worst.ratio) worst = { ...p, page: i };
      if (diffPng) {
        // 逐页收集差异图，最后纵向拼成长图（页间带分界标识），而不是只留最差一页
        const canvas = await scratch.$('#hp-diff-canvas');
        if (canvas) diffPages.push(await canvas.screenshot({ type: 'png' }));
      }
    }
    if (diffPng && diffPages.length) {
      const stitched = await stitchPages(diffPages);
      if (stitched) {
        await fs.mkdir(path.dirname(diffPng), { recursive: true });
        await fs.writeFile(diffPng, stitched);
      }
    }
  } finally {
    await scratch.close();
  }

  const first = oldShots[0] ?? newShots[0];
  return {
    id,
    pageCount: { old: oldShots.length, new: newShots.length },
    /**
     * 总差异率按「页面积之和」算，不按整篇截图算：
     * 多出来的页没有对应页，不能直接算差异像素（会凭空多出一整页差异），
     * 但页数不同本身就是问题，靠 pageCount 单独报。
     */
    pixel: {
      ratio: areaSum ? diffSum / areaSum : 0,
      diff: diffSum,
      area: areaSum,
      width: first?.width ?? 0,
      height: first?.height ?? 0,
      pages,
      worstPage: worst ? { page: worst.page, ratio: worst.ratio, bbox: worst.bbox } : null,
      sizeMismatch: pages.some((p) => p.sizeMismatch),
    },
    dom,
  };
}
