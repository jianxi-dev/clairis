/**
 * 快捷键注册表（layout-portal 15.1 / R-10；DS-12 迁面）。
 *
 * 显示真相源是 `keybindings` 数据面：`getShortcuts()` / `useShortcuts()`
 * 从面派生，面未加载（纯浏览器 / 老版本）时回落 `FALLBACK_SHORTCUTS`。
 * `SHORTCUTS` 保留为回落别名，供既有导入方与 e2e 断言继续使用。
 *
 * 设计规则（批准设计 §11）：单 ⌘ 高频 / ⌘⇧ 二级 / ⌘⌥ 分栏 / ⌥ 过滤 / 不用三修饰键。
 */

import { useSyncExternalStore } from "react";
import {
  getSurfaceItems,
  getSurfacesVersion,
  subscribeSurfaces,
} from "./dataSurfaces/store";

export type ShortcutFamily =
  | "global"
  | "typeFilter"
  | "mode"
  | "file"
  | "workspace"
  | "navigation"
  | "card"
  | "ai"
  | "media"
  | "local";

export type ShortcutScope = "global" | "local";

export interface ShortcutDef {
  id: string;
  /** 展示形式，如 "⌘P"、"⌥4"、"⌘⌥→"。 */
  keys: string;
  label: string;
  family: ShortcutFamily;
  /** 作用域：global（默认，任意处生效）/ local（仅在其 context 激活时生效并优先于全局）。 */
  scope?: ShortcutScope;
  /** 局部键的生效上下文描述；scope 为 local 时必填。 */
  context?: string;
  /** 键位类型：chord（默认）/ hold（按住修饰键）。 */
  kind?: "chord" | "hold";
  /** 设置页「核心快捷键」展示的 7 条。 */
  core?: boolean;
  /** 冲突裁定说明：仅在有旧绑定竞争时填写，总览浮层会显示。 */
  decision?: string;
  implemented: boolean;
}

export const SHORTCUT_FAMILY_LABELS: Record<ShortcutFamily, string> = {
  global: "全局",
  typeFilter: "类型过滤",
  mode: "模式",
  file: "文件",
  workspace: "工作区",
  navigation: "导航",
  card: "卡片直开",
  ai: "AI / 其他",
  media: "媒体",
  local: "局部（上下文）",
};

/** 家族展示顺序（总览浮层与设置完整列表按此顺序分组）。 */
export const SHORTCUT_FAMILY_ORDER: readonly ShortcutFamily[] = [
  "global",
  "typeFilter",
  "mode",
  "file",
  "workspace",
  "navigation",
  "card",
  "ai",
  "media",
  "local",
];

