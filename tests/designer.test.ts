/**
 * 设计器第一版垂直切片测试。
 *
 * 纯逻辑层（文档 / 命令栈 / 视口 / 单元素渲染）不依赖 DOM，Node 里可直接测。
 * 覆盖：拖入新增、删除、撤销重做、连续操作合并、吸附、schema 无关的新元素渲染。
 */
import { describe, it, expect } from 'vitest';
import {
  defaultRegistry,
  defineElement,
  layoutTemplate,
  type Template,
  type PrintElement,
} from '@hp/core';
import '@hp/elements';
import {
  AddElementCommand,
  CommandStack,
  DeleteElementCommand,
  DeleteElementsCommand,
  DesignerDocument,
  MoveCommand,
  SetOptionCommand,
  SetGroupFieldsCommand,
  ReorderElementCommand,
  MultiMoveCommand,
  MultiSetOptionCommand,
  CopyElementsCommand,
  ReplaceDocumentCommand,
  SetPaperCommand,
  RotatePaperCommand,
  RotateCommand,
  AddPanelCommand,
  RemovePanelCommand,
  SetPanelOptionsCommand,
  SetWillOutOfBoundsCommand,
  SetZoomCommand,
  SetGuidesCommand,
  isDraggable,
  elementsInMarquee,
  withinPaper,
  settleRect,
  clampGroupDelta,
  clampLineTop,
  resizeRotatedRect,
  quantizeRotatedResize,
  clampRotatedRectToPaper,
  settleRotatedMove,
  settleRotatedResize,
  rotationFitsPaper,
  clampRotationToPaper,
  rotatedHandleCursor,
  dragAxisOf,
  constrainDelta,
  SetColumnOptionCommand,
  SetColumnsCommand,
  insertTableColumn,
  deleteTableColumn,
  countLeafColumns,
  isFullRowNode,
  hintOf,
  COLUMN_PROPS_SCHEMA,
  boundsOf,
  alignRects,
  distributeRects,
  spaceRects,
  applySchemaOverride,
  snapRect,
  snapResizeRect,
  pxToPt,
  ptToPx,
  renderDesignElement,
  writeBackAutoWidth,
  fitImageSize,
  outputMimeOf,
  DEFAULT_MAX_EDGE,
  handlesForType,
  normalizeFields,
  matchPaperPreset,
  orientedPaper,
  codeChangeError,
  optionTargetOf,
} from '@hp/designer';
import { tableElement } from '@hp/elements';
import type { Rect } from '@hp/designer';
import { marqueeLockedMarkup } from '../packages/designer/src/canvas.js';

const emptyTpl = (): Template => ({
  panels: [{ width: 210, height: 297, printElements: [] }],
});

function makeDoc(tpl = emptyTpl()) {
  const doc = new DesignerDocument({ container: null as never, template: tpl }, defaultRegistry);
  const stack = new CommandStack(doc);
  return { doc, stack };
}

describe('设计器文档与命令栈', () => {
  it('拖入新增元素 -> 写进模板 panels -> 可序列化', () => {
    const { doc, stack } = makeDoc();
    const panel = doc.panelAt(0)!;
    const el = {
      options: { left: 10, top: 20, width: 100, height: 40 },
      printElementType: { type: 'text', title: '文本' },
    };
    stack.execute(new AddElementCommand(doc, panel, el));
    expect(doc.panels[0]!.printElements).toHaveLength(1);
    expect(doc.panels[0]!.printElements![0]).toBe(el);
    const json = JSON.parse(doc.toJSON()) as Template;
    expect(json.panels[0]!.printElements![0]!.printElementType.type).toBe('text');
  });

  it('删除 + 撤销：元素对象引用恢复到原位置，不因增删漂移', () => {
    const { doc, stack } = makeDoc();
    const panel = doc.panelAt(0)!;
    const a = { options: { left: 0 }, printElementType: { type: 'text' } };
    const b = { options: { left: 50 }, printElementType: { type: 'text' } };
    const c = { options: { left: 100 }, printElementType: { type: 'text' } };
    stack.execute(new AddElementCommand(doc, panel, a));
    stack.execute(new AddElementCommand(doc, panel, b));
    stack.execute(new AddElementCommand(doc, panel, c));

    stack.execute(new DeleteElementCommand(doc, panel, b));
    expect(panel.printElements).toEqual([a, c]);
    stack.undo();
    expect(panel.printElements).toEqual([a, b, c]);
    stack.redo();
    expect(panel.printElements).toEqual([a, c]);
  });

  it('元素列表调序：前移/后移交换数组位置，撤销按原下标还原', () => {
    const { doc, stack } = makeDoc();
    const panel = doc.panelAt(0)!;
    const [a, b, c] = [0, 1, 2].map((i) => ({
      options: { left: i * 20 },
      printElementType: { type: 'text' },
    }));
    panel.printElements = [a!, b!, c!];

    stack.execute(new ReorderElementCommand(doc, panel, c!, -1));
    expect(panel.printElements).toEqual([a, c, b]);
    stack.undo();
    expect(panel.printElements).toEqual([a, b, c]);

    stack.execute(new ReorderElementCommand(doc, panel, a!, 1));
    expect(panel.printElements).toEqual([b, a, c]);
    stack.undo();
    expect(panel.printElements).toEqual([a, b, c]);

    // 边界不动，也不产生多余历史
    stack.execute(new ReorderElementCommand(doc, panel, a!, -1));
    expect(panel.printElements).toEqual([a, b, c]);
  });

  it('批量删除 DeleteElementsCommand：一条命令删除多个元素，一次撤销按原顺序全部恢复', () => {
    const { doc, stack } = makeDoc();
    const panel = doc.panelAt(0)!;
    const [a, b, c, d] = [0, 1, 2, 3].map((i) => ({
      options: { left: i * 20 },
      printElementType: { type: 'text' },
    }));
    panel.printElements = [a!, b!, c!, d!];
    stack.execute(new DeleteElementsCommand(doc, [
      { panel, element: b! },
      { panel, element: d! },
    ]));
    expect(panel.printElements).toEqual([a, c]);
    // 只撤一次：全部恢复且保持原数组顺序，不是逐个恢复
    stack.undo();
    expect(panel.printElements).toEqual([a, b, c, d]);
    stack.redo();
    expect(panel.printElements).toEqual([a, c]);
    stack.undo();
    expect(panel.printElements).toEqual([a, b, c, d]);
  });

  it('批量删除跨面板：undo 各自插回原下标', () => {
    const { doc, stack } = makeDoc({
      panels: [
        { width: 210, height: 297, printElements: [{ options: { title: 'p0a' }, printElementType: { type: 'text' } }, { options: { title: 'p0b' }, printElementType: { type: 'text' } }] },
        { width: 210, height: 297, printElements: [{ options: { title: 'p1a' }, printElementType: { type: 'text' } }, { options: { title: 'p1b' }, printElementType: { type: 'text' } }] },
      ],
    });
    const p0 = doc.panelAt(0)!;
    const p1 = doc.panelAt(1)!;
    const [p0a, p0b] = p0.printElements!;
    const [p1a, p1b] = p1.printElements!;
    stack.execute(new DeleteElementsCommand(doc, [
      { panel: p0, element: p0a! },
      { panel: p1, element: p1b! },
    ]));
    expect(p0.printElements).toEqual([p0b]);
    expect(p1.printElements).toEqual([p1a]);
    stack.undo();
    expect(p0.printElements).toEqual([p0a, p0b]);
    expect(p1.printElements).toEqual([p1a, p1b]);
  });

  it('连续移动合并成一条命令：一次撤销回到起点', () => {
    const { doc, stack } = makeDoc();
    const el = { options: { left: 0, top: 0, width: 20, height: 10 }, printElementType: { type: 'text' } };
    doc.panelAt(0)!.printElements!.push(el);
    stack.execute(new MoveCommand(doc, el, { left: 0, top: 0, width: 20, height: 10 }, { left: 10, top: 0, width: 20, height: 10 }));
    stack.execute(new MoveCommand(doc, el, { left: 10, top: 0, width: 20, height: 10 }, { left: 20, top: 0, width: 20, height: 10 }));
    expect(el.options.left).toBe(20);
    stack.undo();
    expect(el.options.left).toBe(0); // 回到最初的 0，而不是 10
  });

  it('SetOptionCommand 属性写回 options，撤销恢复；代码属性不误删', () => {
    const { doc, stack } = makeDoc();
    const el = {
      options: { left: 0, formatter: 'return "x"' },
      printElementType: { type: 'text' },
    };
    doc.panelAt(0)!.printElements!.push(el);
    stack.execute(new SetOptionCommand(doc, el, 'left', 0, 30));
    expect(el.options.left).toBe(30);
    expect(el.options.formatter).toBe('return "x"');
    stack.undo();
    expect(el.options.left).toBe(0);
    expect(el.options.formatter).toBe('return "x"');
  });

  it('code 控件校验：空串/纯空格可写回（清空格式化函数），非法代码拦截，合法函数放行', () => {
    // 空串过去会被 compileSync('') 报 empty source 拦住，导致格式化函数删不掉。
    expect(codeChangeError('')).toBeNull();
    expect(codeChangeError('   \n  ')).toBeNull();
    // 合法的函数/表达式放行（compileSync 包装成 return (...)，裸 return 反而是语法错误）
    expect(codeChangeError('function () { return "x" }')).toBeNull();
    expect(codeChangeError('(value) => value + 1')).toBeNull();
    expect(codeChangeError('{ color: "red" }')).toBeNull();
    // 语法错误仍拦截
    expect(codeChangeError('function (')).not.toBeNull();
  });

  it('代码型属性读写位置：options 有值优先 options（template7 的合并函数显示）', () => {
    // template7/template3 把 rowsColumnsMerge 写在 options；只认 printElementType 会
    // 既显示不出来、改了也不生效（渲染侧 options 优先）。
    const tpl7 = {
      options: { rowsColumnsMerge: '(row) => [1, 1]', groupFormatter: '(g) => "G"' },
      printElementType: { type: 'table' },
    };
    expect(optionTargetOf(tpl7, 'rowsColumnsMerge')).toBe('options');
    expect(optionTargetOf(tpl7, 'groupFormatter')).toBe('options');

    // group-demo：groupFields 在 printElementType，groupFormatter 在 options，各读各的
    const demo = {
      options: { groupFormatter: '(g) => "G"' },
      printElementType: { type: 'table', groupFields: ['g'] },
    };
    expect(optionTargetOf(demo, 'groupFields')).toBe('typeOptions');
    expect(optionTargetOf(demo, 'groupFormatter')).toBe('options');

    // 两边都没有落到 typeOptions（设计器新建元素的旧约定）
    const fresh = { options: {}, printElementType: { type: 'table' } };
    expect(optionTargetOf(fresh, 'rowsColumnsMerge')).toBe('typeOptions');

    // 普通属性永远读写 options
    expect(optionTargetOf(tpl7, 'formatter')).toBe('options');
  });

  it('toJSON 不带设计器私有字段，元素 key 不写进模板', () => {
    const { doc } = makeDoc();
    const el = { options: { left: 1 }, printElementType: { type: 'text' } };
    doc.panelAt(0)!.printElements!.push(el);
    doc.keyOf(el); // 分配稳定 key
    const json = doc.toJSON();
    expect(json).not.toContain('"key"');
    expect(json).not.toContain('"e1"');
  });
});

describe('视口换算与吸附', () => {
  it('pt <-> px 往返一致（96dpi）', () => {
    const px = ptToPx(100, 1);
    expect(pxToPt(px, 1)).toBeCloseTo(100, 6);
  });

  it('拖动靠近另一元素时吸附到中线', () => {
    const other = { left: 100, top: 100, width: 100, height: 50 }; // 中线 x=150
    const moving = { left: 48.5, top: 300, width: 20, height: 10 }; // 右边缘 68.5
    // 构造一个正好离某条目标线 2pt 的候选：让 moving 左边 = 98
    const cand = { ...moving, left: 98 }; // 距 other.left=100 差 2
    const r = snapRect(cand, [other], { width: 595, height: 842 }, 3);
    expect(r.left).toBe(100);
    expect(r.guides.some((g) => g.axis === 'x' && g.pos === 100)).toBe(true);
  });

  it('拖动时水平中线对齐另一元素的水平中线', () => {
    const other = { left: 100, top: 100, width: 100, height: 50 }; // x 中线 = 150
    const r = snapRect({ left: 142, top: 300, width: 20, height: 10 }, [other], { width: 595, height: 842 }, 3);
    expect(r.left).toBe(140);
    expect(r.guides.some((g) => g.axis === 'x' && g.pos === 150)).toBe(true);
  });

  it('拖动时垂直中线对齐另一元素的垂直中线', () => {
    const other = { left: 100, top: 100, width: 100, height: 50 }; // y 中线 = 125
    const r = snapRect({ left: 300, top: 118, width: 20, height: 10 }, [other], { width: 595, height: 842 }, 3);
    expect(r.top).toBe(120);
    expect(r.guides.some((g) => g.axis === 'y' && g.pos === 125)).toBe(true);
  });

  it('snapRect 滞回：进入阈值内吸附，拉开到释放阈值内保持，超过释放阈值才松开', () => {
    const other = { left: 100, top: 100, width: 100, height: 50 };
    const canvas = { width: 595, height: 842 };
    const state = {};
    const opts = { releaseThreshold: 9, state };
    // 左边距 100 为 2.5pt：进入阈值 3 内 → 吸附到 100
    const a = snapRect({ left: 97.5, top: 300, width: 30, height: 10 }, [other], canvas, 3, opts);
    expect(a.left).toBe(100);
    expect(a.guides.some((g) => g.axis === 'x' && g.pos === 100)).toBe(true);
    // 拉到距 100 为 6pt：超出进入阈值 3，但在释放阈值 9 内 → 继续吸附
    const b = snapRect({ left: 94, top: 300, width: 30, height: 10 }, [other], canvas, 3, opts);
    expect(b.left).toBe(100);
    // 拉到距 100 为 10pt：超过释放阈值 → 松开，不吸附
    const c = snapRect({ left: 90, top: 300, width: 30, height: 10 }, [other], canvas, 3, opts);
    expect(c.left).toBe(90);
    expect(c.guides.filter((g) => g.axis === 'x')).toHaveLength(0);
    // 松开后回到距 6pt：不会立刻重新吸上，需要重新进到 3pt 内
    const d = snapRect({ left: 94, top: 300, width: 30, height: 10 }, [other], canvas, 3, opts);
    expect(d.left).toBe(94);
  });

  it('snapResizeRect 滞回：被拖边吸附后需拉开到释放阈值才松开', () => {
    const others = [{ left: 200, top: 300, width: 10, height: 10 }];
    const canvas = { width: 595, height: 842 };
    const state = {};
    const opts = { releaseThreshold: 9, state };
    // 拖右边：right=197.5 距 200 为 2.5pt → 吸到 200
    const a = snapResizeRect({ left: 100, top: 300, width: 97.5, height: 20 }, 'e', others, canvas, 3, opts);
    expect(a.left + a.width).toBe(200);
    // right=194 距 200 为 6pt：释放阈值内 → 仍吸在 200
    const b = snapResizeRect({ left: 100, top: 300, width: 94, height: 20 }, 'e', others, canvas, 3, opts);
    expect(b.left + b.width).toBe(200);
    // right=190 距 200 为 10pt：超过释放阈值 → 松开
    const c = snapResizeRect({ left: 100, top: 300, width: 90, height: 20 }, 'e', others, canvas, 3, opts);
    expect(c.width).toBe(90);
    expect(c.guides.filter((g) => g.axis === 'x')).toHaveLength(0);
    // 松开后回到 6pt 不重新吸附
    const d = snapResizeRect({ left: 100, top: 300, width: 94, height: 20 }, 'e', others, canvas, 3, opts);
    expect(d.width).toBe(94);
  });

  it('距离超过阈值不吸附', () => {
    const other = { left: 200, top: 200, width: 100, height: 50 };
    const cand = { left: 100, top: 100, width: 20, height: 10 };
    const r = snapRect(cand, [other], { width: 595, height: 842 }, 3);
    expect(r.left).toBe(100);
    expect(r.guides).toHaveLength(0);
  });

  // —— 画布边缘"同侧配对"：不能让中线/对边吸附到画布边界，把元素拽出画布 ——
  const canvas = { width: 595, height: 842 };

  it('元素中线靠近画布左边缘：不吸附，元素不被拽出画布', () => {
    // 宽 200，中线 = -98 + 100 = 2，距画布左边缘 0 只有 2pt。
    // 旧实现会把中线吸到 0 → left=-100，整个元素几乎完全出画布。
    const r = snapRect({ left: -98, top: 300, width: 200, height: 20 }, [], canvas, 3);
    expect(r.left).toBe(-98);
    expect(r.guides).toHaveLength(0);
  });

  it('元素中线靠近画布右边缘：不吸附', () => {
    // 中线 = 595-102+100 = 593，距右边缘 595 为 2pt。
    const r = snapRect({ left: canvas.width - 102, top: 300, width: 200, height: 20 }, [], canvas, 3);
    expect(r.left).toBe(canvas.width - 102);
  });

  it('元素底边靠近画布上边缘 / 顶边靠近下边缘：不吸附出界', () => {
    // 底边 = -18+20 = 2，距上边缘 2pt；旧实现 top → -20。
    const top = snapRect({ left: 300, top: -18, width: 100, height: 20 }, [], canvas, 3);
    expect(top.top).toBe(-18);
    // 顶边 = 842-2 = 840，距下边缘 2pt；旧实现 top → 842（整块在画布外）。
    const bottom = snapRect({ left: 300, top: canvas.height - 2, width: 100, height: 20 }, [], canvas, 3);
    expect(bottom.top).toBe(canvas.height - 2);
  });

  it('同侧边缘仍正确吸附画布边界，中线仍可居中', () => {
    // 左边缘贴左边界
    expect(snapRect({ left: 2, top: 300, width: 100, height: 20 }, [], canvas, 3).left).toBe(0);
    // 右边缘贴右边界
    expect(snapRect({ left: canvas.width - 102, top: 300, width: 100, height: 20 }, [], canvas, 3).left)
      .toBe(canvas.width - 100);
    // 中线居中
    const center = snapRect({ left: canvas.width / 2 - 52, top: 300, width: 100, height: 20 }, [], canvas, 3);
    expect(center.left + 100 / 2).toBeCloseTo(canvas.width / 2, 6);
  });
});

