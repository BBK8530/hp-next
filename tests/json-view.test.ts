/**
 * 查看 JSON 弹窗的高亮函数测试（纯逻辑，无 DOM）。
 * 重点：HTML 转义防注入、token 分类、缩进与原文保留、键冒号不上色。
 */
import { describe, it, expect } from 'vitest';
import { highlightJson, renderJsonTree } from '../packages/designer/src/json-view.js';

describe('highlightJson', () => {
  it('保留原始缩进与换行', () => {
    const json = '{\n  "a": 1\n}';
    const html = highlightJson(json);
    expect(html).toContain('{\n  ');
    expect(html).toContain('\n}');
  });

  it('五类 token 分别着色', () => {
    const html = highlightJson('{"k":"v","n":-1.5e2,"yes":true,"no":false,"z":null}');
    expect(html).toContain('class="hp-json-key"');
    expect(html).toContain('class="hp-json-str"');
    expect(html).toContain('class="hp-json-num"');
    expect((html.match(/class="hp-json-bool"/g) ?? []).length).toBe(2);
    expect(html).toContain('class="hp-json-null"');
  });

  it('键的冒号不着色，只包住键字符串', () => {
    const html = highlightJson('{"title": "x"}');
    // 键 span 内容只到引号结束（引号转义为 &quot;），冒号在其后、不在 span 内
    expect(html).toContain('<span class="hp-json-key">&quot;title&quot;</span>: ');
  });

  it('模板内的用户数据先转义，不产生可注入标签', () => {
    const json = JSON.stringify({ title: '<img src=x onerror=alert(1)>&"引号"', field: 'a&b' }, null, 2);
    const html = highlightJson(json);
    expect(html).not.toContain('<img'); // 标签起始符必须被转义，不能留下可执行标签
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;&amp;');
    expect(html).toContain('\\&quot;引号\\&quot;');
    // 整段用户数据都在 span 内部，作为文本渲染，不存在属性上下文
    expect(html).toContain('<span class="hp-json-str">&quot;&lt;img src=x onerror=alert(1)&gt;');
  });

  it('值里含转义引号时仍能正确解析为单个字符串 token', () => {
    const json = '{"t":"say \\"hi\\""}';
    const html = highlightJson(json);
    // 内容整体在一个 str span 内：引号转义为 &quot;，反斜杠原样保留
    expect(html).toContain('<span class="hp-json-str">&quot;say \\&quot;hi\\&quot;&quot;</span>');
  });

  it('空输入与纯标点是安全的', () => {
    expect(highlightJson('')).toBe('');
    expect(highlightJson('{}[]')).toBe('{}[]');
  });
});

describe('renderJsonTree（查看器的可折叠结构）', () => {
  const blocks = (html: string) => (html.match(/class="hp-json-block"/g) ?? []).length;
  const folds = (html: string) => (html.match(/class="hp-json-fold"/g) ?? []).length;

  const TPL = JSON.stringify({
    panels: [{
      width: 210,
      printElements: [{
        options: { text: '{a}', left: 20 },
        printElementType: { type: 'text' },
      }],
    }],
  }, null, 2);

  it('每个跨行的对象/数组都是一个可折叠块', () => {
    const html = renderJsonTree(TPL);
    // 顶层 / panels 数组 / 面板对象 / 元素数组 / 元素对象 / options / printElementType
    expect(blocks(html)).toBe(7);
    expect(folds(html)).toBe(7);
  });

  it('折叠按钮默认展开（aria-expanded=true），块上记录闭合符', () => {
    const html = renderJsonTree(TPL);
    expect((html.match(/class="hp-json-fold" title="折叠" aria-label="折叠" aria-expanded="true"/g) ?? []).length).toBe(7);
    expect(html).not.toContain('aria-expanded="false"');
    expect(html).toContain('data-close="}"');
    expect(html).toContain('data-close="]"');
  });

  it('按钮自身没有文本（三角由 CSS 生成，不影响 innerText 与复制）', () => {
    const html = renderJsonTree(TPL);
    expect(html).toContain('aria-expanded="true" style="left:calc(0ch - 14px)"></button>');
    expect(html).not.toContain('>▾</button>');
  });

  it('同级块并列、子块嵌套在 body 内（层级可逐层折叠）', () => {
    const html = renderJsonTree(TPL);
    // 顶层 body 里先出现 panels 数组块，其 body 再出现面板对象块
    const top = html.indexOf('class="hp-json-body"');
    const arr = html.indexOf('data-close="]"');
    const obj = html.indexOf('data-close="}"', top);
    expect(top).toBeGreaterThan(-1);
    expect(arr).toBeGreaterThan(top);
    expect(obj).toBeGreaterThan(arr);
    // 每个块的 body 数目与块数一致（每个块都有一个 body 装子内容）
    expect((html.match(/class="hp-json-body"/g) ?? []).length).toBe(7);
  });

  it('空对象/空数组不生成块，仍按原行输出', () => {
    const html = renderJsonTree(JSON.stringify({ a: {}, d: [] }, null, 2));
    // 只有顶层一个跨行容器
    expect(blocks(html)).toBe(1);
    expect(html).toContain('{}');
    expect(html).toContain('[]');
  });

  it('字符串里的括号不参与结构判定', () => {
    const html = renderJsonTree(JSON.stringify({ t: '{[', u: ']}' }, null, 2));
    expect(blocks(html)).toBe(1);
    expect(html).toContain('&quot;{[&quot;');
  });

  it('折叠结构仍对用户数据做转义', () => {
    const html = renderJsonTree(JSON.stringify({ t: '<img src=x onerror=alert(1)>' }, null, 2));
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  it('单行 JSON（没有可折叠容器）回落到纯高亮', () => {
    expect(renderJsonTree('{}')).toBe(highlightJson('{}'));
    expect(renderJsonTree('[]')).toBe(highlightJson('[]'));
  });
});
