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
`;
