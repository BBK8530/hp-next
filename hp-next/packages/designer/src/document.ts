/**
 * 设计器文档状态。
 *
 * 核心决策：文档模型就是 `LegacyTemplate` JSON 本身 —— 没有新模型、没有转换层。
 * 属性面板改什么就写回 `options` / `printElementType`，保存就是 `JSON.stringify(doc)`。
 *
 * 元素身份用「对象引用」而不是数组下标：命令持有引用，增删元素后不会索引漂移。
 */
import type {
  ElementRegistry,
  LegacyPanel,
  LegacyPrintElement,
  LegacyTemplate,
  PrintData,
} from '@hp/core';

export interface ElementHandle {
  panel: LegacyPanel;
  element: LegacyPrintElement;
  /** 供命令栈判定「同一元素」，无需依赖数组下标 */
  key: string;
}

export interface DesignerConfig {
  container: HTMLElement;
  template: LegacyTemplate;
  data?: PrintData;
  registry?: ElementRegistry;
  /**
   * 原始版 PrintTemplate 构造参数 willOutOfBounds，默认 true（允许元素越出纸张）。
   * 与参照实现一致：它是模板实例级配置，不写进导出的模板 JSON。
   */
  willOutOfBounds?: boolean;
  /** 面板字体，画布与打印保持一致 */
  fontFamily?: string;
  /** 模板自带 CSS，设计态预览也要注入 */
  extendCss?: string;
  onChange?: (doc: LegacyTemplate) => void;
}

let seq = 0;

export class DesignerDocument {
  readonly template: LegacyTemplate;
  readonly data: PrintData;
  /** 模板实例级开关：是否允许元素越出纸张（原始版默认 true） */
  willOutOfBounds: boolean;
  private listeners = new Set<(doc: LegacyTemplate) => void>();
  /** 稳定 key：元素对象 -> 'e1'，避免用易漂移的数组下标 */
  private keys = new WeakMap<object, string>();

  constructor(config: DesignerConfig, registry: ElementRegistry) {
    // 设计器直接吃传入的模板对象；调用方若需要保留原件请先自行 clone。
    this.template = config.template ?? { panels: [] };
    this.data = config.data ?? {};
    this.willOutOfBounds = config.willOutOfBounds !== false;
    if (!Array.isArray(this.template.panels)) this.template.panels = [];
    if (config.onChange) this.listeners.add(config.onChange);
    // 提前给所有元素分配 key，保证 key 稳定
    for (const panel of this.template.panels) {
      for (const el of panel.printElements ?? []) this.keyOf(el);
    }
    void registry;
  }

  get panels(): LegacyPanel[] {
    return this.template.panels;
  }

  panelAt(index: number): LegacyPanel | undefined {
    return this.template.panels[index];
  }

  /** 取面板的元素数组；不存在则建立（拖入第一个元素时用） */
  elementsOf(panel: LegacyPanel): LegacyPrintElement[] {
    if (!Array.isArray(panel.printElements)) panel.printElements = [];
    return panel.printElements;
  }

  keyOf(el: LegacyPrintElement): string {
    let k = this.keys.get(el);
    if (!k) {
      k = `e${++seq}`;
      this.keys.set(el, k);
    }
    return k;
  }

  handleOf(el: LegacyPrintElement): ElementHandle | undefined {
    for (const panel of this.template.panels) {
      const idx = (panel.printElements ?? []).indexOf(el);
      if (idx >= 0) return { panel, element: el, key: this.keyOf(el) };
    }
    return undefined;
  }

  /** 按 key 找元素（渲染时从 data-key 反查） */
  findByKey(key: string): ElementHandle | undefined {
    for (const panel of this.template.panels) {
      for (const el of panel.printElements ?? []) {
        if (this.keyOf(el) === key) return { panel, element: el, key };
      }
    }
    return undefined;
  }

  onChange(cb: (doc: LegacyTemplate) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** 任何写操作后显式调用，通知视图重绘 */
  emit(): void {
    for (const cb of this.listeners) cb(this.template);
  }

  /** 保存：与参照实现模板 JSON 完全一致，不带任何设计器私有字段 */
  toJSON(): string {
    return JSON.stringify(this.template, null, 2);
  }

  /** 用外部 JSON 替换整个面板数组；调用方包在 ReplaceDocumentCommand 里以可撤销 */
  replacePanels(panels: LegacyPanel[]): void {
    this.template.panels.splice(0, this.template.panels.length, ...panels);
  }

  /** 当前面板的纸张尺寸（pt） */
  pageSize(index: number): { width: number; height: number } {
    const panel = this.panelAt(index);
    return { width: panel?.width ?? 210, height: panel?.height ?? 297 };
  }
}
