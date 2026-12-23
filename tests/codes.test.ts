import { describe, expect, it } from 'vitest';
import { defaultRegistry, layoutTemplate, type Control, type SchemaNode, type Template } from '@hp/core';
import { applyUpperCase, codeSvg, ecLevelOf } from '@hp/elements';
import '@hp/elements';

/** 从元素 schema 里取某 key 的控件（递归 tabs / group） */
function controlOf(type: string, key: string): Control | undefined {
  let found: Control | undefined;
  const walk = (nodes: SchemaNode[]) => {
    for (const n of nodes) {
      if (found) return;
      if (n.kind === 'tabs') { n.children.forEach((t) => walk(t.children)); continue; }
      if (n.kind === 'group') { walk(n.children); continue; }
      if (n.kind === 'field' && n.key === key) found = n.control;
    }
  };
  walk(defaultRegistry.get(type)?.schema ?? []);
  return found;
}

const panel = (els: Template['panels'][0]['printElements'], footer = 780) =>
  ({ panels: [{ index: 0, width: 210, height: 297, paperHeader: 0, paperFooter: footer, printElements: els }] }) as Template;

const textEl = (options: Record<string, unknown>) => ({
  options: { left: 20, top: 20, width: 160, height: 40, ...options },
  printElementType: { type: 'text' },
});

const htmlOf = async (el: ReturnType<typeof textEl>, data: Record<string, unknown> = {}) => {
  const res = await layoutTemplate(panel([el]), data);
  return res.pages[0]!.elements[0]!;
};

describe('qrCodeLevel 映射（旧引擎的排列不是 L/M/Q/H）', () => {
  /**
   * 旧引擎 `['M','L','H','Q'][level]`，与设计器下拉框的
   * 「0=15% M / 1=7% L / 2=30% H / 3=25% Q」一一对应。
   * 照抄而不是"顺手改正"—— 改了会让老模板的容错率全部错位。
   */
  it('0→M 1→L 2→H 3→Q，越界回落 M', () => {
    expect(ecLevelOf(0)).toBe('M');
    expect(ecLevelOf(1)).toBe('L');
    expect(ecLevelOf(2)).toBe('H');
    expect(ecLevelOf(3)).toBe('Q');
    expect(ecLevelOf(undefined)).toBe('M');
    expect(ecLevelOf('3')).toBe('Q');
    expect(ecLevelOf(99)).toBe('M');
  });

  it('容错率真的影响二维码符号（H 比 L 密）', async () => {
    const l = await htmlOf(textEl({ textType: 'qrcode', title: 'https://example.com/a', qrCodeLevel: 1 }));
    const h = await htmlOf(textEl({ textType: 'qrcode', title: 'https://example.com/a', qrCodeLevel: 2 }));
    const wOf = (html: string) => Number(html.match(/viewBox="0 0 (\d+(?:\.\d+)?)/)?.[1] ?? 0);
    expect(wOf(h.html)).toBeGreaterThan(wOf(l.html));
  });
});

describe('打印格式切换', () => {
  it('改为二维码后不再受残留 barcodeMode 影响', async () => {
    const r = await htmlOf(
      textEl({ textType: 'qrcode', title: 'https://example.com/a', barcodeMode: 'code128' }),
    );
    expect(r.html).not.toMatch(/二维码生成失败/);
    const vb = r.html.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)/);
    expect(vb).not.toBeNull();
    // 二维码按正方形生成，条码是扁长的
    expect(Number(vb![1]) / Number(vb![2])).toBeCloseTo(1, 0);
  });
});

