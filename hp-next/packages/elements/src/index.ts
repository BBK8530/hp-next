/**
 * 内置元素集合。
 * 引入即注册 —— 也可以按需只引 `text` / `seal`，摇树友好。
 */
export { textElement } from './text.js';
export { sealElement } from './seal.js';
export { longTextElement } from './longtext.js';
export { tableElement } from './table.js';
export { pageNumberElement } from './page-number.js';
export { barcodeElement, qrcodeElement } from './code-elements.js';
export { codeSvg, ecLevelOf, isMatrixCode } from './codes.js';
export { renderCodeView, isAutoWidth } from './code-view.js';
export { applyUpperCase, isUpperCaseMode } from './uppercase.js';
export {
  imageElement,
  lineElement,
  vlineElement,
  rectElement,
  ovalElement,
  htmlElement,
} from './basics.js';