/** 代码默认集（迁面前的唯一真相源；面未加载时回落此表，DS-12 expand 期保留）。 */
export const FALLBACK_SHORTCUTS: readonly ShortcutDef[] = [
  // ── 全局（11）─────────────────────────────────────────────
  {
    id: "global-quick-open",
    keys: "⌘P",
    label: "快速打开",
    family: "global",
    core: true,
    decision: "页签 / 最近文件 / 命令；统一文件面板见 B-3",
    implemented: true,
  },
  {
    id: "global-reading-rail",
    keys: "⌘\\",
    label: "阅读空间",
    family: "global",
    core: true,
    decision: "折叠态不切沉浸阅读（⌘⇧F 专责）",
    implemented: true,
  },
  {
    id: "global-rail-pin",
    keys: "⌘⌥\\",
    label: "固定 / 取消固定左边栏",
    family: "global",
    implemented: true,
  },
  {
    id: "global-rail-pin-hidden",
    keys: "⌘⇧X",
    label: "左边栏固定隐藏 / 取消",
    family: "global",
    decision: "网格概览/门户下同样生效，不被场景门拦截（#924）",
    implemented: true,
  },
  {
    id: "global-grid",
    keys: "⌘⇧\\",
    label: "网格概览",
    family: "global",
    core: true,
    decision: "旧右侧栏切换已移除，归网格概览",
    implemented: true,
  },
  {
    id: "global-ai-overlay",
    keys: "⌘K",
    label: "AI 快捷浮层",
    family: "global",
    core: true,
    implemented: true,
  },
  {
    id: "global-ai-bubble",
    keys: "⌘⇧A",
    label: "AI 小窗·停靠",
    family: "global",
    core: true,
    implemented: true,
  },
  {
    id: "global-settings",
    keys: "⌘,",
    label: "设置",
    family: "global",
    core: true,
    implemented: true,
  },
  {
    id: "global-preview-toggle",
    keys: "⌘⇧V",
    label: "悬浮预览开关",
    family: "global",
    decision: "旧向下分屏让位 ⌘⌥↓",
    implemented: true,
  },
  {
    id: "global-doc-property-toggle",
    keys: "⌘⇧Y",
    label: "属性面板显隐",
    family: "global",
    implemented: true,
  },
  {
    id: "global-shortcuts",
    keys: "?",
    label: "快捷键总览",
    family: "global",
    core: true,
    implemented: true,
  },
  {
    id: "global-escape",
    keys: "Esc",
    label: "层级关闭",
    family: "global",
    implemented: true,
  },
  {
    id: "global-browser-history",
    keys: "⌘Y",
    label: "全局历史",
    family: "global",
    implemented: true,
  },

  // ── 类型过滤（9：⌥1–8 八类 + ⌥0 全部）────────────────────
  {
    id: "type-filter-markdown",
    keys: "⌥1",
    label: "Markdown",
    family: "typeFilter",
    implemented: true,
  },
  {
    id: "type-filter-html",
    keys: "⌥2",
    label: "HTML",
    family: "typeFilter",
    implemented: true,
  },
  {
    id: "type-filter-text",
    keys: "⌥3",
    label: "文本",
    family: "typeFilter",
    implemented: true,
  },
  {
    id: "type-filter-pdf",
    keys: "⌥4",
    label: "PDF",
    family: "typeFilter",
    implemented: true,
  },
  {
    id: "type-filter-video",
    keys: "⌥5",
    label: "视频",
    family: "typeFilter",
    implemented: true,
  },
  {
    id: "type-filter-image",
    keys: "⌥6",
    label: "图片",
    family: "typeFilter",
    implemented: true,
  },
  {
    id: "type-filter-code",
    keys: "⌥7",
    label: "代码",
    family: "typeFilter",
    implemented: true,
  },
  {
    id: "type-filter-audio",
    keys: "⌥8",
    label: "音频",
    family: "typeFilter",
    implemented: true,
  },
  {
    id: "type-filter-all",
    keys: "⌥0",
    label: "全部",
    family: "typeFilter",
    implemented: true,
  },

  // ── 模式（2）──────────────────────────────────────────────
  {
    id: "mode-cycle",
    keys: "⌘⇧M",
    label: "循环预览 / 编辑 / 源码",
    family: "mode",
    implemented: true,
  },
  {
    // 仅活动页签为 PDF 时生效；视图级状态，切页签即复位。
    id: "mode-pdf-toolbar-pin",
    keys: "⌘⇧D",
    label: "PDF 按钮栏固定显示 / 隐藏",
    family: "mode",
    implemented: true,
  },
  {
    id: "mode-presentation",
    keys: "F5",
    label: "进入演示",
    family: "mode",
    implemented: true,
  },

  // ── 文件（6）──────────────────────────────────────────────
  {
    id: "file-open",
    keys: "⌘O",
    label: "打开",
    family: "file",
    implemented: true,
  },
  {
    id: "file-save",
    keys: "⌘S",
    label: "保存",
    family: "file",
    implemented: true,
  },
  {
    id: "file-new",
    keys: "⌘N",
    label: "新建",
    family: "file",
    implemented: true,
  },
  {
    id: "file-new-tab",
    keys: "⌘T",
    label: "新页签",
    family: "file",
    implemented: true,
  },
  {
    id: "file-new-browser-tab",
    keys: "⌘⌥T",
    label: "新建浏览器页签",
    family: "file",
    implemented: true,
  },
  {
    id: "file-close-tab",
    keys: "⌘W",
    label: "关页签 / 格",
    family: "file",
    implemented: true,
  },
  {
    id: "file-pin",
    keys: "⌘⇧P",
    label: "收藏",
    family: "file",
    implemented: true,
  },

  // ── 工作区（5）────────────────────────────────────────────
  {
    id: "workspace-open-selected",
    keys: "⌘↵",
    label: "打开选中",
    family: "workspace",
    implemented: true,
  },
  {
    id: "workspace-split-right",
    keys: "⌘⌥→",
    label: "右分",
    family: "workspace",
    implemented: true,
  },
  {
    id: "workspace-split-down",
    keys: "⌘⌥↓",
    label: "下分",
    family: "workspace",
    implemented: true,
  },
  {
    id: "workspace-fullscreen",
    keys: "⌘⇧↵",
    label: "全屏当前格",
    family: "workspace",
    implemented: true,
  },
  {
    id: "workspace-immersive",
    keys: "⌘⇧F",
    label: "沉浸",
    family: "workspace",
    implemented: true,
  },

  // ── 导航（6）──────────────────────────────────────────────
  {
    id: "nav-vertical",
    keys: "j/k",
    label: "上下整行",
    family: "navigation",
    implemented: true,
  },
  {
    id: "nav-horizontal",
    keys: "h/l",
    label: "行内左右",
    family: "navigation",
    implemented: true,
  },
  {
    id: "nav-page",
    keys: "PageUp/PageDown",
    label: "整页",
    family: "navigation",
    implemented: true,
  },
  {
    id: "nav-edge",
    keys: "Home/End",
    label: "首尾",
    family: "navigation",
    implemented: true,
  },
  {
    id: "nav-open",
    keys: "Enter",
    label: "打开",
    family: "navigation",
    implemented: true,
  },
  {
    id: "nav-search",
    keys: "/",
    label: "搜索",
    family: "navigation",
    implemented: true,
  },

  // ── 卡片直开（3）──────────────────────────────────────────
  {
    id: "card-show-numbers",
    keys: "按住 ⌘",
    kind: "hold",
    label: "显示编号",
    family: "card",
    implemented: true,
  },
  {
    id: "card-open",
    keys: "⌘1–9",
    label: "当前格打开",
    family: "card",
    implemented: true,
  },
  {
    id: "card-split-right",
    keys: "⌘⇧1–9",
    label: "右分打开",
    family: "card",
    implemented: true,
  },
  {
    id: "card-split-down",
    keys: "⌘⌥1–9",
    label: "下分打开",
    family: "card",
    implemented: true,
  },

  // ── AI / 其他（3）─────────────────────────────────────────
  {
    id: "ai-study-page",
    keys: "⌘⇧E",
    label: "生成学习页",
    family: "ai",
    implemented: true,
  },
  {
    id: "ai-translate",
    keys: "⌘⇧T",
    label: "翻译",
    family: "ai",
    implemented: true,
  },
  {
    id: "ai-quick-capture",
    keys: "⌘⇧.",
    label: "快速捕获",
    family: "ai",
    implemented: true,
  },

  // ── 媒体（播放器聚焦时生效）────────────────────────────────
  {
    id: "media-play-pause",
    keys: "空格",
    label: "播放 / 暂停",
    family: "media",
    implemented: true,
  },
  {
    id: "media-seek-back",
    keys: "←",
    label: "快退 5s",
    family: "media",
    implemented: true,
  },
  {
    id: "media-seek-forward",
    keys: "→",
    label: "快进 5s",
    family: "media",
    implemented: true,
  },
  {
    id: "media-volume-up",
    keys: "↑",
    label: "音量 +",
    family: "media",
    implemented: true,
  },
  {
    id: "media-volume-down",
    keys: "↓",
    label: "音量 −",
    family: "media",
    implemented: true,
  },
  {
    id: "media-fullscreen",
    keys: "F",
    label: "全屏",
    family: "media",
    implemented: true,
  },
  {
    id: "media-mute",
    keys: "M",
    label: "静音",
    family: "media",
    implemented: true,
  },
  {
    id: "media-prev-next",
    keys: "N / P",
    label: "上一集 / 下一集",
    family: "media",
    implemented: true,
  },
  {
    id: "media-loop",
    keys: "L",
    label: "循环模式",
    family: "media",
    implemented: true,
  },
  {
    id: "media-subtitle-track",
    keys: "C",
    label: "字幕轨道",
    family: "media",
    implemented: true,
  },
  {
    id: "media-subtitle-position",
    keys: "X",
    label: "字幕上 / 下",
    family: "media",
    implemented: true,
  },
  {
    id: "media-timestamp-note",
    keys: "T",
    label: "时间戳笔记",
    family: "media",
    implemented: true,
  },

  // ── 局部（上下文激活时生效，优先于全局同名键）────────────────
  {
    id: "local-doc-menu-pick",
    keys: "⌘1–9",
    label: "文档链接菜单直选",
    family: "local",
    scope: "local",
    context: "属性面板 [[ 文档菜单打开",
    implemented: true,
  },
  {
    id: "local-tag-menu-pick",
    keys: "⌘1–9",
    label: "标签建议菜单直选",
    family: "local",
    scope: "local",
    context: "属性面板标签建议菜单打开",
    implemented: true,
  },
  {
    id: "local-search-row-pick",
    keys: "⌘1–9",
    label: "搜索结果直选",
    family: "local",
    scope: "local",
    context: "搜索浮窗打开且焦点在浮窗内",
    implemented: true,
  },
  {
    // 浮窗在前台（打开且非停靠隐藏）时，焦点在编辑器也能 ↑↓ 换选；
    // 焦点在浮窗输入框内不生效（光标 / 输入历史归输入框）。
    id: "local-search-arrow",
    keys: "↑/↓",
    label: "搜索结果换选",
    family: "local",
    scope: "local",
    context: "搜索浮窗打开且前台可见",
    implemented: true,
  },
];

