/**
 * 表格 printElementType 上的编辑开关。
 * 没写或不是 false 一律当开启；某一项写成 false 就关掉对应操作。
 */
import type { PrintElement } from '@hp/core';

export interface TableEditFlags {
  /** 整张表的编辑总开关；关掉后不生成列宽手柄、不弹表头菜单、不进表头编辑 */
  editable: boolean;
  /** 列「显示/隐藏」勾选 */
  columnDisplayEditable: boolean;
  /** 列列表拖拽排序 */
  columnDisplayIndexEditable: boolean;
  /** 双击表头改标题 */
  columnTitleEditable: boolean;
  /** 拖列宽手柄 */
  columnResizable: boolean;
  /** 右键菜单「对齐」 */
  columnAlignEditable: boolean;
  /** 表头标题里用 `标题#字段` 改绑定字段 */
  isEnableEditField: boolean;
  /** 表头右键菜单本身 */
  isEnableContextMenu: boolean;
  /** 菜单「在上方/下方插入行」 */
  isEnableInsertRow: boolean;
  /** 菜单「删除行」 */
  isEnableDeleteRow: boolean;
  /** 菜单「向左方/右方插入列」 */
  isEnableInsertColumn: boolean;
  /** 菜单「删除列」 */
  isEnableDeleteColumn: boolean;
  /** 菜单「合并单元格」「解开单元格」 */
  isEnableMergeCell: boolean;
}

const FLAG_KEYS = [
  'editable',
  'columnDisplayEditable',
  'columnDisplayIndexEditable',
  'columnTitleEditable',
  'columnResizable',
  'columnAlignEditable',
  'isEnableEditField',
  'isEnableContextMenu',
  'isEnableInsertRow',
  'isEnableDeleteRow',
  'isEnableInsertColumn',
  'isEnableDeleteColumn',
  'isEnableMergeCell',
] as const;

export function tableEditFlagsOf(el: PrintElement): TableEditFlags {
  const bag = (el.printElementType ?? {}) as Record<string, unknown>;
  const out = {} as TableEditFlags;
  for (const key of FLAG_KEYS) out[key] = bag[key] !== false;
  return out;
}