describe('resize 吸附：锚定对边，位置不漂移', () => {
  const canvas = { width: 595, height: 842 };

  it('拖右下角(se)：left/top 固定，只吸附右边和下边', () => {
    const moved = { left: 100, top: 100, width: 250, height: 120 }; // 右边 350 / 下边 220
    // 参考线 x=352/y=222 命中右/下边；x=102/y=102 靠近锚定边但不得生效
    const others = [
      { left: 352, top: 222, width: 1, height: 1 },
      { left: 102, top: 102, width: 1, height: 1 },
    ];
    const r = snapResizeRect(moved, 'se', others, canvas, 3);
    expect(r.left).toBe(100); // 锚定边不动，不被 x=102 吸走
    expect(r.top).toBe(100);
    expect(r.width).toBe(352 - 100); // 吸附右边到 352
    expect(r.height).toBe(222 - 100); // 吸附下边到 222
    expect(r.guides.some((g) => g.axis === 'x' && g.pos === 352)).toBe(true);
    expect(r.guides.some((g) => g.axis === 'y' && g.pos === 222)).toBe(true);
  });

  it('拖右边(e)：left 固定，锚定边附近的参考线不得平移盒子', () => {
    // 参考线 x=102（距 left=100 为 2）——旧的 snapRect 会误吸 left
    const others = [{ left: 102, top: 300, width: 5, height: 5 }];
    const moved = { left: 200, top: 300, width: 130, height: 40 };
    const r = snapResizeRect(moved, 'e', others, canvas, 3);
    expect(r.left).toBe(200);
    expect(r.top).toBe(300);
    expect(r.width).toBe(130); // 右边 330 附近无线，不吸附
    expect(r.guides).toHaveLength(0);
  });

  it('拖下边(s)：top 固定，不被 top 附近的参考线平移', () => {
    const others = [{ left: 200, top: 302, width: 5, height: 5 }];
    const moved = { left: 200, top: 300, width: 100, height: 70 };
    const r = snapResizeRect(moved, 's', others, canvas, 3);
    expect(r.top).toBe(300);
    expect(r.height).toBe(70);
    expect(r.guides).toHaveLength(0);
  });

  it('拖左上(nw)：right/bottom 固定，吸附左边和上边', () => {
    // right=300、bottom=250 固定；参考线 x=102、y=102 距当前 left/top=100 为 2
    const others = [{ left: 102, top: 102, width: 1, height: 1 }];
    const moved = { left: 100, top: 100, width: 200, height: 150 };
    const r = snapResizeRect(moved, 'nw', others, canvas, 3);
    expect(r.left).toBe(102);
    expect(r.left + r.width).toBe(300); // 右边锚定
    expect(r.top).toBe(102);
    expect(r.top + r.height).toBe(250); // 下边锚定
  });

  it('拖左边(w)：right 固定', () => {
    const moved = { left: 100, top: 100, width: 200, height: 100 };
    const r = snapResizeRect(moved, 'w', [], canvas, 3);
    expect(r.left + r.width).toBe(300);
  });

  it('拖上边(n)：bottom 固定', () => {
    const moved = { left: 100, top: 100, width: 200, height: 100 };
    const r = snapResizeRect(moved, 'n', [], canvas, 3);
    expect(r.top + r.height).toBe(200);
  });

  it('吸附不会把尺寸压到小于最小 8pt', () => {
    // 参考线 x=299 距右边 300 为 1，但左边 298 —— 吸附后宽度仍需 >= 8
    const moved = { left: 298, top: 100, width: 2, height: 100 };
    const r = snapResizeRect(moved, 'e', [{ left: 299, top: 0, width: 1, height: 1 }], canvas, 3);
    expect(r.width).toBeGreaterThanOrEqual(8);
    expect(r.left).toBe(298);
  });

  // —— resize 画布边缘"同侧配对"：拖左边只吸左边界，拖右边只吸右边界 ——
  it('拖左边( w )：左边靠画布右边缘时不吸附，不把元素拉长到画布外', () => {
    // left=593 距右边缘 595 为 2pt；旧实现把 left 吸到 W，宽度异常拉长。
    const r = snapResizeRect({ left: canvas.width - 2, top: 300, width: 100, height: 20 }, 'w', [], canvas, 3);
    expect(r.left).toBe(canvas.width - 2);
    expect(r.left + r.width).toBe(canvas.width + 98); // right 锚定不变
  });

  it('拖右边( e )：右边靠画布左边缘时不吸附，不把宽度压到最小', () => {
    // right = -100+102 = 2，距左边缘 2pt；旧实现把 right 吸到 0。
    const r = snapResizeRect({ left: -100, top: 300, width: 102, height: 20 }, 'e', [], canvas, 3);
    expect(r.width).toBe(102);
  });

  it('resize 同侧边缘仍正确吸附画布边界', () => {
    // 拖左边贴左边界：left=2 → 0，right 固定
    const w = snapResizeRect({ left: 2, top: 100, width: 300, height: 20 }, 'w', [], canvas, 3);
    expect(w.left).toBe(0);
    expect(w.left + w.width).toBe(302);
    // 拖右边贴右边界：right=W-2 → W，left 固定
    const e = snapResizeRect({ left: 100, top: 100, width: canvas.width - 102, height: 20 }, 'e', [], canvas, 3);
    expect(e.left + e.width).toBe(canvas.width);
    expect(e.left).toBe(100);
  });
});

describe('新元素注册即可被设计器渲染（验收点）', () => {
  it('注册一个自定义元素后，单元素渲染不需要改设计器代码', async () => {
    defineElement({
      type: '__test_custom',
      name: '测试自定义',
      group: '自定义',
      defaultSize: { width: 60, height: 30 },
      defaultOptions: { label: 'hi' },
      render(ctx) {
        return { html: `<span>${String(ctx.options.label)}</span>` };
      },
    });
    expect(defaultRegistry.has('__test_custom')).toBe(true);
    const def = defaultRegistry.get('__test_custom')!;
    expect(def.defaultSize).toEqual({ width: 60, height: 30 });

    // 画布拖入时读 defaultSize 造外框，不写死任何尺寸
    const size = def.defaultSize!;
    const el = {
      options: { left: 0, top: 0, width: size.width, height: size.height, label: 'hi' },
      printElementType: { type: '__test_custom' },
    };
    expect(el.options.width).toBe(60);
    expect(el.options.height).toBe(30);
  });
});

describe('内置元素的设计器元数据规则', () => {
  // 设计器通用性的前提：每种元素都得有 name / schema（哪怕平铺），
  // 否则属性面板只剩公共布局组，用户无法编辑该元素特有属性。
  // 曾漏掉 vline/rect/oval 的 schema，这里钉死防回归。
  const TYPES = [
    'text', 'seal', 'longText', 'table',
    'barcode', 'qrcode', 'image', 'hline', 'vline', 'rect', 'oval', 'html',
  ];

  for (const type of TYPES) {
    it(`${type} 具备 name + schema（属性面板可编辑）`, () => {
      const def = defaultRegistry.get(type);
      expect(def, `注册表缺少 ${type}`).toBeDefined();
      expect(def!.name, `${type} 缺少 name`).toBeTruthy();
      expect(def!.schema, `${type} 缺少 schema，属性面板会空白`).toBeDefined();
      expect(def!.schema!.length, `${type} schema 为空`).toBeGreaterThan(0);
    });
  }

  /** 递归收集 schema 里的 field key（穿过 group 与 tabs） */
  const fieldKeys = (type: string): string[] => {
    const out: string[] = [];
    const walk = (nodes: import('@hp/core').SchemaNode[]) => {
      for (const n of nodes) {
        if (n.kind === 'field') out.push(n.key);
        else if (n.kind === 'group') walk(n.children);
        else if (n.kind === 'tabs') for (const t of n.children) walk(t.children);
      }
    };
    walk(defaultRegistry.get(type)!.schema ?? []);
    return out;
  };

  /** 递归找某 key 的 control（穿过 group 与 tabs） */
  const controlOf = (type: string, key: string): import('@hp/core').Control | undefined => {
    let found: import('@hp/core').Control | undefined;
    const walk = (nodes: import('@hp/core').SchemaNode[]) => {
      for (const n of nodes) {
        if (found) return;
        if (n.kind === 'field' && n.key === key) found = n.control;
        else if (n.kind === 'group') walk(n.children);
        else if (n.kind === 'tabs') for (const t of n.children) walk(t.children);
      }
    };
    walk(defaultRegistry.get(type)!.schema ?? []);
    return found;
  };
  const selectValues = (type: string, key: string): string[] => {
    const c = controlOf(type, key);
    return c && c.type === 'select' ? c.options.map((o) => String(o.value)) : [];
  };

  it('groupFields 是通用下拉多选：source=columns、labelMode=both、带占位文案', () => {
    const c = controlOf('table', 'groupFields');
    expect(c?.type).toBe('field-multi-select');
    if (c?.type === 'field-multi-select') {
      expect(c.source).toBe('columns');
      expect(c.labelMode).toBe('both');
      expect(c.placeholder).toBeTruthy();
    }
  });

  it('长文本档位与参照对齐：每行缩进 6~36（41 档）、左右对齐含默认与两端', () => {
    const indents = selectValues('longText', 'longTextIndent');
    expect(indents[0]).toBe(''); // 默认
    expect(indents.length).toBe(42); // 默认 + 41 档
    expect(indents[1]).toBe('6');
    expect(indents[indents.length - 1]).toBe('36');
    expect(indents).toContain('20.25'); // 参照 6+0.75n 序列含 20.25（手册 H-12 的「20pt」近似值）
    expect(selectValues('longText', 'textAlign')).toEqual(['', 'left', 'center', 'right', 'justify']);
  });

  it('表格字体行高档位与共享档一致（6~36，41 档）', () => {
    const vals = selectValues('table', 'lineHeight');
    expect(vals.length).toBe(42);
    expect(vals[1]).toBe('6');
    expect(vals[vals.length - 1]).toBe('36');
  });

  it('形状元素暴露边框属性，rect/oval 还暴露填充色', () => {
    for (const t of ['hline', 'vline', 'rect', 'oval']) {
      expect(fieldKeys(t)).toContain('borderWidth');
      expect(fieldKeys(t)).toContain('borderStyle');
      expect(fieldKeys(t)).toContain('borderColor');
    }
    for (const t of ['rect', 'oval']) {
      expect(fieldKeys(t), `${t} 缺少填充色属性`).toContain('backgroundColor');
    }
  });

  it('rect/oval 默认不写 borderWidth（参照 undefined，渲染时补默认值）', () => {
    for (const t of ['rect', 'oval']) {
      const defs = defaultRegistry.get(t)!.defaultOptions ?? {};
      expect(defs, `${t} 默认不应显式写 borderWidth`).not.toHaveProperty('borderWidth');
    }
  });

  it('表格默认不写 tableHeaderRepeat（参照缺省，渲染时默认每页显示）', () => {
    const defs = defaultRegistry.get('table')!.defaultOptions ?? {};
    expect(defs).not.toHaveProperty('tableHeaderRepeat');
  });

  it('列 padding 与 tableSummaryNumFormat 是档位下拉（参照 select）', () => {
    const byKey = new Map(COLUMN_PROPS_SCHEMA.filter((n) => n.kind === 'field').map((n) => [n.key, n]));
    for (const key of ['paddingLeft', 'paddingRight']) {
      const c = (byKey.get(key)! as { control: { type: string; options: Array<{ value: unknown }> } }).control;
      expect(c.type, `${key} 应为 select`).toBe('select');
      expect(String(c.options[0].value)).toBe('');
      expect(String(c.options[c.options.length - 1].value)).toBe('21.75');
    }
    const nf = (byKey.get('tableSummaryNumFormat')! as { control: { type: string; options: Array<{ value: unknown }> } }).control;
    expect(nf.type).toBe('select');
    expect(nf.options.map((o) => String(o.value))).toEqual(['', '0', '1', '2', '3', '4', '5', '6']);
  });

  it('全部元素的 schema 顶层是 Tab 分页（对齐旧设计器 prop-tabs）', () => {
    for (const type of TYPES) {
      const schema = defaultRegistry.get(type)!.schema ?? [];
      const tabs = schema.find((n) => n.kind === 'tabs');
      expect(tabs, `${type} 顶层 schema 未用 tabs 结构`).toBeTruthy();
      const titles = (tabs as { children: Array<{ title: string }> }).children.map((t) => t.title);
      expect(titles.length, `${type} Tab 数为空`).toBeGreaterThan(0);
    }
  });

  it('Tab 命名：text 与 longText 含边框，表格含列', () => {
    const titlesOf = (type: string) => {
      const tabs = (defaultRegistry.get(type)!.schema ?? []).find((n) => n.kind === 'tabs') as {
        children: Array<{ title: string }>;
      };
      return tabs.children.map((t) => t.title);
    };
    expect(titlesOf('text')).toEqual(['基础', '样式', '边框', '高级']);
    expect(titlesOf('longText')).toEqual(['基础', '样式', '边框', '高级']);
    expect(titlesOf('table')).toEqual(['基础', '样式', '列', '高级']);
    for (const t of ['image', 'hline', 'vline', 'rect', 'oval', 'html', 'barcode', 'qrcode']) {
      expect(titlesOf(t), `${t} Tab 命名不符`).toEqual(['基础', '样式', '高级']);
    }
  });

  it('text 高级 Tab 含条码属性与显示规则（对齐旧引擎 text.tabs）', () => {
    const keys = fieldKeys('text');
    for (const k of ['textType', 'barcodeMode', 'barWidth', 'barAutoWidth', 'qrCodeLevel', 'upperCase', 'formatter', 'styler', 'pageBreak', 'showInPage', 'axis']) {
      expect(keys, `text 缺少 ${k}`).toContain(k);
    }
  });

  it('text 基础 Tab 的字段顺序与整行占位（对齐参照面板两列栅格）', () => {
    const tabs = (defaultRegistry.get('text')!.schema ?? []).find((n) => n.kind === 'tabs') as {
      children: Array<{ title: string; children: import('@hp/core').SchemaNode[] }>;
    };
    const basic = tabs.children.find((t) => t.title === '基础')!;
    // 顺序：标题 / 字段名 / 测试数据 / 位置坐标 / 宽高大小 / 标题显示隐藏 / 位置固定
    expect(basic.children.map((n) => n.key)).toEqual([
      'title', 'field', 'testData', 'coordinate', 'widthHeight', 'hideTitle', 'fixed',
    ]);
    expect(basic.children.map((n) => (n.kind === 'field' ? n.label : undefined)).filter(Boolean))
      .toEqual(['标题', '字段名', '测试数据', '标题显示隐藏', '位置固定']);

    // 整行：多行文本、字段选择、测试数据、两个复合控件；最后两个下拉各占半列
    const rowOf = (key: string) => basic.children.find((n) => n.key === key)!;
    for (const key of ['title', 'field', 'testData', 'coordinate', 'widthHeight']) {
      expect(isFullRowNode(rowOf(key)), `${key} 应为整行`).toBe(true);
    }
    for (const key of ['hideTitle', 'fixed']) {
      expect(rowOf(key)!.row, `${key} 不应强制整行`).toBeUndefined();
      expect(isFullRowNode(rowOf(key)), `${key} 应占半列`).toBe(false);
    }
  });

  it('条码「条码文本模式」条件显示项紧跟在「标题显示隐藏」下方', () => {
    const tabs = (defaultRegistry.get('barcode')!.schema ?? []).find((n) => n.kind === 'tabs') as {
      children: Array<{ title: string; children: import('@hp/core').SchemaNode[] }>;
    };
    const basic = tabs.children.find((t) => t.title === '基础')!;
    const keys = basic.children.map((n) => (n as { key?: string }).key);
    expect(keys.indexOf('barTextMode')).toBe(keys.indexOf('hideTitle') + 1);
  });

  it('长文本「背景颜色」在样式 Tab 紧跟「字体颜色」，不在边框 Tab', () => {
    const tabs = (defaultRegistry.get('longText')!.schema ?? []).find((n) => n.kind === 'tabs') as {
      children: Array<{ title: string; children: import('@hp/core').SchemaNode[] }>;
    };
    const keysOf = (tab: { children: import('@hp/core').SchemaNode[] }) =>
      tab.children.map((n) => (n as { key?: string }).key);
    const style = tabs.children.find((t) => t.title === '样式')!;
    expect(keysOf(style).indexOf('backgroundColor')).toBe(keysOf(style).indexOf('color') + 1);
    const border = tabs.children.find((t) => t.title === '边框')!;
    expect(keysOf(border)).not.toContain('backgroundColor');
  });

  it('条码/二维码样式 Tab 按相关性排列：码颜色 → 文字 → 颜色 → 对齐 → 层级与旋转', () => {
    for (const type of ['barcode', 'qrcode']) {
      const tabs = (defaultRegistry.get(type)!.schema ?? []).find((n) => n.kind === 'tabs') as {
        children: Array<{ title: string; children: import('@hp/core').SchemaNode[] }>;
      };
      const style = tabs.children.find((t) => t.title === '样式')!;
      expect(style.children.map((n) => (n as { label?: string }).label), type).toEqual([
        '条码颜色', '字体', '字体大小', '字体粗细', '字间距', '字体行高',
        '字体颜色', '背景颜色', '左右对齐', '上下对齐', '元素层级', '旋转',
      ]);
    }
  });

  it('文本 / 长文本样式 Tab 按相关性排列，长文本补上上下对齐', () => {
    const styleLabelsOf = (type: string) => {
      const tabs = (defaultRegistry.get(type)!.schema ?? []).find((n) => n.kind === 'tabs') as {
        children: Array<{ title: string; children: import('@hp/core').SchemaNode[] }>;
      };
      return tabs.children.find((t) => t.title === '样式')!.children.map((n) => (n as { label?: string }).label);
    };
    expect(styleLabelsOf('text')).toEqual([
      '数据类型', '字体', '字体大小', '字体粗细', '字间距', '字体行高', '文本修饰',
      '字体颜色', '背景颜色', '左右对齐', '上下对齐', '文本换行', '元素层级', '旋转',
    ]);
    expect(styleLabelsOf('longText')).toEqual([
      '字体', '字体大小', '字体粗细', '字间距', '字体行高', '每行缩进',
      '字体颜色', '背景颜色', '左右对齐', '上下对齐',
      '移除段落左侧空白', '最低高度', '元素层级', '旋转',
    ]);

    // 长文本也有完整的「上下对齐」三档，选项与文本元素一致
    const tabs = (defaultRegistry.get('longText')!.schema ?? []).find((n) => n.kind === 'tabs') as {
      children: Array<{ title: string; children: Array<Record<string, any>> }>;
    };
    const style = tabs.children.find((t) => t.title === '样式')!;
    const v = style.children.find((n) => n.key === 'textContentVerticalAlign')!;
    expect(v.label).toBe('上下对齐');
    expect(v.control.options.map((o: { value: string; label: string }) => [o.value, o.label])).toEqual([
      ['', '默认'], ['middle', '垂直居中'], ['bottom', '底部'],
    ]);
  });

  it('其余元素与 text 同构：数据字段在前，位置坐标/宽高大小紧随其后', () => {
    const basicOf = (type: string) => {
      const tabs = (defaultRegistry.get(type)!.schema ?? []).find((n) => n.kind === 'tabs') as {
        children: Array<{ title: string; children: import('@hp/core').SchemaNode[] }>;
      };
      return tabs.children.find((t) => t.title === '基础')!.children;
    };
    const cases: Array<[string, string[]]> = [
      ['image', ['field', 'src', 'coordinate', 'widthHeight', 'fit', 'showInPage', 'unShowInPage', 'fixed']],
      ['barcode', ['title', 'field', 'testData', 'coordinate', 'widthHeight']],
      ['qrcode', ['title', 'field', 'testData', 'coordinate', 'widthHeight']],
      ['longText', ['title', 'field', 'testData', 'coordinate', 'widthHeight', 'hideTitle', 'fixed']],
      ['table', ['field', 'testData', 'coordinate', 'widthHeight']],
      ['seal', ['text', 'bottomText', 'coordinate', 'widthHeight', 'star']],
      ['hline', ['coordinate', 'widthHeight']],
    ];
    for (const [type, order] of cases) {
      expect(basicOf(type).map((n) => n.key).slice(0, order.length), `${type} 基础 Tab 顺序不符`).toEqual(order);
    }
  });

  it('几何属性只声明一次：每个元素只有一组位置坐标/宽高大小', () => {
    for (const type of TYPES) {
      const all = defaultRegistry.get(type)!.schema ?? [];
      const keys: string[] = [];
      const walk = (nodes: import('@hp/core').SchemaNode[]) => {
        for (const n of nodes) {
          if (n.kind === 'field' || n.kind === 'custom') keys.push(n.key);
          else if (n.kind === 'group') walk(n.children);
          else for (const t of n.children) walk(t.children);
        }
      };
      walk(all);
      for (const key of ['coordinate', 'widthHeight']) {
        expect(keys.filter((k) => k === key).length, `${type}.${key} 重复声明`).toBe(1);
      }
      // 旋转现在统一为样式 Tab 的 rotate；这里约束的是同一个属性不要声明两次。
      for (const key of ['rotate', 'draggable']) {
        expect(keys.filter((k) => k === key).length, `${type}.${key} 重复声明`).toBeLessThanOrEqual(1);
      }
      // 通用几何字段不再以裸 X/Y/宽/高 的形式重复出现
      for (const key of ['left', 'top', 'width', 'height']) {
        expect(keys, `${type} 不应再有裸 ${key} 字段`).not.toContain(key);
      }
    }
  });

  it('同一 key 的标签在各元素间一致（参照本身按场景分文案的除外）', () => {
    // 参照实现里这几项按元素换文案：hline/vline/rect/oval 用线宽/样式/颜色，其余元素用边框大小/边框样式/边框颜色
    const SCENE = new Set(['borderWidth', 'borderStyle', 'borderColor']);
    // 本工程扩展元素（参照无同类型）：印章的 color 是印泥颜色，不跟字体颜色统一
    const byKey = new Map<string, Map<string, string[]>>();
    const walk = (type: string, nodes: import('@hp/core').SchemaNode[]) => {
      for (const n of nodes) {
        if (n.kind === 'field' || n.kind === 'custom') {
          const labels = byKey.get(n.key) ?? new Map<string, string[]>();
          const label = (n.kind === 'field' ? n.label : n.label) ?? '';
          const types = labels.get(label) ?? [];
          types.push(type);
          labels.set(label, types);
          byKey.set(n.key, labels);
        } else if (n.kind === 'group') walk(type, n.children);
        else for (const t of n.children) walk(type, t.children);
      }
    };
    for (const type of TYPES) walk(type, defaultRegistry.get(type)!.schema ?? []);

    for (const [key, labels] of byKey) {
      if (SCENE.has(key)) continue;
      const variants = [...labels.keys()].filter(Boolean);
      // label 为空的是哨兵项（如表格的列属性面板），没有文案可对齐
      if (!variants.length) continue;
      // 印章是扩展元素，color 取「印泥颜色」；其余元素的 color 统一为「字体颜色」
      const effective = key === 'color' ? variants.filter((l) => l !== '印泥颜色') : variants;
      expect(effective, `${key} 在不同元素上有多个文案：${variants.join(' / ')}`).toHaveLength(1);
    }

    // 分场景的几何/边框文案，逐项固定下来
    const labelOf = (type: string, key: string) => {
      const out: string[] = [];
      const walk2 = (nodes: import('@hp/core').SchemaNode[]) => {
        for (const n of nodes) {
          if ((n.kind === 'field' || n.kind === 'custom') && n.key === key) out.push(n.label ?? '');
          else if (n.kind === 'group') walk2(n.children);
          else if (n.kind === 'tabs') for (const t of n.children) walk2(t.children);
        }
      };
      walk2(defaultRegistry.get(type)!.schema ?? []);
      return out;
    };
    for (const t of ['hline', 'vline', 'rect', 'oval']) {
      expect(labelOf(t, 'borderWidth'), `${t} 线宽文案`).toEqual(['线宽']);
      expect(labelOf(t, 'borderStyle'), `${t} 线型文案`).toEqual(['样式']);
      expect(labelOf(t, 'borderColor'), `${t} 颜色文案`).toEqual(['颜色']);
    }
    for (const t of ['text', 'longText']) {
      expect(labelOf(t, 'borderWidth'), `${t} 边框大小文案`).toEqual(['边框大小']);
    }
    expect(labelOf('seal', 'color'), '印章印泥颜色文案').toEqual(['印泥颜色']);

    // 参照这四元素的「线宽」都是 select 下拉：默认 / 0.75~6.75pt（步长 0.75）
    const refWidthValues = ['', '0.75', '1.5', '2.25', '3', '3.75', '4.5', '5.25', '6', '6.75'];
    for (const t of ['hline', 'vline', 'rect', 'oval']) {
      expect(controlOf(t, 'borderWidth')?.type, `${t} 线宽控件类型`).toBe('select');
      expect(selectValues(t, 'borderWidth'), `${t} 线宽档位`).toEqual(refWidthValues);
    }
  });

  it('高级 Tab 里若有允许拖动，必须排在末尾', () => {
    for (const type of TYPES) {
      const tabs = (defaultRegistry.get(type)!.schema ?? []).find((n) => n.kind === 'tabs') as {
        children: Array<{ title: string; children: import('@hp/core').SchemaNode[] }>;
      };
      const titles = tabs.children.map((t) => t.title);
      // 没有「高级」的元素（页面级设置类）不参与这条对齐
      if (!titles.includes('高级')) continue;
      const advanced = tabs.children.find((t) => t.title === '高级')!.children;
      const keys = advanced.map((n) => n.key);
      // 旋转已移到样式 Tab，高级 Tab 只剩允许拖动等项。
      for (const key of ['draggable']) {
        const at = keys.indexOf(key);
        if (at === -1) continue;
        expect(at, `${type} 高级 Tab 的 ${key} 应排在末尾`).toBeGreaterThanOrEqual(keys.length - 2);
      }
    }
  });
});

