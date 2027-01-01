export type EditorMode = "preview" | "edit" | "source";

import type { ViewSpec } from "../lib/aiViewSpec";
import type { FrontmatterType } from "../lib/frontmatter";

export type FileKind =
  | "markdown"
  | "html"
  | "text"
  | "css"
  | "python"
  | "json"
  | "javascript"
  | "yaml"
  | "csv"
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "docx"
  | "xlsx"
  | "pptx"
  | "xmind"
  | "excalidraw"
  | "drawio"
  | "vsdx"
  | "vsd"
  | "browser";

export type TranslationProvider = "ollama" | "openai";

export type LangPair = {
  source: string;
  target: string;
};

export interface HeadingColors {
  h1: string;
  h2: string;
  h3: string;
  h4: string;
  h5: string;
  h6: string;
}

/** 标题逐级字体（C1 / #853）：值 = CSS font-family 列表。 */
export interface HeadingFonts {
  h1: string;
  h2: string;
  h3: string;
  h4: string;
  h5: string;
  h6: string;
}

/** 本机字体族（#1178）：family = 原始族名（写盘值），localized = 本地化显示名。 */
export interface SystemFont {
  family: string;
  localized: string;
}

/** 文档属性面板显示样式：list = A 一行条，dual = B 精排双列。 */
export type PropertyBarDisplayStyle = "list" | "dual";

/** 文档属性面板默认显示档：展开 / 折叠 / 隐藏。 */
export type PropertyBarDefaultMode = "show" | "collapse" | "hide";

/** 文档属性面板配置（doc-property-panel P-2）。 */
export interface PropertyBarConfig {
  displayStyle: PropertyBarDisplayStyle;
  displayDefault: {
    preview: PropertyBarDefaultMode;
    edit: PropertyBarDefaultMode;
  };
  /** 新建文档的默认显隐（全局，不做模板级 / 文件级覆盖）。 */
  newDocVisible: boolean;
}

/** 属性模板字段（doc-property-panel P-7）：键 + 类型 + 可选预设值。 */
export interface PropTemplateFieldConfig {
  key: string;
  type: FrontmatterType;
  value?: unknown;
}

/** 属性模板（doc-property-panel P-7）：应用级配置，名称 + 字段集。 */
export interface PropTemplateConfig {
  name: string;
  fields: PropTemplateFieldConfig[];
}

/** 搜索浮窗默认位置（#981 / S-1）。 */
export type SearchPanelDefaultPos = "left" | "center" | "right";

/** 搜索浮窗配置（#981 / S-1）。 */
export interface SearchPanelConfig {
  defaultPos: SearchPanelDefaultPos;
}

