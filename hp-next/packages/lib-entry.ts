/**
 * 可发布库的统一入口。
 *
 * 把四个内部包收敛成单一导出面，外部安装后从一个入口取用：
 *   - core：模板模型、布局、测量、单位、代码型属性编译
 *   - elements：13 个内置元素定义与条码工具
 *   - render-html：HTML 渲染、打印、光栅/矢量 PDF
 *   - designer：设计器挂载入口与工具栏样式
 *
 * 内部包之间的 @hp/* 边界在打包时消除，产物不暴露内部包结构。
 */
export * from './core/src/index.js';
export * from './elements/src/index.js';
export * from './render-html/src/index.js';

// 设计器入口与 core/render-html 存在同名导出（如类型 CSS 常量），
// 用命名空间收敛，避免顶层冲突；同时保持按需引入的路径稳定。
export * as designer from './designer/src/index.js';
export * as compat from './compat/src/index.js';
