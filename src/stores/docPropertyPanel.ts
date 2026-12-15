import { create } from "zustand";
import type { EditorMode, PropertyBarConfig } from "../types";
import { modeDefault } from "../lib/propertyBarConfig";

/**
 * 文档属性面板 UI 状态（doc-property-panel）。
 *
 * 只存「显示态」：显隐（⌘⇧Y）、折叠与显示样式（A 一行条 / B 精排双列）。
 * 面板内容一律从当前页签 `content` 实时解析，绝不在这里存字段快照。
 *
 * 形态收口（#2291 / D1）：A 一行条暂不启用，生效形态固定 B。
 * `preference` / `fallback` / `narrow` 字段与 A 渲染分支全部保留（零迁移成本），
 * 但 `setVariant` / `toggleVariant` / `applyLoadedPreference` / `setNarrow`
 * 一律把 `variant` 收敛到 `"B"`；未来恢复只需还原这里的计算式与入口。
 */

export type DocPropertyVariant = "A" | "B";

/**
 * 添加字段调色板的跨组件请求（O7）。
 *
 * 页签右键菜单只持页签 id，面板持文档 key；两者通过本会话态握手：
 * 菜单 `requestPalette(docKey)`，匹配的面板消费后清空。`seq` 单调递增，
 * 消费必须带 seq，避免陈旧面板把更新的请求清掉。不落盘。
 */
export interface DocPropertyPaletteRequest {
  docKey: string;
  seq: number;
}

/** 请求序号：模块级单调计数，不进 store 状态（无需被订阅）。 */
let paletteSeq = 0;

/** 全局偏好取值归一化：仅 A / B 有效，其余（含缺失）视为未手动选择。 */
export function normalizeDocPropertyVariant(
  raw: unknown,
): DocPropertyVariant | null {
  return raw === "A" || raw === "B" ? raw : null;
}

/**
 * 显式选择标记（#1147）。
 *
 * `docPropertyVariant` 只能由用户点击 L/T 图标（或设置「显示样式」）写入；
 * 历史版本 / 设置桥接曾把它当成「当前形态」直接落盘，导致用户从未手动切换
 * 也留下 `"B"`，窄窗自动胶囊被短路。加载时仅当本标记存在才承认存储值，
 * 否则视为未手动选择（回落默认 / 窄窗胶囊）。
 */
const EXPLICIT_CHOICE_KEY = "biaoyue.docPropertyVariant.explicit";

/** 用户是否曾显式选择过形态（标记缺失 = 存储值不可信）。 */
export function hasExplicitDocPropertyChoice(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage.getItem(EXPLICIT_CHOICE_KEY) === "1"
    );
  } catch {
    return false;
  }
}

/** 记录一次显式选择；存储不可用时静默降级（偏好仍写配置，只是下次加载不承认）。 */
function markExplicitDocPropertyChoice(): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(EXPLICIT_CHOICE_KEY, "1");
    }
  } catch {
    // 隐私模式 / 配额：忽略，不影响当次切换。
  }
}

/**
 * 折叠手动标记（#2360 / #2719）。
 *
 * 与形态偏好同构：只有用户点倒三角才写，默认折叠判定不写。
 * 值 `"1"` = 手动展开、`"0"` = 手动折叠；缺失 = 未手动选择（按文档字段数判定）。
 * 标记跨模式切换与面板宿主重挂载保留，故落 localStorage。
 * #2719：按文档记忆（键含 docKey）——全局单键会让任一文档的手动选择污染新建文档。
 */
const COLLAPSED_MANUAL_KEY_PREFIX = "biaoyue.docPropertyCollapsed.manual.";

/** 该文档是否手动选择过折叠态（标记缺失 = 默认判定可信）。 */
export function hasManualCollapsedChoice(docKey: string): boolean {
  if (!docKey) return false;
  try {
    if (typeof window === "undefined") return false;
    const v = window.localStorage.getItem(COLLAPSED_MANUAL_KEY_PREFIX + docKey);
    return v === "0" || v === "1";
  } catch {
    return false;
  }
}