// ============================================================================
// 布尔下拉：档位是字符串，写回必须是真布尔
// ============================================================================

describe('布尔下拉写回真布尔（避免 "false" 被当成真值）', () => {
  /** 递归收集 schema 里的 select 控件 */
  function selectsOf(type: string): Array<{ key: string; control: { options: Array<{ value: string | number }>; valueType?: string } }> {
    const out: Array<{ key: string; control: { options: Array<{ value: string | number }>; valueType?: string } }> = [];
    const walk = (nodes: import('@hp/core').SchemaNode[]) => {
      for (const n of nodes) {
        if (n.kind === 'tabs') { for (const t of n.children) walk(t.children); continue; }
        if (n.kind === 'group') { walk(n.children); continue; }
        if (n.kind !== 'field') continue;
        const ctl = n.control as { type?: string; options?: Array<{ value: string | number }>; valueType?: string };
        if (ctl.type === 'select' && ctl.options) out.push({ key: n.key, control: ctl as never });
      }
    };
    walk(defaultRegistry.get(type)?.schema ?? []);
    return out;
  }

  const TYPES = [
    'text', 'seal', 'longText', 'table',
    'barcode', 'qrcode', 'image', 'hline', 'vline', 'rect', 'oval', 'html',
  ];

  it('档位值只有 true/false 的 select 必须声明 valueType: boolean', () => {
    // 例外：barcode.barAutoWidth 有意写字符串（参照 getValue 返回 "true"/"false"），
    // 因为渲染侧 isAutoWidth 明确按 v === true || v === 'true' 判定，字符串 'false' 不会误判为真。
    const STRING_OK = new Set(['barcode.barAutoWidth']);
    const bad: string[] = [];
    for (const type of TYPES) {
      for (const s of selectsOf(type)) {
        const values = s.control.options.map((o) => String(o.value)).filter((v) => v !== '');
        if (!values.length || !values.every((v) => v === 'true' || v === 'false')) continue;
        if (s.control.valueType !== 'boolean' && !STRING_OK.has(`${type}.${s.key}`)) bad.push(`${type}.${s.key}`);
      }
    }
    expect(bad, `这些下拉写回的是字符串 'false'，渲染侧会当成真值`).toEqual([]);
  });

  it('列面板「显示码值」同样是布尔下拉', () => {
    const node = COLUMN_PROPS_SCHEMA.find((n) => n.kind === 'field' && (n as { key: string }).key === 'showCodeTitle') as
      { control: { valueType?: string } };
    expect(node.control.valueType).toBe('boolean');
  });

  it('hideTitle / fixed / pageBreak 在文本类元素上都已标注', () => {
    for (const type of ['text', 'longText', 'barcode', 'qrcode']) {
      const map = new Map(selectsOf(type).map((s) => [s.key, s.control.valueType]));
      for (const key of ['hideTitle', 'fixed', 'pageBreak']) {
        expect(map.get(key), `${type}.${key}`).toBe('boolean');
      }
    }
  });
});

// ============================================================================
// 对照表 O1-O4：多选对齐 / 纸张 / 导入清空 / 键盘微调 的纯逻辑验证
// ============================================================================

const rect = (left: number, top: number, width = 20, height = 10): Rect =>
  ({ left, top, width, height });

describe('O1 对齐 / 分布 / 间距算法', () => {
  const boxes = [rect(0, 0), rect(80, 40), rect(180, 100, 40, 20)];

  it('包围盒取所有元素的外延', () => {
    const b = boundsOf(boxes);
    expect(b).toEqual({ left: 0, top: 0, right: 220, bottom: 120, width: 220, height: 120 });
  });

  it('左 / 右 / 水平居中对齐到选区边界', () => {
    expect(alignRects(boxes, 'left').map((r) => r.left)).toEqual([0, 0, 0]);
    expect(alignRects(boxes, 'right').map((r) => r.left)).toEqual([200, 200, 180]);
    // hcenter: (220-20)/2=100, (220-20)/2=100, (220-40)/2=90
    expect(alignRects(boxes, 'hcenter').map((r) => r.left)).toEqual([100, 100, 90]);
  });

  it('上 / 下 / 垂直居中对齐到选区边界', () => {
    expect(alignRects(boxes, 'top').map((r) => r.top)).toEqual([0, 0, 0]);
    expect(alignRects(boxes, 'bottom').map((r) => r.top)).toEqual([110, 110, 100]);
    // vcenter: (120-10)/2=55, (120-10)/2=55, (120-20)/2=50
    expect(alignRects(boxes, 'vcenter').map((r) => r.top)).toEqual([55, 55, 50]);
  });

  it('重叠元素保持自身横/纵坐标不被对齐轴改动', () => {
    expect(alignRects(boxes, 'left').map((r) => r.top)).toEqual([0, 40, 100]);
    expect(alignRects(boxes, 'top').map((r) => r.left)).toEqual([0, 80, 180]);
  });

  it('水平分散：首尾中心不动，中间等距', () => {
    const three = [rect(0, 0), rect(10, 0), rect(100, 0)];
    const out = distributeRects(three, 'h');
    // 首中心 10，尾中心 110，步长 50 => 中间中心 60 => left 50
    expect(out[0]!.left).toBe(0);
    expect(out[2]!.left).toBe(100);
    expect(out[1]!.left).toBe(50);
    // 纵向坐标不动
    expect(out.map((r) => r.top)).toEqual([0, 0, 0]);
  });

  it('少于 3 个元素分散无变化', () => {
    const two = [rect(0, 0), rect(50, 0)];
    expect(distributeRects(two, 'h')).toEqual([{ left: 0, top: 0 }, { left: 50, top: 0 }]);
  });

  it('垂直等间距：以最上元素为锚，gap=10', () => {
    const col = [rect(0, 0, 20, 10), rect(0, 80, 20, 10), rect(0, 200, 20, 10)];
    const out = spaceRects(col, 'v', 10);
    expect(out.map((r) => r.top)).toEqual([0, 20, 40]);
    expect(out.map((r) => r.left)).toEqual([0, 0, 0]);
  });

  it('不修改入参', () => {
    const input = boxes.map((r) => ({ ...r }));
    alignRects(input, 'left');
    distributeRects(input, 'h');
    spaceRects(input, 'h', 10);
    expect(input).toEqual(boxes);
  });
});

describe('O1 批量命令', () => {
  const mkEls = () => [
    { options: { left: 0, top: 0, width: 20, height: 10 }, printElementType: { type: 'text' } },
    { options: { left: 80, top: 40, width: 20, height: 10 }, printElementType: { type: 'text' } },
  ];

  it('MultiMoveCommand 一次撤销回退所有元素', () => {
    const { doc, stack } = makeDoc();
    const els = mkEls();
    doc.panelAt(0)!.printElements = els;
    const from = els.map((e) => rect(Number(e.options.left), Number(e.options.top)));
    const to = [rect(10, 10), rect(90, 50)];
    stack.execute(new MultiMoveCommand(doc, els, from, to));
    expect(els.map((e) => e.options.left)).toEqual([10, 90]);
    stack.undo();
    expect(els.map((e) => e.options.left)).toEqual([0, 80]);
    expect(els.map((e) => e.options.top)).toEqual([0, 40]);
  });

  it('MultiMoveCommand 连续操作合并：一次撤销回到起点', () => {
    const { doc, stack } = makeDoc();
    const els = mkEls();
    stack.execute(new MultiMoveCommand(doc, els, [rect(0, 0), rect(80, 40)], [rect(5, 5), rect(85, 45)]));
    stack.execute(new MultiMoveCommand(doc, els, [rect(5, 5), rect(85, 45)], [rect(9, 9), rect(89, 49)]));
    expect(els[0]!.options.left).toBe(9);
    stack.undo();
    expect(els[0]!.options.left).toBe(0);
  });

  it('MultiSetOptionCommand 批量改属性并整体撤销', () => {
    const { doc, stack } = makeDoc();
    const els = mkEls();
    stack.execute(new MultiSetOptionCommand(doc, els, 'fontSize', [undefined, undefined], 14));
    expect(els.map((e) => e.options.fontSize)).toEqual([14, 14]);
    stack.undo();
    expect(els[0]!.options.fontSize).toBeUndefined();
  });

  it('清空颜色：SetOption 写 undefined，撤销恢复、保存不写该键', () => {
    const { doc, stack } = makeDoc();
    const el = { options: { left: 0, color: '#e5484d' }, printElementType: { type: 'text' } };
    doc.panelAt(0)!.printElements!.push(el);
    stack.execute(new SetOptionCommand(doc, el, 'color', '#e5484d', undefined));
    expect(el.options.color).toBeUndefined();
    expect(JSON.parse(doc.toJSON()).panels[0].printElements[0].options).not.toHaveProperty('color');
    stack.undo();
    expect(el.options.color).toBe('#e5484d');
    stack.redo();
    expect(el.options.color).toBeUndefined();
  });

  it('RotateCommand 连续旋转合并，撤销回到初始角度', () => {
    const { doc, stack } = makeDoc();
    const el = mkEls()[0]!;
    el.options.rotate = 0;
    stack.execute(new RotateCommand(doc, el, 0, 5));
    stack.execute(new RotateCommand(doc, el, 5, 10));
    expect(el.options.rotate).toBe(10);
    stack.undo();
    expect(el.options.rotate).toBe(0);
  });
});