describe('barWidth / color', () => {
  it('barWidth 缩放条宽：2 的自然宽度是 1 的两倍', async () => {
    const a = await htmlOf(textEl({ textType: 'barcode', title: 'HP-2026-0001', barWidth: 1 }));
    const b = await htmlOf(textEl({ textType: 'barcode', title: 'HP-2026-0001', barWidth: 2 }));
    const vbW = (html: string) => Number(html.match(/viewBox="0 0 (\d+(?:\.\d+)?)/)?.[1] ?? 0);
    expect(vbW(b.html)).toBeCloseTo(vbW(a.html) * 2, 0);
  });

  it('color 写进符号颜色', async () => {
    const r = await htmlOf(textEl({ textType: 'barcode', title: 'HP-2026-0001', color: '#ff0000' }));
    expect(r.html).toMatch(/#ff0000|ff0000/i);
  });

  it('text 忽略 barColor，码色仍取 color', async () => {
    const r = await htmlOf(textEl({ textType: 'barcode', title: 'HP-2026-0001', barColor: '#ff0000', color: '#00aa00' }));
    expect(r.html).toMatch(/#00aa00|00aa00/i);
    expect(r.html).not.toMatch(/ff0000/i);
  });
});

describe('barAutoWidth 自动增宽', () => {
  it('关闭时保持声明宽度（条码被压缩进框）', async () => {
    const r = await htmlOf(textEl({ textType: 'barcode', title: 'HP-2026-0001', width: 40, barWidth: 2 }));
    expect(r.w).toBe(40);
  });

  it('打开且符号更宽时撑开元素宽度（px→pt 换算 + 5% 余量，对齐参照）', async () => {
    // scale=2 时 13 位 code128 的 viewBox 宽约 312px，参照的算法 ceil(0.75×1.05×312)=246pt
    const r = await htmlOf(textEl({ textType: 'barcode', title: 'HP-2026-0001', width: 40, barWidth: 2, barAutoWidth: 'true' }));
    expect(r.w).toBeGreaterThan(40);
    expect(r.w).toBeLessThan(300); // 不能把 px 当 pt 虚高到 300+
  });

  it('打开但符号更窄时不缩小（只放大）', async () => {
    const r = await htmlOf(textEl({ textType: 'barcode', title: '1', width: 300, barWidth: 1, barAutoWidth: 'true' }));
    expect(r.w).toBe(300);
  });

  it('自然宽度按 px→pt + 5% 余量换算，不把 viewBox 的 px 当 pt（biz-waybill 回归）', async () => {
    // biz-waybill 运单号 SF7712345678901：viewBox 宽 290px（barWidth=2）
    // 参照的算法 ceil(0.75×1.05×290)=229pt < 声明 260pt → 不撑宽，避免超出 100mm 纸张右边
    const el = textEl({ textType: 'barcode', title: 'SF7712345678901', field: 'waybillNo', width: 260, barWidth: 2, barAutoWidth: 'true' });
    const r = await htmlOf(el, { waybillNo: 'SF7712345678901' });
    const vbW = Number(r.html.match(/viewBox="0 0 (\d+(?:\.\d+)?)/)?.[1] ?? 0);
    expect(vbW).toBe(290); // bwip 输出的是 px
    expect(r.w).toBe(260); // 换算后 229pt < 260，不撑宽；旧实现会把 290 当 pt 撑到 290
  });

  it('只认字符串 "true"（旧引擎的判定就是 === "true"）', async () => {
    const r = await htmlOf(textEl({ textType: 'barcode', title: 'HP-2026-0001', width: 40, barWidth: 2, barAutoWidth: 'yes' }));
    expect(r.w).toBe(40);
  });
});

describe('barTextMode 明文位置', () => {
  it('默认（text）另起一行 div，且不画进符号', async () => {
    const r = await htmlOf(textEl({ textType: 'barcode', title: 'HP-2026-0001' }));
    expect(r.html).toContain('hp-code-text');
    expect(r.html).toContain('HP-2026-0001');
    // 没有 includetext，符号高度不会被文本撑高
    const h = Number(r.html.match(/viewBox="0 0 \d+(?:\.\d+)? (\d+(?:\.\d+)?)"/)?.[1] ?? 0);
    expect(h).toBeLessThan(35);
  });

  it('svg 模式把明文画进符号里，不再有独立 div', async () => {
    const vbH = (html: string) => Number(html.match(/viewBox="0 0 \d+(?:\.\d+)? (\d+(?:\.\d+)?)"/)?.[1] ?? 0);
    const div = await htmlOf(textEl({ textType: 'barcode', title: 'HP-2026-0001' }));
    const svg = await htmlOf(textEl({ textType: 'barcode', title: 'HP-2026-0001', barTextMode: 'svg' }));
    expect(svg.html).not.toContain('hp-code-text');
    // includetext 会让符号多出一行文字的高度
    expect(vbH(svg.html)).toBeGreaterThan(vbH(div.html));
  });

  it('hideTitle 时两条路都不出明文', async () => {
    for (const mode of ['text', 'svg']) {
      const r = await htmlOf(textEl({ textType: 'barcode', title: 'HP-2026-0001', hideTitle: true, barTextMode: mode }));
      expect(r.html).not.toContain('hp-code-text');
      expect(r.html).not.toContain('HP-2026-0001');
    }
  });
});

describe('二维码明文（text 元素走 textType 这条路）', () => {
  /**
   * 旧引擎 `updateTargetText()` 在 textType=qrcode 时**不打标题**：
   * `a.append('<div class="hiqrcode_displayValue">' + 码值 + '</div>')`，只有码值。
   * 只有独立的 qrcode 控件才有「标题:码值」（半角冒号）。
   */
  it('未 hideTitle 时只有码值，没有标题前缀', async () => {
    const r = await htmlOf(textEl({ textType: 'qrcode', title: '二维码', field: 'url' }), { url: 'https://a.com' });
    expect(r.html).not.toContain('二维码：');
    expect(r.html).not.toContain('二维码:');
    expect(r.html).toContain('https://a.com');
  });

  it('hideTitle 时只剩符号', async () => {
    const r = await htmlOf(textEl({ textType: 'qrcode', title: '二维码', field: 'url', hideTitle: true }), { url: 'https://a.com' });
    expect(r.html).not.toContain('https://a.com');
  });

  it('二维码始终是正方形（取宽高较小者）', async () => {
    const r = await htmlOf(textEl({ textType: 'qrcode', title: 'x', width: 120, height: 50 }));
    const m = r.html.match(/width:([\d.]+)pt;height:([\d.]+)pt/);
    expect(m).toBeTruthy();
    expect(Number(m![1])).toBeCloseTo(Number(m![2]), 1);
  });
});

describe('upperCase 中文数字转换（8 档）', () => {
  it('8 个档位输出与旧引擎一致', () => {
    expect(applyUpperCase('0', 10.8)).toBe('十点八');
    expect(applyUpperCase('1', 10.8)).toBe('一十点八');
    expect(applyUpperCase('2', 10.8)).toBe('拾点捌');
    expect(applyUpperCase('3', 10.8)).toBe('壹拾点捌');
    expect(applyUpperCase('4', 10.8)).toBe('人民币拾元捌角');
    expect(applyUpperCase('5', 10.8)).toBe('人民币壹拾元捌角');
    expect(applyUpperCase('6', 10.8)).toBe('人民币壹拾元捌角零分');
    expect(applyUpperCase('7', 10.8)).toBe('壹拾元捌角零分');
  });

  it('未设置 / 非法档位原样返回', () => {
    expect(applyUpperCase(undefined, 'ABC')).toBe('ABC');
    expect(applyUpperCase('', 'ABC')).toBe('ABC');
    expect(applyUpperCase('9', 'ABC')).toBe('ABC');
  });

  it('非数字文本转不了时原样返回，不抛错', () => {
    expect(applyUpperCase('3', 'ABC')).toBe('ABC');
    expect(applyUpperCase('5', '')).toBe('');
  });

  it('在 text 元素里生效（formatter 之后）', async () => {
    const r = await htmlOf(textEl({ field: 'amount', upperCase: '5' }), { amount: 10.8 });
    expect(r.html).toContain('人民币壹拾元捌角');
  });

  it('普通文本不设 upperCase 时原样输出', async () => {
    const r = await htmlOf(textEl({ field: 'amount' }), { amount: 10.8 });
    expect(r.html).toContain('10.8');
  });
});

describe('表格列 showCodeTitle / tableBarcodeMode / tableQRCodeLevel', () => {
  const tableEl = (column: Record<string, unknown>) => ({
    options: {
      left: 20,
      top: 20,
      width: 400,
      field: 'rows',
      fontSize: 8,
      columns: [[{ title: '码', field: 'code', width: 400, checked: true, ...column }]],
    },
    printElementType: { type: 'table' },
  });

  it('showCodeTitle 打开时码值显示在图形下方', async () => {
    const res = await layoutTemplate(panel([tableEl({ tableTextType: 'barcode', showCodeTitle: true })]), {
      rows: [{ code: 'HP-0001' }],
    });
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('<svg');
    expect(html).toContain('hp-code-text');
    expect(html).toContain('HP-0001');
  });

  it('showCodeTitle 关闭时只有图形', async () => {
    const res = await layoutTemplate(panel([tableEl({ tableTextType: 'barcode' })]), {
      rows: [{ code: 'HP-0001' }],
    });
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('<svg');
    expect(html).not.toContain('hp-code-text');
  });

  it('tableQRCodeLevel 影响二维码列的符号密度', async () => {
    const wOf = async (level: number) => {
      const res = await layoutTemplate(panel([tableEl({ tableTextType: 'qrcode', tableQRCodeLevel: level })]), {
        rows: [{ code: 'https://example.com/a' }],
      });
      return Number(res.pages[0]!.elements[0]!.html.match(/viewBox="0 0 (\d+(?:\.\d+)?)/)?.[1] ?? 0);
    };
    expect(await wOf(2)).toBeGreaterThan(await wOf(1));
  });

  /**
   * 旧引擎表格码列的默认格式是 `CODE128A`（JsBarcode 严格子集，小写字母直接报错）。
   * 我们映射到 bwip 的 `code128`，由它自动挑 A/B/C 子集 —— 同一个码值能编出来，
   * 不会因为模板里没写 tableBarcodeMode 就丢掉小写字母。这是有意不复刻的限制。
   */
  it('默认码制能编出小写字母（不复刻旧引擎 CODE128A 的限制）', async () => {
    const res = await layoutTemplate(panel([tableEl({ tableTextType: 'barcode' })]), {
      rows: [{ code: 'abc' }],
    });
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('<svg');
    expect(html).not.toContain('此格式不支持该文本');
  });

  it('tableBarcodeMode 真的被读取（EAN-13 遇到非数字会失败）', async () => {
    const res = await layoutTemplate(panel([tableEl({ tableTextType: 'barcode', tableBarcodeMode: 'ean13' })]), {
      rows: [{ code: 'abc' }],
    });
    expect(res.pages[0]!.elements[0]!.html).toContain('此格式不支持该文本');
  });

  it('二维码列的单元格高度读取 tableColumnHeight（参照缺省 20pt）', async () => {
    const rowHeight = (html: string) => Number(html.match(/<td[^>]*;height:([\d.]+)pt/)?.[1] ?? NaN);
    const def = await layoutTemplate(panel([tableEl({ tableTextType: 'qrcode' })]), {
      rows: [{ code: 'https://example.com/a' }],
    });
    const defHtml = def.pages[0]!.elements[0]!.html;
    // 边长 20 + 上下 margin 2pt×2
    expect(rowHeight(defHtml)).toBeCloseTo(24, 2);
    expect(defHtml).toContain('width:392.00pt;height:20.00pt');

    const tall = await layoutTemplate(panel([tableEl({ tableTextType: 'qrcode', tableColumnHeight: 80 })]), {
      rows: [{ code: 'https://example.com/a' }],
    });
    const tallHtml = tall.pages[0]!.elements[0]!.html;
    expect(rowHeight(tallHtml)).toBeCloseTo(84, 2);
    expect(tallHtml).toContain('width:392.00pt;height:80.00pt');
  });

  it('二维码列显示码值文字时文字另占一行，不压缩二维码', async () => {
    const rowHeight = (html: string) => Number(html.match(/<td[^>]*;height:([\d.]+)pt/)?.[1] ?? NaN);
    const res = await layoutTemplate(
      panel([tableEl({ tableTextType: 'qrcode', showCodeTitle: true })]),
      { rows: [{ code: 'https://example.com/a' }] },
    );
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).toContain('width:392.00pt;height:20.00pt');
    expect(html).toContain('hp-code-text');
    // 20 + 2pt×2 + 一行文字 8×0.975（参照码值文字按浏览器 normal 行高）
    expect(rowHeight(html)).toBeCloseTo(20 + 4 + 8 * 0.975, 2);
  });

  it('二维码列边长不超过列宽', async () => {
    const rowHeight = (html: string) => Number(html.match(/<td[^>]*;height:([\d.]+)pt/)?.[1] ?? NaN);
    const twoCol = {
      options: {
        left: 20,
        top: 20,
        width: 400,
        field: 'rows',
        fontSize: 8,
        columns: [[
          {
            title: '码',
            field: 'code',
            width: 30,
            checked: true,
            tableTextType: 'qrcode',
            tableColumnHeight: 100,
          },
          { title: '名称', field: 'name', width: 370, checked: true },
        ]],
      },
      printElementType: { type: 'table' },
    };
    const res = await layoutTemplate(panel([twoCol]), {
      rows: [{ code: 'https://example.com/a', name: 'x' }],
    });
    const html = res.pages[0]!.elements[0]!.html;
    // 参照表格列的二维码 div 铺满单元格，SVG width=100% 横向拉伸；
    // 高度仍取 min(tableColumnHeight, 列宽)，宽度则是列宽扣掉左右 cellPadding。
    expect(html).toContain('width:22.00pt;height:30.00pt');
    expect(rowHeight(html)).toBeCloseTo(34, 2);
  });

  it('图片列的单元格高度读取 tableColumnHeight（参照缺省 50pt）', async () => {
    const rowHeight = (html: string) => html.match(/<td[^>]*;height:([\d.]+)pt/)?.[1];
    const def = await layoutTemplate(panel([tableEl({ tableTextType: 'image' })]), {
      rows: [{ code: 'https://example.com/a.png' }],
    });
    expect(rowHeight(def.pages[0]!.elements[0]!.html)).toBe('50');
    expect(def.pages[0]!.elements[0]!.html).toContain('<img');
    const tall = await layoutTemplate(panel([tableEl({ tableTextType: 'image', tableColumnHeight: 80 })]), {
      rows: [{ code: 'https://example.com/a.png' }],
    });
    expect(rowHeight(tall.pages[0]!.elements[0]!.html)).toBe('80');
  });
});

describe('独立 barcode / qrcode 控件', () => {
  const codeEl = (type: 'barcode' | 'qrcode', options: Record<string, unknown>) => ({
    options: { left: 20, top: 20, width: 160, height: 40, field: 'code', ...options },
    printElementType: { type },
  });

  it('默认显示明文（旧引擎判据是 !hideTitle）', async () => {
    const res = await layoutTemplate(panel([codeEl('barcode', {})]), { code: 'HP-0001' });
    expect(res.pages[0]!.elements[0]!.html).toContain('HP-0001');
  });

  it('hideTitle 隐藏明文', async () => {
    const res = await layoutTemplate(panel([codeEl('barcode', { hideTitle: true })]), { code: 'HP-0001' });
    expect(res.pages[0]!.elements[0]!.html).not.toContain('HP-0001');
  });

  it('barAutoWidth 撑开控件宽度（对齐参照 px→pt 换算规则）', async () => {
    const res = await layoutTemplate(panel([codeEl('barcode', { width: 40, barWidth: 2, barAutoWidth: 'true' })]), {
      code: 'HP-2026-0001',
    });
    const w = res.pages[0]!.elements[0]!.w;
    expect(w).toBeGreaterThan(40);
    expect(w).toBeLessThan(300); // 不是把 viewBox px 当 pt 的虚高值
  });

  it('二维码控件支持 barColor', async () => {
    const res = await layoutTemplate(panel([codeEl('qrcode', { barColor: '#0000ff' })]), { code: 'https://a.com' });
    expect(res.pages[0]!.elements[0]!.html).toMatch(/#0000ff|0000ff/i);
  });
});

describe('text 左右对齐', () => {
  const alignHtml = async (textAlign: string) =>
    (await htmlOf(textEl({ field: 'name', textAlign, title: '测试' }), { name: '甲乙 丙丁' })).html;

  it('justify 两端对齐：补 text-align-last / text-justify 并让内容占满整行', async () => {
    const html = await alignHtml('justify');
    expect(html).toContain('text-align-last:justify');
    expect(html).toContain('text-justify:distribute-all-lines');
    expect(html).toMatch(/<span[^>]*flex:1[^>]*>/);
  });

  it('left/center/right 不加两端对齐样式，保持原输出', async () => {
    for (const a of ['left', 'center', 'right']) {
      const html = await alignHtml(a);
      expect(html).not.toContain('text-align-last');
    }
  });
});

describe('码值明文左右对齐（条码 / 二维码）', () => {
  const codeTextStyle = (html: string) => html.match(/<div class="hp-code-text" style="([^"]*)"/)?.[1] ?? '';
  const codeHtml = async (options: Record<string, unknown>) =>
    (await htmlOf(textEl(options))).html;

  it('条码：四档左右对齐都写进明文，justify 按字符拆开单 token 铺满整行', async () => {
    for (const a of ['left', 'center', 'right', 'justify']) {
      const html = await codeHtml({ textType: 'barcode', title: '123456789', textAlign: a });
      expect(codeTextStyle(html), a).toContain(`text-align:${a}`);
    }
    const j = codeTextStyle(await codeHtml({ textType: 'barcode', title: '123456789', textAlign: 'justify' }));
    expect(j).toContain('text-align-last:justify');
    expect(j).toContain('text-justify:inter-character');
    expect(j).toContain('word-break:break-all');
  });

  it('条码：非 justify 档不带两端对齐样式', async () => {
    for (const a of ['left', 'center', 'right']) {
      const s = codeTextStyle(await codeHtml({ textType: 'barcode', title: '123456789', textAlign: a }));
      expect(s, a).not.toContain('text-align-last');
      expect(s, a).not.toContain('text-justify');
      expect(s, a).not.toContain('word-break');
    }
  });

  it('二维码：明文 div 铺满容器，四档对齐生效且符号本体保持正方形', async () => {
    for (const a of ['left', 'center', 'right', 'justify']) {
      const html = await codeHtml({ textType: 'qrcode', title: '123456789', textAlign: a, width: 120, height: 50 });
      const s = codeTextStyle(html);
      // 外层 flex align-items:center 会把明文 div 收缩到文字宽，必须显式铺满
      expect(s, a).toContain('width:100%');
      expect(s, a).toContain('box-sizing:border-box');
      expect(s, a).toContain(`text-align:${a}`);
      const symbol = html.match(/<div style="width:([\d.]+)pt;height:([\d.]+)pt;flex:0 0 auto"/);
      expect(symbol, a).toBeTruthy();
      expect(Number(symbol![1]), a).toBeCloseTo(Number(symbol![2]), 1);
    }
  });

  it('上下对齐居中后左右对齐仍生效（回归：此前明文被收缩成一直居中）', async () => {
    for (const kind of ['barcode', 'qrcode']) {
      const html = await codeHtml({
        textType: kind, title: '123456789', textAlign: 'right', textContentVerticalAlign: 'middle',
      });
      const s = codeTextStyle(html);
      expect(s, kind).toContain('text-align:right');
      if (kind === 'qrcode') expect(s).toContain('width:100%');
    }
  });
});

// ============================================================================
// 条码 / 二维码类型的档位表：与参照逐项对齐
// ============================================================================

describe('条码 / 二维码类型选项与参照对齐', () => {
  const valuesOf = (c: Control | undefined): string[] =>
    c && c.type === 'select' ? c.options.map((o) => String(o.value)) : [];

  it('条码类型：83 档 + 10 分组，参照关键符号齐全', () => {
    const c = controlOf('barcode', 'barcodeType');
    expect(c?.type).toBe('select');
    const vals = valuesOf(c);
    expect(vals.length).toBe(83);
    expect(vals[0]).toBe(''); // 默认项在最前
    for (const v of ['ean13', 'upca', 'upce', 'isbn', 'gs1-128', 'sscc18',
      'databarexpanded', 'auspost', 'postnet', 'pharmacode', 'hibccode128',
      'rationalizedCodabar', 'ean13composite', 'ean2', 'gs1-cc', 'flattermarken']) {
      expect(vals, `缺少 ${v}`).toContain(v);
    }
    // 参照把这些 2D 码归到二维码类型，条码下拉里不该再有
    for (const v of ['datamatrix', 'pdf417', 'code128a', 'code128b', 'code128c', 'itf', 'upc']) {
      expect(vals, `不应出现 ${v}`).not.toContain(v);
    }
    if (c?.type === 'select') {
      expect(c.groups?.length).toBe(10);
      // 每个分组的 value 都能在扁平表里找到
      const flat = new Set(vals);
      for (const g of c.groups ?? []) for (const v of g.values) expect(flat, `${g.label}/${v} 引用了不存在的档位`).toContain(String(v));
    }
  });

  it('二维码类型：19 档，含参照新增符号，不含旧扁平项', () => {
    const vals = valuesOf(controlOf('qrcode', 'qrcodeType'));
    expect(vals.length).toBe(19);
    expect(vals[0]).toBe(''); // 默认项
    for (const v of ['swissqrcode', 'rectangularmicroqrcode', 'azteccode', 'aztecrune',
      'hanxin', 'gs1datamatrix', 'gs1qrcode', 'hibcqrcode', 'hibcpdf417']) {
      expect(vals, `缺少 ${v}`).toContain(v);
    }
    expect(vals).not.toContain('pdf417'); // 参照里只有 hibcPDF417，没有裸 pdf417
  });

  const codeEl = (type: 'barcode' | 'qrcode', options: Record<string, unknown>) => ({
    options: { left: 20, top: 20, width: 160, height: 60, field: 'code', ...options },
    printElementType: { type },
  });
  const htmlOfCode = async (type: 'barcode' | 'qrcode', options: Record<string, unknown>, code: string) => {
    const res = await layoutTemplate(panel([codeEl(type, options)]), { code });
    return res.pages[0]!.elements[0]!.html;
  };

  it('默认空串回落正确：条码→code128、二维码→正方形 QR（不是一维码）', async () => {
    const b = await htmlOfCode('barcode', {}, 'HP-0001');
    expect(b).toContain('<svg');
    expect(b).not.toContain('此格式不支持该文本');
    const q = await htmlOfCode('qrcode', {}, 'https://example.com/a');
    expect(q).toContain('<svg');
    expect(q).not.toContain('二维码生成失败');
    const vb = q.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)/);
    expect(vb).not.toBeNull();
    expect(Number(vb![1]) / Number(vb![2])).toBeCloseTo(1, 0); // 正方形=真二维码
  });

  it('参照新增 bcid 真能编出 SVG（映射表生效）', async () => {
    // 每个符号用 bwip 官方样例文本，证明映射没回落成 code128
    const cases: Array<[string, string]> = [
      ['code39ext', 'CODE39 EXTENDED'],
      ['upce', '0123456'],
      ['code93', 'CODE93'],
      ['azteccode', 'This is an Aztec Code'],
      ['datamatrixrectangular', '01234567'],
    ];
    for (const [bcid, text] of cases) {
      const h = await htmlOfCode('barcode', { barcodeType: bcid }, text);
      expect(h, `${bcid} 应编出 SVG`).toContain('<svg');
      expect(h, `${bcid} 不应退回纯文本`).not.toContain('此格式不支持该文本');
    }
  });

  it('不接受 eclevel 的 2D 符号不会被容错率设置搞失败', async () => {
    // azteccode 传 eclevel 会抛 invalidOptionType —— 白名单应挡住
    const h = await htmlOfCode('qrcode', { qrcodeType: 'azteccode', qrCodeLevel: 2 }, 'Aztec sample');
    expect(h).toContain('<svg');
    expect(h).not.toContain('二维码生成失败');
  });
});

describe('跨引擎写出对齐（参照 big-cap value）', () => {
  it('barAutoWidth 面板写字符串不写 boolean（参照 getValue 返回 "true"/"false"）', () => {
    const c = controlOf('barcode', 'barAutoWidth');
    expect(c?.type).toBe('select');
    if (c?.type === 'select') {
      expect(c.valueType).toBeUndefined(); // 不设 boolean，否则写 true/false
      expect(c.options.map((o) => String(o.value))).toEqual(['', 'true', 'false']);
    }
  });

  it('text.barcodeMode 面板写参照大写 value', () => {
    const c = controlOf('text', 'barcodeMode');
    const vals = c && c.type === 'select' ? c.options.map((o) => String(o.value)) : [];
    for (const v of ['CODE128A', 'CODE128B', 'CODE128C', 'CODE39', 'EAN13', 'UPC', 'ITF', 'ITF14', 'MSI10', 'Pharmacode']) {
      expect(vals, `缺少 ${v}`).toContain(v);
    }
    expect(vals).not.toContain('code128a'); // 不再写小写
  });

  it('UPC（A）全角括号别名：渲染出 upca 而非回落 code128', () => {
    const value = '123456789012';
    const upcA = codeSvg(value, { symbology: 'UPC（A）' });
    const upca = codeSvg(value, { symbology: 'upca' });
    const code128 = codeSvg(value, { symbology: 'code128' });
    expect(upcA).toBeDefined();
    expect(upcA?.svg).toBe(upca?.svg);
    expect(upcA?.svg).not.toBe(code128?.svg);
  });
});
