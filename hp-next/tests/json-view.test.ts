/**
 * 查看 JSON 弹窗的高亮函数测试（纯逻辑，无 DOM）。
 * 重点：HTML 转义防注入、token 分类、缩进与原文保留、键冒号不上色。
 */
import { describe, it, expect } from 'vitest';
import { highlightJson } from '../packages/designer/src/json-view.js';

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
