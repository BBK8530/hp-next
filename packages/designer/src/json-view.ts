/**
 * 「查看 JSON」弹窗的纯逻辑：把模板 JSON 转成带轻量语法高亮的 HTML。
 *
 * 安全约束：模板里的字段值、标题、测试数据都来自用户，可能含 < > & " 等字符。
 * 因此每个片段先 escapeHtml，再用固定 class 的 <span> 包起来；绝不把原文直接拼进 innerHTML。
 */
import { escapeHtml } from '@hp/core';

/** JSON token：字符串（键 / 值）、数字、布尔、null。键用前瞻冒号区分。 */
const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;

/**
 * 高亮 JSON 文本，保留原始缩进与换行（输入来自 JSON.stringify(..., null, 2)）。
 * 返回值是可直接赋给 <code>.innerHTML 的安全 HTML。
 */
export function highlightJson(json: string): string {
  let out = '';
  let cursor = 0;
  TOKEN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN.exec(json)) !== null) {
    // token 之前的空白/标点（{ } [ ] , : 空格 换行）原样转义输出，保留缩进
    out += escapeHtml(json.slice(cursor, m.index));
    const whole = m[0];
    let cls: string;
    if (m[1] !== undefined) {
      cls = m[2] !== undefined ? 'hp-json-key' : 'hp-json-str';
    } else if (m[3] !== undefined) {
      cls = 'hp-json-num';
    } else {
      cls = m[4] === 'null' ? 'hp-json-null' : 'hp-json-bool';
    }
    // 键的 token 含尾部冒号：只给字符串部分上色，冒号留给上面的标点输出
    const text = m[2] !== undefined ? m[1]! : whole;
    out += `<span class="${cls}">${escapeHtml(text)}</span>${m[2] !== undefined ? escapeHtml(m[2]) : ''}`;
    cursor = m.index + whole.length;
  }
  out += escapeHtml(json.slice(cursor));
  return out;
}

/** 跨行容器：开行下标 → 闭行下标与闭合符 */
interface BlockOpen {
  closeLine: number;
  closeChar: string;
}

/**
 * 找出所有「跨行」的 `{...}` / `[...]`：开行 → 闭行。
 *
 * 只收跨行的容器 —— 空对象 `{}`、单行对象 `{"a":1}` 由同一行输出，不需要折叠。
 * 扫字符时跳过字符串内容（含 `\\"` 转义），否则值里的括号会被当成结构。
 * JSON.stringify 不产生跨行字符串（换行被转义成 \n），所以逐行扫描是安全的。
 */
function scanBlocks(lines: string[]): Map<number, BlockOpen> {
  const opens = new Map<number, BlockOpen>();
  const stack: { char: string; line: number }[] = [];
  lines.forEach((line, i) => {
    let inString = false;
    for (let k = 0; k < line.length; k++) {
      const c = line[k];
      if (inString) {
        if (c === '\\') k++;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === '{' || c === '[') stack.push({ char: c, line: i });
      else if (c === '}' || c === ']') {
        const top = stack.pop();
        // 同一行开合的容器（空对象/数组、单行对象）不折叠，直接按普通行输出
        if (top && top.line !== i) opens.set(top.line, { closeLine: i, closeChar: c });
      }
    }
  });
  return opens;
}

/**
 * 查看弹窗用的结构树：在 highlightJson 的基础上，把每个跨行对象/数组包成可折叠块。
 *
 * 输出是「行」的序列：每行文本仍是 highlightJson 的结果（缩进与 token 分类不变），
 * 容器行额外带折叠按钮与闭合符（折叠后由 CSS 补 `… }`），层级结构由嵌套 div 表达。
 * 折叠只动查看器的显示，复制与保存始终输出完整 JSON。
 */
