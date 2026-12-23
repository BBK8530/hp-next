/**
 * golden 对比用的本工程浏览器入口。
 *
 * 为什么本工程也要进浏览器：判据是「同一份输入、两套代码各算一遍」，而**测量方式**
 * 本身就是结论的一部分。参照实现在 Chrome 里用真实 DOM 量行高，本工程若在 Node 里
 * 按字符类别估算，两者比的就不只是代码，还夹着「估算模型 vs 真实排版」的差异 ——
 * 于是同一台机器上 template1 会稳定地旧 4 页 / 新 3 页，永远关不上 G1 那条门。
 *
 * 放进同一块 Chrome 后，两边用的是同一套字体、同一个 px→pt 换算、同一次排版，
 * 页数与坐标才只反映代码差异。
 *
 * 这个文件由 `build-new.mjs` 打成 IIFE（全局 `HPGolden`），产物不入库。
 */
import { CanvasMeasurer, DomHtmlMeasurer, InlineRunner, type Template } from '@hp/core';
import { renderTemplate } from '@hp/render-html';
import '@hp/elements';

export interface GoldenBox {
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GoldenRender {
  ok: true;
  pages: number;
  /** 每页的元素几何（pt），与参照实现 HTML 里解析出来的是同一种测量方式 */
  boxes: GoldenBox[][];
  codeErrors: Array<{ key: string; prop: string; error: string }>;
  warnings: string[];
  html: string;
  /** BASE_CSS + 模板 extendCss：像素比对时必须一起注入，否则本工程没有绝对定位 */
  css: string;
}

/**
 * 同一次运行里现算一次本工程结果。
 *
 * 量测器与设计器完全一致（`CanvasMeasurer` + `DomHtmlMeasurer`），
 * 这样「golden 跑出来的结果」就是「用户实际看到的结果」，不会出现
 * 「测试环境算一套、真实渲染算另一套」的双标。
 */
export async function render(fixture: {
  json: Template;
  printData: Record<string, unknown>;
  extendCss?: string;
}): Promise<GoldenRender | { ok: false; error: string }> {
  try {
    const measurer = new CanvasMeasurer();
    // extendCss 在 fixture 顶层（extract-fixtures.mjs 从官方 demo 原样带出），
    // 不在 fixture.json 里。必须注入，否则表格量高时模板自带的 padding 不生效（template4 差 77pt）。
    // 保留 json 上的读取作备用，兼容把 extendCss 嵌进 json 的历史样本。
    const extendCss = fixture.extendCss ?? (fixture.json as Template & { extendCss?: string })?.extendCss;
    const htmlMeasurer = new DomHtmlMeasurer(extendCss);
    const res = await renderTemplate(fixture.json, fixture.printData, {
      runner: new InlineRunner(),
      measurer,
      htmlMeasurer,
      extendCss,
    });
    return {
      ok: true,
      pages: res.pages.length,
      boxes: res.pages.map((p) =>
        p.elements.map((e) => ({
          type: e.type,
          x: Number(e.x),
          y: Number(e.y),
          w: Number(e.w),
          h: Number(e.h),
        })),
      ),
      codeErrors: res.codeErrors,
      warnings: res.warnings,
      html: res.html,
      css: res.css,
    };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.stack ?? e) };
  }
}
