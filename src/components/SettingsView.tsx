import {
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { Button } from "../ui/primitives/Button";
import { invoke } from "@tauri-apps/api/core";
import {
  listCapabilities,
  setCapabilityEnabled,
  type CapabilityId,
} from "../lib/capabilities";
import type { PreviewSettings } from "../lib/previewAnchor";
import {
  applyPaneMode,
  applyPaneScale,
  applyReaderSkin,
  applyTheme,
  reloadAppConfig,
  saveAppConfig,
} from "../hooks/useConfig";
import type {
  PropTemplateConfig,
  PropTemplateFieldConfig,
  PropertyBarConfig,
  PropertyBarDefaultMode,
  SearchPanelConfig,
  SearchPanelDefaultPos,
  SystemFont,
} from "../types";
import {
  BUILTIN_PROP_TEMPLATES,
  BUILTIN_TEMPLATE_NAMES,
  normalizePropTemplates,
} from "../lib/propTemplates";
import { BUILTIN_ALIAS_MAP, type FrontmatterType } from "../lib/frontmatter";
import { PROP_FIELD_TYPES, PROP_FIELD_TYPE_IDS } from "../lib/propFieldTypes";
import { useEditorStore } from "../stores/editorStore";
import {
  getCareScaleItems,
  getReaderPresets,
  getSurfaceItems,
  getSurfacesVersion,
  getUnderlineStyles,
  subscribeSurfaces,
} from "../lib/dataSurfaces/store";
import type {
  ReaderPresetSpec,
  UnderlineStyleSpec,
} from "../lib/dataSurfaces/loader";
import { underlinePatchText } from "../editors/orchestration/floating-toolbar";
import { getActiveEditorView } from "../editors/editorRef";
import type { ToolbarSlotItem } from "../editors/orchestration/slots";
import { ROULETTE_HOTKEY_DEFAULT } from "../editors/orchestration/roulette";
import {
  READER_WIDTH_MIN,
  READER_WIDTH_PRESETS,
  READER_WIDTH_STEP,
} from "../lib/readerWidth";
import { useReaderWidthMax } from "../hooks/useReaderWidthMax";
import {
  HEADING_FONT_STACK,
  HEADING_LEVELS,
  headingFontInputValue,
  type HeadingLevel,
} from "../lib/headingFonts";
import HeadingFontField from "./HeadingFontField";
import { useStore } from "../stores/index";
import { PROVIDERS } from "../lib/providers";
import { formatSnapshotTime } from "../hooks/useAiEntry";
import { isTauriEnv } from "../utils/tauri";
import { notifySourcesChanged } from "../hooks/useDataSourceScope";
import Icon from "./Icon";
import { open } from "@tauri-apps/plugin-dialog";
import {
  addSource,
  archiveSource,
  extractSourceError,
  getIndexStatus,
  INDEX_STATUS_LABELS,
  listSources,
  rebuildIndex,
  removeSource,
  rescanIndex,
  updateSource,
  type IndexStatusEntry,
  type Source,
  type UnsupportedExt,
} from "../lib/dataSources";
import {
  formatIndexError,
  formatLocalTimestamp,
  shortPath,
} from "../lib/indexStatusDisplay";

import {
  SHORTCUT_FAMILY_LABELS,
  SHORTCUT_FAMILY_ORDER,
  useShortcuts,
} from "../lib/shortcuts";
import PluginCommandShortcuts from "./PluginCommandShortcuts";
import ShapeLibrarySettings from "./ShapeLibrarySettings";
import {
  collectContributions,
  contributionSummary,
  summarizeContributions,
  type ContributionCommand,
  type ContributionGroup,
  type ContributionSkill,
  type ContributionSummaryItem,
  type ContributionTry,
} from "../lib/extensions/contributions";
import { executeCommand } from "../lib/commands/registry";
import { openAgentSkillTurn } from "../lib/agent/skillTurn";
import pkg from "../../package.json";

interface SettingsViewProps {
  onClose: () => void;
}

interface MigrationDiff {
  added: string[];
  overwritten: string[];
  skipped: string[];
}

interface MigrationSnapshotInfo {
  name: string;
  createdAt: string;
  reason: string | null;
}

/** profile 列表项（与 Rust `surfaces::ProfileInfo` 对账，camelCase）。 */
interface ProfileInfo {
  id: string;
  label: string;
  surfaces: string[];
}

/** `default` = 无 profile（默认面原样生效），与 Rust `DEFAULT_PROFILE_ID` 对账。 */
const DEFAULT_PROFILE_ID = "default";

interface ExtensionPackage {
  id: string;
  name: string;
  version: string;
  description: string;
  source: "builtin" | "ai" | "user";
  verifiedSource: "builtin" | "ai" | "user";
  execution: string;
  kind:
    "config" | "registry" | "skill" | "theme" | "effect" | "asset" | "content";
  permissions: string[];
  minAppVersion: string;
  contributes: Record<string, unknown>;
  warnings: string[];
  enabled: boolean;
  dir: string | null;
  skill: string;
  priority: number;
  commands?: ContributionCommand[];
  skills?: ContributionSkill[];
}

interface SkillInjectionStatus {
  id: string;
  name: string;
  skillLen: number;
  injected: boolean;
  reason: string;
}

/** 竞品主题预览（与 Rust `CompetitorThemePreview` 对账，camelCase）。 */
interface CompetitorThemePreview {
  id: string;
  name: string;
  format: string;
  mapped: Record<string, string>;
  unmapped: string[];
  warnings: string[];
}

/** 竞品主题导入即激活的返回（与 Rust `CompetitorThemeActivation` 对账）。 */
interface CompetitorThemeActivation {
  package: ExtensionPackage;
  tokens: Record<string, string>;
  warnings: string[];
}

/** 竞品格式种类：决定 Rust 侧文件对话框过滤器（O5：前端只传种类，不传路径）。 */
type CompetitorThemeKind = "obsidian" | "typora" | "vscode";

const COMPETITOR_THEME_KINDS: {
  value: CompetitorThemeKind;
  label: string;
}[] = [
  { value: "obsidian", label: "Obsidian" },
  { value: "typora", label: "Typora" },
  { value: "vscode", label: "VSCode" },
];

const SOURCE_LABELS: Record<ExtensionPackage["verifiedSource"], string> = {
  builtin: "内置",
  ai: "AI 生成",
  user: "用户导入",
};

function notifyExtensionsChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("extensions-changed"));
}

// 迁移导入 / 回退落盘后：配置（user/settings.json）、数据面（user/*.json 覆盖）
// 与扩展（extensions/）都可能变，三者各自走既有事件通道热应用，无需重启。
function notifyMigrationApplied(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("config-changed"));
  window.dispatchEvent(new CustomEvent("surfaces-changed"));
  window.dispatchEvent(new CustomEvent("extensions-changed"));
}

// 「不支持格式」跳过明细：默认收起成一行摘要，展开看全部扩展名计数（不截断）。
function SourceUnsupportedSummary({
  count,
  byExt,
  testId,
}: {
  count: number;
  byExt: UnsupportedExt[];
  testId: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span data-testid={testId} className="mt-0.5 block">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="rounded text-xs text-[var(--app-text-3)] underline-offset-2 hover:text-[var(--app-text-2)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
      >
        已跳过 {count} 个不支持的文件（{byExt.length} 种格式，
        {open ? "点击收起" : "点击展开"}）
      </button>
      <span
        className={
          open
            ? "mt-0.5 block break-words text-xs text-[var(--app-text-3)]"
            : "hidden"
        }
      >
        {byExt.map((e) => `${e.ext} ×${e.count}`).join("、")}
        （这些格式不参与索引）
      </span>
    </span>
  );
}

const SECTIONS = [
  { id: "appearance", label: "外观" },
  { id: "editor", label: "编辑器" },
  { id: "files", label: "文件" },
  { id: "reading", label: "阅读空间" },
  { id: "grid", label: "网格概览" },
  { id: "preview", label: "悬浮预览" },
  { id: "ai", label: "AI 服务" },
  { id: "extensions", label: "扩展" },
  { id: "lamp", label: "灯宠" },
  { id: "shortcuts", label: "快捷键" },
  { id: "data", label: "数据与备份" },
  { id: "about", label: "关于" },
  { id: "shape-library", label: "图形库" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

const SECTION_IDS = new Set<string>(SECTIONS.map((s) => s.id));

const RAIL_LAYOUT_OPTIONS = [
  { value: "stacked", label: "堆叠" },
  { value: "tabs", label: "标签页" },
] as const;

const RAIL_DENSITY_OPTIONS = [
  { value: "compact", label: "紧凑" },
  { value: "comfortable", label: "舒适" },
  { value: "card", label: "卡片" },
] as const;

const GRID_GROUP_OPTIONS = [
  { value: "time", label: "时间" },
  { value: "type", label: "类型" },
  { value: "theme", label: "主题" },
  { value: "none", label: "不分组" },
] as const;

const GRID_SORT_OPTIONS = [
  { value: "recent", label: "最近" },
  { value: "name", label: "名称" },
  { value: "type", label: "类型" },
] as const;

const GRID_MODE_OPTIONS = [
  { value: "grid", label: "网格" },
  { value: "list", label: "列表" },
] as const;

const PLANNED_PROVIDERS = [
  { id: "local-llm", label: "本地 LLM（Ollama）" },
  { id: "multi-agent", label: "多 agent 协同" },
] as const;

const THEME_OPTIONS = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "warm", label: "暖色" },
] as const;

const FONT_SIZES = [15, 16, 17, 18, 19, 21] as const;

const NOTICE_DURATION_MIN = 0.1;
const NOTICE_DURATION_MAX = 10;
const NOTICE_DURATION_STEP = 0.1;

type NoticeDurationParse =
  { kind: "default" } | { kind: "valid"; value: number } | { kind: "invalid" };

function parseNoticeDuration(text: string): NoticeDurationParse {
  const trimmed = text.trim();
  if (!trimmed) return { kind: "default" };
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { kind: "invalid" };
  if (value < NOTICE_DURATION_MIN || value > NOTICE_DURATION_MAX) {
    return { kind: "invalid" };
  }
  if (Math.abs(value * 10 - Math.round(value * 10)) > 1e-9) {
    return { kind: "invalid" };
  }
  return { kind: "valid", value };
}

const READER_TONES = [
  { id: "paper", label: "纸墨", swatch: "#1f1d1a" },
  { id: "indigo", label: "靛青", swatch: "#2b4a7d" },
  { id: "moss", label: "松绿", swatch: "#2f5d3f" },
  { id: "clay", label: "赭石", swatch: "#8a4b2a" },
] as const;

const PANE_MODES = [
  { id: "simple", label: "简易" },
  { id: "standard", label: "常规" },
  { id: "hardcore", label: "硬核" },
] as const;

const ROULETTE_SECTOR_META = [
  { id: "smart", label: "智能" },
  { id: "convert", label: "转换" },
  { id: "align", label: "对齐" },
  { id: "columns", label: "分栏" },
  { id: "history", label: "历史" },
  { id: "clear", label: "清格" },
  { id: "format", label: "格式" },
  { id: "color", label: "颜色" },
] as const;

const GRID_MODES = [
  { value: "hover", label: "悬停" },
  { value: "click", label: "点击" },
  { value: "off", label: "关闭" },
] as const;

const PROPERTY_BAR_DEFAULT_OPTIONS = [
  { value: "show", label: "展开" },
  { value: "collapse", label: "折叠" },
  { value: "hide", label: "隐藏" },
] as const;

const PROPERTY_BAR_NEW_DOC_OPTIONS = [
  { value: "show", label: "显示" },
  { value: "hide", label: "隐藏" },
] as const;

const SEARCH_PANEL_POS_OPTIONS = [
  { value: "left", label: "左侧" },
  { value: "center", label: "居中" },
  { value: "right", label: "右侧" },
] as const;

const LAMP_SKIN_OPTIONS = [
  { value: null, label: "内置素盏" },
  { value: "skin-reading", label: "青灯" },
  { value: "skin-ai", label: "灵灯" },
  { value: "skin-writing", label: "烛火" },
  { value: "skin-media", label: "暖光" },
  { value: "skin-web", label: "微光" },
  { value: "skin-festival", label: "花灯" },
] as const;

/** 模板字段可选类型 = 注册表 14 项（与面板一致，不含 unknown 收编态）。 */
const PROP_TEMPLATE_PICKABLE_TYPES = PROP_FIELD_TYPE_IDS;

type PropTemplatePickableType = (typeof PROP_TEMPLATE_PICKABLE_TYPES)[number];

const PROP_TEMPLATE_TYPE_LABELS = Object.fromEntries(
  PROP_FIELD_TYPES.map((t) => [t.id, t.label]),
) as Record<PropTemplatePickableType, string>;

function isPickablePropTemplateType(
  value: string,
): value is PropTemplatePickableType {
  return (PROP_TEMPLATE_PICKABLE_TYPES as readonly string[]).includes(value);
}

interface DraftTemplateField {
  key: string;
  type: PropTemplatePickableType;
  value: string;
}

function draftFromField(field: PropTemplateFieldConfig): DraftTemplateField {
  return {
    key: field.key,
    type: isPickablePropTemplateType(field.type) ? field.type : "text",
    value:
      typeof field.value === "string"
        ? field.value
        : field.value == null
          ? ""
          : String(field.value),
  };
}

interface AliasDraftRow {
  key: string;
  type: PropTemplatePickableType;
}

function draftFromAliasMap(
  map: Record<string, FrontmatterType>,
): AliasDraftRow[] {
  return Object.entries(map)
    .filter(([key]) => !(key.trim().toLowerCase() in BUILTIN_ALIAS_MAP))
    .map(([key, type]) => ({
      key,
      type: isPickablePropTemplateType(type) ? type : "text",
    }));
}

function aliasTypeLabel(type: FrontmatterType): string {
  return isPickablePropTemplateType(type)
    ? PROP_TEMPLATE_TYPE_LABELS[type]
    : type;
}