/** 记录一次手动折叠 / 展开；存储不可用时静默降级（当次仍生效）。 */
function markManualCollapsed(docKey: string, collapsed: boolean): void {
  if (!docKey) return;
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        COLLAPSED_MANUAL_KEY_PREFIX + docKey,
        collapsed ? "0" : "1",
      );
    }
  } catch {
    // 隐私模式 / 配额：忽略，不影响当次切换。
  }
}

/**
 * 每文档的面板显示态（#2719）。
 *
 * 分屏下每格一个 ContentArea，共享同一 store；若 `collapsed` / `fullyHidden`
 * 是全局单值，A 格折叠会同时改掉 B 格的渲染，且两格的默认显隐 effect 互为触发源
 * （真机：双击标题行，另一格面板跟着刷新）。故按 docKey 隔离。
 */
export interface DocPropertyPanelDocState {
  /** 面板显隐。隐藏只改显示，不改文档内容（数据仍在 frontmatter 里）。 */
  hidden: boolean;
  /** 折叠态：仅编辑态可折叠，预览态不渲染折叠按钮。 */
  collapsed: boolean;
  /**
   * 完全隐藏态（#2450）：仅日期 / 无用户字段的文档默认完全隐藏，不渲染折叠
   * 标题行、不渲染任何面板节点。鼠标滑入面板区域时显示，移出恢复隐藏。
   * 与 `collapsed` 互斥——本态下 `collapsed` 恒为 false（面板要么不可见，要么
   * 完整展开）。手动展开 / 折叠写既有折叠标记，跨模式与重挂载保留。
   */
  fullyHidden: boolean;
}

const DEFAULT_DOC_STATE: DocPropertyPanelDocState = {
  hidden: false,
  collapsed: false,
  fullyHidden: false,
};

interface DocPropertyPanelStore {
  /** 生效形态：用户偏好优先，其次窄窗自动胶囊，最后配置默认。 */
  variant: DocPropertyVariant;
  /** 全局偏好 `docPropertyVariant`：仅用户手动切换时写入；null = 未选过。 */
  preference: DocPropertyVariant | null;
  /** 配置默认形态（legacy displayStyle）；偏好为空且非窄窗时使用。 */
  fallback: DocPropertyVariant;
  /** 窗口宽度 < 720px：仅在无用户偏好时把形态压成胶囊。 */
  narrow: boolean;
  /** 每文档显示态，键 = docKey（#2719）。 */
  docs: Record<string, DocPropertyPanelDocState>;
  /** 添加字段调色板的跨组件请求；会话态，不落盘。 */
  paletteRequest: DocPropertyPaletteRequest | null;
  /** 读某文档的显示态；缺失返回默认（不写入）。 */
  docState: (docKey: string) => DocPropertyPanelDocState;
  toggleHidden: (docKey: string) => void;
  setHidden: (docKey: string, v: boolean) => void;
  /**
   * 手动选择形态：写偏好并立即生效（AB 图标 / 设置共用）。
   * #2291：入口已移除，偏好仍记录（供未来恢复），生效形态固定 B。
   */
  setVariant: (v: DocPropertyVariant) => void;
  toggleVariant: () => void;
  /** 配置加载：写入偏好与配置默认，重算生效形态。 */
  applyLoadedPreference: (
    preference: DocPropertyVariant | null,
    fallback: DocPropertyVariant,
  ) => void;
  setNarrow: (narrow: boolean) => void;
  setCollapsed: (docKey: string, v: boolean) => void;
  /** 完全隐藏态开关（#2450）：只在仅日期 / 无用户字段的文档上生效。 */
  setFullyHidden: (docKey: string, v: boolean) => void;
  /** 用户手动折叠 / 展开：按文档写标记并立即生效，跨模式与重挂载保留（#2360/#2719）。 */
  setCollapsedManual: (v: boolean, docKey: string) => void;
  /** 请求打开某文档的字段调色板（页签右键菜单）。 */
  requestPalette: (docKey: string) => void;
  /** 消费请求：仅当 seq 匹配当前请求时清空，避免陈旧面板清掉新请求。 */
  consumePaletteRequest: (seq: number) => void;
  /** 应用某模式的配置默认档；source 不渲染，不动状态。docKey 供按文档记忆折叠标记。 */
  applyModeDefault: (
    mode: EditorMode,
    cfg?: Pick<PropertyBarConfig, "displayDefault">,
    docKey?: string,
  ) => void;
}

