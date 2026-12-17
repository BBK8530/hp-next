# hp-next-print

模板驱动的打印模板引擎与可视化设计器，适用于业务单据、标签、票据等场景：用一份模板 JSON 描述纸张、元素与数据绑定，在浏览器内完成模板设计、分页排版、浏览器打印，以及光栅 / 文字可选中矢量 PDF 导出。

- **纯前端**：排版、分页、条码生成与 PDF 导出都在浏览器或 Node 内完成，不依赖服务端排版服务。
- **模板即数据**：模板 JSON 保持 `panels → printElements → options / printElementType` 结构，与 `vue-plugin-hiprint` / `electron-hiprint` 的存量模板互通。
- **可扩展**：用 `defineElement({ ... })` 注册自定义元素，一份 schema 同时驱动属性面板与渲染行为。
- **单一入口**：只发布一个 ESM 入口，设计器通过 `designer` 命名空间导出。

> 项目仍在开发阶段，尚未在生产环境实测；接口、属性与内部实现后续可能调整。

## 安装

```bash
npm install hp-next-print
```

要求 Node.js >= 18，包为 ESM（仅支持 `import`）。安装时会一并装好运行依赖：

- `bwip-js`：条形码 / 二维码编码
- `nzh`：中文大写金额
- `html2canvas`：光栅 PDF
- `jspdf`：PDF 封装

仅生成 HTML 的渲染函数可在 Node.js 中运行；浏览器打印与 PDF 导出相关 API 需要浏览器环境。

## 快速开始

```js
import { renderTemplate } from 'hp-next-print';

const template = {
  panels: [
    {
      width: 210,
      height: 297,
      paperNumberFormat: '第${paperNo}页/共${paperCount}页',
      printElements: [
        {
          printElementType: { type: 'text' },
          options: {
            left: 20,
            top: 20,
            width: 300,
            height: 20,
            field: 'title',
            testData: '示例文本',
            fontSize: 14,
          },
        },
      ],
    },
  ],
};

const { html, css, pages } = await renderTemplate(template, { title: '发货单' });
// html 为页面结构，css 为基础样式，pages 为分页结果
```

集成设计器：

```js
import { defineElement, designer } from 'hp-next-print';

const d = designer.createDesigner({ /* 宿主容器等配置 */ });
```

## 导出说明

- 顶层导出：模板模型与布局（`layoutTemplate`、`renderTemplate`）、HTML 渲染（`renderHTML`、`renderPage`、`BASE_CSS`）、打印与 PDF（`printViaBrowser`、`renderPdf`、`downloadPdf`、`renderVectorPdf`、`downloadVectorPdf`）、自定义元素（`defineElement`、`ElementRegistry`、`defaultRegistry`）、内置元素与单位换算等。
- 设计器导出：`designer` 命名空间（`createDesigner`、命令类、`PAPER_PRESETS` 等）。
- 产物仅声明 `"."` 一个导出路径；不支持 `hp-next-print/designer` 等子路径导入。

## 仓库与文档

源码、开发说明与完整使用指南见仓库：<https://github.com/BBK8530/hp-next>

仓库内文档：

- `docs/usage.html` — 使用指南
- `docs/property-handbook.html` — 属性速查手册
- `docs/development.html` — 开发上手

## 许可

MIT
