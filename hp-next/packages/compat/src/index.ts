/**
 * 兼容层：以常见调用形态暴露本工程的渲染能力。
 *
 * 只覆盖「代码模式」的核心链路——构造模板对象、渲染 HTML、打印、导出 PDF。
 * 内部全部委托给 core / render-html，不重复实现渲染逻辑，也不引入外部实现。
 *
 * 未覆盖的部分：设计器拖拽、jQuery 插件生态、代码式 addPrintPanel/addPrintText
 * 逐步构建模板。这些依赖参照实现的 DOM 与插件约定，不在本层范围内。
 */
import {
  layoutTemplate,
  type LegacyTemplate,
  type PrintData,
  type LayoutOptions,
} from '@hp/core';
import {
  renderHTML,
  printViaBrowser,
  renderPdf,
  renderVectorPdf,
  type PdfResult,
} from '@hp/render-html';
// 内置元素通过 defineElement 的模块副作用注册到默认注册表。
// 这里显式列出，确保打包时不会因未被引用而摇掉注册。
import {
  textElement,
  imageElement,
  longTextElement,
  tableElement,
  sealElement,
  pageNumberElement,
  barcodeElement,
  qrcodeElement,
  lineElement,
  vlineElement,
  rectElement,
  ovalElement,
  htmlElement,
} from '@hp/elements';

const BUILTIN_ELEMENTS = [
  textElement, imageElement, longTextElement, tableElement, sealElement,
  pageNumberElement, barcodeElement, qrcodeElement, lineElement, vlineElement,
  rectElement, ovalElement, htmlElement,
];
void BUILTIN_ELEMENTS;

/** 构造模板对象时可传的选项。 */
export interface PrintTemplateOptions extends LayoutOptions {
  /** 模板 JSON，与 render 用的是同一份格式，不经过转换层 */
  template?: LegacyTemplate;
  /** 打印数据 */
  data?: PrintData;
  /** 打印文档标题 */
  title?: string;
}

/**
 * 模板对象。构造时只存配置，渲染延迟到方法调用，
 * 便于同一份模板换数据重复打印。
 */
export class PrintTemplate {
  readonly template: LegacyTemplate;
  readonly data: PrintData;
  readonly options: PrintTemplateOptions;

  constructor(options: PrintTemplateOptions = {}) {
    this.template = options.template ?? { panels: [] };
    this.data = options.data ?? {};
    this.options = options;
  }

  /** 拿到布局结果（分页后的页面几何与元素）。 */
  async layout(): Promise<Awaited<ReturnType<typeof layoutTemplate>>> {
    return layoutTemplate(this.template, this.data, layoutOpts(this.options));
  }

  /** 渲染成可打印的 HTML 字符串。 */
  async getHtml(): Promise<string> {
    const result = await this.layout();
    return renderHTML(result.pages);
  }

  /** 返回模板 JSON 本身。输入输出同一份格式，没有转换层。 */
  getJson(): LegacyTemplate {
    return this.template;
  }

  /** 浏览器打印：隐藏 iframe 独立文档，不污染宿主样式。 */
  async print(data: PrintData = this.data): Promise<void> {
    const result = await layoutTemplate(this.template, data, layoutOpts(this.options));
    const first = result.pages[0];
    if (!first) throw new Error('print: 模板没有可打印的页面');
    await printViaBrowser({
      html: renderHTML(result.pages),
      widthPt: first.width,
      heightPt: first.height,
      title: this.options.title,
    });
  }

  /** 光栅 PDF（html2canvas 逐页截图）。 */
  async getPdf(data: PrintData = this.data): Promise<PdfResult> {
    const result = await layoutTemplate(this.template, data, layoutOpts(this.options));
    const first = result.pages[0];
    if (!first) throw new Error('getPdf: 模板没有可打印的页面');
    return renderPdf(renderHTML(result.pages), { widthPt: first.width, heightPt: first.height });
  }

  /** 矢量 PDF：文字可选中、可搜索。 */
  async getVectorPdf(data: PrintData = this.data): Promise<PdfResult> {
    const result = await layoutTemplate(this.template, data, layoutOpts(this.options));
    const first = result.pages[0];
    if (!first) throw new Error('getVectorPdf: 模板没有可打印的页面');
    return renderVectorPdf(renderHTML(result.pages), { widthPt: first.width, heightPt: first.height });
  }
}

/** 提取布局选项，排除模板对象自己持有的字段。 */
function layoutOpts(options: PrintTemplateOptions): LayoutOptions {
  const { template: _template, data: _data, title: _title, ...rest } = options;
  return rest;
}

/**
 * 命名空间入口：保留 init() 让既有调用链的形式一致。
 * 元素已由默认注册表提供，init() 无需再接 providers。
 */
export const hpNext = {
  init: () => undefined,
  PrintTemplate,
};

export default hpNext;
