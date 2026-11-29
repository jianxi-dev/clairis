import { ACTION_TIPS } from "./action-tips";
import { getShortcuts } from "./shortcuts";

/**
 * 菜单行动作键位显示，只读既有注册表（动作提示元数据 + `keybindings` 面）。
 * 查不到返回空串，由调用方留白。
 */
export function menuShortcut(id: string, label?: string): string {
  const tip = ACTION_TIPS[id];
  if (tip) return tip.shortcut;
  const shortcuts = getShortcuts();
  const byId = shortcuts.find((shortcut) => shortcut.id === id);
  if (byId) return byId.keys;
  if (label) {
    const byLabel = shortcuts.find((shortcut) => shortcut.label === label);
    if (byLabel) return byLabel.keys;
  }
  return "";
}