/** 面未加载时的回落别名；既有导入方与 e2e 断言继续可用。 */
export const SHORTCUTS: readonly ShortcutDef[] = FALLBACK_SHORTCUTS;

/** 键位族必须与 `SHORTCUT_FAMILY_ORDER` 一致（面数据带 family 时也校验）。 */
const FAMILIES = new Set<string>(SHORTCUT_FAMILY_ORDER);

/** 面项 → 显示条目；family 不在注册表内则丢弃。 */
function fromKeybindingSpec(spec: KeybindingSpecLike): ShortcutDef | null {
  if (!FAMILIES.has(spec.family)) return null;
  const keys =
    spec.keys.global !== undefined ? spec.keys.global : (spec.keys.local ?? "");
  const out: ShortcutDef = {
    id: spec.id,
    keys,
    label: spec.label,
    family: spec.family as ShortcutFamily,
    implemented: spec.implemented,
  };
  const scope = spec.keys.local !== undefined ? "local" : "global";
  if (scope === "local") {
    out.scope = "local";
    if (spec.context !== undefined) out.context = spec.context;
  }
  if (spec.core) out.core = true;
  if (spec.decision !== undefined) out.decision = spec.decision;
  return out;
}

/** 面项形状（与 `KeybindingSpec` 结构相同，避免循环 import 类型）。 */
interface KeybindingSpecLike {
  id: string;
  keys: { global?: string; local?: string };
  command: string;
  kind: string;
  family: string;
  label: string;
  context?: string;
  core: boolean;
  decision?: string;
  implemented: boolean;
  remappable: boolean;
}

