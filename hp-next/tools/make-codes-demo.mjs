/**
 * 生成 codes-demo 样本：覆盖条码/二维码的细项属性。
 * 一次性脚本，产出 fixtures/templates/codes-demo.json。
 */
import { writeFileSync } from 'node:fs';

const t = (options) => ({ options, printElementType: { type: 'text', title: '文本' } });
const code = (type, options) => ({ options, printElementType: { type, title: type } });

const els = [];

// ---- 第 1 行：barWidth / barTextMode / barColor ----
els.push(t({ left: 20, top: 30, width: 130, height: 40, title: '123456789', textType: 'barcode', barWidth: 1 }));
els.push(t({ left: 160, top: 30, width: 130, height: 40, title: '123456789', textType: 'barcode', barWidth: 2 }));
els.push(t({ left: 300, top: 30, width: 130, height: 40, title: '123456789', textType: 'barcode', barTextMode: 'svg' }));
els.push(t({ left: 440, top: 30, width: 130, height: 40, title: '123456789', textType: 'barcode', barColor: '#c00000' }));

// ---- 第 2 行：barAutoWidth / hideTitle ----
// 声明只有 60pt，自然宽度约 156pt，打开自动增宽后应被撑开
els.push(t({ left: 20, top: 85, width: 60, height: 40, title: '123456789', textType: 'barcode', barAutoWidth: 'true' }));
els.push(t({ left: 160, top: 85, width: 130, height: 40, title: '123456789', textType: 'barcode', hideTitle: true }));

// ---- 第 3 行：qrCodeLevel 四档 ----
[0, 1, 2, 3].forEach((lv, i) => {
  els.push(t({ left: 20 + i * 80, top: 140, width: 60, height: 60, title: 'https://example.com/p', textType: 'qrcode', qrCodeLevel: lv }));
});

// ---- 第 4 行：独立 barcode 控件 ----
els.push(code('barcode', { left: 20, top: 215, width: 160, height: 45, title: '条形码', testData: 'HP-2026-0001', barcodeType: 'code128' }));
els.push(code('barcode', { left: 200, top: 215, width: 160, height: 45, title: '条形码', testData: 'HP-2026-0001', barcodeType: 'code128', hideTitle: true }));
els.push(code('barcode', { left: 380, top: 215, width: 160, height: 45, title: '条形码', testData: 'HP-2026-0001', barcodeType: 'code39', barColor: '#004080' }));

// ---- 第 5 行：独立 qrcode 控件 ----
els.push(code('qrcode', { left: 20, top: 275, width: 70, height: 70, title: '二维码', testData: 'https://example.com/q', qrcodeType: 'qrcode' }));
els.push(code('qrcode', { left: 110, top: 275, width: 70, height: 70, title: '二维码', testData: 'https://example.com/q', qrcodeType: 'qrcode', qrCodeLevel: 2, hideTitle: true }));

// ---- 第 6 行：upperCase 八档 ----
[0, 1, 2, 3, 4, 5, 6, 7].forEach((lv, i) => {
  els.push(
    t({
      left: 20 + (i % 2) * 280,
      top: 360 + Math.floor(i / 2) * 24,
      width: 260,
      height: 20,
      title: `档${lv}`,
      field: 'amount',
      upperCase: String(lv),
    }),
  );
});

// ---- 第 7 行：表格码列 ----
els.push({
  options: {
    left: 20,
    top: 470,
    width: 500,
    height: 120,
    field: 'rows',
    fontSize: 10,
    columns: [
      [
        { title: '条码（显示码值）', field: 'code', width: 180, checked: true, tableTextType: 'barcode', showCodeTitle: true },
        { title: '条码（不显示）', field: 'code2', width: 160, checked: true, tableTextType: 'barcode' },
        { title: '二维码', field: 'url', width: 160, checked: true, tableTextType: 'qrcode', tableQRCodeLevel: 2 },
      ],
    ],
  },
  printElementType: { type: 'table', title: '表格' },
});

const doc = {
  id: 'codes-demo',
  name: '条码细项',
  desc: '自造样本：barWidth / barColor / barTextMode / barAutoWidth / qrCodeLevel / upperCase / showCodeTitle / tableBarcodeMode',
  extendCss: '',
  json: {
    panels: [
      {
        index: 0,
        width: 210,
        height: 297,
        paperHeader: 0,
        paperFooter: 780,
        paperNumberLeft: 0,
        paperNumberTop: 0,
        printElements: els,
      },
    ],
  },
  printData: {
    amount: 10.8,
    rows: [
      { code: 'HP-2026-0001', code2: 'HP-2026-0002', url: 'https://example.com/1' },
      { code: 'HP-2026-0003', code2: 'HP-2026-0004', url: 'https://example.com/2' },
    ],
  },
};

writeFileSync(new URL('../fixtures/templates/codes-demo.json', import.meta.url), JSON.stringify(doc, null, 2) + '\n');
console.log('wrote codes-demo.json, elements =', els.length);