export interface AppConfig {
  fontSize: number;
  headingColors: HeadingColors;
  /** 标题逐级字体（H1–H6）显式配置的部分映射；缺键 = 未配置，回落 `--type-font-sans`。 */
  headingFonts?: Partial<HeadingFonts>;
  /** 正文字体（C1 / #1848）：原始字体族名；null/缺省 = 未配置，回落 `--type-font-sans`。 */
  bodyFont?: string | null;
  /** 阅读区字号，与编辑器字号解耦 */
  readerFontSize: number;
  /** 阅读区正文行宽（px） */
  readerWidth: number;
  /** 新建文档首次保存的默认目录；空 = 沿用系统默认 */
  defaultSavePath?: string | null;
  /** 选区工具条形态：胶囊（默认）/ 轮盘 */
  selectionToolbar?: "roulette" | "capsule";
  /** 阅读皮肤：paper / modern … */
  readerSkin: string;
  ollamaEndpoint: string;
  openaiEndpoint: string;
  openaiModel: string;
  translationProvider: TranslationProvider;
  langPair: LangPair;
  theme: Theme;
  /** 媒体表面主题（media-player-theme-switch / #1973）：dark 固定暗色（缺省）/ follow 跟随应用主题 */
  mediaTheme?: "dark" | "follow" | null;
  /** AI 改动前的确认密度：always 每次确认 / session-silent 本会话静默 / never 只靠撤销 */
  aiConfirmDensity?: "always" | "session-silent" | "never";
  sidebarLeftVisible: boolean;
  sidebarRightVisible: boolean;
  sidebarLeftWidth: number;
  sidebarRightWidth: number;
  horizontalSplitRatio: number;
  verticalSplitRatio: number;
  recentFiles: RecentFile[];
  scrollPositions: Record<string, ScrollPosition>;
  /**
   * 内嵌文件滚动定格（D10 / B5b）：文档级 view-state，键 = `文档路径\u0000内嵌路径`。
   * 与 `scrollPositions` 同类结构，持久化在 state 层；不含用户可配置项。
   */
  embedScrollPositions: Record<string, ScrollPosition>;
  /** 核心能力开关：只存被关闭的项，缺省全开（spec X-3） */
  capabilities?: Record<string, boolean>;
  /** 图标标签级别（Layout Portal §10）：自动 / 始终文字 / 仅图标 */
  iconLabel?: "auto" | "text" | "icon";
  /** 轮盘根扇区集合与顺序；null/缺省 = 内置 8 项（ui-command-registry 2.1） */
  rouletteSectors?: string[] | null;
  /** 轮盘开关快捷键；null/缺省 = Mod+Shift+Space（ui-polish-batch15 2.1） */
  rouletteHotkey?: string | null;
  /** 轮盘默认形态：hub 圆心 / disk 整盘；null/缺省 = hub（ui-polish-batch15 2.1） */
  rouletteForm?: "hub" | "disk" | null;
  /** 轮盘圆心位置（px）；null/缺省 = 跟在选区旁（ui-polish-batch15 2.1） */
  roulettePosition?: { x: number; y: number } | null;
  /** 提示信息显示时长（秒，0.1–10，1 位小数）；null/缺省 = 3 秒（ui-polish-batch15 4.1） */
  noticeDuration?: number | null;
  /** 横向工具条动作集合与顺序；null/缺省 = 内置 12 项（ui-toolbar-slots 1.1） */
  htmlToolbarItems?: string[] | null;
  /** 工作区 pane 递归树（layout-portal 3.1）：序列化 JSON，跨重启恢复 */
  paneLayout?: string | null;
  /** 左边栏固定隐藏（C3 / D14）：隐藏后箭头热区收起、滑入不唤出；缺省 false */
  railPinHidden?: boolean | null;
  /** 搜索浮窗悬停预览（D7 / #1852）：默认关；开启后仅结果行左半唤出全文预览卡 */
  searchHoverPreview?: boolean | null;
  /** AI 视图改写规格（layout-portal 9.1）：持久化到 Rust `aiViewSpec` */
  aiViewSpec?: ViewSpec | null;
  /** 文档属性面板（doc-property-panel P-2） */
  propertyBar?: PropertyBarConfig;
  /** 属性模板（doc-property-panel P-7）：内置三套 + 用户自定义，按名合并 */
  propTemplates?: PropTemplateConfig[];
  /** 字段别称映射（doc-property-panel P-6 / #1024）：键名 → 八类类型，缺省回落内置 */
  propAliasMap?: Record<string, FrontmatterType>;
  /** 搜索浮窗（#981 / S-1） */
  searchPanel?: SearchPanelConfig;
  /** 窗格预设·熟练模式（pane-presets-v1 / G-9）；缺省回落 standard */
  paneMode?: "simple" | "standard" | "hardcore";
  /** 窗格预设·关爱界面（pane-presets-v1 / CF-8）；缺省回落 medium */
  paneScale?: "small" | "medium" | "large" | "xlarge";
  /** 大纲面板宽度（editor-surface-batch28 / B.1，px，160–600）；缺省回落 240 */
  outlineW?: number | null;
  /** 大纲面板高度上限（editor-surface-batch28 / B.1，px，120–1200）；缺省回落 420 */
  outlineMaxH?: number | null;
  /** 搜索浮窗宽度（editor-surface-batch28 / C.1，px，280–900）；缺省回落 300 */
  searchFloatW?: number | null;
  /** 节日主题自动切换开关（content-pack-festival-themes / D4）；缺省 = 开 */
  festivalThemeEnabled?: boolean | null;
  /** 节日主题手动覆盖（D4）；缺省 = 无覆盖，优先于节日自动与当前主题 */
  festivalManualThemeId?: string | null;
  /** 灯宠显示开关（lamp-pet / D6）；缺省 = 开（向后兼容） */
  lampPetEnabled?: boolean | null;
  /** 灯宠动画开关（lamp-pet / D6）；缺省 = 开 */
  lampPetMotionEnabled?: boolean | null;
  /** 灯宠音效开关（lamp-pet / D6）；缺省 = 关（音效素材未交付） */
  lampPetSoundEnabled?: boolean | null;
  /** 灯宠皮肤 id（lamp-pet / D6）；缺省 = 内置素盏 */
  lampPetSkinId?: string | null;
  /** 浏览器页签休眠阈值（browser-batch3-resources BR-12）；缺省 30 分钟 / 24 小时 */
  browserSleep?: {
    suspendAfterMinutes?: number | null;
    destroyAfterHours?: number | null;
  } | null;
  /** 浏览器链接路由策略（browser-batch5-navigation BR-16）；缺省 new-tab */
  browserLinkRouting?: {
    policy?: "current-tab" | "new-tab" | null;
  } | null;
  /** 浏览器默认主页（browser-batch7-startpage BR-21）；空/缺省 = 初始页 */
  browserHome?: string | null;
}

export type Theme = "system" | "light" | "dark" | "warm";

export type CaptureStatus = "closed" | "normal" | "pinned" | "capsule";
export type CapturePrefix = "" | "." | "-" | "!" | "?";

export type EntryType = "problem" | "todo" | "idea" | "wonder" | "note";

export interface InboxEntry {
  id: string;
  type?: EntryType;
  prefix: CapturePrefix;
  content: string;
  capturedAt: string;
  archivedAt?: string;
}

export interface UndoState {
  entryId: string;
  deadline: number;
  timer?: number;
}

