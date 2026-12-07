import fs from 'node:fs/promises';
import { layoutTemplate, formatPageNumber, watermarkHtml, timeFormat, type LegacyTemplate } from '@hp/core';
import '@hp/elements';

console.log('页码格式:', formatPageNumber('第 ${paperNo} 页 / 共 ${paperCount} 页', 2, 7));
console.log('默认格式:', formatPageNumber(undefined, 3, 9));
console.log('简写格式:', formatPageNumber('paperNo of paperCount', 1, 4));
console.log('时间:', timeFormat(new Date(2026, 11, 7, 9, 5, 3), 'YYYY-MM-DD HH:mm:ss'));
console.log('水印存在:', !!watermarkHtml({ content: 'x' }), '| 空内容:', watermarkHtml({ content: '  ' }));

const fx = JSON.parse(await fs.readFile('fixtures/templates/deco-demo.json', 'utf8')) as {
  json: LegacyTemplate; printData: Record<string, unknown>;
};
const res = await layoutTemplate(fx.json, fx.printData);
console.log('页数:', res.pages.length, '警告:', res.warnings);
const pg = res.pages[0]!;
console.log('pageNumber/totalPages:', pg.pageNumber, pg.totalPages);
console.log('自动页码:', pg.elements.filter((e) => e.key.startsWith('paperNumber')).map((e) => e.html));
console.log('旋转元素:', pg.elements.filter((e) => e.rotate).map((e) => `${e.key}=${e.rotate}deg`));
console.log('水印长度:', (pg.watermark ?? '').length, '| 含 svg:', (pg.watermark ?? '').includes('data:image/svg'));