describe('O2 纸张命令', () => {
  it('SetPaperCommand 改宽高，撤销恢复', () => {
    const { doc, stack } = makeDoc();
    const panel = doc.panelAt(0)!;
    stack.execute(new SetPaperCommand(doc, panel, { width: 297, height: 210 }));
    expect([panel.width, panel.height]).toEqual([297, 210]);
    stack.undo();
    expect([panel.width, panel.height]).toEqual([210, 297]);
  });

  it('RotatePaperCommand 对齐旧引擎：交换宽高 + 切换 rotate，元素坐标不动', () => {
    const { doc, stack } = makeDoc();
    const panel = doc.panelAt(0)!;
    const el = { options: { left: 10, top: 20, width: 100, height: 40 }, printElementType: { type: 'text' } };
    panel.printElements = [el];
    const before = { left: el.options.left, top: el.options.top, width: el.options.width, height: el.options.height };
    stack.execute(new RotatePaperCommand(doc, panel));
    expect([panel.width, panel.height]).toEqual([297, 210]);
    expect(panel.rotate).toBe(true);
    // 原版 rotatePaper 只交换宽高并透传 rotate 字段，元素坐标不动（打印也不消费该字段）
    expect(el.options.left).toBe(before.left);
    expect(el.options.top).toBe(before.top);
    expect(el.options.width).toBe(before.width);
    expect(el.options.height).toBe(before.height);
    stack.undo();
    expect([panel.width, panel.height]).toEqual([210, 297]);
    expect(panel.rotate).toBeUndefined();
    expect(el.options.left).toBe(before.left);
    expect(el.options.top).toBe(before.top);
  });

  it('RotatePaperCommand 连续旋转两次回到原状（含 rotate 标志）', () => {
    const { doc, stack } = makeDoc();
    const panel = doc.panelAt(0)!;
    stack.execute(new RotatePaperCommand(doc, panel));
    stack.execute(new RotatePaperCommand(doc, panel));
    expect([panel.width, panel.height]).toEqual([210, 297]);
    expect(panel.rotate).toBe(false);
  });
});

// 工具栏纸张下拉只能按尺寸显示（模板不存 paperType）：
// 正向 / 横向 / 自定义 / 浮点误差 / 脏值 五种情况都要能给出确定结果。
describe('matchPaperPreset 尺寸反查预设', () => {
  it('正向尺寸命中对应预设', () => {
    expect(matchPaperPreset(210, 297)).toEqual({ name: 'A4', landscape: false });
    expect(matchPaperPreset(297, 420)).toEqual({ name: 'A3', landscape: false });
    expect(matchPaperPreset(176, 250)).toEqual({ name: 'B5', landscape: false });
  });

  it('宽高互换识别为横向，不误判成其他预设', () => {
    expect(matchPaperPreset(297, 210)).toEqual({ name: 'A4', landscape: true });
    // 210×148 是 A5 横向，宽度与 A4 相同，不能被 A4 抢走
    expect(matchPaperPreset(210, 148)).toEqual({ name: 'A5', landscape: true });
    expect(matchPaperPreset(250, 176)).toEqual({ name: 'B5', landscape: true });
  });

  it('0.5mm 容差内视为预设，超出则判自定义', () => {
    expect(matchPaperPreset(210.4, 296.6)).toEqual({ name: 'A4', landscape: false });
    expect(matchPaperPreset(210.6, 297)).toBeNull();
    expect(matchPaperPreset(210, 280)).toBeNull();
    expect(matchPaperPreset(100, 150)).toBeNull();
  });

  it('非法尺寸返回 null，不抛错', () => {
    expect(matchPaperPreset(Number.NaN, 297)).toBeNull();
    expect(matchPaperPreset(210, Number.POSITIVE_INFINITY)).toBeNull();
  });
});

// 横向模板里改选预设必须保持横向：预设只存纵向尺寸，写入前按 rotate 互换。
describe('orientedPaper 预设按横放取尺寸', () => {
  const a4 = { width: 210, height: 297 };

  it('纵向原样返回', () => {
    expect(orientedPaper(a4, false)).toEqual({ width: 210, height: 297 });
  });

  it('横向宽高互换', () => {
    expect(orientedPaper(a4, true)).toEqual({ width: 297, height: 210 });
  });

  it('不修改预设对象本身', () => {
    orientedPaper(a4, true);
    expect(a4).toEqual({ width: 210, height: 297 });
  });

  it('与 matchPaperPreset 互逆：横向写入后仍能识别出同一预设', () => {
    const size = orientedPaper(a4, true);
    expect(matchPaperPreset(size.width, size.height)).toEqual({ name: 'A4', landscape: true });
  });
});

describe('O3 导入 / 清空命令', () => {
  it('ReplaceDocumentCommand 整份替换 + 撤销还原（元素引用稳定）', () => {
    const { doc, stack } = makeDoc();
    const old = { options: { left: 1 }, printElementType: { type: 'text' } };
    doc.panelAt(0)!.printElements = [old];
    const imported = [{ width: 100, height: 100, printElements: [{ options: { left: 5 }, printElementType: { type: 'seal' } }] }];
    stack.execute(new ReplaceDocumentCommand(doc, imported));
    // 数组引用保持稳定（外部持有的引用不失效），内容被替换
    expect(doc.panels[0]!.width).toBe(100);
    expect(doc.panels[0]!.printElements![0]!.printElementType.type).toBe('seal');
    stack.undo();
    expect(doc.panels[0]!.printElements![0]).toBe(old);
  });

  it('清空画布等价于替换为空面板数组，可撤销', () => {
    const { doc, stack } = makeDoc();
    const el = { options: { left: 1 }, printElementType: { type: 'text' } };
    doc.panelAt(0)!.printElements = [el];
    stack.execute(new ReplaceDocumentCommand(doc, [{ width: 210, height: 297, printElements: [] }]));
    expect(doc.panels[0]!.printElements).toHaveLength(0);
    stack.undo();
    expect(doc.panels[0]!.printElements![0]).toBe(el);
  });
});

describe('O6 复制粘贴命令', () => {
  it('CopyElementsCommand 深拷贝 + 偏移 10pt，撤销移除', () => {
    const { doc, stack } = makeDoc();
    const src = { options: { left: 10, top: 20, width: 50, height: 20 }, printElementType: { type: 'text' } };
    const panel = doc.panelAt(0)!;
    panel.printElements = [src];
    stack.execute(new CopyElementsCommand(doc, panel, [src]));
    expect(panel.printElements).toHaveLength(2);
    const pasted = panel.printElements![1]!;
    expect(pasted).not.toBe(src);
    expect(pasted.options.left).toBe(20);
    expect(pasted.options.top).toBe(30);
    stack.undo();
    expect(panel.printElements).toHaveLength(1);
    stack.redo();
    expect(panel.printElements).toHaveLength(2);
    expect(panel.printElements![1]).toBe(pasted);
  });
});

describe('O9 setConfig 运行时 schema 改写', () => {
  const schema: import('@hp/core').SchemaNode[] = [
    { kind: 'field', key: 'a', label: 'A', control: { type: 'text' } },
    { kind: 'group', title: 'G', children: [
      { kind: 'field', key: 'b', label: 'B', control: { type: 'text' } },
      { kind: 'field', key: 'c', label: 'C', control: { type: 'text' } },
    ] },
  ];

  it('无 override 时原样返回', () => {
    expect(applySchemaOverride('text', schema, undefined)).toBe(schema);
  });

  it('隐藏字段（含 group 内的）', () => {
    const out = applySchemaOverride('text', schema, { text: { hide: ['a', 'c'] } });
    const keys = JSON.stringify(out);
    expect(keys).not.toContain('"key":"a"');
    expect(keys).not.toContain('"key":"c"');
    expect(keys).toContain('"key":"b"');
  });

  it('替换字段 label / control', () => {
    const out = applySchemaOverride('text', schema, {
      text: { replace: { a: { label: '新A', control: { type: 'number', step: 1 } } } },
    });
    expect((out[0] as { label: string }).label).toBe('新A');
    expect((out[0] as { control: { type: string } }).control.type).toBe('number');
  });

  it('追加新字段', () => {
    const out = applySchemaOverride('text', schema, {
      text: { add: [{ kind: 'field', key: 'z', label: 'Z', control: { type: 'color' } }] },
    });
    expect(out).toHaveLength(3);
    expect(JSON.stringify(out[2])).toContain('"key":"z"');
  });

  it('不改入参', () => {
    applySchemaOverride('text', schema, { text: { hide: ['a'] } });
    expect(schema).toHaveLength(2);
    expect((schema[0] as { key: string }).key).toBe('a');
  });
});

// ============================================================================
// 表格属性面板对齐原版：列属性命令 / 列数组替换 / Tab schema
// ============================================================================

describe('表格列属性命令', () => {
  const mkTable = () => {
    const { doc, stack } = makeDoc();
    const el = {
      options: {
        left: 0, top: 0, width: 200, height: 100,
        columns: [
          { title: '名称', field: 'name', checked: true },
          { title: '数量', field: 'qty', checked: true, align: 'right' },
        ],
      },
      printElementType: { type: 'table' },
    };
    doc.panelAt(0)!.printElements = [el];
    return { doc, stack, el };
  };

  it('SetColumnOptionCommand 写列属性并整体撤销', () => {
    const { doc, stack, el } = mkTable();
    const cols = el.options.columns as Record<string, unknown>[];
    stack.execute(new SetColumnOptionCommand(doc, el, cols[1]!, 'halign', undefined, 'center'));
    expect(cols[1]!.halign).toBe('center');
    stack.undo();
    expect(cols[1]!.halign).toBeUndefined();
  });

  it('SetColumnOptionCommand 连续改同一列同名属性会合并', () => {
    const { doc, stack, el } = mkTable();
    const cols = el.options.columns as Record<string, unknown>[];
    stack.execute(new SetColumnOptionCommand(doc, el, cols[0]!, 'align', undefined, 'left'));
    stack.execute(new SetColumnOptionCommand(doc, el, cols[0]!, 'align', 'left', 'center'));
    expect(cols[0]!.align).toBe('center');
    stack.undo(); // 合并成一条，一次撤销回到初始
    expect(cols[0]!.align).toBeUndefined();
  });

  it('不同列不同属性不合并', () => {
    const { doc, stack, el } = mkTable();
    const cols = el.options.columns as Record<string, unknown>[];
    stack.execute(new SetColumnOptionCommand(doc, el, cols[0]!, 'align', undefined, 'left'));
    stack.execute(new SetColumnOptionCommand(doc, el, cols[1]!, 'align', 'right', 'center'));
    stack.undo();
    expect(cols[0]!.align).toBe('left'); // 第一条不被合并，仍在
    expect(cols[1]!.align).toBe('right'); // 第二条被撤销
  });

  it('SetColumnsCommand 复选/排序/删列可撤销', () => {
    const { doc, stack, el } = mkTable();
    const from = el.options.columns as Record<string, unknown>[];
    const reordered = [from[1]!, from[0]!];
    stack.execute(new SetColumnsCommand(doc, el, from, reordered));
    expect((el.options.columns as unknown[])[0]).toBe(from[1]);
    stack.undo();
    expect((el.options.columns as unknown[])[0]).toBe(from[0]);
    expect((el.options.columns as unknown[])).toHaveLength(2);
  });

  it('列 field 改名/删除后 groupFields 同步剔除失效字段，且可撤销', () => {
    const { doc, stack } = makeDoc();
    const el = {
      options: {
        left: 0, top: 0, width: 200, height: 100,
        columns: [
          { title: '部门', field: 'dept', checked: true },
          { title: '小组', field: 'team', checked: true },
          { title: '姓名', field: 'name', checked: true },
        ],
      },
      // groupFields 在 printElementType（参照/设计器新建的约定）
      printElementType: { type: 'table', groupFields: ['dept', 'team'] },
    };
    doc.panelAt(0)!.printElements = [el];
    const from = el.options.columns as unknown;
    // 把 team 列改名成 group，删掉 name 列
    const to = [
      { title: '部门', field: 'dept', checked: true },
      { title: '分组', field: 'group', checked: true },
    ];
    stack.execute(new SetColumnsCommand(doc, el, from, to));
    expect(el.printElementType.groupFields).toEqual(['dept']);
    stack.undo();
    expect(el.printElementType.groupFields).toEqual(['dept', 'team']);
    expect(el.options.columns).toBe(from);
  });

  it('groupFields 在 options 上时同样同步失效字段', () => {
    const { doc, stack } = makeDoc();
    const el = {
      options: {
        left: 0, top: 0, width: 200, height: 100,
        columns: [{ title: '部门', field: 'dept' }, { title: '小组', field: 'team' }],
        groupFields: ['dept', 'team'],
      },
      printElementType: { type: 'table' },
    };
    doc.panelAt(0)!.printElements = [el];
    stack.execute(new SetColumnsCommand(doc, el, el.options.columns, [{ title: '部门', field: 'dept' }]));
    expect(el.options.groupFields).toEqual(['dept']);
  });

  it('SetGroupFieldsCommand 写字段并清互斥的分组字段函数，可整体撤销', () => {
    const { doc, stack } = makeDoc();
    const el = {
      options: { left: 0, top: 0, width: 200, height: 100, groupFieldsFormatter: 'function(){ return ["dept"] }' },
      printElementType: { type: 'table' },
    };
    doc.panelAt(0)!.printElements = [el];
    // groupFields 写 typeOptions，formatter 在 options
    stack.execute(new SetGroupFieldsCommand(doc, el, undefined, ['dept', 'team'], 'typeOptions', 'options'));
    expect(el.printElementType.groupFields).toEqual(['dept', 'team']);
    expect(el.options.groupFieldsFormatter).toBeUndefined();
    stack.undo();
    expect(el.printElementType.groupFields).toBeUndefined();
    expect(el.options.groupFieldsFormatter).toBe('function(){ return ["dept"] }');
  });

  it('SetColumnsCommand 支持嵌套表头（ColDef[][]）的叶子列替换', () => {
    const { doc, stack } = makeDoc();
    const el = {
      options: { left: 0, top: 0, width: 200, height: 100, columns: [[{ title: 'a' }, { title: 'b' }]] },
      printElementType: { type: 'table' },
    };
    doc.panelAt(0)!.printElements = [el];
    const from = el.options.columns;
    const leaf = [{ title: 'b' }, { title: 'a' }];
    stack.execute(new SetColumnsCommand(doc, el, from, [[{ title: 'b' }, { title: 'a' }]]));
    expect(((el.options.columns as unknown[][])[0] as Record<string, unknown>[])[0]!.title).toBe('b');
    stack.undo();
    expect(el.options.columns).toBe(from);
  });

  it('insertTableColumn 对齐旧引擎：插到选中列右侧、title/field 留空、width 继承', () => {
    const { doc, stack, el } = mkTable();
    const from = el.options.columns as Record<string, unknown>[];
    // 选中第 0 列（名称/name），新列应插到它右侧（index 1）
    const { columns, index, column } = insertTableColumn(from, 0);
    expect(index).toBe(1);
    const arr = columns as Record<string, unknown>[];
    expect(arr).toHaveLength(3);
    expect(arr[0]).toBe(from[0]); // 原列引用不变
    expect(arr[2]).toBe(from[1]);
    expect(column).toMatchObject({ title: '', field: '', checked: true });
    // 旧引擎新列 width 继承选中列宽；测试列没显式 width，回退默认 100
    expect(column.width).toBe(100);
    // 走命令栈可撤销
    stack.execute(new SetColumnsCommand(doc, el, from, columns));
    expect((el.options.columns as unknown[])).toHaveLength(3);
    stack.undo();
    expect(el.options.columns).toBe(from);
  });

  it('insertTableColumn 无选中列时追加末尾，width 继承最后一列', () => {
    const cols = [
      { title: 'A', width: 80 },
      { title: 'B', width: 130 },
    ];
    const { columns, index, column } = insertTableColumn(cols, -1);
    expect(index).toBe(2);
    expect(column.width).toBe(130); // 继承最后一列
    expect((columns as unknown[])[2]).toBe(column);
  });

  it('insertTableColumn 保留嵌套表头形状：只往叶子行加列', () => {
    const nested = [[{ title: '组', colspan: 2 }], [{ title: 'a' }, { title: 'b' }]];
    const { columns, index } = insertTableColumn(nested, 1);
    const rows = columns as unknown[][];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual([{ title: '组', colspan: 2 }]); // 外层表头不动
    expect(rows[1]).toHaveLength(3); // 叶子行多一列
    expect(index).toBe(2);
  });

  it('insertTableColumn side=left：插到选中列左侧（含第 0 列）', () => {
    const cols = [{ title: 'A', width: 70 }, { title: 'B', width: 130 }];
    const r = insertTableColumn(cols, 0, 'left');
    expect(r.index).toBe(0);
    const arr = r.columns as Record<string, unknown>[];
    expect(arr).toHaveLength(3);
    expect(arr[0]).toBe(r.column); // 新列在最前
    expect(arr[1]).toBe(cols[0]);
    expect(r.column.width).toBe(70); // 继承第 0 列宽
    // 插中间列左侧
    const r2 = insertTableColumn(cols, 1, 'left');
    expect(r2.index).toBe(1);
    expect((r2.columns as unknown[])[1]).toBe(r2.column);
    expect((r2.columns as unknown[])[2]).toBe(cols[1]);
  });

  it('deleteTableColumn 对齐旧引擎：删指定列、选中退到相邻列、可撤销', () => {
    const { doc, stack, el } = mkTable();
    const from = el.options.columns as Record<string, unknown>[];
    const r = deleteTableColumn(from, 0);
    expect(r.ok).toBe(true);
    expect(r.index).toBe(0); // 删第 0 列后选中第 0 列（原第 1 列）
    expect(r.columns).toHaveLength(1);
    expect((r.columns as unknown[])[0]).toBe(from[1]);
    stack.execute(new SetColumnsCommand(doc, el, from, r.columns));
    expect(el.options.columns).toHaveLength(1);
    stack.undo();
    expect(el.options.columns).toBe(from);
  });

  it('deleteTableColumn 删中间列：选中退到下一列', () => {
    const cols = [{ title: 'A' }, { title: 'B' }, { title: 'C' }];
    const r = deleteTableColumn(cols, 1);
    expect(r.index).toBe(1); // 下一列（原 C）
    expect((r.columns as unknown[]).map((c) => (c as { title: string }).title)).toEqual(['A', 'C']);
  });

  it('deleteTableColumn 只剩一列时拒绝删除（对齐旧引擎菜单禁用）', () => {
    const cols = [{ title: 'only' }];
    const r = deleteTableColumn(cols, 0);
    expect(r.ok).toBe(false);
    expect(r.columns).toBe(cols); // 原样返回
    // 越界索引同样拒绝
    expect(deleteTableColumn([{ title: 'A' }, { title: 'B' }], 5).ok).toBe(false);
  });

  it('deleteTableColumn 保留嵌套表头形状：只删叶子行一列', () => {
    const nested = [[{ title: '组', colspan: 2 }], [{ title: 'a' }, { title: 'b' }, { title: 'c' }]];
    const r = deleteTableColumn(nested, 1);
    expect(r.ok).toBe(true);
    const rows = r.columns as unknown[][];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual([{ title: '组', colspan: 2 }]); // 外层不动
    expect((rows[1] as unknown[]).map((c) => (c as { title: string }).title)).toEqual(['a', 'c']);
  });

  it('countLeafColumns 单层/嵌套/边界', () => {
    expect(countLeafColumns([{ title: 'A' }, { title: 'B' }])).toBe(2);
    expect(countLeafColumns([[{ title: '组', colspan: 2 }], [{ title: 'a' }, { title: 'b' }]])).toBe(2);
    expect(countLeafColumns(undefined)).toBe(0);
    expect(countLeafColumns([])).toBe(0);
  });
});

