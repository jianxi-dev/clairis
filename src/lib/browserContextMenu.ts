/**
 * 右键菜单（BR-15）：guest 采集元数据 → 主 webview 自绘菜单的动作集与
 * 置灰判据（纯函数，供 vitest）；渲染与动作执行在 BrowserView（票 3.1）。
 *
 * 动作集固定不开放配置（design 数据面）：链接→新页签打开/复制链接地址，
 * 图片→复制图片地址，选区→复制选区，无目标→后退/前进/刷新（按栈态置灰）。
 */

export interface BrowserContextMenuTarget {
  linkUrl: string | null;
  imgSrc: string | null;
  selection: string | null;
  /** guest 视口内右键坐标（CSS px，主 webview 侧加占位区偏移换算）。 */
  x: number;
  y: number;
}

export type ContextMenuAction =
  | "open-tab"
  | "copy"
  | "back"
  | "forward"
  | "reload";

export interface ContextMenuItem {
  id: string;
  label: string;
  action: ContextMenuAction;
  /** copy 动作的剪贴板文本。 */
  copyText?: string;
  disabled?: boolean;
}

/** 纯函数：右键目标 + 栈态 → 菜单项（顺序即展示顺序）。 */
export function contextMenuItems(
  target: BrowserContextMenuTarget,
  canBack: boolean,
  canForward: boolean,
): ContextMenuItem[] {
  const items: ContextMenuItem[] = [];
  if (target.linkUrl) {
    items.push({
      id: "open-tab",
      label: "新页签打开",
      action: "open-tab",
      copyText: target.linkUrl,
    });
    items.push({
      id: "copy-link",
      label: "复制链接地址",
      action: "copy",
      copyText: target.linkUrl,
    });
  }
  if (target.imgSrc) {
    items.push({
      id: "copy-image",
      label: "复制图片地址",
      action: "copy",
      copyText: target.imgSrc,
    });
  }
  if (target.selection) {
    items.push({
      id: "copy-selection",
      label: "复制选区",
      action: "copy",
      copyText: target.selection,
    });
  }
  if (!target.linkUrl && !target.imgSrc && !target.selection) {
    items.push({ id: "back", label: "后退", action: "back", disabled: !canBack });
    items.push({
      id: "forward",
      label: "前进",
      action: "forward",
      disabled: !canForward,
    });
    items.push({ id: "reload", label: "刷新", action: "reload" });
  }
  return items;
}
