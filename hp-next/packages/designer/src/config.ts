/**
 * 运行时配置改写（对应参照实现 hiprint.setConfig()）。
 *
 * 参照实现允许应用隐藏 / 重写 / 新增某元素的属性项。这里做成纯数据 override，
 * 属性面板渲染前套一层，不改元素 schema 本身，也不注入控件类（保持零依赖契约）。
 */
import type { SchemaNode } from '@hp/core';

export interface SchemaOverride {
  /** 要隐藏的属性 key（递归命中 group 内的 field） */
  hide?: string[];
  /** 按 key 覆盖 field 属性（label / control / when） */
  replace?: Record<string, Partial<Extract<SchemaNode, { kind: 'field' }>>>;
  /** 追加到 schema 末尾的节点 */
  add?: SchemaNode[];
}

export type SchemaOverrides = Record<string, SchemaOverride>;

/** 对一组 schema 应用 override，返回新数组（不改入参） */
export function applySchemaOverride(
  type: string,
  schema: SchemaNode[],
  overrides: SchemaOverrides | undefined,
): SchemaNode[] {
  const o = overrides?.[type];
  if (!o) return schema;
  const hide = new Set(o.hide ?? []);
  const replace = o.replace ?? {};

  const walk = (nodes: SchemaNode[]): SchemaNode[] =>
    nodes.flatMap((node): SchemaNode[] => {
      if (node.kind === 'group') {
        const children = walk(node.children);
        return children.length ? [{ ...node, children }] : [];
      }
      if (node.kind === 'tabs') {
        // Tab 容器：逐 Tab 递归，空 Tab 丢弃
        const tabs = node.children
          .map((t) => ({ ...t, children: walk(t.children) }))
          .filter((t) => t.children.length);
        return tabs.length ? [{ ...node, children: tabs }] : [];
      }
      if (node.kind === 'custom') return hide.has(node.key) ? [] : [node];
      if (hide.has(node.key)) return [];
      const rep = replace[node.key];
      return [rep ? { ...node, ...rep, kind: 'field' as const } : node];
    });

  return [...walk(schema), ...(o.add ?? [])];
}