describe('表格 schema Tab 结构（对齐旧设计器 4 Tab）', () => {
  it('table schema 顶层是 tabs，含 基础/样式/列/高级', () => {
    const tabs = (tableElement.schema as import('@hp/core').SchemaNode[]).find((n) => n.kind === 'tabs');
    expect(tabs).toBeTruthy();
    const titles = (tabs as { children: Array<{ title: string }> }).children.map((t) => t.title);
    expect(titles).toEqual(['基础', '样式', '列', '高级']);
  });

  it('基础 Tab 含 field/testData/tableHeaderRepeat/autoCompletion/maxRows/columns', () => {
    const tabs = (tableElement.schema as import('@hp/core').SchemaNode[]).find((n) => n.kind === 'tabs') as {
      children: Array<{ title: string; children: import('@hp/core').SchemaNode[] }>;
    };
    const keys = tabs.children[0]!.children
      .filter((n) => n.kind === 'field')
      .map((n) => (n as { key: string }).key);
    for (const k of ['field', 'testData', 'tableHeaderRepeat', 'tableFooterRepeat', 'autoCompletion', 'maxRows', 'columns']) {
      expect(keys).toContain(k);
    }
  });

  it('列 Tab 含 column-props 控件', () => {
    const tabs = (tableElement.schema as import('@hp/core').SchemaNode[]).find((n) => n.kind === 'tabs') as {
      children: Array<{ title: string; children: import('@hp/core').SchemaNode[] }>;
    };
    const colTab = tabs.children.find((t) => t.title === '列')!;
    const has = colTab.children.some((n) => n.kind === 'field' && (n as { control: { type: string } }).control.type === 'column-props');
    expect(has).toBe(true);
  });

  it('COLUMN_PROPS_SCHEMA 覆盖 24 项列级属性', () => {
    const keys = COLUMN_PROPS_SCHEMA.filter((n) => n.kind === 'field').map((n) => (n as { key: string }).key);
    expect(keys).toHaveLength(24);
    for (const k of ['title', 'field', 'align', 'halign', 'vAlign', 'tableTextType', 'tableBarcodeMode',
      'tableQRCodeLevel', 'tableColumnHeight', 'showCodeTitle', 'paddingLeft', 'paddingRight',
      'tableSummaryTitle', 'tableSummaryText', 'tableSummaryColspan', 'tableSummary',
      'tableSummaryAlign', 'tableSummaryNumFormat', 'tableSummaryFormatter', 'upperCase',
      'renderFormatter', 'formatter2', 'styler2', 'stylerHeader']) {
      expect(keys).toContain(k);
    }
  });

  it('列属性面板顺序与文案符合预期', () => {
    const expected: Array<[string, string]> = [
      ['title', '标题'],
      ['field', '字段名'],
      ['align', '单元格左右对齐'],
      ['halign', '表格头单元格左右对齐'],
      ['vAlign', '单元格上下对齐'],
      ['tableTextType', '字段类型'],
      ['tableBarcodeMode', '条形码格式'],
      ['tableQRCodeLevel', '二维码容错率'],
      ['tableColumnHeight', '单元格高度'],
      ['showCodeTitle', '显示码值'],
      ['paddingLeft', '左内边距'],
      ['paddingRight', '右内边距'],
      ['tableSummaryTitle', '底部聚合标题'],
      ['tableSummaryColspan', '底部聚合合并列数'],
      ['tableSummary', '底部聚合类型'],
      ['tableSummaryText', '底部聚合文本'],
      ['tableSummaryAlign', '底部聚合类型左右对齐'],
      ['tableSummaryNumFormat', '底部聚合小数'],
      ['tableSummaryFormatter', '底部聚合格式化函数'],
      ['upperCase', '转大小写'],
      ['renderFormatter', '单元格渲染函数'],
      ['formatter2', '单元格格式化函数'],
      ['styler2', '单元格样式函数'],
      ['stylerHeader', '表格头样式函数'],
    ];
    const actual = COLUMN_PROPS_SCHEMA.filter((n) => n.kind === 'field').map((n) => [n.key, n.label]);
    expect(actual).toEqual(expected);
  });

  it('左右对齐下拉的空值文案均为「默认」', () => {
    const byKey = new Map(COLUMN_PROPS_SCHEMA.filter((n) => n.kind === 'field').map((n) => [n.key, n]));
    for (const key of ['align', 'halign']) {
      const control = (byKey.get(key)! as { control: { options: Array<{ label: string; value: string }> } }).control;
      const empty = control.options.find((o) => o.value === '');
      expect(empty?.label, `${key} 的空值选项`).toBe('默认');
    }
  });

  it('列对齐档位与参照一致：三种对齐含 justify、vAlign 含默认档', () => {
    const byKey = new Map(COLUMN_PROPS_SCHEMA.filter((n) => n.kind === 'field').map((n) => [n.key, n]));
    const values = (key: string) => {
      const ctl = (byKey.get(key)! as { control: { options: Array<{ value: string }> } }).control;
      return ctl.options.map((o) => String(o.value));
    };
    for (const key of ['align', 'halign', 'tableSummaryAlign']) {
      expect(values(key), `${key} 应含 justify`).toEqual(['', 'left', 'center', 'right', 'justify']);
    }
    expect(values('vAlign'), 'vAlign 应含默认档且与参照同序').toEqual(['', 'top', 'middle', 'bottom']);
  });

  it('列属性面板与元素面板同一套整行规则', () => {
    const byKey = new Map(COLUMN_PROPS_SCHEMA.filter((n) => n.kind === 'field').map((n) => [n.key, n]));
    // 列名用多行文本、字段名用字段选择、四个函数项用代码编辑：都压不到半列宽
    for (const key of ['title', 'field', 'tableSummaryFormatter', 'renderFormatter', 'formatter2', 'styler2', 'stylerHeader']) {
      expect(isFullRowNode(byKey.get(key)!), `${key} 应为整行`).toBe(true);
    }
    for (const key of ['align', 'vAlign', 'tableTextType', 'paddingLeft', 'tableSummary', 'upperCase']) {
      expect(isFullRowNode(byKey.get(key)!), `${key} 应占半列`).toBe(false);
    }
  });
});

// ============================================================================
// 多表格场景：列对象隔离、复制不共享引用、列属性互不污染
// ============================================================================

describe('多表格场景（设计器侧）', () => {
  const mkTable = (left: number, fieldPrefix: string) => ({
    options: {
      left, top: 0, width: 200, height: 100, field: `${fieldPrefix}Rows`,
      columns: [
        { title: `${fieldPrefix}1`, field: 'c1', checked: true },
        { title: `${fieldPrefix}2`, field: 'c2', checked: true },
      ],
    },
    printElementType: { type: 'table' },
  });

  it('两张表的列对象彼此独立：改 A 列不影响 B 列', () => {
    const { doc, stack } = makeDoc();
    const tA = mkTable(0, 'A');
    const tB = mkTable(300, 'B');
    doc.panelAt(0)!.printElements = [tA, tB];
    const colA = (tA.options.columns as Record<string, unknown>[])[0]!;
    const colB = (tB.options.columns as Record<string, unknown>[])[0]!;
    expect(colA).not.toBe(colB);

    stack.execute(new SetColumnOptionCommand(doc, tA, colA, 'align', undefined, 'center'));
    expect(colA.align).toBe('center');
    expect(colB.align).toBeUndefined();
    expect(tB.options.columns).toHaveLength(2);
  });

  it('SetColumnsCommand 改 A 表列结构不碰 B 表', () => {
    const { doc, stack } = makeDoc();
    const tA = mkTable(0, 'A');
    const tB = mkTable(300, 'B');
    doc.panelAt(0)!.printElements = [tA, tB];
    const fromA = tA.options.columns as Record<string, unknown>[];
    stack.execute(new SetColumnsCommand(doc, tA, fromA, [fromA[0]!]));
    expect(tA.options.columns).toHaveLength(1);
    expect(tB.options.columns).toHaveLength(2);
  });

  it('复制粘贴表格：新表的列与源表不共享引用', () => {
    const { doc, stack } = makeDoc();
    const tA = mkTable(0, 'A');
    const panel = doc.panelAt(0)!;
    panel.printElements = [tA];
    stack.execute(new CopyElementsCommand(doc, panel, [tA]));
    expect(panel.printElements).toHaveLength(2);
    const tB = panel.printElements![1]!;
    const colA = (tA.options.columns as Record<string, unknown>[])[0]!;
    const colB = (tB.options.columns as Record<string, unknown>[])[0]!;
    expect(colB).not.toBe(colA);
    // 改副本的列不影响原件
    (colB as Record<string, unknown>).title = 'B改';
    expect(colA.title).toBe('A1');
  });

  it('两张表各自的 field 独立（多表格常见配置）', () => {
    const { doc } = makeDoc();
    const tA = mkTable(0, 'A');
    const tB = mkTable(300, 'B');
    doc.panelAt(0)!.printElements = [tA, tB];
    expect(tA.options.field).toBe('ARows');
    expect(tB.options.field).toBe('BRows');
    // 列绑定字段也独立
    expect((tA.options.columns as Record<string, unknown>[])[0]!.field).toBe('c1');
    expect((tB.options.columns as Record<string, unknown>[])[0]!.title).toBe('B1');
  });
});