/** 当前有效键位：面派生优先，面未加载 / 为空回落代码默认。 */
export function getShortcuts(): readonly ShortcutDef[] {
  const items = getSurfaceItems<KeybindingSpecLike>("keybindings");
  if (items.length === 0) return FALLBACK_SHORTCUTS;
  const derived: ShortcutDef[] = [];
  for (const item of items) {
    const shortcut = fromKeybindingSpec(item);
    if (shortcut !== null) derived.push(shortcut);
  }
  return derived.length === 0 ? FALLBACK_SHORTCUTS : derived;
}

/**
 * 订阅面变化的 React hook：面热应用（`surfaces-changed`）后返回新的键位表。
 */
export function useShortcuts(): readonly ShortcutDef[] {
  useSyncExternalStore(
    subscribeSurfaces,
    getSurfacesVersion,
    getSurfacesVersion,
  );
  return getShortcuts();
}

/** 设置页「核心快捷键」的 7 条。 */
export function coreShortcuts(): ShortcutDef[] {
  return getShortcuts().filter((s) => s.core);
}

/** 按家族取条目（总览浮层与设置完整列表共用）。 */
export function shortcutsByFamily(family: ShortcutFamily): ShortcutDef[] {
  return getShortcuts().filter((s) => s.family === family);
}

const activeLocalContexts = new Set<string>();

/** 激活局部键上下文（建议菜单等局部 UI 打开时调用）；返回注销函数。 */
export function activateLocalContext(context: string): () => void {
  activeLocalContexts.add(context);
  return () => {
    activeLocalContexts.delete(context);
  };
}

export function isLocalContextActive(context: string): boolean {
  return activeLocalContexts.has(context);
}

/** 该局部键在其上下文激活时生效（未激活或 id/context 不匹配返回 false）。 */
export function isLocalShortcutActive(id: string, context: string): boolean {
  if (!activeLocalContexts.has(context)) return false;
  return getShortcuts().some(
    (s) => s.id === id && s.scope === "local" && s.context === context,
  );
}
