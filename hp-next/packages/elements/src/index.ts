/**
 * 内置元素集合。
 * 引入即注册 —— 也可以按需只引 `text` / `seal`，摇树友好。
 *
 * 参照侧属性在这里统一注入各元素 schema：注入修改的是注册表中的同一份定义，
 * 因此设计器面板与属性清单读到的是同一批属性。
 */
import type { ElementDefinition } from '@hp/core';
import { compatSchema } from './compat-schema.js';
import { textElement } from './text.js';
import { sealElement } from './seal.js';
import { longTextElement } from './longtext.js';
import { tableElement } from './table.js';
import { pageNumberElement } from './page-number.js';
import { barcodeElement, qrcodeElement } from './code-elements.js';
import {
  imageElement,
  lineElement,
  vlineElement,
  rectElement,
  ovalElement,
  htmlElement,
} from './basics.js';

const BUILTINS: ElementDefinition[] = [
  textElement, sealElement, longTextElement, tableElement, pageNumberElement,
  barcodeElement, qrcodeElement, imageElement, lineElement, vlineElement,
  rectElement, ovalElement, htmlElement,
];
for (const def of BUILTINS) {
  if (def.schema) def.schema = compatSchema(def.type, def.schema);
}

export {
  textElement,
  sealElement,
  longTextElement,
  tableElement,
  pageNumberElement,
  barcodeElement,
  qrcodeElement,
  imageElement,
  lineElement,
  vlineElement,
  rectElement,
  ovalElement,
  htmlElement,
};
export { codeSvg, ecLevelOf, isMatrixCode } from './codes.js';
export { renderCodeView, isAutoWidth } from './code-view.js';
export { applyUpperCase, isUpperCaseMode } from './uppercase.js';