describe('多页面板命令', () => {
  it('SetPanelOptionsCommand 写页面属性并可撤销', () => {
    const { doc, stack } = makeDoc();
    const panel = doc.panelAt(0)!;
    stack.execute(new SetPanelOptionsCommand(doc, panel, {
      paperHeader: 50,
      paperNumberDisabled: true,
      watermarkOptions: { content: '内部资料' },
    }));
    expect(panel.paperHeader).toBe(50);
    expect(panel.paperNumberDisabled).toBe(true);
    expect(panel.watermarkOptions?.content).toBe('内部资料');
    stack.undo();
    expect(panel.paperHeader).toBeUndefined();
    expect(panel.paperNumberDisabled).toBeUndefined();
    expect(panel.watermarkOptions).toBeUndefined();
  });

  it('AddPanelCommand 在当前页后插入，撤销后移除', () => {
    const { doc, stack } = makeDoc();
    const before = doc.panels.length;
    const cmd = new AddPanelCommand(doc, 0);
    stack.execute(cmd);
    expect(doc.panels).toHaveLength(before + 1);
    expect(doc.panels[1]).toBe(cmd.created);
    expect(cmd.created.width).toBe(210);
    stack.undo();
    expect(doc.panels).toHaveLength(before);
    stack.redo();
    expect(doc.panels[1]).toBe(cmd.created);
  });

  it('RemovePanelCommand 至少保留一页，撤销回原位', () => {
    const { doc, stack } = makeDoc();
    const cmd = new AddPanelCommand(doc, 0);
    stack.execute(cmd);
    const second = cmd.created;
    stack.execute(new RemovePanelCommand(doc, second));
    expect(doc.panels).toHaveLength(1);
    stack.undo();
    expect(doc.panels[1]).toBe(second);
    // 最后一页不允许删除
    stack.execute(new RemovePanelCommand(doc, doc.panels[1]!));
    stack.execute(new RemovePanelCommand(doc, doc.panels[0]!));
    expect(doc.panels).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 拖动方向 element.options.axis：'h' 只能横拖、'v' 只能竖拖
// ---------------------------------------------------------------------------
describe('拖动方向（axis）', () => {
  it('只认 h / v 两个精确值，其余一律不约束', () => {
    expect(dragAxisOf({ axis: 'h' })).toBe('h');
    expect(dragAxisOf({ axis: 'v' })).toBe('v');
    expect(dragAxisOf({ axis: '' })).toBeUndefined();
    expect(dragAxisOf({ axis: undefined })).toBeUndefined();
    expect(dragAxisOf({ axis: 'H' })).toBeUndefined();
    expect(dragAxisOf({ axis: 'horizontal' })).toBeUndefined();
    expect(dragAxisOf({ axis: 'x' })).toBeUndefined();
    expect(dragAxisOf({})).toBeUndefined();
  });

  it('按轴抹掉另一方向的位移，未设 axis 时两轴都保留', () => {
    expect(constrainDelta('h', 12, -7)).toEqual({ dx: 12, dy: 0 });
    expect(constrainDelta('v', 12, -7)).toEqual({ dx: 0, dy: -7 });
    expect(constrainDelta(undefined, 12, -7)).toEqual({ dx: 12, dy: -7 });
  });

  it('抹零为真正的 0，不会把 -0 或 NaN 带进坐标', () => {
    const h = constrainDelta('h', 0, 5);
    expect(Object.is(h.dy, 0)).toBe(true);
    expect(h.dx).toBe(0);
    const v = constrainDelta('v', 5, 0);
    expect(Object.is(v.dx, 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 原版两个开关：element.options.draggable 与 template.willOutOfBounds
// ---------------------------------------------------------------------------
describe('逐元素可拖动 / 越界开关（按原版规则）', () => {
  const panel = { width: 210, height: 297 }; // mm
  const ptW = 210 * 72 / 25.4;
  const ptH = 297 * 72 / 25.4;

  it('draggable 默认 true，仅 false 或 "false" 视为锁定', () => {
    expect(isDraggable({})).toBe(true);
    expect(isDraggable({ draggable: true })).toBe(true);
    expect(isDraggable({ draggable: undefined })).toBe(true);
    expect(isDraggable({ draggable: false })).toBe(false);
    expect(isDraggable({ draggable: 'false' })).toBe(false);
  });

  it('框选只看矩形相交：锁定元素也能入选，只是拖不动', () => {
    const locked = { options: { left: 10, top: 10, width: 50, height: 20, draggable: false } };
    const normal = { options: { left: 70, top: 10, width: 50, height: 20 } };
    const outside = { options: { left: 200, top: 10, width: 50, height: 20 } };
    const box = { left: 0, top: 0, right: 100, bottom: 50 };
    expect(elementsInMarquee([locked, normal, outside], box)).toEqual([locked, normal]);
    expect(isDraggable(locked.options)).toBe(false); // 选中资格不等于位置可变资格
    // 仅贴边（left === right）不算相交，沿用原来的严格不等式
    expect(elementsInMarquee([locked], { ...box, right: 10 })).toEqual([]);
    // 兼容字符串数字
    const strNum = { options: { left: '20', top: '5', width: '30', height: '15' } };
    expect(elementsInMarquee([strNum], box)).toEqual([strNum]);
  });

  it('框选标记：只有锁定元素画琥珀色框，旋转元素标记跟着转', () => {
    const locked = {
      options: { left: 10, top: 20, width: 50, height: 30, draggable: false },
      printElementType: { type: 'text' },
    } as PrintElement;
    const normal = {
      options: { left: 70, top: 20, width: 50, height: 30 },
      printElementType: { type: 'text' },
    } as PrintElement;
    const rotated = {
      ...locked,
      options: { ...locked.options, rotate: 30 },
    } as PrintElement;
    const html = marqueeLockedMarkup([normal, locked, rotated]);
    expect(html.match(/hp-designer-marquee-locked/g)).toHaveLength(2);
    expect(html).toContain('left:10pt;top:20pt;width:50pt;height:30pt');
    expect(html).toContain('transform:rotate(30deg)');
    expect(marqueeLockedMarkup([normal])).toBe('');
  });

  it('withinPaper 按原版四条边界检查（左/上/右/下）', () => {
    const r = { left: 10, top: 10, width: 100, height: 50 };
    expect(withinPaper(r, panel)).toBe(true);
    expect(withinPaper({ ...r, left: -0.5 }, panel)).toBe(false);
    expect(withinPaper({ ...r, top: -0.5 }, panel)).toBe(false);
    expect(withinPaper({ ...r, left: ptW - 100 }, panel)).toBe(true); // 右边界恰好相等
    expect(withinPaper({ ...r, left: ptW - 99 }, panel)).toBe(false);
    expect(withinPaper({ ...r, top: ptH - 50 }, panel)).toBe(true); // 下边界恰好相等
    expect(withinPaper({ ...r, top: ptH - 49 }, panel)).toBe(false);
  });

  it('settleRect：允许越界时原样返回；禁止越界时限制到纸边（不弹回）', () => {
    const from = { left: 10, top: 10, width: 100, height: 50 };
    const outside = { left: -20, top: 10, width: 100, height: 50 };
    expect(settleRect(outside, from, true, panel)).toBe(outside);
    // 左侧越界：停在 left=0，尺寸不变（旧行为是整体退回 from）
    expect(settleRect(outside, from, false, panel)).toEqual({ ...outside, left: 0 });
    // 上侧越界
    expect(settleRect({ left: 10, top: -3, width: 100, height: 50 }, from, false, panel))
      .toEqual({ left: 10, top: 0, width: 100, height: 50 });
    // 右下越界：贴在右下角，左上 = 纸宽/纸高 - 元素宽高
    const br = { left: ptW - 40, top: ptH - 20, width: 100, height: 50 };
    const brSettled = settleRect(br, from, false, panel);
    expect(brSettled.left).toBeCloseTo(ptW - 100, 5);
    expect(brSettled.top).toBeCloseTo(ptH - 50, 5);
    expect(brSettled.width).toBe(100);
    expect(brSettled.height).toBe(50);
    // 纸内不动，且不产生新对象（拖动中每条 mousemove 都跑，避免无谓重建）
    const inside = { left: 20, top: 10, width: 100, height: 50 };
    expect(settleRect(inside, from, false, panel)).toBe(inside);
  });

  it('clampGroupDelta：多选整组按包围盒统一约束位移（四边一致、保持刚体）', () => {
    // 两个元素：甲在左上、乙在右下；无论哪个当基准格，同一鼠标位移都应得到同一整组位移
    const rects = [
      { left: 40, top: 60, width: 120, height: 30 },
      { left: 200, top: 120, width: 120, height: 30 },
    ];
    // 整组包围盒 [40,200] x [60,150]
    expect(clampGroupDelta(-100, 0, rects, panel)).toEqual({ dx: -40, dy: 0 }); // 左边界：甲贴 0
    expect(clampGroupDelta(0, -100, rects, panel)).toEqual({ dx: 0, dy: -60 }); // 上边界：甲贴 0
    expect(clampGroupDelta(500, 0, rects, panel).dx).toBeCloseTo(ptW - 320, 5); // 右边界：乙右缘贴纸宽
    expect(clampGroupDelta(0, 1000, rects, panel).dy).toBeCloseTo(ptH - 150, 5); // 下边界：乙下缘贴纸高
    // 纸内移动不做限制
    expect(clampGroupDelta(30, 20, rects, panel)).toEqual({ dx: 30, dy: 20 });
    // 整组比纸还宽：可位移区间为空时，包围盒左边贴 0（不反向甩出）
    const wide = [
      { left: 10, top: 0, width: ptW, height: 20 },
      { left: 10 + ptW, top: 0, width: 100, height: 20 },
    ];
    expect(clampGroupDelta(50, 0, wide, panel).dx).toBe(-10);
    // 空数组原样返回
    expect(clampGroupDelta(5, 6, [], panel)).toEqual({ dx: 5, dy: 6 });
  });

  it('settleRect 缩放：只限制被拖的边，对边不动', () => {
    // 拖右边超出纸宽：宽度收到纸边，left 不变
    const e = settleRect({ left: ptW - 60, top: 10, width: 100, height: 50 }, { left: 0, top: 0, width: 0, height: 0 }, false, panel, 'e');
    expect(e.left).toBe(ptW - 60);
    expect(e.left + e.width).toBeCloseTo(ptW, 5);
    // 拖左边超出 0：left 归 0，右边界保持原位
    const w = settleRect({ left: -30, top: 10, width: 130, height: 50 }, { left: 0, top: 0, width: 0, height: 0 }, false, panel, 'w');
    expect(w.left).toBe(0);
    expect(w.width).toBe(100);
    // 拖下边超出纸高：高度收到纸边，top 不变
    const s = settleRect({ left: 10, top: ptH - 30, width: 100, height: 90 }, { left: 0, top: 0, width: 0, height: 0 }, false, panel, 's');
    expect(s.top).toBe(ptH - 30);
    expect(s.height).toBeCloseTo(30, 5);
    // 拖上边超出 0：top 归 0，下边界保持原位
    const n = settleRect({ left: 10, top: -20, width: 100, height: 70 }, { left: 0, top: 0, width: 0, height: 0 }, false, panel, 'n');
    expect(n.top).toBe(0);
    expect(n.height).toBe(50);
    // 右下角同时越界
    const se = settleRect({ left: ptW - 50, top: ptH - 40, width: 100, height: 80 }, { left: 0, top: 0, width: 0, height: 0 }, false, panel, 'se');
    expect(se.left).toBe(ptW - 50);
    expect(se.left + se.width).toBeCloseTo(ptW, 5);
    expect(se.top).toBe(ptH - 40);
    expect(se.top + se.height).toBeCloseTo(ptH, 5);
  });

  it('willOutOfBounds 默认 false 且通过命令可切换、可撤销', () => {
    const tpl: Template = { panels: [{ width: 210, height: 297, printElements: [] }] };
    const doc = new DesignerDocument({ container: null as never, template: tpl }, defaultRegistry);
    const stack = new CommandStack(doc);
    expect(doc.willOutOfBounds).toBe(false);
    stack.execute(new SetWillOutOfBoundsCommand(doc, true));
    expect(doc.willOutOfBounds).toBe(true);
    // 模板 JSON 不带设计器配置字段（对齐旧引擎 getJson）
    expect(JSON.parse(doc.toJSON())).toEqual(tpl);
    stack.undo();
    expect(doc.willOutOfBounds).toBe(false);
    stack.redo();
    expect(doc.willOutOfBounds).toBe(true);
  });

  it('缩放/网格/标尺进同一撤销栈，但不触发文档变更', () => {
    const { doc, stack } = makeDoc();
    let emits = 0;
    doc.onChange(() => { emits += 1; });
    const appliedZoom: number[] = [];
    const appliedGuides: { grid: boolean; ruler: boolean }[] = [];
    const setZoom = (z: number): void => { appliedZoom.push(z); };
    const setGuides = (g: { grid: boolean; ruler: boolean }): void => { appliedGuides.push({ ...g }); };

    stack.execute(new SetZoomCommand(setZoom, 1, 1.1));
    stack.execute(new SetGuidesCommand(setGuides, { grid: false, ruler: false }, { grid: true, ruler: false }));
    expect(appliedZoom).toEqual([1.1]);
    expect(appliedGuides).toEqual([{ grid: true, ruler: false }]);
    expect(stack.canUndo).toBe(true);
    expect(emits).toBe(0); // silent 命令不标记「已修改」

    stack.undo(); // 撤销网格
    expect(appliedGuides.at(-1)).toEqual({ grid: false, ruler: false });
    stack.undo(); // 撤销缩放
    expect(appliedZoom.at(-1)).toBe(1);
    expect(stack.canUndo).toBe(false);
    expect(stack.canRedo).toBe(true);

    stack.redo();
    expect(appliedZoom.at(-1)).toBe(1.1);
    stack.redo();
    expect(appliedGuides.at(-1)).toEqual({ grid: true, ruler: false });
    expect(emits).toBe(0);
  });

  it('连续缩放合并为一条历史，撤销回到起点', () => {
    const { doc, stack } = makeDoc();
    const applied: number[] = [];
    const setZoom = (z: number): void => { applied.push(z); };
    stack.execute(new SetZoomCommand(setZoom, 1, 1.1));
    stack.execute(new SetZoomCommand(setZoom, 1.1, 1.2));
    stack.execute(new SetZoomCommand(setZoom, 1.2, 1.3));
    expect(applied).toEqual([1.1, 1.2, 1.3]);
    stack.undo();
    expect(applied.at(-1)).toBe(1);
    expect(stack.canUndo).toBe(false);
  });

  it('构造参数 willOutOfBounds=true 可覆盖默认 false', () => {
    const tpl: Template = { panels: [{ width: 210, height: 297 }] };
    const doc = new DesignerDocument({ container: null as never, template: tpl, willOutOfBounds: true }, defaultRegistry);
    expect(doc.willOutOfBounds).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 页眉线 / 页脚线拖动落点限制（对齐原版 bundle 8597-8612）
// ---------------------------------------------------------------------------
describe('页眉/页脚线拖动限制', () => {
  const panel = { width: 210, height: 297, paperHeader: 49.5, paperFooter: 780 };

  it('页眉线：正常落点原样返回，<0 限制到 0，>=页脚 限制到 footer-10', () => {
    expect(clampLineTop('header', 60, panel)).toBe(60);
    expect(clampLineTop('header', -5, panel)).toBe(0);
    expect(clampLineTop('header', 0, panel)).toBe(0);
    expect(clampLineTop('header', 780, panel)).toBe(770);
    expect(clampLineTop('header', 900, panel)).toBe(770);
  });

  it('页脚线：正常落点原样返回，<=页眉 限制到 header+10', () => {
    expect(clampLineTop('footer', 750, panel)).toBe(750);
    expect(clampLineTop('footer', 49.5, panel)).toBe(59.5);
    expect(clampLineTop('footer', 0, panel)).toBe(59.5);
  });

  it('两线依次保存后仍保留 >=10pt 内容区间', () => {
    // 页眉先拖到页脚下方 → 限制到 footer-10 并保存
    const header = clampLineTop('header', 1000, panel);
    const moved = { ...panel, paperHeader: header };
    // 页脚随后拖到页眉处 → 用更新后的 paperHeader 限制到 +10
    const footer = clampLineTop('footer', header, moved);
    expect(footer - header).toBeGreaterThanOrEqual(10);
  });

  it('缺省字段用纸张高度作参照', () => {
    const bare = { width: 210, height: 297 };
    // paperFooter 未设置 → 用纸高 841.89pt 作参照
    expect(clampLineTop('header', 900, bare)).toBeCloseTo(841.89 - 10, 1);
    // paperHeader 未设置 → 0 作参照
    expect(clampLineTop('footer', -5, bare)).toBe(10);
  });
});

describe('设计态画布取值：绑定字段/testdata 对齐旧版 design()', () => {
  const render = (el: any, data: Record<string, unknown>) =>
    renderDesignElement(el, { registry: defaultRegistry, data });

  it('绑定字段的文本：画布显示 testData，不读真实 printData', () => {
    const el = {
      options: { left: 0, top: 0, width: 120, height: 14, field: 'name', testData: '古力娜扎', title: '姓名' },
      printElementType: { type: 'text' },
    };
    const r = render(el, { name: '黄磊' });
    expect(r.html).toContain('姓名：');
    expect(r.html).toContain('古力娜扎');
    expect(r.html).not.toContain('黄磊');
  });

  it('改 testData 后重新渲染即时反映（同一次编辑流程）', () => {
    const el = {
      options: { left: 0, top: 0, width: 120, height: 14, field: 'name', testData: '甲', title: '姓名' },
      printElementType: { type: 'text' },
    };
    expect(render(el, { name: '真实' }).html).toContain('甲');
    el.options.testData = '乙';
    const r2 = render(el, { name: '真实' });
    expect(r2.html).toContain('乙');
    expect(r2.html).not.toContain('甲');
  });

  it('绑定字段但无 testData：画布写空串，不回落到真实 printData', () => {
    const el = {
      options: { left: 0, top: 0, width: 120, height: 14, field: 'name', title: '姓名' },
      printElementType: { type: 'text' },
    };
    const r = render(el, { name: '黄磊' });
    expect(r.html).toContain('姓名：');
    expect(r.html).not.toContain('黄磊');
  });

  it('未绑定字段：仍显示 title，不受测试数据逻辑影响', () => {
    const el = {
      options: { left: 0, top: 0, width: 120, height: 14, title: '纯标题' },
      printElementType: { type: 'text' },
    };
    const r = render(el, { name: '黄磊' });
    expect(r.html).toContain('纯标题');
  });

  it('表格：testData(JSON 字符串)解析成行，画布不读真实数据', () => {
    const el = {
      options: {
        left: 0, top: 0, width: 400, height: 120, field: 'table',
        testData: JSON.stringify([{ id: 'T1', name: '测试列' }]),
        columns: [[{ title: '编号', field: 'id' }, { title: '名称', field: 'name' }]],
      },
      printElementType: { type: 'table' },
    };
    const r = render(el, { table: [{ id: 'R1', name: '真实行' }] });
    expect(r.html).toContain('测试列');
    expect(r.html).not.toContain('真实行');
  });

  it('表格无 testData：缺省一行空表，不读真实数据', () => {
    const el = {
      options: {
        left: 0, top: 0, width: 400, height: 120, field: 'table',
        columns: [[{ title: '编号', field: 'id' }]],
      },
      printElementType: { type: 'table' },
    };
    const r = render(el, { table: [{ id: 'R1' }] });
    expect(r.html).not.toContain('R1');
  });

  it('嵌套点路径 field：testData 按 a.b 写入，画布正确取到', () => {
    const el = {
      options: { left: 0, top: 0, width: 120, height: 14, field: 'user.name', testData: '测试姓名', title: '姓名' },
      printElementType: { type: 'text' },
    };
    const r = render(el, { user: { name: '真实姓名' } });
    expect(r.html).toContain('测试姓名');
    expect(r.html).not.toContain('真实姓名');
  });

  it('H-26 HTML 元素：绑定字段 + formatter 返回 HTML 字符串，原样插入不转义', () => {
    const el = {
      options: {
        left: 0, top: 0, width: 120, height: 40, field: 'name', testData: '张三',
        formatter: 'function(v){ return "<span style=\\"color:red\\">"+v+"</span>"; }',
      },
      printElementType: { type: 'html' },
    };
    const html = render(el, { name: '真实' }).html;
    expect(html).toContain('<span style="color:red">张三</span>');
    expect(html).not.toContain('[object');
  });

  it('H-26 HTML 元素：formatter 返回 DOM 节点，画布取 outerHTML（对齐打印态）', () => {
    const el = {
      options: {
        left: 0, top: 0, width: 120, height: 40, field: 'name', testData: '张三',
        formatter: 'function(v){ return { nodeType: 1, outerHTML: "<span style=\\"color:red\\">"+v+"</span>" }; }',
      },
      printElementType: { type: 'html' },
    };
    const html = render(el, { name: '真实' }).html;
    expect(html).toContain('<span');
    expect(html).toContain('张三');
    expect(html).not.toContain('[object');
  });
});

describe('图片压缩：等比尺寸与输出类型（纯函数，Node 可测）', () => {
  it('小于上限不缩放、不放大', () => {
    expect(fitImageSize(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });

  it('超过上限按最长边等比缩放', () => {
    const r = fitImageSize(3200, 1600, 1600);
    expect(r).toEqual({ width: 1600, height: 800 });
  });

  it('竖图按高度等比缩放', () => {
    const r = fitImageSize(900, 2700, 1600);
    expect(r.height).toBe(1600);
    expect(r.width).toBe(533); // round(900 * 1600/2700)
  });

  it('极窄图缩放后最短边至少 1px', () => {
    const r = fitImageSize(10000, 1, 100);
    expect(r.width).toBe(100);
    expect(r.height).toBe(1);
  });

  it('非法尺寸/上限走安全回退', () => {
    expect(fitImageSize(0, 100, 1600)).toEqual({ width: 0, height: 0 });
    expect(fitImageSize(NaN, 100, 1600)).toEqual({ width: 0, height: 0 });
    // 上限非法 -> 用默认上限
    expect(fitImageSize(3200, 3200, 0)).toEqual({
      width: DEFAULT_MAX_EDGE, height: DEFAULT_MAX_EDGE,
    });
  });

  it('输出类型：auto 保留透明源，显式覆盖', () => {
    expect(outputMimeOf('image/png', 'auto')).toBe('image/png');
    expect(outputMimeOf('image/webp', 'auto')).toBe('image/png');
    expect(outputMimeOf('image/jpeg', 'auto')).toBe('image/jpeg');
    expect(outputMimeOf('image/png', 'image/jpeg')).toBe('image/jpeg');
    expect(outputMimeOf('image/jpeg', 'image/png')).toBe('image/png');
  });
});

describe('设计器：线元素缩放把手对齐旧引擎', () => {
  const ALL = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'r'];

  it('横线两端把手 + 中点法线旋转（["w","e","r"]）', () => {
    expect(handlesForType('hline')).toEqual(['w', 'e', 'r']);
  });

  it('竖线两端把手 + 中点法线旋转（["n","s","r"]）', () => {
    expect(handlesForType('vline')).toEqual(['n', 's', 'r']);
  });

  it('线元素两端把手：横线左右、竖线上下，且不含四角斜向把手', () => {
    for (const type of ['hline', 'vline']) {
      const dirs = handlesForType(type);
      expect(dirs).toContain('r');
      expect(dirs).not.toContain('nw');
      expect(dirs).not.toContain('ne');
      expect(dirs).not.toContain('sw');
      expect(dirs).not.toContain('se');
      // 横线只有左右把手，不含上下；竖线只有上下把手，不含左右
      if (type === 'hline') {
        expect(dirs).toEqual(['w', 'e', 'r']);
        expect(dirs).not.toContain('n');
        expect(dirs).not.toContain('s');
      } else {
        expect(dirs).toEqual(['n', 's', 'r']);
        expect(dirs).not.toContain('e');
        expect(dirs).not.toContain('w');
      }
    }
  });

  it('表格保留 8 向缩放把手但没有旋转把手（表格不支持旋转）', () => {
    const dirs = handlesForType('table');
    expect(dirs).not.toContain('r');
    expect(dirs).toEqual(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);
  });

  it('其它元素保持全部 9 个把手，不回退', () => {
    for (const type of ['text', 'longText', 'image', 'rect', 'oval', 'qrcode', 'barcode', undefined]) {
      expect(handlesForType(type)).toEqual(ALL);
    }
  });
});

/**
 * 字段名候选：参照的字段字典是 `{ field, text }`（模板级 fields 或元素 options.fields），
 * 下拉显示 text、写回 field；没声明字典时候选为空，字段名退回输入框。
 */
describe('字段名候选（字段字典）', () => {
  it('没声明字典时候选为空（字段名退回输入框）', () => {
    expect(normalizeFields(undefined)).toEqual([]);
    expect(normalizeFields([])).toEqual([]);
  });

  it('字典项：显示 text，取值 field', () => {
    expect(
      normalizeFields([{ field: 'name', text: '姓名' }, { field: 'orderNo', text: '订单号' }]),
    ).toEqual([
      { field: 'name', text: '姓名' },
      { field: 'orderNo', text: '订单号' },
    ]);
  });

  it('同 field 只保留第一项，空 field 丢弃，text 为空回落 field', () => {
    expect(
      normalizeFields([
        { field: 'name', text: '姓名' },
        { field: 'name', text: '重复' },
        { field: '', text: '空' },
        { field: 'qty', text: '  ' },
      ]),
    ).toEqual([
      { field: 'name', text: '姓名' },
      { field: 'qty', text: 'qty' },
    ]);
  });

  it('字符串与字典项可混用', () => {
    expect(normalizeFields(['code', { field: 'date', text: '日期' }])).toEqual([
      { field: 'code', text: 'code' },
      { field: 'date', text: '日期' },
    ]);
  });
});

describe('设计态条码自动增宽', () => {
  const render = (el: any) => renderDesignElement(el, { registry: defaultRegistry, data: {} });

  it('text 条形码：设计态报告的宽度跟随码图自然宽度（只放大）', () => {
    const r = render({
      options: { left: 20, top: 20, width: 60, height: 40, title: '123456789', textType: 'barcode', barWidth: 2, barAutoWidth: 'true' },
      printElementType: { type: 'text' },
    });
    expect((r as any).width).toBeGreaterThan(60);
  });

  it('独立 barcode 控件：设计态同样报告撑开后的宽度', () => {
    const r = render({
      options: { left: 20, top: 20, width: 60, height: 40, title: '条形码', testData: '123456789', barcodeType: 'code128', barWidth: 2, barAutoWidth: true },
      printElementType: { type: 'barcode' },
    });
    expect((r as any).width).toBeGreaterThan(60);
  });

  it('自然宽度比声明窄时不缩小', () => {
    const r = render({
      options: { left: 20, top: 20, width: 300, height: 40, title: '1', textType: 'barcode', barWidth: 1, barAutoWidth: 'true' },
      printElementType: { type: 'text' },
    });
    expect((r as any).width).toBeUndefined();
  });

  it('写回：报告宽度写进 options.width，且再次写回幂等（不会反复放大）', () => {
    const el: any = {
      options: { left: 20, top: 20, width: 60, height: 40, title: '123456789', textType: 'barcode', barWidth: 2, barAutoWidth: 'true' },
      printElementType: { type: 'text' },
    };
    const reported = (render(el) as any).width as number;
    expect(typeof reported).toBe('number');
    expect(writeBackAutoWidth(el, reported)).toBe(true);
    expect(el.options.width).toBe(Math.ceil(reported));
    // 写回后再次渲染不再报告更宽的值，重复写回也不改文档
    expect(writeBackAutoWidth(el, reported)).toBe(false);
    expect(writeBackAutoWidth(el, (render(el) as any).width)).toBe(false);
    expect(el.options.width).toBe(Math.ceil(reported));
  });

  it('写回：关闭自动增宽时不写（r.width 未报告）', () => {
    const el: any = {
      options: { left: 20, top: 20, width: 60, height: 40, title: '123456789', textType: 'barcode', barWidth: 2 },
      printElementType: { type: 'text' },
    };
    expect((render(el) as any).width).toBeUndefined();
    expect(writeBackAutoWidth(el, (render(el) as any).width)).toBe(false);
    expect(el.options.width).toBe(60);
  });
});

describe('隐藏表头（tableHeaderRepeat:none）的设计态与打印态', () => {
  const cols = [[{ title: '名称', field: 'name', width: 300, checked: true }]];
  const el = (repeat: string) => ({
    options: { left: 20, top: 20, width: 320, height: 60, field: 'rows', tableHeaderRepeat: repeat, columns: cols },
    printElementType: { type: 'table' },
  });

  it('设计态：repeat=none 仍输出 thead（参照设计态保留表头供选列）', () => {
    const html = renderDesignElement(el('none') as any, { registry: defaultRegistry, data: {} }).html;
    expect(html).toContain('<thead');
    expect(html).toContain('名称');
  });

  it('设计态：repeat=none 表头标 firebrick、th 透明（参照的设计态高亮）', () => {
    const html = renderDesignElement(el('none') as any, { registry: defaultRegistry, data: {} }).html;
    const thead = html.slice(html.indexOf('<thead'), html.indexOf('</thead>'));
    const tr = /<tr[^>]*style="([^"]*)"/.exec(thead)![1]!;
    const th = /<th[^>]*style="([^"]*)"/.exec(thead)![1]!;
    expect(tr).toContain('background:firebrick');
    expect(th).toContain('background:transparent');
  });

  it('设计态：first/page/true 都输出 thead 且不标红', () => {
    for (const v of ['first', 'page', 'true']) {
      const html = renderDesignElement(el(v) as any, { registry: defaultRegistry, data: {} }).html;
      expect(html).toContain('<thead');
      expect(html).not.toContain('firebrick');
    }
  });

  it('打印态：repeat=none 有数据时不输出 thead（设计态标识不外泄）', async () => {
    const tpl = {
      panels: [{ width: 210, height: 297, paperFooter: 780, printElements: [el('none')] }],
    } as unknown as Template;
    const res = await layoutTemplate(tpl, { rows: [{ name: '甲' }] });
    const html = res.pages[0]!.elements[0]!.html;
    expect(html).not.toContain('<thead');
    expect(html).not.toContain('firebrick');
    expect(html).toContain('甲');
  });

  it('打印态：repeat=page 仍输出 thead', async () => {
    const tpl = {
      panels: [{ width: 210, height: 297, paperFooter: 780, printElements: [el('page')] }],
    } as unknown as Template;
    const res = await layoutTemplate(tpl, { rows: [{ name: '甲' }] });
    expect(res.pages[0]!.elements[0]!.html).toContain('<thead');
  });
});

describe('设计态表格不填 field：补一行空白占位（对齐参照）', () => {
  const el = (field?: string) => ({
    options: {
      left: 20, top: 20, width: 320, height: 60,
      ...(field === undefined ? {} : { field }),
      columns: [[{ title: '名称', field: 'name', width: 300, checked: true }]],
    },
    printElementType: { type: 'table' },
  });

  it('不填 field：设计态 tbody 仍有 1 行空白占位，不留空 tbody', () => {
    for (const field of [undefined, '']) {
      const html = renderDesignElement(el(field) as any, { registry: defaultRegistry, data: {} }).html;
      const body = html.slice(html.indexOf('<tbody'), html.indexOf('</tbody>'));
      expect(body.match(/<tr[ >]/g) ?? [], `field=${field}`).toHaveLength(1);
      expect(body, `field=${field}`).toContain('<td');
    }
  });

  it('填了 field 但数据为空：同样补 1 行空白占位', () => {
    const html = renderDesignElement(el('rows') as any, { registry: defaultRegistry, data: {} }).html;
    const body = html.slice(html.indexOf('<tbody'), html.indexOf('</tbody>'));
    expect(body.match(/<tr[ >]/g) ?? []).toHaveLength(1);
  });
});

describe('设计态表格码列空值占位（不渲染码尺寸）', () => {
  const cols = [[
    { title: '条码', field: 'code', width: 160, checked: true, tableTextType: 'barcode' },
    { title: '二维码', field: 'url', width: 160, checked: true, tableTextType: 'qrcode' },
  ]];
  const el = (testData?: string) => ({
    options: {
      left: 20, top: 20, width: 320, height: 60, field: 'rows', fontSize: 9,
      columns: cols,
      ...(testData === undefined ? {} : { testData }),
    },
    printElementType: { type: 'table' },
  });
  const bodyOf = (testData?: string) => {
    const html = renderDesignElement(el(testData) as any, { registry: defaultRegistry, data: {} }).html;
    return html.slice(html.indexOf('<tbody'), html.indexOf('</tbody>'));
  };

  it('设计态空占位行：码列不输出 svg、不写码的固定高度 49.75pt', () => {
    const body = bodyOf();
    expect(body).not.toContain('<svg');
    expect(body).not.toContain('49.75pt');
    expect(body).not.toContain('40.00pt');
    expect(body).not.toContain('hp-code-text');
  });

  it('设计态填了真实码值：仍正常渲染码（svg + 码固定高度）', () => {
    const body = bodyOf(JSON.stringify([{ code: 'ABC123', url: 'https://example.com' }]));
    expect(body).toContain('<svg');
    expect(body).toContain('height:40.00pt');
  });
});

describe('表尾三态在设计态与打印态一致', () => {
  const sumCols = [[
    { title: '名称', field: 'name', width: 200, checked: true },
    { title: '金额', field: 'amount', width: 200, checked: true, tableSummary: 'sum', tableSummaryTitle: true },
  ]];
  const el = (repeat?: string) => ({
    options: {
      left: 20, top: 20, width: 400, height: 60, field: 'rows', fontSize: 9,
      columns: sumCols,
      testData: JSON.stringify([{ name: '甲', amount: 10 }, { name: '乙', amount: 20 }]),
      ...(repeat === undefined ? {} : { tableFooterRepeat: repeat }),
    },
    printElementType: { type: 'table' },
  });
  const designHasTfoot = (repeat?: string) =>
    renderDesignElement(el(repeat) as any, { registry: defaultRegistry, data: {} }).html.includes('<tfoot');

  it('设计态：tableFooterRepeat=no 不出表尾（曾错误地出了合计行）', () => {
    expect(designHasTfoot('no')).toBe(false);
  });

  it('设计态：默认 / last / page 仍出表尾', () => {
    expect(designHasTfoot(undefined)).toBe(true);
    expect(designHasTfoot('last')).toBe(true);
    expect(designHasTfoot('page')).toBe(true);
  });

  it('打印态：no 不出表尾，其它模式照常出（设计/打印两态一致）', async () => {
    for (const [repeat, want] of [['no', false], ['last', true], ['page', true]] as const) {
      const tpl = {
        panels: [{ width: 210, height: 297, paperFooter: 780, printElements: [el(repeat)] }],
      } as unknown as Template;
      const res = await layoutTemplate(tpl, { rows: [{ name: '甲', amount: 10 }] });
      expect(res.pages[0]!.elements[0]!.html.includes('<tfoot')).toBe(want);
    }
  });
});

describe('旋转元素：局部轴缩放与旋转后外接框越界约束', () => {
  const from = { left: 100, top: 100, width: 160, height: 60 };
  const rad = (deg: number) => (deg * Math.PI) / 180;
  /** 世界坐标中，把局部向量 (lx,ly) 旋转 rotation 度 */
  const worldVec = (lx: number, ly: number, rotation: number) => ({
    x: lx * Math.cos(rad(rotation)) - ly * Math.sin(rad(rotation)),
    y: lx * Math.sin(rad(rotation)) + ly * Math.cos(rad(rotation)),
  });
  const centerOf = (r: Rect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const worldPoint = (r: Rect, lx: number, ly: number, rotation: number) => {
    const c = centerOf(r);
    const v = worldVec(lx, ly, rotation);
    return { x: c.x + v.x, y: c.y + v.y };
  };

  it('拖单边 e：只改局部宽度，高度不变，对边（西侧中点）世界坐标保持不动', () => {
    const rotation = 30;
    const dv = worldVec(30, 0, rotation); // 沿元素局部 +x 拖 30pt（世界方向随旋转倾斜）
    const next = resizeRotatedRect(from, 'e', dv.x, dv.y, rotation);
    expect(next.width).toBeCloseTo(190, 5);
    expect(next.height).toBeCloseTo(60, 5);
    const anchor0 = worldPoint(from, -from.width / 2, 0, rotation);
    const anchor1 = worldPoint(next, -next.width / 2, 0, rotation);
    expect(anchor1.x).toBeCloseTo(anchor0.x, 5);
    expect(anchor1.y).toBeCloseTo(anchor0.y, 5);
  });

  it('拖单边 e：沿垂直局部 x 方向拖不会改变宽高（不再被世界 dx/dy 误导）', () => {
    const rotation = 45;
    const dv = worldVec(0, 25, rotation); // 局部 +y 方向
    const next = resizeRotatedRect(from, 'e', dv.x, dv.y, rotation);
    expect(next.width).toBeCloseTo(from.width, 5);
    expect(next.height).toBeCloseTo(from.height, 5);
    expect(next.left).toBeCloseTo(from.left, 5);
    expect(next.top).toBeCloseTo(from.top, 5);
  });

  it('拖单边 s：只改局部高度，宽度不变，对边（北侧中点）保持不动', () => {
    const rotation = 30;
    const dv = worldVec(0, 25, rotation);
    const next = resizeRotatedRect(from, 's', dv.x, dv.y, rotation);
    expect(next.width).toBeCloseTo(160, 5);
    expect(next.height).toBeCloseTo(85, 5);
    const a0 = worldPoint(from, 0, -from.height / 2, rotation);
    const a1 = worldPoint(next, 0, -next.height / 2, rotation);
    expect(a1.x).toBeCloseTo(a0.x, 5);
    expect(a1.y).toBeCloseTo(a0.y, 5);
  });

  it('拖角 se：局部 dx/dy 同时生效，对角（西北角）世界坐标保持不动', () => {
    const rotation = 30;
    const dv = worldVec(20, 10, rotation);
    const next = resizeRotatedRect(from, 'se', dv.x, dv.y, rotation);
    expect(next.width).toBeCloseTo(180, 5);
    expect(next.height).toBeCloseTo(70, 5);
    const a0 = worldPoint(from, -from.width / 2, -from.height / 2, rotation);
    const a1 = worldPoint(next, -next.width / 2, -next.height / 2, rotation);
    expect(a1.x).toBeCloseTo(a0.x, 5);
    expect(a1.y).toBeCloseTo(a0.y, 5);
  });

  it('quantizeRotatedResize：被拖尺寸取 0.5pt，对边基准点仍保持不动', () => {
    const rotation = 30;
    const desired = resizeRotatedRect(from, 'e', worldVec(30.3, 0, rotation).x, worldVec(30.3, 0, rotation).y, rotation);
    const q = quantizeRotatedResize(desired, from, 'e', rotation);
    expect(q.width).toBeCloseTo(190.5, 5);
    expect(q.height).toBe(from.height);
    const a0 = worldPoint(from, -from.width / 2, 0, rotation);
    const a1 = worldPoint(q, -q.width / 2, 0, rotation);
    expect(a1.x).toBeCloseTo(a0.x, 3);
    expect(a1.y).toBeCloseTo(a0.y, 3);
  });

  it('settleRotatedResize：禁止越界时按旋转后 AABB 把尺寸缩到纸内，四边都不出纸', () => {
    const panel = { width: 210, height: 297 };
    const ptW = (210 * 72) / 25.4;
    const ptH = (297 * 72) / 25.4;
    const rotation = 30;
    // 起始盒外接矩形在纸内，右侧贴近纸边
    const start = { left: 430, top: 300, width: 120, height: 60 };
    const dv = worldVec(400, 0, rotation); // 向右外拖很远
    const wanted = resizeRotatedRect(start, 'e', dv.x, dv.y, rotation);
    const settled = settleRotatedResize(wanted, start, 'e', rotation, false, panel);
    const ex = (settled.width * Math.cos(rad(rotation)) + settled.height * Math.sin(rad(rotation))) / 2;
    const ey = (settled.width * Math.sin(rad(rotation)) + settled.height * Math.cos(rad(rotation))) / 2;
    const cx = settled.left + settled.width / 2;
    const cy = settled.top + settled.height / 2;
    expect(cx + ex).toBeLessThanOrEqual(ptW + 1e-6);
    expect(cx - ex).toBeGreaterThanOrEqual(-1e-6);
    expect(cy - ey).toBeGreaterThanOrEqual(-1e-6);
    expect(cy + ey).toBeLessThanOrEqual(ptH + 1e-6);
    expect(settled.width).toBeLessThan(wanted.width);
    expect(settled.width).toBeGreaterThan(start.width);
    // 允许越界时原样返回
    expect(settleRotatedResize(wanted, start, 'e', rotation, true, panel)).toBe(wanted);
  });

  it('settleRotatedMove / clampRotatedRectToPaper：旋转元素移动被外接框限制在纸内', () => {
    const panel = { width: 210, height: 297 };
    const rotation = 30;
    const rect = { left: -80, top: -80, width: 160, height: 60 };
    const moved = settleRotatedMove(rect, rotation, false, panel);
    const ex = (rect.width * Math.cos(rad(rotation)) + rect.height * Math.sin(rad(rotation))) / 2;
    const ey = (rect.width * Math.sin(rad(rotation)) + rect.height * Math.cos(rad(rotation))) / 2;
    const cx = moved.left + rect.width / 2;
    const cy = moved.top + rect.height / 2;
    expect(cx - ex).toBeGreaterThanOrEqual(-1e-6);
    expect(cy - ey).toBeGreaterThanOrEqual(-1e-6);
    // 允许越界原样返回
    expect(settleRotatedMove(rect, rotation, true, panel)).toBe(rect);
    // 未旋转沿用四条边分别限制
    expect(settleRotatedMove({ left: -10, top: 100, width: 50, height: 30 }, 0, false, panel))
      .toEqual({ left: 0, top: 100, width: 50, height: 30 });
    // AABB 比纸还大时居中，不发生 NaN
    const huge = clampRotatedRectToPaper({ left: 0, top: 0, width: 2000, height: 2000 }, rotation, panel);
    expect(Number.isFinite(huge.left) && Number.isFinite(huge.top)).toBe(true);
  });
});

describe('旋转手柄：禁止越界时按旋转后外接框限角', () => {
  const panel = { width: 210, height: 297 };
  const rect = { left: 200, top: 10, width: 160, height: 60 }; // 中心 (280,40)，上方空间仅 40pt

  it('rotationFitsPaper：0° 在纸内；大角度旋转后外接框超出上边界', () => {
    expect(rotationFitsPaper(rect, 0, panel)).toBe(true);
    expect(rotationFitsPaper(rect, 45, panel)).toBe(false);
    expect(rotationFitsPaper(rect, 90, panel)).toBe(false);
  });

  it('clampRotationToPaper：候选可放行时原样返回（允许越界的行为不变）', () => {
    const inside = { left: 250, top: 350, width: 100, height: 50 };
    expect(clampRotationToPaper(inside, 45, 0, panel)).toBe(45);
    expect(clampRotationToPaper(inside, 137, 120, panel)).toBe(137);
  });

  it('clampRotationToPaper：从 0° 拖到 40° 被夹到贴边角度，旋转后 AABB 仍在纸内', () => {
    const clamped = clampRotationToPaper(rect, 40, 0, panel);
    expect(clamped).toBeGreaterThan(0);
    expect(clamped).toBeLessThan(40);
    expect(rotationFitsPaper(rect, clamped, panel)).toBe(true);
    // 0.5° 档位
    expect(Math.abs(clamped * 2 - Math.round(clamped * 2))).toBeLessThan(1e-6);
    // 刚好贴边附近：再多 0.5° 即越界
    expect(rotationFitsPaper(rect, clamped + 0.5, panel)).toBe(false);
  });

  it('clampRotationToPaper：反方向（0 → -40）同样夹到负向贴边角度', () => {
    const clamped = clampRotationToPaper(rect, -40, 0, panel);
    expect(clamped).toBeLessThan(0);
    expect(clamped).toBeGreaterThan(-40);
    expect(rotationFitsPaper(rect, clamped, panel)).toBe(true);
  });

  it('clampRotationToPaper：起始角度本身已越界时保持不动，避免继续恶化', () => {
    expect(clampRotationToPaper(rect, 60, 45, panel)).toBe(45);
  });
});

describe('属性面板：允许拖动覆盖全部内置元素', () => {
  const TYPES = [
    'text', 'seal', 'longText', 'table',
    'barcode', 'qrcode', 'image', 'hline', 'vline', 'rect', 'oval', 'html',
  ];
  it('每个元素都有「允许拖动」开关；text 放在高级 Tab 末尾', () => {
    for (const type of TYPES) {
      const schema = defaultRegistry.get(type)!.schema ?? [];
      const found: Array<{ label: string; tab: string }> = [];
      for (const root of schema) {
        if (root.kind !== 'tabs') continue;
        for (const tab of root.children) {
          for (const n of tab.children) {
            if (n.kind === 'field' && n.key === 'draggable') found.push({ label: n.label ?? '', tab: tab.title });
          }
        }
      }
      expect(found, `${type} 缺少允许拖动`).toEqual([{ label: '允许拖动', tab: type === 'text' ? '高级' : found[0]?.tab ?? '' }]);
    }
    const textTabs = (defaultRegistry.get('text')!.schema ?? []).find((n) => n.kind === 'tabs') as {
      children: Array<{ title: string; children: import('@hp/core').SchemaNode[] }>;
    };
    const advanced = textTabs.children.find((t) => t.title === '高级')!.children;
    expect(advanced[advanced.length - 1] && (advanced[advanced.length - 1] as { key?: string }).key).toBe('draggable');
  });
});

describe('旋转手柄 cursor：世界方向角就近吸附到原生 resize cursor', () => {
  const DIRS = ['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'] as const;

  it('未旋转时与 CSS 静态规则一致', () => {
    expect(DIRS.map((d) => rotatedHandleCursor(d, 0))).toEqual([
      'ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize',
      'ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize',
    ]);
  });

  it('旋转 90°：横纵互换，对角方向互换', () => {
    expect(rotatedHandleCursor('e', 90)).toBe('ns-resize');
    expect(rotatedHandleCursor('w', 90)).toBe('ns-resize');
    expect(rotatedHandleCursor('s', 90)).toBe('ew-resize');
    expect(rotatedHandleCursor('n', 90)).toBe('ew-resize');
    expect(rotatedHandleCursor('se', 90)).toBe('nesw-resize');
    expect(rotatedHandleCursor('nw', 90)).toBe('nesw-resize');
    expect(rotatedHandleCursor('sw', 90)).toBe('nwse-resize');
    expect(rotatedHandleCursor('ne', 90)).toBe('nwse-resize');
  });

  it('旋转 180° 与 0° 等价（双向箭头对称）', () => {
    for (const d of DIRS) {
      expect(rotatedHandleCursor(d, 180)).toBe(rotatedHandleCursor(d, 0));
      expect(rotatedHandleCursor(d, 360)).toBe(rotatedHandleCursor(d, 0));
    }
  });

  it('旋转 45°：直边手柄落到对角光标', () => {
    expect(rotatedHandleCursor('e', 45)).toBe('nwse-resize');
    expect(rotatedHandleCursor('s', 45)).toBe('nesw-resize');
    expect(rotatedHandleCursor('w', 45)).toBe('nwse-resize');
    expect(rotatedHandleCursor('n', 45)).toBe('nesw-resize');
    expect(rotatedHandleCursor('se', 45)).toBe('ns-resize');
    expect(rotatedHandleCursor('ne', 45)).toBe('ew-resize');
  });

  it('非 45° 倍数按最近方向吸附；负角/大于一圈归一化', () => {
    expect(rotatedHandleCursor('e', 22)).toBe('ew-resize');
    expect(rotatedHandleCursor('e', 23)).toBe('nwse-resize');
    expect(rotatedHandleCursor('e', 30)).toBe('nwse-resize');
    expect(rotatedHandleCursor('e', 60)).toBe('nwse-resize');
    expect(rotatedHandleCursor('e', 70)).toBe('ns-resize');
    expect(rotatedHandleCursor('e', 84)).toBe('ns-resize');
    expect(rotatedHandleCursor('e', 96)).toBe('ns-resize');
    expect(rotatedHandleCursor('e', 115)).toBe('nesw-resize');
    expect(rotatedHandleCursor('e', -90)).toBe('ns-resize');
    expect(rotatedHandleCursor('e', -45)).toBe('nesw-resize');
    expect(rotatedHandleCursor('e', -405)).toBe('nesw-resize');
    expect(rotatedHandleCursor('e', 720 + 45)).toBe('nwse-resize');
    expect(rotatedHandleCursor('se', -22)).toBe('nwse-resize');
    expect(rotatedHandleCursor('s', Number.NaN)).toBe('ns-resize');
  });
});

describe('属性面板：属性名旁的悬浮提示', () => {
  const field = (key: string, label: string, hint?: string) =>
    ({ kind: 'field', key, label, control: { type: 'select', options: [] }, ...(hint ? { hint } : {}) }) as any;
  /** 列属性面板上下文：按当前列字段类型等条件给提示 */
  const col = (key: string, column: Record<string, unknown> = {}) =>
    hintOf(field(key, key), 'table', { column });
  /** 文本元素上下文：按当前打印类型给提示 */
  const text = (key: string, textType?: string) =>
    hintOf(field(key, key), 'text', { options: textType === undefined ? {} : { textType } });

  it('显示规则/隐藏规则带内置提示，点明依赖位置固定', () => {
    const show = hintOf(field('showInPage', '显示规则'));
    expect(show).toContain('位置固定');
    const hide = hintOf(field('unShowInPage', '隐藏规则'));
    expect(hide).toContain('显示规则');
    expect(hide).toContain('位置固定');
  });

  it('普通属性没有提示；schema 自带 hint 时优先用它', () => {
    expect(hintOf(field('fontSize', '字号'))).toBeUndefined();
    expect(hintOf(field('showInPage', '显示规则', '自定义提示'))).toBe('自定义提示');
  });

  it('schema 的 hint 支持函数：按当前属性上下文动态生成，返回 undefined 时回退通用提示', () => {
    const fn = ({ columns }: Record<string, unknown>) =>
      Array.isArray(columns) ? `字段数=${columns.length}` : undefined;
    const node = { kind: 'field', key: 'k', label: 'k', control: { type: 'text' }, hint: fn } as any;
    expect(hintOf(node, 'text', { options: { columns: [1, 2] } })).toBe('字段数=2');
    // 无 columns 时函数返回 undefined → 回退到通用提示（这里 key 无通用提示，故 undefined）
    expect(hintOf(node, 'text', { options: {} })).toBeUndefined();
    // 函数形式对列面板也生效，ctx 为当前列
    expect(hintOf(node, 'table', { column: { field: 'a' } })).toBeUndefined();
  });

  it('分组字段函数提示的示例随表格列字段变化（不写死）', () => {
    // 从 schema 取该字段的 hint 函数，用不同列上下文调用
    const nodes: import('@hp/core').SchemaNode[] = defaultRegistry.get('table')!.schema ?? [];
    let hintFn: ((o: Record<string, unknown>) => string | undefined) | undefined;
    const walk = (list: typeof nodes) => {
      for (const n of list) {
        if (n.kind === 'field' && n.key === 'groupFieldsFormatter' && typeof n.hint === 'function') hintFn = n.hint;
        else if (n.kind === 'group') walk(n.children);
        else if (n.kind === 'tabs') for (const t of n.children) walk(t.children);
      }
    };
    walk(nodes);
    expect(hintFn).toBeDefined();
    const cols = (fields: string[]) => [[...fields.map((f) => ({ title: f, field: f }))]];
    expect(hintFn!({ columns: cols(['dept', 'team', 'name']) })).toContain('["dept","team"]');
    expect(hintFn!({ columns: cols(['region', 'sales']) })).toContain('["region","sales"]');
    // 嵌套表头取最后一行叶子列
    expect(hintFn!({ columns: [ [{ title: '组' }, { title: '组2' }], [{ field: 'a' }, { field: 'b' }] ] })).toContain('["a","b"]');
    // 没有绑定字段的列 → 退回通用示例
    expect(hintFn!({ columns: [[{ title: '序号' }]] })).toContain('"dept","team"');
  });

  it('属性联动才给提示，文案点明依赖的属性', () => {
    const cases: Array<[string, string, string?, Parameters<typeof hintOf>[2]?]> = [
      ['showInPage', '位置固定'],
      ['unShowInPage', '显示规则'],
      ['pageBreak', '分页规则'],
      ['lineHeight', '字体大小'],
      ['title', '字段名'],
      ['testData', '字段名'],
      ['barcodeMode', '打印类型', 'text'],
      ['barAutoWidth', '宽度'],
      ['barTextMode', '标题显示隐藏', 'barcode'],
      ['tableFooterRepeat', '底部聚合'],
      ['rowOverflow', '整页优先'],
      ['autoCompletion', '每页最大行数'],
      ['tableBarcodeMode', 'CODE128A', 'table', { column: { tableTextType: 'barcode' } }],
      ['halign', '左右对齐', 'table', { column: {} }],
      ['src', '字段名'],
      ['fit', '无图片'],
      ['borderStyle', '线宽', 'hline'],
      ['borderStyle', '线宽', 'rect'],
    ];
    for (const [key, word, type, ctx] of cases) {
      expect(hintOf(field(key, key), type, ctx), `${key} 应有提示`).toContain(word);
    }
  });

  it('测试数据提示点明只绑字段时才在画布生效、打印不输出', () => {
    const hint = hintOf(field('testData', '测试数据'))!;
    expect(hint).toContain('字段名');
    expect(hint).toContain('画布');
    expect(hint).toContain('打印');
    // 表格的测试数据是 JSON 行数组，不再套用码型元素的取值说明。
    const tableHint = hintOf(field('testData', '测试数据'), 'table')!;
    expect(tableHint).toContain('JSON');
    expect(tableHint).not.toContain('条形码');
  });

  it('表格「超高行」属性：默认 avoid，面板两档为整页优先/填满页面', () => {
    const def = defaultRegistry.get('table')!;
    expect((def.defaultOptions as Record<string, unknown> | undefined)?.rowOverflow).toBe('avoid');
    const tabs = (def.schema ?? []).find((n) => n.kind === 'tabs') as {
      children: Array<{ title: string; children: Array<Record<string, any>> }>;
    };
    const style = tabs.children.find((t) => t.title === '样式')!;
    const field = style.children.find((n) => n.key === 'rowOverflow')!;
    expect(field.label).toBe('超高行');
    expect(field.control.options.map((o: { value: string; label: string }) => [o.value, o.label])).toEqual([
      ['avoid', '整页优先'],
      ['auto', '填满页面'],
    ]);
  });

  it('纯行为说明的属性不给提示（不解释属性本身）', () => {
    const noHint = [
      'fixed', 'zIndex', 'rotate', 'draggable', 'axis', 'textContentWrap',
      'fontFamily', 'textAlign', 'lHeight', 'leftSpaceRemoved', 'letterSpacing',
      'tableHeaderRepeat', 'tableHeaderFontSize', 'renderFormatter',
      'bottomText', 'borderWidth', 'barcodeType', 'qrcodeType',
    ];
    for (const key of noHint) {
      expect(hintOf(field(key, key)), `${key} 不应有提示`).toBeUndefined();
    }
  });

  it('同一 key 依赖对象因元素而异时按类型细分', () => {
    const hide = field('hideTitle', '标题显示隐藏');
    expect(hintOf(hide)).toContain('字段名');
    expect(hintOf(hide, 'text')).toContain('字段名');
    expect(hintOf(hide, 'longText')).toContain('字段名');
    // 码元素的 hideTitle 独立控制明文，不依赖面板可见属性，不给提示；
    // 也不能回退到通用的「依赖字段名」文案（对码元素是错的）。
    expect(hintOf(hide, 'barcode')).toBeUndefined();
    expect(hintOf(hide, 'qrcode')).toBeUndefined();

    // 码元素按「字段值 → 测试数据 → 标题」依次取，标题不显示为前缀；
    // 行高留空是 1.5 倍（文本元素才是 1.083 倍）。
    expect(hintOf(field('title', '标题'), 'barcode')).toContain('条形码');
    expect(hintOf(field('title', '标题'), 'qrcode')).toContain('二维码');
    expect(hintOf(field('testData', '测试数据'), 'barcode')).toContain('字段名');
    expect(hintOf(field('lineHeight', '字体行高'), 'barcode')).toContain('1.5');
    expect(hintOf(field('lineHeight', '字体行高'), 'text')).toContain('1.083');
    // 表格列的「标题」是表头文字，不能套用元素的字段标题文案。
    expect(col('title')).toBeUndefined();
  });

  it('文本元素按打印类型切换提示', () => {
    expect(text('lineHeight')).toContain('1.083');
    expect(text('lineHeight', 'qrcode')).toContain('1.5');
    expect(text('hideTitle')).toContain('字段名');
    expect(text('hideTitle', 'barcode')).toContain('打印类型');
    expect(text('testData')).toContain('画布');
    expect(text('testData', 'barcode')).toContain('条形码');
    expect(text('barcodeMode', 'barcode')).toContain('打印类型');
    expect(text('qrCodeLevel', 'text')).toContain('打印类型');
    expect(text('barWidth', 'qrcode')).toContain('打印类型');
    expect(text('upperCase')).toContain('大写');
    expect(text('upperCase', 'qrcode')).toContain('不会转换');
    // 二维码可按高度留白对齐，条形码始终撑满，不显示这条提示。
    expect(text('textContentVerticalAlign', 'qrcode')).toContain('二维码');
    expect(text('textContentVerticalAlign', 'barcode')).toBeUndefined();
    expect(hintOf(field('textContentVerticalAlign', '上下对齐'), 'barcode')).toBeUndefined();
    expect(hintOf(field('textContentVerticalAlign', '上下对齐'), 'qrcode')).toContain('二维码');
  });

  it('表格列按字段类型与列用途切换提示', () => {
    // 序号、条形码、二维码、图片列不执行 formatter2。
    expect(col('formatter2')).toContain('文本');
    expect(col('formatter2')).toContain('单元格渲染函数');
    expect(col('formatter2', { tableTextType: 'sequence' })).toContain('序号');
    expect(col('formatter2', { tableTextType: 'barcode' })).toContain('条形码');
    expect(col('formatter2', { tableTextType: 'qrcode' })).toContain('二维码');
    expect(col('formatter2', { tableTextType: 'image' })).toContain('图片');
    // 单元格高度按当前列类型只给对应默认值。
    const barcodeH = col('tableColumnHeight', { tableTextType: 'barcode' })!;
    expect(barcodeH).toContain('30');
    expect(barcodeH).not.toContain('20');
    expect(barcodeH).not.toContain('50');
    const qrcodeH = col('tableColumnHeight', { tableTextType: 'qrcode' })!;
    expect(qrcodeH).toContain('20');
    expect(qrcodeH).toContain('列宽');
    expect(qrcodeH).not.toContain('30');
    const imageH = col('tableColumnHeight', { tableTextType: 'image' })!;
    expect(imageH).toContain('50');
    expect(imageH).not.toContain('30');
    // 同一 key 在文本元素和表格列上含义不同。
    expect(col('upperCase')).toContain('底部聚合');
    expect(col('upperCase')).not.toContain('大写');
    expect(col('styler2')).not.toContain('行号，不是字段值');
  });

  it('提示与源码一致：显示规则、表格列与描边的实际条件', () => {
    // visibleInPage：显示规则=首页/偶数页忽略隐藏规则；奇数页只受隐藏首页影响，尾页受隐藏尾页影响。
    expect(hintOf(field('showInPage', '显示规则'))).toContain('隐藏规则');
    expect(hintOf(field('showInPage', '显示规则'))).toContain('偶数页');
    expect(hintOf(field('unShowInPage', '隐藏规则'))).toContain('只认「首页」「尾页」');
    // 长文本行高留空固定 9.75pt，不随字号变化；文本类按字号 × 1.083。
    expect(hintOf(field('lineHeight', '字体行高'), 'longText')).toContain('9.75pt');
    expect(hintOf(field('lineHeight', '字体行高'), 'text')).toContain('1.083');
    // 表头两处对齐都默认时跟随表格左右对齐（默认左对齐），不是居中。
    expect(col('halign')).toContain('默认左对齐');
    expect(col('halign')).not.toContain('都选「默认」时居中');
    // 描边三项按元素类型使用面板上的真实中文名。
    expect(hintOf(field('borderStyle', '样式'), 'vline')).toContain('线宽');
    expect(hintOf(field('borderStyle', '样式'), 'vline')).not.toContain('边框大小');
    expect(hintOf(field('borderStyle', '样式'), 'oval')).toContain('线宽');
    expect(hintOf(field('borderStyle', '样式'), 'oval')).not.toContain('边框大小');
    // 图片/HTML 的格式化目标不同。
    expect(hintOf(field('formatter', '格式化函数'), 'image')).toContain('图片地址');
    expect(hintOf(field('formatter', '格式化函数'), 'html')).toContain('显示内容');
    expect(hintOf(field('formatter', '格式化函数'))).not.toContain('图片地址');
  });

  it('表格列属性面板的属性也带提示', () => {
    expect(col('tableQRCodeLevel', { tableTextType: 'qrcode' })).toContain('容错率');
    expect(col('showCodeTitle', { tableTextType: 'barcode' })).toContain('码值');
    expect(col('showCodeTitle', { tableTextType: 'qrcode' })).toContain('码值');
    expect(col('tableSummaryText', { tableSummary: 'text' })).toContain('底部聚合');
  });
});