export interface CapturePosition {
  x: number;
  y: number;
}

export interface RecentFile {
  path: string;
  title: string;
  openedAt: string;
  /** 打开时截下的前 160 字，门户卡片用它显示真摘要（不是占位文案） */
  excerpt?: string;
}

/** 本机全文检索命中（search_documents 返回，Rust 侧 serde camelCase）。 */
export interface SearchHit {
  path: string;
  /** frontmatter title 优先，缺省为文件名 */
  title: string;
  openedAt: string;
  /** 命中片段（含命中词上下文），供前端高亮 */
  excerpt: string;
  /** 命中字段：filename / title / h1 / content */
  matchedIn: string;
}

/** 应用场景（Layout Portal §1） */
export type Scene = "portal" | "workspace" | "grid" | "settings";

export interface ScrollPosition {
  scrollPos: number;
  contentHeight: number;
}

/** 视频播放列表条目（#1858）：与 Rust `MediaPlaylistEntry` 逐字段对应。 */
export interface MediaPlaylistEntry {
  path: string;
  name: string;
  kind: string;
  target: string;
}

export interface Tab {
  id: string;
  title: string;
  path: string | null;
  fileKind: FileKind;
  content: string;
  dirty: boolean;
  editorMode: EditorMode;
  scrollPos: number;
  contentHeight: number;
  /**
   * 内容修订号（单调递增，每次内容写入 +1）。
   *
   * 回灌同步靠它判定「这条变化是不是本面板自己写出去的」：本面板写出的修订号
   * 记在 EditorView 的 `lastAppliedRevision`，读到自己那一份就跳过，避免回声
   * 把自己刚敲的字再灌一遍（双面板同页签时会互相覆盖）。持久化 / 恢复的页签
   * 没有这个字段，回落 0（视为「尚未有过写入」）。
   */
  contentRevision?: number;
  /**
   * 最后一次写内容的归属：面板 id（`panelId`）或 `"external"`（标题改写、
   * 可视化回写、磁盘刷新等非编辑器来源）。同上，缺省 `"external"`。
   */
  lastWriter?: string;
  /** 浏览器页签的运行态（url/title/loading/前进后退可用态）；仅 fileKind=browser 时有值。 */
  browserState?: TabBrowserState;
  /** 临时文档句柄（票 2.1）：经界面打开文件时签发，只读、只对当前文档生效。 */
  documentHandle?: DocumentHandle;
}

/** 浏览器页签运行态：由 Rust browser://state 事件回灌，驱动地址栏与按钮。 */
export interface TabBrowserState {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

/** 临时文档句柄：用户经界面打开文件时宿主签发，只读、只对当前文档生效。 */
export interface DocumentHandle {
  id: string;
  canonicalPath: string;
  identity: string;
  revision: string;
  readonly: boolean;
}

/**
 * 引用定位器（票 2.3）：指向文档内某一具体位置。六个子字段全部可选，
 * 按文档类型取用（表格用 sheet/range，Markdown 用 headingPath，幻灯片用
 * slide/shapeId，通用单元用 unitId）。无定位信息时为空对象，形状稳定。
 */
export interface SourceLocator {
  /** 工作表名（xlsx）。 */
  sheet?: string;
  /** 单元格区间（xlsx），如 `A1:B2`。 */
  range?: string;
  /** 标题路径（Markdown），如 `["第一章", "1.1"]`。 */
  headingPath?: string[];
  /** 幻灯片序号（pptx，从 1 起）。 */
  slide?: number;
  /** 形状 id（pptx / drawio）。 */
  shapeId?: string;
  /** 通用单元 id（docx 段落 / 其他结构化单元）。 */
  unitId?: string;
}

/**
 * 统一引用结构（票 2.3）：引用 chip / 证据卡 / 数据源分组共享的引用模型。
 * 字段名与 Rust `SourceRef`（`#[serde(rename_all = "camelCase")]`）逐一对齐。
 * `docKey` 为持久身份（source + 归一化相对路径），`revision` 单独记录用于
 * stale 检测。
 */
export interface SourceRef {
  /** 数据源 id（如 `local` / `web` / 某连接器 id）。 */
  sourceId: string;
  /** 持久身份：source + 归一化相对路径。 */
  docKey: string;
  /** 文档类型（如 `markdown` / `xlsx` / `pptx`），与 `FileKind` 口径一致。 */
  kind: string;
  /** 人类可读标题。 */
  title: string;
  /** 定位器；无定位信息时为空对象。 */
  locator: SourceLocator;
  /** 引用原文摘录（可为空串）。 */
  quote: string;
  /** 内容 sha256（64 位十六进制），用于 stale 检测。 */
  revision: string;
  /** 捕获时间（ISO 8601，如 `2026-12-17T10:00:00.000Z`）。 */
  capturedAt: string;
}

export type RawMarkdown = string;

export interface TranslationState {
  active: boolean;
  requestId: string | null;
  text: string;
  loading: boolean;
  error: string | null;
}

export interface TranslationChunk {
  requestId: string;
  text: string;
  done: boolean;
  error?: string;
}