export const useDocPropertyPanelStore = create<DocPropertyPanelStore>(
  (set, get) => ({
    variant: "B",
    preference: null,
    fallback: "B",
    narrow: false,
    docs: {},
    paletteRequest: null,
    docState: (docKey) => get().docs[docKey] ?? DEFAULT_DOC_STATE,
    requestPalette: (docKey) => {
      paletteSeq += 1;
      const seq = paletteSeq;
      set({ paletteRequest: { docKey, seq } });
    },
    consumePaletteRequest: (seq) =>
      set((s) =>
        s.paletteRequest?.seq === seq ? { paletteRequest: null } : {},
      ),
    toggleHidden: (docKey) =>
      set((s) => {
        const prev = s.docs[docKey] ?? DEFAULT_DOC_STATE;
        return {
          docs: { ...s.docs, [docKey]: { ...prev, hidden: !prev.hidden } },
        };
      }),
    setHidden: (docKey, v) =>
      set((s) => {
        const prev = s.docs[docKey] ?? DEFAULT_DOC_STATE;
        if (prev.hidden === v) return s;
        return { docs: { ...s.docs, [docKey]: { ...prev, hidden: v } } };
      }),
    setVariant: (v) => {
      const next = normalizeDocPropertyVariant(v);
      if (!next) return;
      markExplicitDocPropertyChoice();
      set({ preference: next, variant: "B" });
    },
    toggleVariant: () => {
      const next: DocPropertyVariant = get().variant === "A" ? "B" : "A";
      markExplicitDocPropertyChoice();
      set({ preference: next, variant: "B" });
    },
    // 无显式选择标记的存储值视为历史污染，不生效（#1147）。
    // #2291：生效形态固定 B，preference / fallback 仅记录，不参与计算。
    applyLoadedPreference: (preference, fallback) =>
      set({
        preference: hasExplicitDocPropertyChoice() ? preference : null,
        fallback,
        variant: "B",
      }),
    setNarrow: (narrow) =>
      set({
        narrow,
        variant: "B",
      }),
    setCollapsed: (docKey, v) =>
      set((s) => {
        const prev = s.docs[docKey] ?? DEFAULT_DOC_STATE;
        if (prev.collapsed === v) return s;
        return { docs: { ...s.docs, [docKey]: { ...prev, collapsed: v } } };
      }),
    setFullyHidden: (docKey, v) =>
      set((s) => {
        const prev = s.docs[docKey] ?? DEFAULT_DOC_STATE;
        if (prev.fullyHidden === v) return s;
        return { docs: { ...s.docs, [docKey]: { ...prev, fullyHidden: v } } };
      }),
    setCollapsedManual: (v, docKey) => {
      markManualCollapsed(docKey, v);
      get().setCollapsed(docKey, v);
    },
    applyModeDefault: (mode, cfg, docKey) => {
      if (mode !== "preview" && mode !== "edit") return;
      const key = docKey ?? "";
      const d = modeDefault(cfg, mode);
      // 手动折叠标记优先（#2360）：用户点过倒三角后，模式切换不覆盖折叠态。
      // #2719：标记按文档记忆，docKey 由调用方传入。
      const manual = hasManualCollapsedChoice(key);
      const prev = get().docs[key] ?? DEFAULT_DOC_STATE;
      // #2450/#2719：自动隐藏态（仅托管日期）下滑入显现的应是折叠标题行，
      // 故本态下 collapsed 保持不变（不压成 false）。
      const nextCollapsed = prev.fullyHidden
        ? prev.collapsed
        : manual
          ? prev.collapsed
          : d === "collapse";
      set({
        docs: {
          ...get().docs,
          [key]: { ...prev, hidden: d === "hide", collapsed: nextCollapsed },
        },
      });
    },
  }),
);

// e2e 桥：与 __biaoyue_store__ 同构，供 Playwright 驱动显示样式。
if (typeof window !== "undefined") {
  (window as unknown as Record<string, unknown>).__biaoyue_doc_property__ =
    useDocPropertyPanelStore;
}