export function renderJsonTree(json: string): string {
  const lines = json.split('\n');
  if (lines.length < 2) return highlightJson(json);
  const opens = scanBlocks(lines);
  if (!opens.size) return highlightJson(json);

  const lineHtml = (i: number): string => `<div class="hp-json-line">${highlightJson(lines[i])}</div>`;
  const indentOf = (i: number): number => lines[i].length - lines[i].replace(/^\s+/, '').length;

  const renderBlock = (openLine: number, block: BlockOpen): string => {
    // 按钮绝对定位到该行缩进带里（left 用 ch，与 code 的等宽字号一致），不推开正文。
    // 三角由 CSS ::before 生成，按钮自身没有文本 —— 这样 innerText 仍等于原始 JSON
    // 文本，脚本里「显示内容与 toJSON 一致」的校验不受折叠按钮影响。
    const btn = `<button type="button" class="hp-json-fold" title="折叠" aria-label="折叠" aria-expanded="true"`
      + ` style="left:calc(${indentOf(openLine)}ch - 14px)"></button>`;
    const open = `<div class="hp-json-line hp-json-open" data-close="${escapeHtml(block.closeChar)}">`
      + `${btn}${highlightJson(lines[openLine])}</div>`;
    // 闭行属于 body：折叠后一起隐藏，由开行的 ::after 补出 `… }`
    const body = render(openLine + 1, block.closeLine);
    return `<div class="hp-json-block">${open}<div class="hp-json-body">${body}</div></div>`;
  };

  const render = (from: number, to: number): string => {
    let out = '';
    let i = from;
    while (i <= to) {
      const block = opens.get(i);
      if (block && block.closeLine <= to) {
        out += renderBlock(i, block);
        i = block.closeLine + 1;
      } else {
        out += lineHtml(i);
        i++;
      }
    }
    return out;
  };

  return `<div class="hp-json-tree">${render(0, lines.length - 1)}</div>`;
}

export const JSON_VIEW_CSS = `
/* 查看 JSON 弹窗：遮罩 + 只读代码区，滚动只在代码区内发生 */
.hp-json-view-mask { position: fixed; inset: 0; z-index: 10001; display: flex; align-items: center; justify-content: center;
  padding: 24px; background: rgba(15, 23, 42, .45); }
.hp-json-view-mask[hidden] { display: none; }
.hp-json-view { display: flex; flex-direction: column; width: min(860px, 100%); max-height: 82vh;
  background: #fff; border-radius: 10px; box-shadow: 0 18px 48px rgba(0,0,0,.28); overflow: hidden;
  font: 13px/1.5 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: #1f2328; }
.hp-json-view-head { display: flex; align-items: center; gap: 8px; padding: 12px 16px;
  border-bottom: 1px solid #e3e6ea; }
.hp-json-view-head strong { font-size: 14px; font-weight: 600; }
.hp-json-view-meta { color: #8b949e; font-size: 12px; margin-left: 4px; }
.hp-json-view-actions { margin-left: auto; display: flex; gap: 6px; }
.hp-json-view-actions button { font: inherit; padding: 4px 12px; border: 1px solid #d7dce3; border-radius: 5px;
  background: #fff; cursor: pointer; }
.hp-json-view-actions button:hover { border-color: #1f6feb; color: #1f6feb; }
/* 滚动容器必须是 flex 子项 pre：min-height:0 让它能收缩到弹窗剩余高度内，
   overflow:auto 才会生效；放在内部的 code 上不会滚动（code 不是 flex 项）。 */
.hp-json-view pre { flex: 1; min-height: 0; overflow: auto; margin: 0; padding: 16px 18px;
  background: #fbfcfd; }
.hp-json-view code { display: block; tab-size: 2; white-space: pre;
  font: 12px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; }
.hp-json-view .hp-json-key { color: #8250df; }
.hp-json-view .hp-json-str { color: #0a7f43; }
.hp-json-view .hp-json-num { color: #b45309; }
.hp-json-view .hp-json-bool { color: #1d4ed8; }
.hp-json-view .hp-json-null { color: #6b7280; }
/* 可折叠块：每行是正常文本行，按钮绝对定位在缩进带里，折叠只隐藏 body */
.hp-json-tree { display: block; }
.hp-json-line { position: relative; }
.hp-json-fold { position: absolute; top: 1px; width: 14px; height: 18px; padding: 0; border: 0; background: none;
  font: inherit; font-size: 10px; line-height: 18px; color: #9aa4b2; cursor: pointer; text-align: center; }
.hp-json-fold::before { content: "▾"; }
.hp-json-block.is-folded > .hp-json-open > .hp-json-fold::before { content: "▸"; }
.hp-json-fold:hover { color: #1f6feb; }
.hp-json-fold:focus-visible { outline: 1px solid #1f6feb; border-radius: 2px; }
.hp-json-block.is-folded > .hp-json-body { display: none; }
.hp-json-block.is-folded > .hp-json-open::after { content: " … " attr(data-close); color: #8b949e; }
`;