function ExtensionsSection({
  tauriEnv,
  onClose,
  dropActive,
  setDropActive,
}: {
  tauriEnv: boolean;
  onClose: () => void;
  dropActive: boolean;
  setDropActive: (next: boolean) => void;
}) {
  const [packages, setPackages] = useState<ExtensionPackage[]>([]);
  const [injections, setInjections] = useState<SkillInjectionStatus[]>([]);
  const [loading, setLoading] = useState(tauriEnv);
  const [notice, setNotice] = useState("");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [pendingRemove, setPendingRemove] = useState<ExtensionPackage | null>(
    null,
  );
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const aiRunRef = useRef(0);
  const [summary, setSummary] = useState<{
    name: string;
    items: ContributionSummaryItem[];
  } | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (summary) summaryRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [summary]);

  const refresh = useCallback(async () => {
    if (!tauriEnv) return;
    try {
      const list = await invoke<ExtensionPackage[]>("list_extension_packages");
      setPackages(Array.isArray(list) ? list : []);
    } catch {
      setPackages([]);
    } finally {
      setLoading(false);
    }
    try {
      const summary = await invoke<SkillInjectionStatus[]>(
        "skill_injection_summary",
      );
      setInjections(Array.isArray(summary) ? summary : []);
    } catch {
      setInjections([]);
    }
  }, [tauriEnv]);

  useEffect(() => {
    if (!tauriEnv) return;
    let cancelled = false;
    invoke<ExtensionPackage[]>("list_extension_packages")
      .then((list) => {
        if (!cancelled) setPackages(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!cancelled) setPackages([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    invoke<SkillInjectionStatus[]>("skill_injection_summary")
      .then((summary) => {
        if (!cancelled) setInjections(Array.isArray(summary) ? summary : []);
      })
      .catch(() => {
        if (!cancelled) setInjections([]);
      });
    return () => {
      cancelled = true;
    };
  }, [tauriEnv]);

  const importPath = useCallback(
    async (target: string) => {
      if (!tauriEnv) return;
      try {
        const imported = await invoke<ExtensionPackage>(
          "import_extension_package",
          { path: target },
        );
        await refresh();
        notifyExtensionsChanged();
        setSummary({
          name: imported.name || target,
          items: summarizeContributions(imported),
        });
      } catch {
        setNotice("导入失败，请重试。");
      }
    },
    [tauriEnv, refresh],
  );

  const importFrom = async (kind: "folder" | "zip") => {
    if (!tauriEnv) return;
    try {
      const picked = await invoke<string | null>("pick_extension_source", {
        kind,
      });
      if (!picked) return;
      await importPath(picked);
    } catch {
      setNotice("导入失败，请重试。");
    }
  };

  // Tauri webview 拖放：进入/悬停显示浮层，松开导入首个路径，离开或 Esc 收起。
  useEffect(() => {
    if (!tauriEnv) return;
    let unlisten: (() => void) | null = null;
    let disposed = false;
    (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        if (disposed) return;
        unlisten = await getCurrentWebview().onDragDropEvent((event) => {
          const type = event.payload.type;
          if (type === "enter" || type === "over") {
            setDropActive(true);
            return;
          }
          if (type === "leave") {
            setDropActive(false);
            return;
          }
          if (type !== "drop") return;
          setDropActive(false);
          const path = event.payload.paths[0];
          if (path) void importPath(path);
        });
      } catch {
        /* 浏览器预览无 webview 拖放事件 */
      }
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [tauriEnv, importPath, setDropActive]);

  const togglePackage = async (pkg: ExtensionPackage, enabled: boolean) => {
    try {
      await invoke("set_extension_package_enabled", {
        id: pkg.id,
        enabled,
      });
      await refresh();
      notifyExtensionsChanged();
    } catch {
      /* 开关失败时保留原状态 */
    }
  };

  const removePackage = async (id: string) => {
    try {
      await invoke("remove_extension_package", { id });
      await refresh();
      notifyExtensionsChanged();
      setNotice("已卸载扩展，备份在 snapshots/extensions/。");
    } catch {
      setNotice("卸载失败，请重试。");
    }
  };

  const exportPackage = async (id: string) => {
    try {
      const out = await invoke<string>("package_extension_package", { id });
      setNotice(`已导出：${out}`);
    } catch {
      setNotice("导出失败，请重试。");
    }
  };

  const openDir = async (dir: string | null) => {
    if (!dir) return;
    try {
      await invoke("reveal_in_finder", { path: dir });
    } catch {
      /* 打开文件夹失败静默 */
    }
  };

  const generateAi = async () => {
    const prompt = aiPrompt.trim();
    if (!prompt || aiBusy) return;
    const run = aiRunRef.current + 1;
    aiRunRef.current = run;
    setAiBusy(true);
    try {
      const generated = await invoke<ExtensionPackage>(
        "generate_extension_package",
        { prompt },
      );
      if (run !== aiRunRef.current) {
        try {
          await invoke("remove_extension_package", { id: generated.id });
        } catch {
          /* 取消后的清理失败不覆盖用户操作 */
        }
        return;
      }
      await refresh();
      notifyExtensionsChanged();
      setSummary({
        name: generated.name || "AI 扩展",
        items: summarizeContributions(generated),
      });
    } catch {
      if (run === aiRunRef.current) setNotice("生成失败，请重试。");
    } finally {
      if (run === aiRunRef.current) setAiBusy(false);
    }
  };

  const cancelAi = () => {
    aiRunRef.current += 1;
    setAiBusy(false);
  };

  const tryContribution = (pkg: ExtensionPackage, tr: ContributionTry) => {
    onClose();
    if (tr.kind === "host") {
      executeCommand(tr.hostCommand, {});
      return;
    }
    openAgentSkillTurn({
      pluginId: pkg.id,
      pluginName: pkg.name,
      name: tr.skillName,
      permissions: pkg.permissions,
    });
  };

  return (
    <div className="space-y-6">
      <section>
        <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
          扩展
        </h2>
        <p className="mb-3 text-xs text-[var(--app-text-3)]">
          拖入含 manifest.json 与 SKILL.md 的文件夹或 .zip，导入后立即启用。
        </p>
        {!tauriEnv ? (
          <p
            className="text-sm text-[var(--app-text-3)]"
            data-testid="extensions-disabled-note"
          >
            扩展管理仅在桌面版可用，浏览器预览不可用。
          </p>
        ) : (
          <>
            <div
              data-testid="extensions-dropzone"
              className="rounded border border-dashed border-[var(--app-border)] px-4 py-6 text-center"
            >
              <p className="text-sm text-[var(--app-text-2)]">
                把扩展文件夹或 .zip 拖到这里
              </p>
              <div className="mt-3 flex justify-center gap-2">
                <button
                  type="button"
                  data-testid="extensions-import-folder"
                  onClick={() => void importFrom("folder")}
                  className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                >
                  选择文件夹
                </button>
                <button
                  type="button"
                  data-testid="extensions-import-zip"
                  onClick={() => void importFrom("zip")}
                  className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                >
                  选择 .zip
                </button>
              </div>
            </div>
            {dropActive && (
              <div
                data-testid="extensions-drop-overlay"
                className="mt-3 rounded border border-[var(--app-accent)] bg-[var(--app-accent-soft)] px-4 py-6 text-center text-sm text-[var(--app-accent)]"
              >
                松开以导入扩展，Esc 取消
              </div>
            )}
          </>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
          已安装
        </h2>
        {loading ? (
          <p className="text-sm text-[var(--app-text-3)]">读取中…</p>
        ) : packages.length === 0 ? (
          <p
            className="text-sm text-[var(--app-text-3)]"
            data-testid="extensions-empty"
          >
            暂无扩展
          </p>
        ) : (
          <ul className="space-y-2">
            {packages.map((pkg) => {
              const isBuiltin = pkg.verifiedSource === "builtin";
              const contributions = collectContributions(pkg);
              return (
                <li
                  key={pkg.id}
                  data-testid="extension-row"
                  data-extension-id={pkg.id}
                  className="rounded border border-[var(--app-border)] px-3 py-2"
                >
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm text-[var(--app-text)]">
                          {pkg.name}
                        </span>
                        <span
                          data-testid="extension-source"
                          className="shrink-0 rounded bg-[var(--app-sunken)] px-1.5 py-0.5 text-[10px] text-[var(--app-text-3)]"
                        >
                          {SOURCE_LABELS[pkg.verifiedSource]}
                        </span>
                        <span
                          data-testid="extension-kind"
                          className="shrink-0 rounded border border-[var(--app-border)] px-1.5 py-0.5 text-[10px] text-[var(--app-text-3)]"
                        >
                          {pkg.kind}
                        </span>
                        {pkg.permissions.map((scope) => (
                          <span
                            key={scope}
                            data-testid="extension-permission"
                            className="shrink-0 rounded bg-[var(--app-sunken)] px-1.5 py-0.5 text-[10px] text-[var(--app-text-3)]"
                          >
                            {scope}
                          </span>
                        ))}
                      </div>
                      {pkg.description && (
                        <p className="mt-0.5 truncate text-xs text-[var(--app-text-3)]">
                          {pkg.description}
                        </p>
                      )}
                      {pkg.warnings.length > 0 && (
                        <p
                          data-testid="extension-contribution-warning"
                          className="mt-1 text-xs text-[var(--app-accent)]"
                        >
                          {pkg.warnings.join("；")}
                        </p>
                      )}
                    </div>
                    <label className="flex shrink-0 items-center gap-1.5">
                      <input
                        type="checkbox"
                        data-testid="extension-toggle"
                        checked={pkg.enabled}
                        disabled={isBuiltin}
                        onChange={(e) =>
                          void togglePackage(pkg, e.target.checked)
                        }
                      />
                      <span className="text-xs text-[var(--app-text-3)]">
                        {pkg.enabled ? "启用" : "停用"}
                      </span>
                    </label>
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="extension-open"
                      disabled={isBuiltin || !pkg.dir}
                      onClick={() => void openDir(pkg.dir)}
                    >
                      打开文件夹
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="extension-export"
                      disabled={isBuiltin}
                      onClick={() => void exportPackage(pkg.id)}
                    >
                      导出
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="extension-preview"
                      onClick={() =>
                        setPreviewId((cur) => (cur === pkg.id ? null : pkg.id))
                      }
                    >
                      {previewId === pkg.id ? "收起" : "预览"}
                    </Button>
                    <button
                      type="button"
                      data-testid="extension-remove"
                      disabled={isBuiltin}
                      onClick={() => setPendingRemove(pkg)}
                      className="shrink-0 rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      卸载
                    </button>
                  </div>
                  {pendingRemove?.id === pkg.id && (
                    <div
                      data-testid="extension-remove-confirm"
                      className="mt-2 flex flex-wrap items-center gap-2 rounded border border-[var(--app-accent)] bg-[var(--app-accent-soft)] px-3 py-2"
                    >
                      <span
                        data-testid="extension-remove-summary"
                        className="text-xs text-[var(--app-text)]"
                      >
                        确认卸载「{pendingRemove.name}」？将删除贡献：
                        {contributionSummary(pendingRemove)}。卸载前会先备份。
                      </span>
                      <button
                        type="button"
                        data-testid="extension-remove-confirm-ok"
                        onClick={() => {
                          const id = pendingRemove.id;
                          setPendingRemove(null);
                          void removePackage(id);
                        }}
                        className="rounded border border-[var(--app-accent)] px-2 py-1 text-xs text-[var(--app-accent)] hover:bg-[var(--app-sunken)]"
                      >
                        确认卸载
                      </button>
                      <button
                        type="button"
                        data-testid="extension-remove-confirm-cancel"
                        onClick={() => setPendingRemove(null)}
                        className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                      >
                        取消
                      </button>
                    </div>
                  )}
                  {previewId === pkg.id && (
                    <pre
                      data-testid="extension-skill"
                      className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded border border-[var(--app-border)] bg-[var(--app-sunken)] p-2 text-xs text-[var(--app-text-2)]"
                    >
                      {pkg.skill}
                    </pre>
                  )}
                  {previewId === pkg.id && (
                    <div
                      data-testid="extension-contributions"
                      className="mt-2 rounded border border-[var(--app-border)] px-3 py-2"
                    >
                      <p className="mb-1.5 text-xs font-medium text-[var(--app-text-strong)]">
                        已启用贡献
                      </p>
                      {contributions.length === 0 ? (
                        <p
                          data-testid="extension-contributions-empty"
                          className="text-xs text-[var(--app-text-3)]"
                        >
                          无声明贡献
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {contributions.map((group: ContributionGroup) => (
                            <li
                              key={group.type}
                              data-extension-contribution-type={group.type}
                              className="text-xs"
                            >
                              <span className="font-medium text-[var(--app-text)]">
                                {group.label}
                              </span>
                              <ul className="mt-0.5 space-y-0.5">
                                {group.entries.map((entry, i) => (
                                  <li
                                    key={`${group.type}-${i}`}
                                    data-extension-contribution={entry.name}
                                    data-extension-example={entry.example}
                                    className="flex flex-wrap items-center gap-2"
                                  >
                                    <span className="text-[var(--app-text-2)]">
                                      {entry.name}
                                    </span>
                                    <span className="text-[var(--app-text-3)]">
                                      {entry.example}
                                    </span>
                                    {entry.try && (
                                      <button
                                        type="button"
                                        data-testid="extension-contribution-try"
                                        data-contribution-try={entry.try.kind}
                                        onClick={() =>
                                          tryContribution(pkg, entry.try!)
                                        }
                                        className="rounded border border-[var(--app-border)] px-1.5 py-0.5 text-[10px] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                                      >
                                        试用
                                      </button>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {summary && (
          <div
            ref={summaryRef}
            data-testid="extension-entry-summary"
            className="mt-2 rounded border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-2"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-medium text-[var(--app-text-strong)]">
                已添加入口：{summary.name}
              </p>
              <button
                type="button"
                data-testid="extension-summary-close"
                onClick={() => setSummary(null)}
                className="shrink-0 rounded border border-[var(--app-border)] px-1.5 py-0.5 text-[10px] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
              >
                关闭
              </button>
            </div>
            {summary.items.length === 0 ? (
              <p className="mt-1 text-xs text-[var(--app-text-3)]">
                该扩展未声明贡献入口。
              </p>
            ) : (
              <ul className="mt-1 space-y-0.5">
                {summary.items.map((item) => (
                  <li
                    key={item.type}
                    data-extension-summary-type={item.type}
                    data-extension-summary-tryable={
                      item.tryable ? "true" : "false"
                    }
                    className="text-xs text-[var(--app-text-2)]"
                  >
                    {item.label}：{item.names.join("、")}
                    {item.tryable ? "（可试用）" : ""}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-1 text-[10px] text-[var(--app-text-3)]">
              在扩展详情点「预览」可查看每条入口的调用示例并试用。
            </p>
          </div>
        )}
        {notice && (
          <p
            data-testid="extension-notice"
            className="mt-2 text-xs text-[var(--app-accent)]"
          >
            {notice}
          </p>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
          将注入哪些 SKILL
        </h2>
        <p className="mb-3 text-xs text-[var(--app-text-3)]">
          SKILL.md 仅在包为 skill 或声明 skill:inject 时进入 AI
          上下文；超长会被截断。
        </p>
        {injections.length === 0 ? (
          <p className="text-sm text-[var(--app-text-3)]">暂无可注入的扩展</p>
        ) : (
          <ul data-testid="skill-injection-list" className="space-y-1.5">
            {injections.map((row) => (
              <li
                key={row.id}
                data-testid="skill-injection-row"
                data-injected={row.injected ? "true" : "false"}
                className="flex flex-wrap items-center gap-2 rounded border border-[var(--app-border)] px-3 py-1.5"
              >
                <span className="truncate text-sm text-[var(--app-text)]">
                  {row.name}
                </span>
                <span
                  data-testid="skill-injection-state"
                  className={
                    row.injected
                      ? "shrink-0 rounded bg-[var(--app-accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--app-accent)]"
                      : "shrink-0 rounded bg-[var(--app-sunken)] px-1.5 py-0.5 text-[10px] text-[var(--app-text-3)]"
                  }
                >
                  {row.injected ? "已注入" : "未注入"}
                </span>
                <span className="shrink-0 text-[10px] text-[var(--app-text-3)]">
                  {row.skillLen} 字
                </span>
                <span
                  data-testid="skill-injection-reason"
                  className="min-w-0 flex-1 truncate text-right text-[10px] text-[var(--app-text-3)]"
                >
                  {row.reason}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
          AI 生成
        </h2>
        <div className="flex items-center gap-2">
          <input
            type="text"
            data-testid="ai-extension-prompt"
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="说出你要的功能"
            className="flex-1 rounded border border-[var(--app-border)] bg-[var(--app-surface)] px-2 py-1.5 text-sm text-[var(--app-text)] outline-none focus:border-[var(--app-accent)]"
          />
          <button
            type="button"
            data-testid="ai-extension-generate"
            disabled={aiBusy || aiPrompt.trim() === ""}
            onClick={() => void generateAi()}
            className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            生成
          </button>
          {aiBusy && (
            <button
              type="button"
              data-testid="ai-extension-cancel"
              onClick={cancelAi}
              className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
            >
              取消
            </button>
          )}
        </div>
        {aiBusy && (
          <p
            data-testid="ai-extension-generating"
            className="mt-2 text-xs text-[var(--app-text-3)]"
          >
            生成中…
          </p>
        )}
      </section>
    </div>
  );
}

export default function SettingsView({ onClose }: SettingsViewProps) {
  const tauriEnv = isTauriEnv();
  const settingsSectionRequest = useStore((s) => s.settingsSectionRequest);
  const [active, setActive] = useState<SectionId>(() =>
    SECTION_IDS.has(settingsSectionRequest)
      ? (settingsSectionRequest as SectionId)
      : "appearance",
  );

  // settingsSectionRequest 是一次性请求：初始 active 消费后立即复位，
  // 否则后续每次 ⌘, 都会停在请求的区段（如「数据与备份」）。
  useEffect(() => {
    if (useStore.getState().settingsSectionRequest !== "appearance") {
      useStore.getState().requestSettingsSection("appearance");
    }
  }, []);

  const [capabilities, setCapabilities] = useState(listCapabilities);
  const [showFullShortcuts, setShowFullShortcuts] = useState(false);
  const shortcuts = useShortcuts();

  const theme = useEditorStore((s) => s.config.theme ?? "system");
  const mediaThemeDark = useEditorStore(
    (s) => (s.config.mediaTheme ?? "dark") !== "follow",
  );
  const readerFontSize = useEditorStore((s) => s.config.readerFontSize ?? 17);
  const readerWidth = useEditorStore((s) => s.config.readerWidth ?? 1080);
  const readerWidthMax = useReaderWidthMax();
  const selectionToolbar = useEditorStore(
    (s) => s.config.selectionToolbar ?? "capsule",
  );
  const propertyBar = useEditorStore((s) => s.config.propertyBar);
  const propertyBarPreview: PropertyBarDefaultMode =
    propertyBar?.displayDefault?.preview ?? "show";
  const propertyBarEdit: PropertyBarDefaultMode =
    propertyBar?.displayDefault?.edit ?? "show";
  const propertyBarNewDoc = propertyBar?.newDocVisible ?? true;
  const propTemplates = useEditorStore((s) => s.config.propTemplates) ?? [];
  const [tplName, setTplName] = useState("");
  const [tplEditing, setTplEditing] = useState<string | null>(null);
  const [tplDraft, setTplDraft] = useState<DraftTemplateField[]>([
    { key: "", type: "text", value: "" },
  ]);
  const [tplError, setTplError] = useState<string | null>(null);
  const propAliasMap = useEditorStore((s) => s.config.propAliasMap) ?? {};
  const [aliasDraft, setAliasDraft] = useState<AliasDraftRow[]>(() =>
    draftFromAliasMap(propAliasMap),
  );
  const searchPanel = useEditorStore((s) => s.config.searchPanel);
  const searchPanelPos: SearchPanelDefaultPos =
    searchPanel?.defaultPos ?? "center";
  const searchHoverPreview =
    useEditorStore((s) => s.config.searchHoverPreview) ?? false;
  const rouletteSectors = useEditorStore(
    (s) => s.config.rouletteSectors ?? null,
  );
  const rouletteHotkey = useEditorStore((s) => s.config.rouletteHotkey ?? null);
  const rouletteForm = useEditorStore((s) => s.config.rouletteForm ?? "hub");
  const noticeDuration = useEditorStore((s) => s.config.noticeDuration ?? null);
  const [noticeText, setNoticeText] = useState("");
  const [appliedDuration, setAppliedDuration] = useState<number | null>(null);
  if (noticeDuration !== appliedDuration) {
    setAppliedDuration(noticeDuration);
    setNoticeText(noticeDuration == null ? "" : noticeDuration.toFixed(1));
  }
  const htmlToolbarItems = useEditorStore(
    (s) => s.config.htmlToolbarItems ?? null,
  );
  const readerSkin = useEditorStore((s) => s.config.readerSkin ?? "paper");
  const paneMode = useEditorStore((s) => s.config.paneMode ?? "standard");
  const paneScale = useEditorStore((s) => s.config.paneScale ?? "medium");
  const defaultSavePath = useEditorStore(
    (s) => s.config.defaultSavePath ?? null,
  );
  const fontSize = useEditorStore((s) => s.fontSize);
  const openaiEndpoint = useEditorStore((s) => s.config.openaiEndpoint ?? "");
  const openaiModel = useEditorStore((s) => s.config.openaiModel ?? "");
  const setConfig = useEditorStore((s) => s.setConfig);
  const setFontSize = useEditorStore((s) => s.setFontSize);
  const lampPetEnabled = useEditorStore(
    (s) => s.config.lampPetEnabled !== false,
  );
  const lampPetMotion = useEditorStore(
    (s) => s.config.lampPetMotionEnabled !== false,
  );
  const lampPetSound = useEditorStore(
    (s) => s.config.lampPetSoundEnabled === true,
  );
  const lampPetSkinId = useEditorStore((s) => s.config.lampPetSkinId ?? null);
  const headingFonts = useEditorStore((s) => s.config.headingFonts);
  const headingFontMap = useMemo(() => headingFonts ?? {}, [headingFonts]);
  const bodyFont = useEditorStore((s) => s.config.bodyFont ?? null);
  const [headingFontOptions, setHeadingFontOptions] = useState<
    SystemFont[] | null
  >(null);
  const [headingFontsEnumerated, setHeadingFontsEnumerated] = useState(true);
  const [headingFontHint, setHeadingFontHint] = useState("");
  const [bodyFontHint, setBodyFontHint] = useState("");

  const previewSettings = useStore((s) => s.previewSettings);
  const railPinHidden = useEditorStore((s) => s.config.railPinHidden) ?? false;
  const railLayout = useStore((s) => s.railLayout);
  const railDensity = useStore((s) => s.railDensity);
  const railCardHeight = useStore((s) => s.railCardHeight);
  const gridGroup = useStore((s) => s.gridGroup);
  const gridSort = useStore((s) => s.gridSort);
  const viewSpec = useStore((s) => s.viewSpec);
  const setRailLayout = useStore((s) => s.setRailLayout);
  const setRailDensity = useStore((s) => s.setRailDensity);
  const setRailCardHeight = useStore((s) => s.setRailCardHeight);
  const saveRailViewSpec = useStore((s) => s.saveRailViewSpec);
  const setGridGroup = useStore((s) => s.setGridGroup);
  const setGridSort = useStore((s) => s.setGridSort);
  const applyViewSpec = useStore((s) => s.applyViewSpec);

  const [selectedProvider, setSelectedProvider] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [keyStatus, setKeyStatus] = useState<
    "loading" | "configured" | "empty" | "error"
  >("loading");
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyNotice, setKeyNotice] = useState("");

  const [dropActive, setDropActive] = useState(false);

  const [snapshots, setSnapshots] = useState<string[]>([]);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<string | null>(null);
  const [restoreNotice, setRestoreNotice] = useState("");

  const [migrationPath, setMigrationPath] = useState<string | null>(null);
  const [migrationDiff, setMigrationDiff] = useState<MigrationDiff | null>(
    null,
  );
  const [migrationBusy, setMigrationBusy] = useState(false);
  const [migrationNotice, setMigrationNotice] = useState("");

  const [migrationSnapshots, setMigrationSnapshots] = useState<
    MigrationSnapshotInfo[]
  >([]);
  const [migrationSnapshotsLoading, setMigrationSnapshotsLoading] =
    useState(false);
  const [pendingMigrationRestore, setPendingMigrationRestore] = useState<
    string | null
  >(null);
  const [migrationRestoreNotice, setMigrationRestoreNotice] = useState("");

  const [pendingClearScope, setPendingClearScope] = useState<string | null>(
    null,
  );
  const [clearBusy, setClearBusy] = useState(false);
  const [clearNotice, setClearNotice] = useState("");

  const [sources, setSources] = useState<Source[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(tauriEnv);
  const [sourceNotice, setSourceNotice] = useState("");
  const [sourceError, setSourceError] = useState("");
  const [sourceBusy, setSourceBusy] = useState(false);
  const [indexStatus, setIndexStatus] = useState<IndexStatusEntry[]>([]);
  const [pendingSourceRemove, setPendingSourceRemove] = useState<string | null>(
    null,
  );

  const [profiles, setProfiles] = useState<ProfileInfo[]>([]);
  const [activeProfileId, setActiveProfileId] =
    useState<string>(DEFAULT_PROFILE_ID);
  const [profileNotice, setProfileNotice] = useState("");
  const [underlineNotice, setUnderlineNotice] = useState("");

  const [themePackages, setThemePackages] = useState<ExtensionPackage[]>([]);
  const [activeThemeId, setActiveThemeId] = useState<string | null>(null);
  const [themeNotice, setThemeNotice] = useState("");
  const [festivalThemeEnabled, setFestivalThemeEnabled] = useState(true);
  const [festivalManualThemeId, setFestivalManualThemeId] =
    useState<string>("");
  const [competitorPreview, setCompetitorPreview] =
    useState<CompetitorThemePreview | null>(null);
  const competitorSourceRef = useRef<string | null>(null);
  const [competitorPickBusy, setCompetitorPickBusy] = useState(false);
  const [competitorImportBusy, setCompetitorImportBusy] = useState(false);

  const [systemDark, setSystemDark] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => setSystemDark(mq.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const lastExplicitRef = useRef<"light" | "dark" | "warm">(
    theme === "system" ? "light" : theme,
  );
  const effectiveTheme: "light" | "dark" | "warm" =
    theme === "system" ? (systemDark ? "dark" : "light") : theme;
  const followSystem = theme === "system";

  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rootRef.current?.focus();
  }, []);

  // 本机已安装字体（#1136）：枚举失败或空数组时降级手输并提示，不阻塞设置面板。
  useEffect(() => {
    if (!tauriEnv) return;
    let cancelled = false;
    invoke<SystemFont[]>("list_system_fonts")
      .then((fonts) => {
        if (cancelled || !Array.isArray(fonts)) return;
        setHeadingFontOptions(fonts);
        setHeadingFontsEnumerated(fonts.length > 0);
        if (fonts.length === 0) {
          setHeadingFontHint("字体枚举失败，请手动输入");
        }
      })
      .catch(() => {
        if (cancelled) return;
        setHeadingFontOptions(null);
        setHeadingFontsEnumerated(false);
        setHeadingFontHint("字体枚举失败，请手动输入");
      });
    return () => {
      cancelled = true;
    };
  }, [tauriEnv]);

  useEffect(() => {
    if (active !== "ai" || !tauriEnv) return;
    let cancelled = false;
    invoke<string | null>("get_api_key", {
      service: "biaoyue",
      account: "openai",
    })
      .then((key) => {
        if (!cancelled) setKeyStatus(key ? "configured" : "empty");
      })
      .catch(() => {
        if (!cancelled) setKeyStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [active, tauriEnv]);

  // profile 选择器：启动即载一次列表与当前 activeProfileId（设置页常驻，切区不丢）。
  useEffect(() => {
    if (!tauriEnv) return;
    let cancelled = false;
    invoke<ProfileInfo[]>("list_profiles")
      .then((list) => {
        if (cancelled) return;
        setProfiles(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!cancelled) setProfiles([]);
      });
    invoke<{ activeProfileId?: string | null }>("load_config")
      .then((raw) => {
        if (cancelled) return;
        const id = raw?.activeProfileId;
        setActiveProfileId(
          typeof id === "string" && id.trim() !== "" ? id : DEFAULT_PROFILE_ID,
        );
      })
      .catch(() => {
        /* 读取失败保留 default */
      });
    return () => {
      cancelled = true;
    };
  }, [tauriEnv]);

  // 主题包列表 + 当前 activeThemeId：设置页常驻加载一次，切换后本地更新。
  useEffect(() => {
    if (!tauriEnv) return;
    let cancelled = false;
    invoke<ExtensionPackage[]>("list_extension_packages")
      .then((list) => {
        if (cancelled) return;
        setThemePackages(
          (Array.isArray(list) ? list : []).filter((p) => p.kind === "theme"),
        );
      })
      .catch(() => {
        if (!cancelled) setThemePackages([]);
      });
    invoke<{ activeThemeId?: string | null }>("load_config")
      .then((raw) => {
        if (cancelled) return;
        const id = raw?.activeThemeId;
        setActiveThemeId(typeof id === "string" && id.trim() ? id : null);
      })
      .catch(() => {
        /* 读取失败保留 null（内置基底） */
      });
    invoke<{
      festivalThemeEnabled?: boolean | null;
      festivalManualThemeId?: string | null;
    }>("load_config")
      .then((raw) => {
        if (cancelled) return;
        setFestivalThemeEnabled(raw?.festivalThemeEnabled !== false);
        const manual = raw?.festivalManualThemeId;
        setFestivalManualThemeId(typeof manual === "string" ? manual : "");
      })
      .catch(() => {
        /* 读取失败保留缺省 */
      });
    return () => {
      cancelled = true;
    };
  }, [tauriEnv]);

  useEffect(() => {
    if (active !== "data" || !tauriEnv) return;
    let cancelled = false;
    invoke<string[]>("list_config_snapshots")
      .then((names) => {
        if (!cancelled) setSnapshots([...names].reverse());
      })
      .catch(() => {
        if (!cancelled) setSnapshots([]);
      })
      .finally(() => {
        if (!cancelled) setSnapshotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, tauriEnv]);

  // 数据源列表：进入「数据与备份」时加载；每次增删改后由 refreshSources 重取。
  // 索引状态与列表同一次刷新，避免重建后状态残留旧值。
  // 写操作后广播 biaoyue:sources-changed：rail 切换条 / 资料树 / Agent chip
  // 的共享 scope 依赖该事件刷新（useDataSourceScope），否则设置页改了源、
  // 左栏仍停在旧列表（全链汇验 #2939 暴露）。
  const refreshSources = useCallback(
    async (opts: { broadcast?: boolean } = {}) => {
      if (!tauriEnv) {
        setSources([]);
        setIndexStatus([]);
        return;
      }
      try {
        const [list, status] = await Promise.all([
          listSources(),
          getIndexStatus(),
        ]);
        setSources(list);
        setIndexStatus(status.sources);
        setSourceError("");
        if (opts.broadcast) {
          useStore.getState().setSourceList(list);
          notifySourcesChanged();
        }
      } catch (raw) {
        const failure = extractSourceError(raw);
        setSourceError(failure.message);
      }
    },
    [tauriEnv],
  );

  useEffect(() => {
    if (active !== "data" || !tauriEnv) return;
    let cancelled = false;
    Promise.all([listSources(), getIndexStatus()])
      .then(([list, status]) => {
        if (!cancelled) {
          setSources(list);
          setIndexStatus(status.sources);
        }
      })
      .catch((raw: unknown) => {
        if (!cancelled) setSourceError(extractSourceError(raw).message);
      })
      .finally(() => {
        if (!cancelled) setSourcesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, tauriEnv]);

  const chooseSourceDir = async () => {
    setSourceError("");
    setSourceNotice("");
    try {
      const picked = await open({ directory: true, multiple: false });
      if (picked === null) return;
      if (typeof picked !== "string") return;
      setSourceBusy(true);
      await addSource(picked);
      await refreshSources({ broadcast: true });
      setSourceNotice("已添加数据源。");
    } catch (raw) {
      setSourceError(extractSourceError(raw).message);
    } finally {
      setSourceBusy(false);
    }
  };

  const setDefaultSource = async (id: string) => {
    setSourceError("");
    setSourceNotice("");
    try {
      setSourceBusy(true);
      await updateSource(id, { default: true });
      await refreshSources({ broadcast: true });
      setSourceNotice("已设为默认数据源。");
    } catch (raw) {
      setSourceError(extractSourceError(raw).message);
    } finally {
      setSourceBusy(false);
    }
  };

  const toggleArchiveSource = async (source: Source) => {
    setSourceError("");
    setSourceNotice("");
    try {
      setSourceBusy(true);
      if (source.archivedAt) {
        await updateSource(source.id, { archived: false });
        setSourceNotice(`已取消归档「${source.name}」。`);
      } else {
        await archiveSource(source.id);
        setSourceNotice(`已归档「${source.name}」。`);
      }
      await refreshSources({ broadcast: true });
    } catch (raw) {
      setSourceError(extractSourceError(raw).message);
    } finally {
      setSourceBusy(false);
    }
  };

  const confirmRemoveSource = async () => {
    const id = pendingSourceRemove;
    if (!id) return;
    setPendingSourceRemove(null);
    setSourceError("");
    setSourceNotice("");
    try {
      setSourceBusy(true);
      await removeSource(id);
      await refreshSources({ broadcast: true });
      setSourceNotice("已移除数据源（源目录文件未删除）。");
    } catch (raw) {
      setSourceError(extractSourceError(raw).message);
    } finally {
      setSourceBusy(false);
    }
  };

  const runIndexAction = async (
    id: string,
    action: "rebuild" | "rescan",
  ): Promise<void> => {
    setSourceError("");
    setSourceNotice("");
    try {
      setSourceBusy(true);
      const status =
        action === "rebuild" ? await rebuildIndex(id) : await rescanIndex(id);
      const entry = status.sources.find((s) => s.sourceId === id);
      await refreshSources({ broadcast: true });
      setSourceNotice(
        action === "rebuild"
          ? `已重建「${entry?.name ?? id}」的索引。`
          : `已重新扫描「${entry?.name ?? id}」。`,
      );
    } catch (raw) {
      setSourceError(extractSourceError(raw).message);
    } finally {
      setSourceBusy(false);
    }
  };

  useEffect(() => {
    if (active !== "data" || !tauriEnv) return;
    let cancelled = false;
    invoke<MigrationSnapshotInfo[]>("list_migration_snapshots")
      .then((list) => {
        if (!cancelled) setMigrationSnapshots([...list].reverse());
      })
      .catch(() => {
        if (!cancelled) setMigrationSnapshots([]);
      })
      .finally(() => {
        if (!cancelled) setMigrationSnapshotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, tauriEnv]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // 标题字体候选面板（#1188）自建 Esc 关闭；若来源在字段 / 面板内，
        // 交给字段处理，避免连带关闭整个设置面板。
        const target = e.target as HTMLElement | null;
        if (target?.closest?.('[data-testid^="heading-font-"]')) return;
        e.preventDefault();
        e.stopPropagation();
        if (dropActive) {
          setDropActive(false);
          return;
        }
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, dropActive]);

  const chooseTheme = (next: "light" | "dark" | "warm") => {
    lastExplicitRef.current = next;
    setConfig({ theme: next });
    applyTheme(next);
    void saveAppConfig();
  };

  const toggleFollowSystem = (next: boolean) => {
    if (next) {
      setConfig({ theme: "system" });
      applyTheme("system");
      void saveAppConfig();
    } else {
      chooseTheme(lastExplicitRef.current);
    }
  };

  const toggleMediaTheme = (next: boolean) => {
    setConfig({ mediaTheme: next ? "dark" : "follow" });
    void saveAppConfig();
  };

  const chooseFontSize = (size: number) => {
    setConfig({ readerFontSize: size });
    setFontSize(size);
    document.documentElement.style.setProperty(
      "--editor-font-size",
      `${size}px`,
    );
    void saveAppConfig();
  };

  // 标题字体（C1 / #853 / #1188）：组件已解析并校验，这里只落盘；
  // 清空 / 默认栈 = 取消该级显式配置。非法值由组件重置并回调 onInvalid。
  const commitHeadingFont = (
    level: HeadingLevel,
    family: string | undefined,
  ) => {
    const next = { ...headingFontMap };
    const explicit =
      family && family !== HEADING_FONT_STACK ? family : undefined;
    if (explicit) {
      next[level] = explicit;
    } else {
      delete next[level];
    }
    setConfig({ headingFonts: next });
    setHeadingFontHint("");
    void saveAppConfig();
  };

  const rejectHeadingFont = () => {
    setHeadingFontHint("该字体不在本机已安装列表中，已回落默认。");
  };

  // 正文字体（C1 / #1848）：与标题字体同一交互与校验；清空 = 取消显式配置。
  const commitBodyFont = (family: string | undefined) => {
    setConfig({ bodyFont: family ?? null });
    setBodyFontHint("");
    void saveAppConfig();
  };

  const rejectBodyFont = () => {
    setBodyFontHint("该字体不在本机已安装列表中，已回落默认。");
  };

  const toggleCapability = (id: CapabilityId, enabled: boolean) => {
    setCapabilityEnabled(id, enabled);
    setCapabilities(listCapabilities());
    void saveAppConfig();
  };

  const updatePreview = (patch: Partial<PreviewSettings>) => {
    useStore.getState().setPreviewSettings(patch);
    void saveAppConfig();
  };

  const chooseEditorFontSize = (size: number) => {
    setFontSize(size);
    setConfig({ fontSize: size });
    document.documentElement.style.setProperty(
      "--editor-font-size",
      `${size}px`,
    );
    void saveAppConfig();
  };

  const chooseReaderWidth = (width: number) => {
    setConfig({ readerWidth: width });
    void saveAppConfig();
  };

  const chooseDefaultSavePath = async () => {
    try {
      const dir = await invoke<string>("pick_folder");
      if (!dir) return;
      setConfig({ defaultSavePath: dir });
      void saveAppConfig();
    } catch {
      // 用户取消选择：保持原值
    }
  };

  const clearDefaultSavePath = () => {
    setConfig({ defaultSavePath: null });
    void saveAppConfig();
  };

  // 拖动滑块时只更新配置（正文即时跟随）；松手/失焦再落盘，避免每一档
  // 都触发一次 saveAppConfig。
  const previewReaderWidth = (width: number) => {
    setConfig({ readerWidth: width });
  };

  const commitReaderWidth = () => {
    void saveAppConfig();
  };

  const chooseSelectionToolbar = (mode: "roulette" | "capsule") => {
    setConfig({ selectionToolbar: mode });
    void saveAppConfig();
  };

  const updatePropertyBar = (patch: Partial<PropertyBarConfig>) => {
    const next: PropertyBarConfig = {
      // displayStyle 为 legacy 字段：#2291 起不再驱动形态，仅原样持久化。
      displayStyle: propertyBar?.displayStyle ?? "list",
      displayDefault: {
        preview: propertyBarPreview,
        edit: propertyBarEdit,
      },
      newDocVisible: propertyBarNewDoc,
      ...patch,
    };
    setConfig({ propertyBar: next });
    void saveAppConfig();
  };

  const updateSearchPanel = (patch: Partial<SearchPanelConfig>) => {
    setConfig({ searchPanel: { defaultPos: searchPanelPos, ...patch } });
    void saveAppConfig();
  };

  const updatePropTemplates = (next: PropTemplateConfig[]) => {
    setConfig({ propTemplates: next });
    void saveAppConfig();
  };

  const resetTemplateForm = () => {
    setTplEditing(null);
    setTplName("");
    setTplDraft([{ key: "", type: "text", value: "" }]);
    setTplError(null);
  };

  const startEditPropTemplate = (template: PropTemplateConfig) => {
    setTplEditing(template.name);
    setTplName(template.name);
    setTplDraft(template.fields.map(draftFromField));
    setTplError(null);
  };

  const updateDraftField = (
    index: number,
    patch: Partial<DraftTemplateField>,
  ) => {
    setTplDraft((prev) =>
      prev.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  };

  const addDraftField = () => {
    setTplDraft((prev) => [...prev, { key: "", type: "text", value: "" }]);
  };

  const removeDraftField = (index: number) => {
    setTplDraft((prev) => prev.filter((_, i) => i !== index));
  };

  const savePropTemplate = () => {
    const name = tplName.trim();
    if (!name) {
      setTplError("模板名称不能为空");
      return;
    }
    if (tplDraft.length === 0) {
      setTplError("至少需要一个字段");
      return;
    }
    const fields: PropTemplateFieldConfig[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < tplDraft.length; i += 1) {
      const row = tplDraft[i];
      const key = row.key.trim();
      if (!key) {
        setTplError(`第 ${i + 1} 行键名不能为空`);
        return;
      }
      if (/[:#\r\n]/.test(key)) {
        setTplError(`第 ${i + 1} 行键名不能包含 : 或 #`);
        return;
      }
      if (seen.has(key)) {
        setTplError(`字段名重复：${key}`);
        return;
      }
      seen.add(key);
      fields.push({ key, type: row.type, value: row.value });
    }
    if (tplEditing !== null) {
      updatePropTemplates(
        propTemplates.map((t) =>
          t.name === tplEditing ? { name, fields } : t,
        ),
      );
    } else {
      if (propTemplates.some((t) => t.name === name)) {
        setTplError("模板名已存在");
        return;
      }
      updatePropTemplates([...propTemplates, { name, fields }]);
    }
    resetTemplateForm();
  };

  const removePropTemplate = (name: string) => {
    updatePropTemplates(propTemplates.filter((t) => t.name !== name));
  };

  // 恢复默认 = 从配置移除该内置名并落盘；再用 normalize 把内置定义合并回 store，
  // 使模板菜单立即回落，不依赖整页刷新。
  const restorePropTemplateDefault = (name: string) => {
    const nextRaw = propTemplates.filter((t) => t.name !== name);
    setConfig({ propTemplates: nextRaw });
    void saveAppConfig();
    setConfig({ propTemplates: normalizePropTemplates(nextRaw).config });
  };

  const commitAliasMap = (rows: AliasDraftRow[]) => {
    const map: Record<string, FrontmatterType> = {};
    const seen = new Set<string>();
    for (const row of rows) {
      const key = row.key.trim();
      if (!key || /[:#\r\n]/.test(key)) continue;
      const lower = key.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      map[key] = row.type;
    }
    setConfig({ propAliasMap: map });
    void saveAppConfig();
  };

  const editAliasRow = (index: number, patch: Partial<AliasDraftRow>) => {
    setAliasDraft((prev) =>
      prev.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  };

  const commitAliasRow = () => {
    commitAliasMap(aliasDraft);
  };

  const changeAliasType = (index: number, type: PropTemplatePickableType) => {
    const next = aliasDraft.map((row, i) =>
      i === index ? { ...row, type } : row,
    );
    setAliasDraft(next);
    commitAliasMap(next);
  };

  const addAliasRow = () => {
    setAliasDraft((prev) => [...prev, { key: "", type: "text" }]);
  };

  const removeAliasRow = (index: number) => {
    const next = aliasDraft.filter((_, i) => i !== index);
    setAliasDraft(next);
    commitAliasMap(next);
  };

  const resetAliasMap = () => {
    setAliasDraft([]);
    commitAliasMap([]);
  };

  const aliasRowErrors = aliasDraft.map((row, index) => {
    const key = row.key.trim();
    if (!key) return "键名不能为空";
    if (/[:#\r\n]/.test(key)) return "键名不能包含 : 或 #";
    const dup = aliasDraft.some(
      (other, i) =>
        i !== index && other.key.trim().toLowerCase() === key.toLowerCase(),
    );
    return dup ? "键名重复" : null;
  });

  const chooseRouletteForm = (form: "hub" | "disk") => {
    setConfig({ rouletteForm: form });
    void saveAppConfig();
  };

  // 提示时长：输入只改本地文本，失焦/回车才校验落盘；非法值不写配置并回退。
  const onNoticeDurationChange = (e: ChangeEvent<HTMLInputElement>) => {
    setNoticeText(e.target.value);
  };
  const commitNoticeDuration = () => {
    const parsed = parseNoticeDuration(noticeText);
    if (parsed.kind === "invalid") {
      setNoticeText(noticeDuration == null ? "" : noticeDuration.toFixed(1));
      return;
    }
    setConfig({
      noticeDuration: parsed.kind === "valid" ? parsed.value : null,
    });
    void saveAppConfig();
  };

  // 快捷键输入：输入即写配置，失焦/回车才落盘；清空视为恢复默认。
  const onRouletteHotkeyChange = (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setConfig({ rouletteHotkey: value.trim() ? value : null });
  };
  const commitRouletteHotkey = () => {
    if (!rouletteHotkey?.trim()) setConfig({ rouletteHotkey: null });
    void saveAppConfig();
  };

  const activeSectors: string[] =
    rouletteSectors ?? ROULETTE_SECTOR_META.map((m) => m.id);
  const saveSectors = (next: string[]) => {
    setConfig({ rouletteSectors: next.length > 0 ? next : null });
    void saveAppConfig();
  };
  const toggleSector = (id: string) => {
    const has = activeSectors.includes(id);
    if (has && activeSectors.length <= 1) return;
    saveSectors(
      has ? activeSectors.filter((x) => x !== id) : [...activeSectors, id],
    );
  };
  const moveSector = (id: string, dir: -1 | 1) => {
    const idx = activeSectors.indexOf(id);
    const to = idx + dir;
    if (idx < 0 || to < 0 || to >= activeSectors.length) return;
    const next = [...activeSectors];
    const tmp = next[idx];
    next[idx] = next[to];
    next[to] = tmp;
    saveSectors(next);
  };
  const resetSectors = () => {
    setConfig({ rouletteSectors: null });
    void saveAppConfig();
  };

  const surfaceToolbarItems = getSurfaceItems<ToolbarSlotItem>("html-toolbar");
  // 图标抽屉列「面数据的概念键集合」：默认键 + 用户新增键（DS-6），label 取面数据。
  const iconEntries = getSurfaceItems<{ key: string; label: string }>("icons");
  const activeToolbarItems: string[] =
    htmlToolbarItems ?? surfaceToolbarItems.map((item) => item.id);
  const saveToolbarItems = (next: string[]) => {
    setConfig({ htmlToolbarItems: next.length > 0 ? next : null });
    void saveAppConfig();
  };
  const toggleToolbarItem = (id: string) => {
    const has = activeToolbarItems.includes(id);
    if (has && activeToolbarItems.length <= 1) return;
    saveToolbarItems(
      has
        ? activeToolbarItems.filter((x) => x !== id)
        : [...activeToolbarItems, id],
    );
  };
  const moveToolbarItem = (id: string, dir: -1 | 1) => {
    const idx = activeToolbarItems.indexOf(id);
    const to = idx + dir;
    if (idx < 0 || to < 0 || to >= activeToolbarItems.length) return;
    const next = [...activeToolbarItems];
    const tmp = next[idx];
    next[idx] = next[to];
    next[to] = tmp;
    saveToolbarItems(next);
  };
  const resetToolbarItems = () => {
    setConfig({ htmlToolbarItems: null });
    void saveAppConfig();
  };

  const chooseReaderSkin = (skin: string) => {
    setConfig({ readerSkin: skin });
    applyReaderSkin(skin);
    void saveAppConfig();
  };

  const choosePaneMode = (mode: "simple" | "standard" | "hardcore") => {
    setConfig({ paneMode: mode });
    applyPaneMode(mode);
    void saveAppConfig();
  };

  // 阅读预设（DS-9）/ 关爱缩放（DS-10）：面集合版本号驱动重读。
  const surfacesVersion = useSyncExternalStore(
    subscribeSurfaces,
    getSurfacesVersion,
    getSurfacesVersion,
  );
  const readerPresets = useMemo(
    () => getReaderPresets(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [surfacesVersion],
  );
  const careScaleItems = useMemo(
    () => getCareScaleItems(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [surfacesVersion],
  );
  const underlinePresets = useMemo(
    () => getUnderlineStyles(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [surfacesVersion],
  );

  const choosePaneScale = (scale: string) => {
    setConfig({ paneScale: scale as "small" | "medium" | "large" | "xlarge" });
    applyPaneScale(scale);
    void saveAppConfig();
  };
  const applyReaderPreset = (preset: ReaderPresetSpec) => {
    setConfig({
      readerFontSize: preset.fontSize,
      readerWidth: preset.width,
      readerSkin: preset.skin,
    });
    applyReaderSkin(preset.skin);
    void saveAppConfig();
  };

  const chooseRailLayout = (layout: "stacked" | "tabs") => {
    setRailLayout(layout);
    saveRailViewSpec();
  };

  const chooseRailDensity = (density: "compact" | "comfortable" | "card") => {
    setRailDensity(density);
    saveRailViewSpec();
  };

  const changeRailCardHeight = (height: number) => {
    setRailCardHeight(height);
    saveRailViewSpec();
  };

  const chooseGridGroup = (group: "time" | "type" | "theme" | "none") => {
    setGridGroup(group);
    void saveAppConfig();
  };

  const chooseGridSort = (sort: "recent" | "name" | "type") => {
    setGridSort(sort);
    void saveAppConfig();
  };

  const chooseGridMode = (mode: "grid" | "list") => {
    applyViewSpec({ gridMode: mode });
    void saveAppConfig();
  };

  const selectProvider = (id: string) => {
    const preset = PROVIDERS.find((p) => p.id === id);
    if (!preset) return;
    setSelectedProvider(id);
    setConfig({
      openaiEndpoint: preset.endpoint,
      openaiModel: preset.defaultModel,
    });
    void saveAppConfig();
  };

  const commitAiConfig = () => {
    void saveAppConfig();
  };

  const saveKey = async () => {
    const key = keyInput.trim();
    if (!key || keyBusy) return;
    setKeyBusy(true);
    try {
      await invoke("set_api_key", {
        service: "biaoyue",
        account: "openai",
        key,
      });
      setKeyStatus("configured");
      setKeyInput("");
      setKeyNotice("已保存到系统钥匙串。");
    } catch {
      setKeyNotice("保存失败，请重试。");
    } finally {
      setKeyBusy(false);
    }
  };

  const deleteKey = async () => {
    if (keyBusy) return;
    setKeyBusy(true);
    try {
      await invoke("delete_api_key", {
        service: "biaoyue",
        account: "openai",
      });
      setKeyStatus("empty");
      setKeyInput("");
      setKeyNotice("已删除钥匙串中的密钥。");
    } catch {
      setKeyNotice("删除失败，请重试。");
    } finally {
      setKeyBusy(false);
    }
  };

  const confirmRestore = async () => {
    const name = pendingRestore;
    if (!name) return;
    setPendingRestore(null);
    try {
      await invoke("restore_config_snapshot", { name });
      reloadAppConfig();
      if (tauriEnv) {
        const names = await invoke<string[]>("list_config_snapshots");
        setSnapshots([...names].reverse());
      }
      setRestoreNotice("已恢复所选快照。");
    } catch {
      setRestoreNotice("恢复失败，请重试。");
    }
  };

  const cancelRestore = () => {
    setPendingRestore(null);
    setRestoreNotice("");
  };

  const chooseMigrationImport = async () => {
    if (!tauriEnv) return;
    try {
      const picked = await invoke<string | null>("pick_migration_source", {
        kind: "迁移导入",
      });
      if (!picked) return;
      setMigrationPath(picked);
      setMigrationDiff(null);
      setMigrationNotice("");
      setMigrationBusy(true);
      try {
        const diff = await invoke<MigrationDiff>("preview_migration_import", {
          path: picked,
        });
        setMigrationDiff(diff);
      } catch {
        setMigrationNotice("预览失败，请重试。");
      } finally {
        setMigrationBusy(false);
      }
    } catch {
      setMigrationNotice("预览失败，请重试。");
    }
  };

  const cancelMigrationImport = () => {
    setMigrationPath(null);
    setMigrationDiff(null);
    setMigrationNotice("");
  };

  const confirmMigrationImport = async () => {
    if (!migrationPath) return;
    const path = migrationPath;
    setMigrationBusy(true);
    try {
      await invoke("import_migration_package", { path });
      setMigrationPath(null);
      setMigrationDiff(null);
      setMigrationNotice("已导入环境。");
      notifyMigrationApplied();
      await refreshMigrationSnapshots();
    } catch {
      setMigrationNotice("导入失败，请重试。");
    } finally {
      setMigrationBusy(false);
    }
  };

  const exportMigration = async () => {
    if (!tauriEnv) return;
    setMigrationBusy(true);
    try {
      const out = await invoke<string>("export_migration_package");
      setMigrationNotice(`已导出环境：${out}`);
    } catch {
      setMigrationNotice("导出失败，请重试。");
    } finally {
      setMigrationBusy(false);
    }
  };

  const refreshMigrationSnapshots = async () => {
    if (!tauriEnv) return;
    try {
      const list = await invoke<MigrationSnapshotInfo[]>(
        "list_migration_snapshots",
      );
      setMigrationSnapshots([...list].reverse());
    } catch {
      setMigrationSnapshots([]);
    }
  };

  const confirmMigrationRestore = async () => {
    const name = pendingMigrationRestore;
    if (!name) return;
    setPendingMigrationRestore(null);
    setMigrationBusy(true);
    try {
      await invoke("restore_migration_snapshot", { name });
      setMigrationRestoreNotice("已恢复到所选迁移快照。");
      notifyMigrationApplied();
      await refreshMigrationSnapshots();
    } catch {
      setMigrationRestoreNotice("恢复失败，请重试。");
    } finally {
      setMigrationBusy(false);
    }
  };

  const cancelMigrationRestore = () => {
    setPendingMigrationRestore(null);
    setMigrationRestoreNotice("");
  };

  const CLEAR_SCOPES = [
    {
      id: "derivedIndex",
      label: "派生索引",
      hint: "可重建的检索索引，清掉后下次重建即可恢复。",
    },
    {
      id: "userState",
      label: "用户状态",
      hint: "建议与证据卡，清掉后不可恢复。",
    },
    {
      id: "sourceConfig",
      label: "数据源配置",
      hint: "已登记的数据源，清掉后不可恢复。",
    },
  ] as const;

  const confirmClearData = async () => {
    const scope = pendingClearScope;
    if (!scope) return;
    setPendingClearScope(null);
    setClearBusy(true);
    try {
      const result = await invoke<{ scope: string; removed: number }>(
        "clear_data",
        { scope },
      );
      const label =
        CLEAR_SCOPES.find((s) => s.id === result.scope)?.label ?? result.scope;
      setClearNotice(
        result.removed > 0 ? `已清空${label}。` : `${label}没有可清理的内容。`,
      );
    } catch {
      setClearNotice("清理失败，请重试。");
    } finally {
      setClearBusy(false);
    }
  };

  const switchProfile = async (id: string) => {
    if (id === activeProfileId) return;
    const label = profiles.find((p) => p.id === id)?.label || id;
    try {
      await invoke("set_active_profile", { id });
      setActiveProfileId(id);
      setProfileNotice(
        id === DEFAULT_PROFILE_ID ? "已切回默认。" : `已切换到「${label}」。`,
      );
      window.dispatchEvent(new CustomEvent("config-changed"));
      window.dispatchEvent(new CustomEvent("surfaces-changed"));
    } catch {
      setProfileNotice("切换失败，请重试。");
    }
  };

  const switchTheme = async (id: string | null) => {
    if (id === activeThemeId) return;
    const label =
      id == null
        ? "内置主题"
        : themePackages.find((p) => p.id === id)?.name || id;
    try {
      await invoke("set_active_theme", { id });
      setActiveThemeId(id);
      setThemeNotice(
        id == null ? "已切回内置主题。" : `已切换到「${label}」。`,
      );
      window.dispatchEvent(new CustomEvent("config-changed"));
      window.dispatchEvent(new CustomEvent("surfaces-changed"));
      window.dispatchEvent(new CustomEvent("extensions-changed"));
    } catch {
      setThemeNotice("切换失败，请重试。");
    }
  };

  const toggleFestivalTheme = (next: boolean) => {
    setFestivalThemeEnabled(next);
    setConfig({ festivalThemeEnabled: next });
    void saveAppConfig();
  };

  const setFestivalManual = (id: string) => {
    setFestivalManualThemeId(id);
    setConfig({ festivalManualThemeId: id === "" ? null : id });
    void saveAppConfig();
  };

  const importThemeFrom = async (kind: "folder" | "zip") => {
    if (!tauriEnv) return;
    try {
      const picked = await invoke<string | null>("pick_extension_source", {
        kind,
      });
      if (!picked) return;
      await invoke("import_extension_package", { path: picked });
      const list = await invoke<ExtensionPackage[]>("list_extension_packages");
      setThemePackages(
        (Array.isArray(list) ? list : []).filter((p) => p.kind === "theme"),
      );
      setThemeNotice(`已导入主题包：${picked}`);
      window.dispatchEvent(new CustomEvent("extensions-changed"));
    } catch {
      setThemeNotice("导入失败，请重试。");
    }
  };

  const pickCompetitorTheme = async (kind: CompetitorThemeKind) => {
    if (!tauriEnv) return;
    setCompetitorPickBusy(true);
    try {
      const picked = await invoke<string | null>(
        "pick_competitor_theme_source",
        { kind },
      );
      if (!picked) return;
      competitorSourceRef.current = picked;
      const preview = await invoke<CompetitorThemePreview>(
        "preview_competitor_theme_cmd",
        { path: picked },
      );
      setCompetitorPreview(preview);
    } catch {
      setThemeNotice("无法预览所选主题，请重试。");
    } finally {
      setCompetitorPickBusy(false);
    }
  };

  const cancelCompetitorImport = () => {
    competitorSourceRef.current = null;
    setCompetitorPreview(null);
  };

  const confirmCompetitorImport = async () => {
    const preview = competitorPreview;
    const source = competitorSourceRef.current;
    if (!preview || !source) return;
    setCompetitorImportBusy(true);
    try {
      const activation = await invoke<CompetitorThemeActivation>(
        "import_competitor_theme_and_activate",
        { path: source },
      );
      competitorSourceRef.current = null;
      setCompetitorPreview(null);
      setActiveThemeId(activation.package.id);
      const list = await invoke<ExtensionPackage[]>("list_extension_packages");
      setThemePackages(
        (Array.isArray(list) ? list : []).filter((p) => p.kind === "theme"),
      );
      setThemeNotice(
        activation.warnings.length > 0
          ? `已导入并激活「${activation.package.name}」，部分 token 回退默认。`
          : `已导入并激活「${activation.package.name}」。`,
      );
      window.dispatchEvent(new CustomEvent("config-changed"));
      window.dispatchEvent(new CustomEvent("surfaces-changed"));
      window.dispatchEvent(new CustomEvent("extensions-changed"));
    } catch {
      setThemeNotice("导入失败，请重试。");
    } finally {
      setCompetitorImportBusy(false);
    }
  };

  const applyUnderlinePreset = (preset: UnderlineStyleSpec) => {
    const view = getActiveEditorView();
    if (!view) {
      setUnderlineNotice("当前没有可用的编辑器。");
      return;
    }
    const sel = view.state.selection.main;
    if (sel.from >= sel.to) {
      setUnderlineNotice("请先选中要加下划线的文字。");
      return;
    }
    const text = view.state.doc.toString();
    const next = underlinePatchText(text, sel.from, sel.to, {
      style: preset.style,
      color: preset.color || undefined,
    });
    if (next === text) {
      setUnderlineNotice("选区已应用该预设。");
      return;
    }
    let prefix = 0;
    const maxPrefix = Math.min(text.length, next.length);
    while (prefix < maxPrefix && text[prefix] === next[prefix]) prefix += 1;
    let suffix = 0;
    while (
      suffix < maxPrefix - prefix &&
      text[text.length - 1 - suffix] === next[next.length - 1 - suffix]
    ) {
      suffix += 1;
    }
    view.dispatch({
      changes: {
        from: prefix,
        to: text.length - suffix,
        insert: next.slice(prefix, next.length - suffix),
      },
    });
    setUnderlineNotice(`已应用「${preset.label}」。`);
  };

  return (
    <div
      ref={rootRef}
      data-testid="settings-scene"
      tabIndex={-1}
      role="dialog"
      aria-label="设置"
      className="flex h-full min-h-0 w-full overflow-hidden bg-[var(--app-bg)] outline-none"
    >
      <nav
        data-testid="settings-nav"
        className="flex min-h-0 w-[220px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-[var(--app-border)] bg-[var(--app-surface)] p-2"
      >
        {SECTIONS.map((section) => {
          const isActive = active === section.id;
          return (
            <button
              key={section.id}
              type="button"
              data-testid="settings-nav-item"
              data-settings-nav={section.id}
              data-active={isActive ? "true" : "false"}
              onClick={() => {
                if (section.id === active) return;
                if (section.id === "ai" && tauriEnv) setKeyStatus("loading");
                if (section.id === "data" && tauriEnv)
                  setSnapshotsLoading(true);
                setActive(section.id);
              }}
              className={`rounded px-3 py-1.5 text-left text-sm ${
                isActive
                  ? "bg-[var(--app-accent-soft)] font-medium text-[var(--app-accent)]"
                  : "text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
              }`}
            >
              {section.label}
            </button>
          );
        })}
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-6 py-6">
          <div className="mb-5 flex items-center justify-between">
            <h1 className="text-base font-medium text-[var(--app-text-strong)]">
              设置
            </h1>
            <button
              type="button"
              onClick={onClose}
              className="rounded px-1.5 text-xs text-[var(--app-text-3)] hover:bg-[var(--app-sunken)]"
              aria-label="关闭设置"
            >
              关闭
            </button>
          </div>

          {active === "appearance" && (
            <div className="space-y-6">
              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  主题
                </h2>
                <div className="flex flex-wrap gap-2">
                  {THEME_OPTIONS.map((option) => {
                    const selected = effectiveTheme === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`theme-option-${option.value}`}
                        aria-pressed={selected}
                        onClick={() => chooseTheme(option.value)}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                <label className="mt-3 flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    data-testid="follow-system"
                    checked={followSystem}
                    onChange={(e) => toggleFollowSystem(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block text-sm text-[var(--app-text)]">
                      跟随系统外观
                    </span>
                    <span className="block text-xs text-[var(--app-text-3)]">
                      默认开启：系统亮/暗对应浅色/深色
                    </span>
                  </span>
                </label>
                <label className="mt-2 flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    data-testid="media-theme-dark"
                    checked={mediaThemeDark}
                    onChange={(e) => toggleMediaTheme(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block text-sm text-[var(--app-text)]">
                      音视频固定暗色背景
                    </span>
                    <span className="block text-xs text-[var(--app-text-3)]">
                      默认开启：播放器始终使用暗色表面；关闭后跟随应用主题
                    </span>
                  </span>
                </label>
              </section>

              <section data-testid="settings-theme-packs">
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  主题包
                </h2>
                <p className="mb-3 text-xs text-[var(--app-text-3)]">
                  一键切换整套 --app-* 色板；内置主题为基底与兜底。
                </p>
                {themePackages.length === 0 ? (
                  <p
                    className="text-sm text-[var(--app-text-3)]"
                    data-testid="theme-pack-empty"
                  >
                    暂无主题包
                  </p>
                ) : (
                  <ul className="space-y-2" data-testid="theme-pack-list">
                    {themePackages.map((pkg) => {
                      // activeThemeId 缺省（null）= 内置基底，builtin 行即当前。
                      const selected =
                        pkg.verifiedSource === "builtin" &&
                        activeThemeId === null
                          ? true
                          : activeThemeId === pkg.id;
                      return (
                        <li
                          key={pkg.id}
                          data-testid="theme-pack-row"
                          data-theme-id={pkg.id}
                          data-active={selected ? "true" : "false"}
                          className="flex items-center gap-3 rounded border border-[var(--app-border)] px-3 py-2"
                        >
                          <button
                            type="button"
                            data-testid="theme-pack-select"
                            data-theme-id={pkg.id}
                            aria-pressed={selected}
                            onClick={() => void switchTheme(pkg.id)}
                            className={`min-w-0 flex-1 rounded border px-3 py-1.5 text-left text-sm ${
                              selected
                                ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                                : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                            }`}
                          >
                            <span className="truncate">{pkg.name}</span>
                            <span className="ml-2 text-[10px] text-[var(--app-text-3)]">
                              {SOURCE_LABELS[pkg.verifiedSource]}
                            </span>
                            {selected && (
                              <span
                                data-testid="theme-pack-active-mark"
                                className="ml-2 text-[10px]"
                              >
                                当前
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    data-testid="theme-pack-import-folder"
                    onClick={() => void importThemeFrom("folder")}
                    className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                  >
                    从文件夹导入主题
                  </button>
                  <button
                    type="button"
                    data-testid="theme-pack-import-zip"
                    onClick={() => void importThemeFrom("zip")}
                    className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                  >
                    从 .zip 导入主题
                  </button>
                  {activeThemeId !== null && (
                    <button
                      type="button"
                      data-testid="theme-pack-reset-builtin"
                      onClick={() => void switchTheme(null)}
                      className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                    >
                      切回内置主题
                    </button>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[var(--app-text-3)]">
                    导入竞品主题：
                  </span>
                  {COMPETITOR_THEME_KINDS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      data-testid={`competitor-import-pick-${option.value}`}
                      disabled={competitorPickBusy}
                      onClick={() => void pickCompetitorTheme(option.value)}
                      className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:opacity-50"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                {competitorPreview && (
                  <div
                    data-testid="competitor-import-preview"
                    className="mt-3 rounded border border-[var(--app-border)] px-3 py-2"
                  >
                    <p className="text-sm text-[var(--app-text-strong)]">
                      {competitorPreview.name}
                      <span className="ml-2 text-xs text-[var(--app-text-3)]">
                        {competitorPreview.format}
                      </span>
                    </p>
                    <p className="mt-1 text-xs text-[var(--app-text-3)]">
                      将导入为「{competitorPreview.id}」，映射到{" "}
                      {Object.keys(competitorPreview.mapped).length} 个 token
                    </p>
                    <ul
                      className="mt-1 text-xs text-[var(--app-text-2)]"
                      data-testid="competitor-import-mapped"
                    >
                      {Object.entries(competitorPreview.mapped).map(
                        ([token, value]) => (
                          <li key={token}>
                            {token}: {value}
                          </li>
                        ),
                      )}
                    </ul>
                    {competitorPreview.unmapped.length > 0 && (
                      <div data-testid="competitor-import-unmapped">
                        <p className="mt-1 text-xs text-[var(--app-text-3)]">
                          未映射丢弃 {competitorPreview.unmapped.length} 项：
                        </p>
                        <ul className="text-xs text-[var(--app-text-3)]">
                          {competitorPreview.unmapped.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {competitorPreview.warnings.length > 0 && (
                      <ul
                        className="mt-1 text-xs text-[var(--app-accent)]"
                        data-testid="competitor-import-warnings"
                      >
                        {competitorPreview.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        data-testid="competitor-import-confirm"
                        disabled={competitorImportBusy}
                        onClick={() => void confirmCompetitorImport()}
                        className="rounded border border-[var(--app-accent)] bg-[var(--app-accent-soft)] px-3 py-1.5 text-sm text-[var(--app-accent)] disabled:opacity-50"
                      >
                        确认导入并激活
                      </button>
                      <button
                        type="button"
                        data-testid="competitor-import-cancel"
                        onClick={cancelCompetitorImport}
                        className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}
                {themeNotice && (
                  <p
                    className="mt-2 text-xs text-[var(--app-accent)]"
                    data-testid="theme-pack-notice"
                  >
                    {themeNotice}
                  </p>
                )}
                <div
                  className="mt-4 border-t border-[var(--app-border)] pt-4"
                  data-testid="settings-festival-theme"
                >
                  <label className="flex cursor-pointer items-start gap-2">
                    <input
                      type="checkbox"
                      data-testid="festival-theme-enabled"
                      checked={festivalThemeEnabled}
                      onChange={(e) => toggleFestivalTheme(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="block text-sm text-[var(--app-text)]">
                        节日自动切换主题
                      </span>
                      <span className="block text-xs text-[var(--app-text-3)]">
                        开启后，节日当天自动切换到对应主题包
                      </span>
                    </span>
                  </label>
                  <label className="mt-3 block">
                    <span className="mb-1 block text-sm text-[var(--app-text)]">
                      手动覆盖主题
                    </span>
                    <select
                      data-testid="festival-manual-theme"
                      value={festivalManualThemeId}
                      onChange={(e) => setFestivalManual(e.target.value)}
                      className="w-full rounded border border-[var(--app-border)] bg-[var(--app-surface)] px-2 py-1.5 text-sm text-[var(--app-text)]"
                    >
                      <option value="">不覆盖（跟随节日 / 当前主题）</option>
                      {themePackages.map((pkg) => (
                        <option key={pkg.id} value={pkg.id}>
                          {pkg.name}
                        </option>
                      ))}
                    </select>
                    <span className="mt-1 block text-xs text-[var(--app-text-3)]">
                      手动覆盖优先于节日自动与当前主题
                    </span>
                  </label>
                </div>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  字号
                </h2>
                <div className="flex flex-wrap gap-2">
                  {FONT_SIZES.map((size) => {
                    const selected = readerFontSize === size;
                    return (
                      <button
                        key={size}
                        type="button"
                        data-testid={`font-size-${size}`}
                        aria-pressed={selected}
                        onClick={() => chooseFontSize(size)}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {size}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section data-testid="settings-heading-fonts">
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  标题字体
                </h2>
                <p className="mb-2 text-xs text-[var(--app-text-3)]">
                  逐级设置 H1–H6
                  的字体；未配置的级别显示「默认」占位，清空＝取消该级显式配置。
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {HEADING_LEVELS.map((level) => (
                    <HeadingFontField
                      key={level}
                      level={level}
                      value={headingFontMap[level]}
                      options={headingFontOptions}
                      enumerated={headingFontsEnumerated}
                      placeholder="默认"
                      onCommit={(family) => commitHeadingFont(level, family)}
                      onInvalid={rejectHeadingFont}
                    />
                  ))}
                </div>
                {headingFontHint && (
                  <p
                    data-testid="heading-font-hint"
                    className="mt-2 text-xs text-[var(--app-accent)]"
                  >
                    {headingFontHint}
                  </p>
                )}
              </section>

              <section data-testid="settings-body-font">
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  正文字体
                </h2>
                <p className="mb-2 text-xs text-[var(--app-text-3)]">
                  设置编辑态与预览态正文的字体；未配置时显示「默认」占位，清空＝回落系统正文栈。
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <HeadingFontField
                    level="h1"
                    value={headingFontInputValue(bodyFont ?? undefined)}
                    options={headingFontOptions}
                    enumerated={headingFontsEnumerated}
                    placeholder="默认"
                    onCommit={commitBodyFont}
                    onInvalid={rejectBodyFont}
                    testIdPrefix="body-font"
                    label="正文"
                  />
                </div>
                {bodyFontHint && (
                  <p
                    data-testid="body-font-hint"
                    className="mt-2 text-xs text-[var(--app-accent)]"
                  >
                    {bodyFontHint}
                  </p>
                )}
              </section>

              <section data-testid="settings-icons">
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  图标
                </h2>
                <p className="mb-2 text-xs text-[var(--app-text-3)]">
                  全站同一概念同一形状，尺寸只有 18（密集）与 24（主操作）两档。
                </p>
                <div
                  data-testid="icon-drawer"
                  className="grid max-h-56 grid-cols-2 gap-1.5 overflow-auto rounded border border-[var(--app-border)] p-2"
                >
                  {iconEntries.map(({ key, label }) => (
                    <div
                      key={key}
                      data-icon-entry={key}
                      className="flex items-center gap-1.5 text-xs text-[var(--app-text-2)]"
                    >
                      <Icon name={key} size={18} />
                      <span className="truncate">{label}</span>
                      <span className="ml-auto shrink-0 text-[10px] text-[var(--app-text-3)]">
                        18/24
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {active === "editor" && (
            <div className="space-y-6">
              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  编辑器字号
                </h2>
                <div className="flex flex-wrap gap-2">
                  {FONT_SIZES.map((size) => {
                    const selected = fontSize === size;
                    return (
                      <button
                        key={size}
                        type="button"
                        data-testid={`editor-font-size-${size}`}
                        aria-pressed={selected}
                        onClick={() => chooseEditorFontSize(size)}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {size}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section>
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  选区工具条
                </h2>
                <p className="mb-2 text-xs text-[var(--app-text-3)]">
                  选中文字后出现的工具条形态。胶囊把高频动作放在靠近指针的一行。
                </p>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { value: "roulette", label: "轮盘" },
                      { value: "capsule", label: "胶囊" },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      data-testid={`selection-toolbar-${option.value}`}
                      aria-pressed={selectionToolbar === option.value}
                      onClick={() => chooseSelectionToolbar(option.value)}
                      className={`rounded border px-3 py-1.5 text-sm ${
                        selectionToolbar === option.value
                          ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                          : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </section>

              <section data-testid="settings-notice-duration-section">
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  提示时长
                </h2>
                <p className="mb-2 text-xs text-[var(--app-text-3)]">
                  提示信息显示时长（秒）：悬停提示与底部提示
                </p>
                <input
                  type="number"
                  step={NOTICE_DURATION_STEP}
                  min={NOTICE_DURATION_MIN}
                  max={NOTICE_DURATION_MAX}
                  value={noticeText}
                  placeholder="3.0"
                  onChange={onNoticeDurationChange}
                  onBlur={commitNoticeDuration}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitNoticeDuration();
                      e.currentTarget.blur();
                    }
                  }}
                  data-testid="settings-notice-duration"
                  className="mt-1 w-32 rounded border border-[var(--app-border)] bg-[var(--app-surface)] px-2 py-1.5 text-sm text-[var(--app-text)] outline-none focus:border-[var(--app-accent)]"
                />
              </section>

              <section data-testid="settings-roulette-switch">
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  轮盘开关
                </h2>
                <p className="mb-2 text-xs text-[var(--app-text-3)]">
                  选中文字不再自动弹出轮盘；按快捷键召唤，再按一次关闭。
                </p>
                <label className="mb-1 block text-xs text-[var(--app-text-3)]">
                  开关快捷键
                  <input
                    type="text"
                    value={rouletteHotkey ?? ""}
                    placeholder={ROULETTE_HOTKEY_DEFAULT}
                    onChange={onRouletteHotkeyChange}
                    onBlur={commitRouletteHotkey}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitRouletteHotkey();
                        e.currentTarget.blur();
                      }
                    }}
                    data-testid="settings-roulette-hotkey"
                    className="mt-1 w-full rounded border border-[var(--app-border)] bg-[var(--app-surface)] px-2 py-1.5 text-sm text-[var(--app-text)] outline-none focus:border-[var(--app-accent)]"
                  />
                </label>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(
                    [
                      { value: "hub", label: "圆心" },
                      { value: "disk", label: "整盘" },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      data-testid={`settings-roulette-form-${option.value}`}
                      aria-pressed={rouletteForm === option.value}
                      onClick={() => chooseRouletteForm(option.value)}
                      className={`rounded border px-3 py-1.5 text-sm ${
                        rouletteForm === option.value
                          ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                          : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </section>

              <section data-testid="settings-roulette-sectors">
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  轮盘扇区
                </h2>
                <p className="mb-2 text-xs text-[var(--app-text-3)]">
                  勾选显示的扇区；上下移动决定顺时针顺序。至少保留一个。
                </p>
                <ul className="space-y-1">
                  {[
                    ...activeSectors,
                    ...ROULETTE_SECTOR_META.map((m) => m.id).filter(
                      (id) => !activeSectors.includes(id),
                    ),
                  ].map((id) => {
                    const label =
                      ROULETTE_SECTOR_META.find((m) => m.id === id)?.label ??
                      id;
                    const included = activeSectors.includes(id);
                    const idx = activeSectors.indexOf(id);
                    return (
                      <li
                        key={id}
                        data-testid={`roulette-sector-row-${id}`}
                        className="flex items-center gap-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={included}
                          disabled={included && activeSectors.length <= 1}
                          onChange={() => toggleSector(id)}
                          data-testid={`roulette-sector-toggle-${id}`}
                          className="h-3.5 w-3.5"
                        />
                        <span className="flex-1 text-[var(--app-text-2)]">
                          {label}
                        </span>
                        {included && (
                          <>
                            <button
                              type="button"
                              disabled={idx <= 0}
                              onClick={() => moveSector(id, -1)}
                              data-testid={`roulette-sector-up-${id}`}
                              className="rounded border border-[var(--app-border)] px-1.5 text-xs disabled:opacity-40"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              disabled={idx >= activeSectors.length - 1}
                              onClick={() => moveSector(id, 1)}
                              data-testid={`roulette-sector-down-${id}`}
                              className="rounded border border-[var(--app-border)] px-1.5 text-xs disabled:opacity-40"
                            >
                              ↓
                            </button>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <button
                  type="button"
                  onClick={resetSectors}
                  data-testid="roulette-sector-reset"
                  className="mt-2 rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                >
                  恢复默认
                </button>
              </section>

              <section data-testid="settings-toolbar-items">
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  文字工具条
                </h2>
                <p className="mb-2 text-xs text-[var(--app-text-3)]">
                  勾选显示的动作；上下移动决定从左到右的顺序。至少保留一个。
                </p>
                <ul className="space-y-1">
                  {[
                    ...activeToolbarItems,
                    ...surfaceToolbarItems
                      .map((item) => item.id)
                      .filter((id) => !activeToolbarItems.includes(id)),
                  ].map((id) => {
                    const label =
                      surfaceToolbarItems.find((item) => item.id === id)
                        ?.label ?? id;
                    const included = activeToolbarItems.includes(id);
                    const idx = activeToolbarItems.indexOf(id);
                    return (
                      <li
                        key={id}
                        data-testid={`toolbar-item-row-${id}`}
                        className="flex items-center gap-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={included}
                          disabled={included && activeToolbarItems.length <= 1}
                          onChange={() => toggleToolbarItem(id)}
                          data-testid={`toolbar-item-toggle-${id}`}
                          className="h-3.5 w-3.5"
                        />
                        <span className="flex-1 text-[var(--app-text-2)]">
                          {label}
                        </span>
                        {included && (
                          <>
                            <button
                              type="button"
                              disabled={idx <= 0}
                              onClick={() => moveToolbarItem(id, -1)}
                              data-testid={`toolbar-item-up-${id}`}
                              className="rounded border border-[var(--app-border)] px-1.5 text-xs disabled:opacity-40"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              disabled={idx >= activeToolbarItems.length - 1}
                              onClick={() => moveToolbarItem(id, 1)}
                              data-testid={`toolbar-item-down-${id}`}
                              className="rounded border border-[var(--app-border)] px-1.5 text-xs disabled:opacity-40"
                            >
                              ↓
                            </button>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <button
                  type="button"
                  onClick={resetToolbarItems}
                  data-testid="toolbar-item-reset"
                  className="mt-2 rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                >
                  恢复默认
                </button>
              </section>

              <section>
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  高级
                </h2>
                <p className="mb-3 text-xs text-[var(--app-text-3)]">
                  能力默认全开；关闭后只是不再渲染，文档内容不受影响。
                </p>
                <ul className="space-y-2">
                  {capabilities.map((capability) => (
                    <li key={capability.id}>
                      <label className="flex cursor-pointer items-start gap-2">
                        <input
                          type="checkbox"
                          data-testid={`capability-${capability.id}`}
                          checked={capability.enabled}
                          onChange={(e) =>
                            toggleCapability(capability.id, e.target.checked)
                          }
                          className="mt-0.5"
                        />
                        <span>
                          <span className="block text-sm text-[var(--app-text)]">
                            {capability.label}
                          </span>
                          <span className="block text-xs text-[var(--app-text-3)]">
                            {capability.hint}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>

              <section data-testid="settings-profile">
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  profile
                </h2>
                <p className="mb-2 text-xs text-[var(--app-text-3)]">
                  整套数据面配置的命名快照；切换即把该 profile
                  的局部覆盖并入有效集合。
                </p>
                <div className="flex flex-wrap gap-2">
                  {[
                    {
                      id: DEFAULT_PROFILE_ID,
                      label: "默认",
                    },
                    ...profiles.map((p) => ({
                      id: p.id,
                      label: p.label || p.id,
                    })),
                  ].map((option) => {
                    const selected = activeProfileId === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-testid="profile-select"
                        data-profile-id={option.id}
                        aria-pressed={selected}
                        onClick={() => void switchProfile(option.id)}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                {profileNotice && (
                  <p
                    className="mt-2 text-xs text-[var(--app-accent)]"
                    data-testid="profile-notice"
                  >
                    {profileNotice}
                  </p>
                )}
              </section>

              <section data-testid="settings-underline-presets">
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  下划线预设
                </h2>
                <p className="mb-2 text-xs text-[var(--app-text-3)]">
                  选中文字后点选预设，把线型与线色应用到当前选区。
                </p>
                <div className="flex flex-wrap gap-2">
                  {underlinePresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid="underline-preset"
                      data-preset-id={preset.id}
                      onClick={() => applyUnderlinePreset(preset)}
                      className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                {underlineNotice && (
                  <p
                    className="mt-2 text-xs text-[var(--app-accent)]"
                    data-testid="underline-notice"
                  >
                    {underlineNotice}
                  </p>
                )}
              </section>

              <section data-testid="settings-doc-property">
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  文档属性
                </h2>
                <p className="mb-3 text-xs text-[var(--app-text-3)]">
                  属性面板的默认显隐；新建文档默认折叠（仅托管日期）。
                </p>
                <div className="space-y-3">
                  <div>
                    <p className="mb-1 text-xs text-[var(--app-text-3)]">
                      预览态默认
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {PROPERTY_BAR_DEFAULT_OPTIONS.map((option) => {
                        const selected = propertyBarPreview === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            data-testid={`property-bar-preview-${option.value}`}
                            aria-pressed={selected}
                            onClick={() =>
                              updatePropertyBar({
                                displayDefault: {
                                  preview: option.value,
                                  edit: propertyBarEdit,
                                },
                              })
                            }
                            className={`rounded border px-3 py-1.5 text-sm ${
                              selected
                                ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                                : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                            }`}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <p className="mb-1 text-xs text-[var(--app-text-3)]">
                      编辑态默认
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {PROPERTY_BAR_DEFAULT_OPTIONS.map((option) => {
                        const selected = propertyBarEdit === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            data-testid={`property-bar-edit-${option.value}`}
                            aria-pressed={selected}
                            onClick={() =>
                              updatePropertyBar({
                                displayDefault: {
                                  preview: propertyBarPreview,
                                  edit: option.value,
                                },
                              })
                            }
                            className={`rounded border px-3 py-1.5 text-sm ${
                              selected
                                ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                                : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                            }`}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <p className="mb-1 text-xs text-[var(--app-text-3)]">
                      新建文档默认
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {PROPERTY_BAR_NEW_DOC_OPTIONS.map((option) => {
                        const selected =
                          (propertyBarNewDoc ? "show" : "hide") ===
                          option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            data-testid={`property-bar-new-doc-${option.value}`}
                            aria-pressed={selected}
                            onClick={() =>
                              updatePropertyBar({
                                newDocVisible: option.value === "show",
                              })
                            }
                            className={`rounded border px-3 py-1.5 text-sm ${
                              selected
                                ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                                : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                            }`}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <p className="mb-1 text-xs text-[var(--app-text-3)]">
                      属性模板
                    </p>
                    <ul className="mb-2 space-y-1">
                      {propTemplates.map((t) => {
                        const builtin = BUILTIN_TEMPLATE_NAMES.includes(t.name);
                        const overridden =
                          builtin &&
                          BUILTIN_PROP_TEMPLATES.some(
                            (b) =>
                              b.name === t.name &&
                              JSON.stringify(b.fields) !==
                                JSON.stringify(t.fields),
                          );
                        return (
                          <li
                            key={t.name}
                            className="flex items-center gap-2 text-xs"
                          >
                            <span className="font-medium text-[var(--app-text)]">
                              {t.name}
                            </span>
                            <span className="text-[var(--app-text-3)]">
                              {t.fields.map((f) => f.key).join("、")}
                            </span>
                            {builtin && (
                              <span className="text-[var(--app-text-3)]">
                                内置
                              </span>
                            )}
                            <button
                              type="button"
                              data-testid={`tpl-edit-${t.name}`}
                              onClick={() => startEditPropTemplate(t)}
                              className="text-[var(--app-text-3)] hover:text-[var(--app-text)]"
                            >
                              编辑
                            </button>
                            {builtin ? (
                              overridden && (
                                <button
                                  type="button"
                                  data-testid={`tpl-restore-${t.name}`}
                                  onClick={() =>
                                    restorePropTemplateDefault(t.name)
                                  }
                                  className="text-[var(--app-text-3)] hover:text-[var(--app-text)]"
                                >
                                  恢复默认
                                </button>
                              )
                            ) : (
                              <button
                                type="button"
                                data-testid={`tpl-del-${t.name}`}
                                onClick={() => removePropTemplate(t.name)}
                                className="text-[var(--app-text-3)] hover:text-[#a8402f]"
                              >
                                删除
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    {tplEditing !== null && (
                      <p
                        className="mb-1 text-xs text-[var(--app-text-3)]"
                        data-testid="tpl-editing"
                      >
                        正在编辑「{tplEditing}」
                      </p>
                    )}
                    <div className="flex flex-col gap-1">
                      <input
                        type="text"
                        data-testid="tpl-new-name"
                        value={tplName}
                        disabled={tplEditing !== null}
                        onChange={(e) => setTplName(e.target.value)}
                        placeholder="模板名称"
                        className="rounded border border-[var(--app-border)] bg-[var(--app-bg)] px-2 py-1 text-xs text-[var(--app-text)] outline-none focus:border-[var(--app-accent)] disabled:opacity-60"
                      />
                      {tplDraft.map((row, index) => (
                        <div key={index} className="flex items-center gap-1">
                          <input
                            type="text"
                            data-testid={`tpl-field-key-${index}`}
                            value={row.key}
                            onChange={(e) =>
                              updateDraftField(index, { key: e.target.value })
                            }
                            placeholder="键名"
                            className="min-w-0 flex-1 rounded border border-[var(--app-border)] bg-[var(--app-bg)] px-2 py-1 text-xs text-[var(--app-text)] outline-none focus:border-[var(--app-accent)]"
                          />
                          <select
                            data-testid={`tpl-field-type-${index}`}
                            value={row.type}
                            onChange={(e) => {
                              if (isPickablePropTemplateType(e.target.value)) {
                                updateDraftField(index, {
                                  type: e.target.value,
                                });
                              }
                            }}
                            className="shrink-0 rounded border border-[var(--app-border)] bg-[var(--app-bg)] px-1 py-1 text-xs text-[var(--app-text)] outline-none focus:border-[var(--app-accent)]"
                          >
                            {PROP_TEMPLATE_PICKABLE_TYPES.map((type) => (
                              <option key={type} value={type}>
                                {PROP_TEMPLATE_TYPE_LABELS[type]}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            data-testid={`tpl-field-value-${index}`}
                            value={row.value}
                            onChange={(e) =>
                              updateDraftField(index, { value: e.target.value })
                            }
                            placeholder="预设值（可选）"
                            className="min-w-0 flex-1 rounded border border-[var(--app-border)] bg-[var(--app-bg)] px-2 py-1 text-xs text-[var(--app-text)] outline-none focus:border-[var(--app-accent)]"
                          />
                          <button
                            type="button"
                            data-testid={`tpl-field-del-${index}`}
                            onClick={() => removeDraftField(index)}
                            className="shrink-0 text-xs text-[var(--app-text-3)] hover:text-[#a8402f]"
                          >
                            删除
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        data-testid="tpl-field-add"
                        onClick={addDraftField}
                        className="self-start text-xs text-[var(--app-text-3)] hover:text-[var(--app-text)]"
                      >
                        + 字段
                      </button>
                      {tplError && (
                        <span
                          className="text-xs text-[#a8402f]"
                          data-testid="tpl-error"
                        >
                          {tplError}
                        </span>
                      )}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          data-testid="tpl-save"
                          onClick={savePropTemplate}
                          className="self-start rounded border border-[var(--app-border)] px-3 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        >
                          {tplEditing !== null ? "保存" : "新增模板"}
                        </button>
                        {tplEditing !== null && (
                          <button
                            type="button"
                            data-testid="tpl-cancel"
                            onClick={resetTemplateForm}
                            className="self-start rounded border border-[var(--app-border)] px-3 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                          >
                            取消
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  <div>
                    <p className="mb-1 text-xs text-[var(--app-text-3)]">
                      别称映射
                    </p>
                    <p className="mb-2 text-xs text-[var(--app-text-3)]">
                      命中即自动赋予类型，不改写显示名与 YAML
                      键；未命中回落内置。
                    </p>
                    <ul className="mb-2 space-y-1">
                      {Object.entries(BUILTIN_ALIAS_MAP).map(([key, type]) => (
                        <li
                          key={key}
                          className="flex items-center gap-2 text-xs"
                          data-testid="alias-builtin-row"
                        >
                          <span className="font-medium text-[var(--app-text)]">
                            {key}
                          </span>
                          <span className="text-[var(--app-text-3)]">
                            {aliasTypeLabel(type)}
                          </span>
                          <span className="text-[var(--app-text-3)]">内置</span>
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-col gap-1">
                      {aliasDraft.map((row, index) => (
                        <div key={index} className="flex items-center gap-1">
                          <input
                            type="text"
                            data-testid={`alias-key-${index}`}
                            value={row.key}
                            onChange={(e) =>
                              editAliasRow(index, { key: e.target.value })
                            }
                            onBlur={commitAliasRow}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") commitAliasRow();
                            }}
                            placeholder="键名"
                            className="min-w-0 flex-1 rounded border border-[var(--app-border)] bg-[var(--app-bg)] px-2 py-1 text-xs text-[var(--app-text)] outline-none focus:border-[var(--app-accent)]"
                          />
                          <select
                            data-testid={`alias-type-${index}`}
                            value={row.type}
                            onChange={(e) => {
                              if (isPickablePropTemplateType(e.target.value)) {
                                changeAliasType(index, e.target.value);
                              }
                            }}
                            className="shrink-0 rounded border border-[var(--app-border)] bg-[var(--app-bg)] px-1 py-1 text-xs text-[var(--app-text)] outline-none focus:border-[var(--app-accent)]"
                          >
                            {PROP_TEMPLATE_PICKABLE_TYPES.map((type) => (
                              <option key={type} value={type}>
                                {PROP_TEMPLATE_TYPE_LABELS[type]}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            data-testid={`alias-del-${index}`}
                            onClick={() => removeAliasRow(index)}
                            className="shrink-0 text-xs text-[var(--app-text-3)] hover:text-[#a8402f]"
                          >
                            删除
                          </button>
                          {aliasRowErrors[index] && (
                            <span
                              className="text-xs text-[#a8402f]"
                              data-testid={`alias-error-${index}`}
                            >
                              {aliasRowErrors[index]}
                            </span>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        data-testid="alias-add"
                        onClick={addAliasRow}
                        className="self-start text-xs text-[var(--app-text-3)] hover:text-[var(--app-text)]"
                      >
                        + 新增映射
                      </button>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          data-testid="alias-reset"
                          onClick={resetAliasMap}
                          className="self-start rounded border border-[var(--app-border)] px-3 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        >
                          恢复默认
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              <section data-testid="settings-search-float">
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  搜索浮窗
                </h2>
                <p className="mb-3 text-xs text-[var(--app-text-3)]">
                  ⌘F 浮窗的默认停靠位置；拖拽 / 缩放后的位置与尺寸会话内优先。
                </p>
                <div className="flex flex-wrap gap-2">
                  {SEARCH_PANEL_POS_OPTIONS.map((option) => {
                    const selected = searchPanelPos === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`search-panel-pos-${option.value}`}
                        aria-pressed={selected}
                        onClick={() =>
                          updateSearchPanel({ defaultPos: option.value })
                        }
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                <label className="mt-4 flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    data-testid="search-hover-preview"
                    checked={searchHoverPreview}
                    onChange={(e) => {
                      setConfig({ searchHoverPreview: e.target.checked });
                      void saveAppConfig();
                    }}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block text-sm text-[var(--app-text)]">
                      悬停预览
                    </span>
                    <span className="block text-xs text-[var(--app-text-3)]">
                      开启后，指针放在结果行左半（行宽 50%
                      以左）唤出全文预览卡；右半不唤出。默认关闭
                    </span>
                  </span>
                </label>
              </section>
            </div>
          )}

          {active === "reading" && (
            <div className="space-y-6">
              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  左边栏
                </h2>
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    data-testid="rail-pin-hidden"
                    checked={railPinHidden}
                    onChange={(e) => {
                      setConfig({ railPinHidden: e.target.checked });
                      if (e.target.checked) {
                        useStore.getState().setRailState("collapsed");
                      }
                      void saveAppConfig();
                    }}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block text-sm text-[var(--app-text)]">
                      固定隐藏左边栏
                    </span>
                    <span className="block text-xs text-[var(--app-text-3)]">
                      开启后左边栏保持隐藏、不占宽度；取消勾选后按 ⌘\ 恢复显示
                    </span>
                  </span>
                </label>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  阅读预设
                </h2>
                <div className="flex flex-wrap gap-2">
                  {readerPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`reader-preset-${preset.id}`}
                      onClick={() => applyReaderPreset(preset)}
                      className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  行宽
                </h2>
                <div className="flex flex-wrap gap-2">
                  {READER_WIDTH_PRESETS.map((option) => {
                    const selected = readerWidth === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`reader-width-${option.value}`}
                        aria-pressed={selected}
                        onClick={() => chooseReaderWidth(option.value)}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <input
                    type="range"
                    data-testid="reader-width-range"
                    min={READER_WIDTH_MIN}
                    max={readerWidthMax}
                    step={READER_WIDTH_STEP}
                    value={Math.min(
                      readerWidthMax,
                      Math.max(READER_WIDTH_MIN, readerWidth),
                    )}
                    aria-label="正文行宽"
                    onChange={(e) => previewReaderWidth(Number(e.target.value))}
                    onPointerUp={commitReaderWidth}
                    onKeyUp={commitReaderWidth}
                    onBlur={commitReaderWidth}
                    className="h-1 w-full cursor-pointer accent-[var(--app-accent)]"
                  />
                  <span
                    data-testid="reader-width-value"
                    className="w-16 shrink-0 text-right text-xs tabular-nums text-[var(--app-text-2)]"
                  >
                    {readerWidth}px
                  </span>
                </div>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  熟练模式
                </h2>
                <div className="flex flex-wrap gap-2">
                  {PANE_MODES.map((option) => {
                    const selected = paneMode === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-testid={`pane-mode-${option.id}`}
                        aria-pressed={selected}
                        onClick={() => choosePaneMode(option.id)}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-[var(--app-text-3)]">
                  简易：顶栏、状态栏、阅读轨与栏目头按钮恒显；常规：状态栏默认隐藏，指针移到底边唤出，阅读轨按自身状态、栏目头按钮仅悬停显现；硬核：顶栏、状态栏、阅读轨与栏目头按钮全部隐藏，按
                  Cmd+Shift+U 临时一并显现，3 秒无操作或 Esc
                  收起。悬停预览不受档位影响，仍由预览开关控制；选区胶囊、命令面板等瞬态浮层不受影响。参数（热区/显现时长/提示线）可由
                  AI 在边界内调整
                </p>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  关爱界面
                </h2>
                <div className="flex flex-wrap gap-2">
                  {careScaleItems.map((option) => {
                    const selected =
                      paneScale === option.id ||
                      (paneScale !== "small" &&
                        paneScale !== "medium" &&
                        paneScale !== "large" &&
                        paneScale !== "xlarge" &&
                        option.id === "medium");
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-testid={`pane-scale-${option.id}`}
                        aria-pressed={selected}
                        onClick={() => choosePaneScale(option.id)}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-[var(--app-text-3)]">
                  整体放大或缩小顶栏、状态栏与设置面板（文字、图标、命中区同比），正文排版尺寸不变
                </p>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  配色
                </h2>
                <div className="flex flex-wrap gap-2">
                  {READER_TONES.map((tone) => {
                    const selected = readerSkin === tone.id;
                    return (
                      <button
                        key={tone.id}
                        type="button"
                        data-testid={`reader-tone-${tone.id}`}
                        aria-pressed={selected}
                        onClick={() => chooseReaderSkin(tone.id)}
                        className={`flex items-center rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        <span
                          className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full border border-black/15"
                          style={{ background: tone.swatch }}
                        />
                        {tone.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  默认布局
                </h2>
                <div className="flex flex-wrap gap-2">
                  {RAIL_LAYOUT_OPTIONS.map((option) => {
                    const selected = railLayout === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`rail-default-layout-${option.value}`}
                        aria-pressed={selected}
                        onClick={() => chooseRailLayout(option.value)}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  默认密度
                </h2>
                <div className="flex flex-wrap gap-2">
                  {RAIL_DENSITY_OPTIONS.map((option) => {
                    const selected = railDensity === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`rail-default-density-${option.value}`}
                        aria-pressed={selected}
                        onClick={() => chooseRailDensity(option.value)}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  卡片高度
                </h2>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={88}
                    max={160}
                    step={1}
                    data-testid="rail-default-card-height"
                    value={railCardHeight}
                    disabled={railDensity !== "card"}
                    onChange={(e) =>
                      changeRailCardHeight(Number(e.target.value))
                    }
                    className="w-56"
                  />
                  <span className="text-sm text-[var(--app-text-2)]">
                    {railCardHeight}px
                  </span>
                </div>
                {railDensity !== "card" && (
                  <p className="mt-1 text-xs text-[var(--app-text-3)]">
                    仅在卡片密度下生效
                  </p>
                )}
              </section>
            </div>
          )}

          {active === "grid" && (
            <div className="space-y-6">
              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  默认分组
                </h2>
                <div className="flex flex-wrap gap-2">
                  {GRID_GROUP_OPTIONS.map((option) => {
                    const selected = gridGroup === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`grid-default-group-${option.value}`}
                        aria-pressed={selected}
                        onClick={() => chooseGridGroup(option.value)}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  默认排序
                </h2>
                <div className="flex flex-wrap gap-2">
                  {GRID_SORT_OPTIONS.map((option) => {
                    const selected = gridSort === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`grid-default-sort-${option.value}`}
                        aria-pressed={selected}
                        onClick={() => chooseGridSort(option.value)}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  视图模式
                </h2>
                <div className="flex flex-wrap gap-2">
                  {GRID_MODE_OPTIONS.map((option) => {
                    const selected = viewSpec.gridMode === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`grid-default-mode-${option.value}`}
                        aria-pressed={selected}
                        onClick={() => chooseGridMode(option.value)}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          {active === "ai" && (
            <div className="space-y-6">
              <section>
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  服务提供方
                </h2>
                <p className="mb-2 text-xs text-[var(--app-text-3)]">
                  选择提供方后会填入其默认接口与模型，可再手动调整。
                </p>
                <ul className="space-y-1.5">
                  {PROVIDERS.map((provider) => {
                    const selected = selectedProvider === provider.id;
                    return (
                      <li key={provider.id}>
                        <button
                          type="button"
                          data-testid="ai-provider"
                          data-provider={provider.id}
                          aria-pressed={selected}
                          onClick={() => selectProvider(provider.id)}
                          className={`flex w-full items-center justify-between rounded border px-3 py-2 text-left text-sm ${
                            selected
                              ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                              : "border-[var(--app-border)] text-[var(--app-text)] hover:bg-[var(--app-sunken)]"
                          }`}
                        >
                          <span>{provider.label}</span>
                          {selected && (
                            <span className="text-xs text-[var(--app-accent)]">
                              当前
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                  {PLANNED_PROVIDERS.map((provider) => (
                    <li
                      key={provider.id}
                      data-testid="ai-planned"
                      className="flex items-center justify-between rounded border border-dashed border-[var(--app-border)] px-3 py-2"
                    >
                      <span className="text-sm text-[var(--app-text-3)]">
                        {provider.label}
                      </span>
                      <span className="rounded bg-[var(--app-sunken)] px-1.5 py-0.5 text-[10px] text-[var(--app-text-3)]">
                        规划中
                      </span>
                    </li>
                  ))}
                </ul>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  接口与模型
                </h2>
                <div className="space-y-2">
                  <label className="block">
                    <span className="mb-1 block text-xs text-[var(--app-text-3)]">
                      接口地址
                    </span>
                    <input
                      type="text"
                      data-testid="ai-endpoint-input"
                      value={openaiEndpoint}
                      onChange={(e) =>
                        setConfig({ openaiEndpoint: e.target.value })
                      }
                      onBlur={commitAiConfig}
                      className="w-full rounded border border-[var(--app-border)] bg-[var(--app-surface)] px-2 py-1.5 text-sm text-[var(--app-text)] outline-none focus:border-[var(--app-accent)]"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs text-[var(--app-text-3)]">
                      模型
                    </span>
                    <input
                      type="text"
                      data-testid="ai-model-input"
                      value={openaiModel}
                      onChange={(e) =>
                        setConfig({ openaiModel: e.target.value })
                      }
                      onBlur={commitAiConfig}
                      className="w-full rounded border border-[var(--app-border)] bg-[var(--app-surface)] px-2 py-1.5 text-sm text-[var(--app-text)] outline-none focus:border-[var(--app-accent)]"
                    />
                  </label>
                </div>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  API 密钥
                </h2>
                {!tauriEnv ? (
                  <p
                    className="text-sm text-[var(--app-text-3)]"
                    data-testid="ai-key-note"
                  >
                    密钥仅保存在桌面版的系统钥匙串中，浏览器预览不可用。
                  </p>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="password"
                        data-testid="ai-key-input"
                        value={keyInput}
                        onChange={(e) => setKeyInput(e.target.value)}
                        placeholder="sk-..."
                        className="flex-1 rounded border border-[var(--app-border)] bg-[var(--app-surface)] px-2 py-1.5 text-sm text-[var(--app-text)] outline-none focus:border-[var(--app-accent)]"
                      />
                      <button
                        type="button"
                        data-testid="ai-key-save"
                        disabled={keyBusy || keyInput.trim() === ""}
                        onClick={() => void saveKey()}
                        className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        data-testid="ai-key-delete"
                        disabled={keyBusy || keyStatus !== "configured"}
                        onClick={() => void deleteKey()}
                        className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        删除
                      </button>
                    </div>
                    <p
                      className="text-xs text-[var(--app-text-3)]"
                      data-testid="ai-key-status"
                    >
                      {keyStatus === "configured"
                        ? "已配置（密钥仅保存在系统钥匙串）"
                        : keyStatus === "empty"
                          ? "未配置"
                          : keyStatus === "loading"
                            ? "读取中…"
                            : "无法读取钥匙串状态"}
                    </p>
                    {keyNotice && (
                      <p className="text-xs text-[var(--app-accent)]">
                        {keyNotice}
                      </p>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}

          {active === "files" && (
            <section>
              <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                新建文档
              </h2>
              <p className="mb-2 text-xs text-[var(--app-text-3)]">
                首次保存新建文档时，保存对话框将以此目录为初始位置。
              </p>
              <div className="flex items-center justify-between gap-2 rounded border border-[var(--app-border)] px-3 py-2">
                <span
                  className="truncate text-sm text-[var(--app-text)]"
                  data-testid="default-save-path"
                  title={defaultSavePath ?? ""}
                >
                  {defaultSavePath || "未设置（使用系统默认位置）"}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    data-testid="default-save-pick"
                    className="rounded border border-[var(--app-border)] px-2 py-1 text-xs hover:bg-[var(--app-sunken)]"
                    onClick={() => void chooseDefaultSavePath()}
                  >
                    选择…
                  </button>
                  <button
                    type="button"
                    data-testid="default-save-clear"
                    className="rounded border border-[var(--app-border)] px-2 py-1 text-xs hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={!defaultSavePath}
                    onClick={clearDefaultSavePath}
                  >
                    清除
                  </button>
                </span>
              </div>
            </section>
          )}

          {active === "data" && (
            <section>
              <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                数据源
              </h2>
              <p className="mb-3 text-xs text-[var(--app-text-3)]">
                数据源是文档检索与浏览的根目录；添加、归档、移除只改配置，源文件不会被删除。
              </p>
              <div
                data-testid="source-management"
                className="mb-4 rounded border border-[var(--app-border)] px-3 py-2"
              >
                {!tauriEnv ? (
                  <p
                    className="text-sm text-[var(--app-text-3)]"
                    data-testid="source-management-disabled"
                  >
                    数据源管理仅在桌面版可用，浏览器预览不可用。
                  </p>
                ) : (
                  <>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-sm text-[var(--app-text-2)]">
                        {sourcesLoading
                          ? "正在加载数据源…"
                          : sources.length === 0
                            ? "尚未添加数据源"
                            : `共 ${sources.length} 个数据源`}
                      </span>
                      <button
                        type="button"
                        data-testid="source-add"
                        onClick={() => void chooseSourceDir()}
                        disabled={sourceBusy}
                        className="shrink-0 rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        添加目录…
                      </button>
                    </div>

                    {sources.length > 0 && (
                      <ul className="space-y-1.5" data-testid="source-list">
                        {sources.map((source) => {
                          const archived = Boolean(source.archivedAt);
                          const entry = indexStatus.find(
                            (s) => s.sourceId === source.id,
                          );
                          const status = entry?.status ?? "unindexed";
                          const statusLabel =
                            INDEX_STATUS_LABELS[status] ??
                            INDEX_STATUS_LABELS.unindexed;
                          return (
                            <li
                              key={source.id}
                              data-testid={`source-row-${source.id}`}
                              data-source-id={source.id}
                              data-status={status}
                              className="rounded border border-[var(--app-border)] px-3 py-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="min-w-0">
                                  <span className="flex items-center gap-2">
                                    <span className="block text-sm text-[var(--app-text)]">
                                      {source.name}
                                    </span>
                                    {source.default ? (
                                      <span
                                        data-testid={`source-default-${source.id}`}
                                        className="shrink-0 rounded bg-[var(--app-accent-soft)] px-1.5 py-0.5 text-xs text-[var(--app-accent)]"
                                      >
                                        默认
                                      </span>
                                    ) : null}
                                    <span
                                      data-testid={`source-status-${source.id}`}
                                      data-status={status}
                                      className="shrink-0 text-xs text-[var(--app-text-3)]"
                                    >
                                      {statusLabel}
                                    </span>
                                  </span>
                                  <span
                                    data-testid={`source-roots-${source.id}`}
                                    className="mt-0.5 block break-all text-xs text-[var(--app-text-3)]"
                                  >
                                    {source.roots.join("、")}
                                  </span>
                                  <span
                                    data-testid={`source-counts-${source.id}`}
                                    className="mt-0.5 block text-xs text-[var(--app-text-3)]"
                                  >
                                    已索引 {entry?.indexedCount ?? 0} · 失败{" "}
                                    {entry?.failedCount ?? 0} · 待处理{" "}
                                    {entry?.pendingCount ?? 0}
                                    {(entry?.unsupportedCount ?? 0) > 0
                                      ? ` · 跳过（不支持格式） ${entry?.unsupportedCount ?? 0}`
                                      : ""}
                                    {entry?.lastSyncedAt ? (
                                      <>
                                        {" · 上次同步 "}
                                        <span title={entry.lastSyncedAt}>
                                          {formatLocalTimestamp(
                                            entry.lastSyncedAt,
                                          )}
                                        </span>
                                      </>
                                    ) : null}
                                  </span>
                                  {(entry?.unsupportedCount ?? 0) > 0 && (
                                    <SourceUnsupportedSummary
                                      count={entry?.unsupportedCount ?? 0}
                                      byExt={entry?.unsupportedByExt ?? []}
                                      testId={`source-unsupported-${source.id}`}
                                    />
                                  )}
                                  {entry && entry.errors.length > 0 && (
                                    <ul
                                      data-testid={`source-errors-${source.id}`}
                                      className="mt-1 space-y-0.5"
                                    >
                                      {entry.errors.map((err, i) => (
                                        <li
                                          key={`${err.relPath ?? err.reason}-${i}`}
                                          title={formatIndexError(err)}
                                          className="break-words text-xs leading-5 text-[var(--app-danger)]"
                                        >
                                          {formatIndexError(
                                            err.relPath
                                              ? {
                                                  ...err,
                                                  relPath: shortPath(
                                                    err.relPath,
                                                  ),
                                                }
                                              : err,
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </span>
                                <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                                  {!source.default && !archived && (
                                    <button
                                      type="button"
                                      data-testid={`source-set-default-${source.id}`}
                                      onClick={() =>
                                        void setDefaultSource(source.id)
                                      }
                                      disabled={sourceBusy}
                                      className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                                    >
                                      设为默认
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    data-testid={`source-rebuild-${source.id}`}
                                    onClick={() =>
                                      void runIndexAction(source.id, "rebuild")
                                    }
                                    disabled={sourceBusy || archived}
                                    className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                                  >
                                    重建索引
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`source-rescan-${source.id}`}
                                    onClick={() =>
                                      void runIndexAction(source.id, "rescan")
                                    }
                                    disabled={sourceBusy || archived}
                                    className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                                  >
                                    重新扫描
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`source-archive-${source.id}`}
                                    onClick={() =>
                                      void toggleArchiveSource(source)
                                    }
                                    disabled={sourceBusy}
                                    className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                                  >
                                    {archived ? "取消归档" : "归档"}
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`source-remove-${source.id}`}
                                    onClick={() => {
                                      setPendingSourceRemove(source.id);
                                      setSourceError("");
                                      setSourceNotice("");
                                    }}
                                    disabled={sourceBusy}
                                    className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                                  >
                                    移除
                                  </button>
                                </span>
                              </div>
                              {pendingSourceRemove === source.id && (
                                <div
                                  data-testid={`source-remove-confirm-${source.id}`}
                                  className="mt-1 flex items-center gap-2 rounded border border-[var(--app-accent)] bg-[var(--app-accent-soft)] px-3 py-2"
                                >
                                  <span className="text-xs text-[var(--app-text)]">
                                    确认移除「{source.name}
                                    」？源目录里的文件不会被删除。
                                  </span>
                                  <button
                                    type="button"
                                    data-testid={`source-remove-confirm-ok-${source.id}`}
                                    onClick={() => void confirmRemoveSource()}
                                    disabled={sourceBusy}
                                    className="rounded border border-[var(--app-accent)] px-2 py-1 text-xs text-[var(--app-accent)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                                  >
                                    确认移除
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`source-remove-cancel-${source.id}`}
                                    onClick={() => {
                                      setPendingSourceRemove(null);
                                      setSourceError("");
                                    }}
                                    className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                                  >
                                    取消
                                  </button>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {sourceNotice && (
                      <p
                        className="mt-2 text-xs text-[var(--app-accent)]"
                        data-testid="source-notice"
                      >
                        {sourceNotice}
                      </p>
                    )}
                    {sourceError && (
                      <p
                        className="mt-2 text-xs text-[var(--app-danger)]"
                        data-testid="source-error"
                      >
                        {sourceError}
                      </p>
                    )}
                  </>
                )}
              </div>

              <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                高级
              </h2>
              <p className="mb-3 text-xs text-[var(--app-text-3)]">
                导出把用户环境打成单个迁移包；导入先预览新增 / 覆盖 /
                跳过，确认后才落盘；同名扩展会先备份。
              </p>
              <div className="mb-4 flex items-center gap-2">
                <button
                  type="button"
                  data-testid="migration-export"
                  onClick={() => void exportMigration()}
                  disabled={!tauriEnv || migrationBusy}
                  className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  导出环境…
                </button>
                <button
                  type="button"
                  data-testid="migration-import-pick"
                  onClick={() => void chooseMigrationImport()}
                  disabled={!tauriEnv || migrationBusy}
                  className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  导入环境…
                </button>
                {migrationBusy && (
                  <span className="text-xs text-[var(--app-text-3)]">
                    读取中…
                  </span>
                )}
              </div>
              {migrationDiff && (
                <div
                  data-testid="migration-diff"
                  className="mb-3 rounded border border-[var(--app-border)] px-3 py-2"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-sm text-[var(--app-text-strong)]">
                      导入预览
                    </span>
                    <span className="text-xs text-[var(--app-text-3)]">
                      {migrationPath}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {(
                      [
                        ["added", "新增"],
                        ["overwritten", "覆盖"],
                        ["skipped", "跳过"],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key}>
                        <span className="text-xs text-[var(--app-text-3)]">
                          {label}
                        </span>
                        {migrationDiff[key].length === 0 ? (
                          <span
                            className="ml-2 text-xs text-[var(--app-text-3)]"
                            data-testid={`migration-diff-${key}-empty`}
                          >
                            无
                          </span>
                        ) : (
                          <ul
                            className="mt-0.5 space-y-0.5"
                            data-testid={`migration-diff-${key}`}
                          >
                            {migrationDiff[key].map((entry) => (
                              <li
                                key={entry}
                                className="text-xs text-[var(--app-text-2)]"
                              >
                                {entry}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="migration-import-confirm"
                      onClick={() => void confirmMigrationImport()}
                      disabled={migrationBusy}
                      className="rounded border border-[var(--app-accent)] px-3 py-1.5 text-sm text-[var(--app-accent)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      确认导入
                    </button>
                    <button
                      type="button"
                      data-testid="migration-import-cancel"
                      onClick={cancelMigrationImport}
                      className="rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                    >
                      取消
                    </button>
                  </div>
                </div>
              )}
              {migrationNotice && (
                <p
                  className="mb-4 text-xs text-[var(--app-accent)]"
                  data-testid="migration-import-notice"
                >
                  {migrationNotice}
                </p>
              )}
              <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                配置快照
              </h2>
              <p className="mb-2 text-xs text-[var(--app-text-3)]">
                每次保存配置前自动留存一份，可恢复到任一历史状态。
              </p>
              {snapshotsLoading ? (
                <p className="text-sm text-[var(--app-text-3)]">读取中…</p>
              ) : snapshots.length === 0 ? (
                <p
                  className="text-sm text-[var(--app-text-3)]"
                  data-testid="snapshot-empty"
                >
                  暂无快照
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {snapshots.map((name) => (
                    <li
                      key={name}
                      data-testid="snapshot-item"
                      data-snapshot-name={name}
                    >
                      <div className="flex items-center justify-between gap-2 rounded border border-[var(--app-border)] px-3 py-2">
                        <span className="text-sm text-[var(--app-text)]">
                          {formatSnapshotTime(name)}
                        </span>
                        <button
                          type="button"
                          data-testid="snapshot-restore"
                          onClick={() => {
                            setPendingRestore(name);
                            setRestoreNotice("");
                          }}
                          className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        >
                          恢复
                        </button>
                      </div>
                      {pendingRestore === name && (
                        <div
                          data-testid="snapshot-confirm"
                          className="mt-1 flex items-center gap-2 rounded border border-[var(--app-accent)] bg-[var(--app-accent-soft)] px-3 py-2"
                        >
                          <span className="text-xs text-[var(--app-text)]">
                            确认恢复到此快照？当前配置会先自动留存。
                          </span>
                          <button
                            type="button"
                            data-testid="snapshot-confirm-ok"
                            onClick={() => void confirmRestore()}
                            className="rounded border border-[var(--app-accent)] px-2 py-1 text-xs text-[var(--app-accent)] hover:bg-[var(--app-sunken)]"
                          >
                            确认恢复
                          </button>
                          <button
                            type="button"
                            data-testid="snapshot-cancel"
                            onClick={cancelRestore}
                            className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                          >
                            取消
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {restoreNotice && (
                <p className="mt-2 text-xs text-[var(--app-accent)]">
                  {restoreNotice}
                </p>
              )}
              <h2 className="mb-1 mt-6 text-sm font-medium text-[var(--app-text-strong)]">
                迁移快照
              </h2>
              <p className="mb-2 text-xs text-[var(--app-text-3)]">
                导入 / 回退前的全环境事务快照（user、extensions、snippets、
                templates、theme），与上方配置快照分列；恢复前会再拍一份。
              </p>
              {migrationSnapshotsLoading ? (
                <p className="text-sm text-[var(--app-text-3)]">读取中…</p>
              ) : migrationSnapshots.length === 0 ? (
                <p
                  className="text-sm text-[var(--app-text-3)]"
                  data-testid="migration-snapshot-empty"
                >
                  暂无迁移快照
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {migrationSnapshots.map((snap) => (
                    <li
                      key={snap.name}
                      data-testid="migration-snapshot-item"
                      data-snapshot-name={snap.name}
                    >
                      <div className="flex items-center justify-between gap-2 rounded border border-[var(--app-border)] px-3 py-2">
                        <span className="min-w-0">
                          <span
                            className="block truncate text-sm text-[var(--app-text)]"
                            title={snap.name}
                          >
                            {snap.name}
                          </span>
                          <span className="block text-xs text-[var(--app-text-3)]">
                            {snap.createdAt}
                            {snap.reason ? ` · ${snap.reason}` : ""}
                          </span>
                        </span>
                        <button
                          type="button"
                          data-testid="migration-snapshot-restore"
                          onClick={() => {
                            setPendingMigrationRestore(snap.name);
                            setMigrationRestoreNotice("");
                          }}
                          className="shrink-0 rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        >
                          恢复到该快照
                        </button>
                      </div>
                      {pendingMigrationRestore === snap.name && (
                        <div
                          data-testid="migration-snapshot-confirm"
                          className="mt-1 flex items-center gap-2 rounded border border-[var(--app-accent)] bg-[var(--app-accent-soft)] px-3 py-2"
                        >
                          <span className="text-xs text-[var(--app-text)]">
                            确认恢复到此快照？当前环境会先自动留存。
                          </span>
                          <button
                            type="button"
                            data-testid="migration-snapshot-confirm-ok"
                            onClick={() => void confirmMigrationRestore()}
                            disabled={migrationBusy}
                            className="rounded border border-[var(--app-accent)] px-2 py-1 text-xs text-[var(--app-accent)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            确认恢复
                          </button>
                          <button
                            type="button"
                            data-testid="migration-snapshot-cancel"
                            onClick={cancelMigrationRestore}
                            className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                          >
                            取消
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {migrationRestoreNotice && (
                <p
                  className="mt-2 text-xs text-[var(--app-accent)]"
                  data-testid="migration-snapshot-notice"
                >
                  {migrationRestoreNotice}
                </p>
              )}
              <h2 className="mb-1 mt-6 text-sm font-medium text-[var(--app-text-strong)]">
                清数据
              </h2>
              <p className="mb-2 text-xs text-[var(--app-text-3)]">
                按作用域分别清理；清派生索引不会删除用户状态与数据源配置。
              </p>
              <ul className="space-y-1.5">
                {CLEAR_SCOPES.map((scope) => (
                  <li
                    key={scope.id}
                    data-testid={`clear-scope-${scope.id}`}
                    className="rounded border border-[var(--app-border)] px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block text-sm text-[var(--app-text)]">
                          {scope.label}
                        </span>
                        <span className="block text-xs text-[var(--app-text-3)]">
                          {scope.hint}
                        </span>
                      </span>
                      <button
                        type="button"
                        data-testid={`clear-scope-${scope.id}-action`}
                        onClick={() => {
                          setPendingClearScope(scope.id);
                          setClearNotice("");
                        }}
                        disabled={!tauriEnv || clearBusy}
                        className="shrink-0 rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        清理
                      </button>
                    </div>
                    {pendingClearScope === scope.id && (
                      <div
                        data-testid={`clear-scope-${scope.id}-confirm`}
                        className="mt-1 flex items-center gap-2 rounded border border-[var(--app-accent)] bg-[var(--app-accent-soft)] px-3 py-2"
                      >
                        <span className="text-xs text-[var(--app-text)]">
                          确认清空{scope.label}？
                        </span>
                        <button
                          type="button"
                          data-testid={`clear-scope-${scope.id}-confirm-ok`}
                          onClick={() => void confirmClearData()}
                          disabled={clearBusy}
                          className="rounded border border-[var(--app-accent)] px-2 py-1 text-xs text-[var(--app-accent)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          确认清空
                        </button>
                        <button
                          type="button"
                          data-testid={`clear-scope-${scope.id}-cancel`}
                          onClick={() => {
                            setPendingClearScope(null);
                            setClearNotice("");
                          }}
                          className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        >
                          取消
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {clearNotice && (
                <p
                  className="mt-2 text-xs text-[var(--app-accent)]"
                  data-testid="clear-data-notice"
                >
                  {clearNotice}
                </p>
              )}
            </section>
          )}

          {active === "about" && (
            <section>
              <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                关于
              </h2>
              <div className="rounded border border-[var(--app-border)] px-4 py-3">
                <p className="text-sm font-medium text-[var(--app-text-strong)]">
                  标月 Biaoyue
                </p>
                <p className="mt-1 text-xs text-[var(--app-text-3)]">
                  桌面 Markdown 阅读与编辑器，离线优先，数据保存在本机。
                </p>
                <p className="mt-2 text-xs text-[var(--app-text-3)]">
                  版本 <span data-testid="about-version">v{pkg.version}</span>
                </p>
              </div>
            </section>
          )}

          {active === "shape-library" && <ShapeLibrarySettings />}

          {active === "extensions" && (
            <ExtensionsSection
              tauriEnv={tauriEnv}
              onClose={onClose}
              dropActive={dropActive}
              setDropActive={setDropActive}
            />
          )}

          {active === "lamp" && (
            <div className="space-y-6" data-testid="settings-lamp">
              <section>
                <h2 className="mb-1 text-sm font-medium text-[var(--app-text-strong)]">
                  灯宠
                </h2>
                <p className="mb-3 text-xs text-[var(--app-text-3)]">
                  常驻小浮层，随阅读 / 写作 / AI / 浏览积累成长值。
                </p>
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    data-testid="lamp-pet-enabled"
                    checked={lampPetEnabled}
                    onChange={(e) => {
                      setConfig({ lampPetEnabled: e.target.checked });
                      void saveAppConfig();
                    }}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block text-sm text-[var(--app-text)]">
                      显示灯宠
                    </span>
                    <span className="block text-xs text-[var(--app-text-3)]">
                      关闭后界面不出现灯宠浮层，也不积累成长值
                    </span>
                  </span>
                </label>
                <label className="mt-2 flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    data-testid="lamp-pet-motion"
                    checked={lampPetMotion}
                    onChange={(e) => {
                      setConfig({ lampPetMotionEnabled: e.target.checked });
                      void saveAppConfig();
                    }}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block text-sm text-[var(--app-text)]">
                      灯宠动画
                    </span>
                    <span className="block text-xs text-[var(--app-text-3)]">
                      关闭后静态显示，素材仍可见
                    </span>
                  </span>
                </label>
                <label className="mt-2 flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    data-testid="lamp-pet-sound"
                    checked={lampPetSound}
                    onChange={(e) => {
                      setConfig({ lampPetSoundEnabled: e.target.checked });
                      void saveAppConfig();
                    }}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block text-sm text-[var(--app-text)]">
                      灯宠音效
                    </span>
                    <span className="block text-xs text-[var(--app-text-3)]">
                      默认关闭；音效素材随扩展包提供
                    </span>
                  </span>
                </label>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  皮肤
                </h2>
                <div className="flex flex-wrap gap-2">
                  {LAMP_SKIN_OPTIONS.map((option) => {
                    const selected = lampPetSkinId === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`lamp-skin-${option.value}`}
                        aria-pressed={selected}
                        onClick={() => {
                          setConfig({ lampPetSkinId: option.value });
                          void saveAppConfig();
                        }}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-[var(--app-text-3)]">
                  更多皮肤随 asset 扩展包安装后在此出现。
                </p>
              </section>
            </div>
          )}

          {active === "preview" && (
            <div className="space-y-6">
              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  阅读空间
                </h2>
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    data-testid="preview-rail-hover"
                    checked={previewSettings.railHover}
                    onChange={(e) =>
                      updatePreview({ railHover: e.target.checked })
                    }
                    className="mt-0.5"
                  />
                  <span className="text-sm text-[var(--app-text)]">
                    悬停行显示预览
                  </span>
                </label>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                  网格预览模式
                </h2>
                <div className="flex flex-wrap gap-2">
                  {GRID_MODES.map((mode) => {
                    const selected = previewSettings.gridMode === mode.value;
                    return (
                      <button
                        key={mode.value}
                        type="button"
                        data-testid={`grid-mode-${mode.value}`}
                        aria-pressed={selected}
                        onClick={() => updatePreview({ gridMode: mode.value })}
                        className={`rounded border px-3 py-1.5 text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-[var(--app-border)] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        }`}
                      >
                        {mode.label}
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          {active === "shortcuts" && (
            <section>
              <h2 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
                核心快捷键
              </h2>
              <ul className="divide-y divide-[var(--app-border)] border-y border-[var(--app-border)]">
                {shortcuts
                  .filter((shortcut) => shortcut.core)
                  .map((shortcut) => (
                    <li
                      key={shortcut.id}
                      data-testid="shortcut-core"
                      className="flex items-center justify-between py-2"
                    >
                      <span className="text-sm text-[var(--app-text)]">
                        {shortcut.label}
                      </span>
                      <kbd className="rounded border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-2 py-0.5 text-xs text-[var(--app-text-2)]">
                        {shortcut.keys}
                      </kbd>
                    </li>
                  ))}
              </ul>
              <button
                type="button"
                data-testid="shortcuts-full-toggle"
                onClick={() => setShowFullShortcuts((v) => !v)}
                className="mt-3 rounded border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
              >
                {showFullShortcuts ? "收起完整列表" : "查看完整列表"}
              </button>
              {showFullShortcuts && (
                <div data-testid="shortcuts-full" className="mt-4 space-y-4">
                  {SHORTCUT_FAMILY_ORDER.map((family) => {
                    const items = shortcuts.filter(
                      (shortcut) => shortcut.family === family,
                    );
                    if (items.length === 0) return null;
                    return (
                      <div key={family}>
                        <h3 className="mb-1 text-xs font-medium text-[var(--app-text-3)]">
                          {SHORTCUT_FAMILY_LABELS[family]}
                        </h3>
                        <ul className="divide-y divide-[var(--app-border)] border-y border-[var(--app-border)]">
                          {items.map((shortcut) => (
                            <li
                              key={shortcut.id}
                              data-testid="shortcut-full-row"
                              className="flex items-center justify-between py-2"
                            >
                              <span className="text-sm text-[var(--app-text)]">
                                {shortcut.label}
                              </span>
                              <kbd className="rounded border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-2 py-0.5 text-xs text-[var(--app-text-2)]">
                                {shortcut.keys}
                              </kbd>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
              <PluginCommandShortcuts />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
