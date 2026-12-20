/* 图标系统（移植自 md-bundle packages/editor/src/icons.ts，ticket #322）。
 *
 * 生成 `<svg data-icon="XxxOutlined" viewBox="0 0 24 24" fill="currentColor">`，
 * 并给出块类型/动作到图标名的映射。图标名沿用 Material 的 "XxxOutlined"
 * 命名，让 data-icon 成为稳定、可 grep 的词汇 token；SVG 内容要么是路径
 * 数据（几何图标），要么是短文本字形（标题级别 H1..H6），两者共用同一
 * viewBox/取色契约。
 *
 * 纯 SSOT：不出现 emoji，图标一律是 SVG。
 */

import { ICONS as UI_ICONS, type IconName as UiIconName } from "../ui/icons";

const SVG_NS = "http://www.w3.org/2000/svg";

/** 渲染尺寸：设计系统 §2.1 常规档 18px（2026-11-03 的 20px 放大档由 E-47 收敛）。 */
const ICON_SIZE_PX = "18px";

type IconDef =
  | { readonly kind: "text"; readonly label: string; readonly weight?: number }
  | {
      readonly kind: "paths";
      readonly paths: readonly string[];
      /** true 时按描边渲染（线稿图标，与 `ui/icons.ts` 的 `iconSvg` 同一条 path）。 */
      readonly stroke?: boolean;
    };

/** 分栏 1..5 栏：直接取 `ui/icons.ts` 的描边 path，保证与选区轮盘图形同源。 */
function columnStrokePath(name: UiIconName): string {
  return UI_ICONS[name].s ?? "";
}

/**
 * Icon registry — the single source of truth for the `data-icon` vocabulary.
 * Adding a new block type or action only needs a new entry here; consumers
 * reference icons by name string, so no call-site changes are required.
 */
const ICON_REGISTRY: Record<string, IconDef> = {
  // Inline format — the doubao vocabulary (spec: .lavish/doubao-editor-spec-v2.html).
  // These replace the text glyphs (`B`/`I`/`U`/`S`) the toolbar used to print (#471).
  BoldOutlined: {
    kind: "paths",
    paths: [
      "M6 4h6.2a4 4 0 0 1 2.9 6.7A4.2 4.2 0 0 1 13 18H6zm3 2.6v3.6h3.2a1.8 1.8 0 0 0 0-3.6zm0 6.2v3.6h4a1.8 1.8 0 0 0 0-3.6z",
    ],
  },
  ItalicOutlined: {
    kind: "paths",
    paths: ["M10 4h6v2h-2.2l-3.4 12H13v2H7v-2h2.2l3.4-12H10z"],
  },
  UnderlineOutlined: {
    kind: "paths",
    paths: ["M6 3h2v8a4 4 0 0 0 8 0V3h2v8a6 6 0 0 1-12 0zM5 20h14v2H5z"],
  },
  StrikethroughOutlined: {
    kind: "paths",
    paths: [
      "M12 3c3 0 5 1.4 5 3.8h-2c0-1.1-1.2-1.8-3-1.8s-3 .6-3 1.8c0 .7.4 1.2 1.3 1.6H8.2C7.5 7.8 7 7.1 7 6c0-2.2 2-3 5-3z",
      "M4 11h16v2H4z",
      "M12 21c-3 0-5-1.4-5-3.8h2c0 1.1 1.2 1.8 3 1.8s3-.6 3-1.8c0-.7-.4-1.2-1.3-1.6h2.1c.7.6 1.2 1.3 1.2 2.4 0 2.2-2 3-5 3z",
    ],
  },
  FontcolorOutlined: {
    kind: "paths",
    paths: [
      "M9.4 4h2.2L16.4 18h-2.3l-.9-3.2H8.8L7.9 18H5.6zm.3 8.9h3.6l-1.8-6z",
      "M4 20h16v2H4z",
    ],
  },
  DocColumnsOutlined: {
    kind: "paths",
    paths: ["M4 4h7v16H4zm9 0h7v16h-7zM6 6v12h3V6zm9 0v12h3V6z"],
  },
  GlobalLinkOutlined: {
    kind: "paths",
    paths: [
      "M10.6 13.4a1 1 0 0 1 0-1.4l2.8-2.8a4 4 0 0 1 5.7 5.7l-1.4 1.4-1.4-1.4 1.4-1.4a2 2 0 1 0-2.9-2.9l-2.8 2.8a1 1 0 0 1-1.4 0z",
      "M13.4 10.6a1 1 0 0 1 0 1.4l-2.8 2.8a4 4 0 0 1-5.7-5.7l1.4-1.4 1.4 1.4-1.4 1.4a2 2 0 1 0 2.9 2.9l2.8-2.8a1 1 0 0 1 1.4 0z",
    ],
  },
  DeleteTrashOutlined: {
    kind: "paths",
    paths: [
      "M9 3h6l1 2h4v2H4V5h4zM6 8h12l-1 12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2zm3 3v8h2v-8zm4 0v8h2v-8z",
    ],
  },
  TypographyOutlined: {
    kind: "paths",
    paths: ["M4 4h16v3h-6.5v13h-3V7H4z"],
  },
  InlineCodeOutlined: {
    kind: "paths",
    paths: [
      "M9.4 7.4 4.8 12l4.6 4.6-1.4 1.4L1.9 12 8 5.9zM14.6 7.4 20.1 12l-5.5 5.4-1.4-1.4L17.3 12l-4.1-4.6z",
    ],
  },

  StyleSetOutlined: {
    kind: "paths",
    paths: [
      "M12 3a9 9 0 0 1 9 9 3 3 0 0 1-3 3h-1.2a1.8 1.8 0 0 0 0 3.6H18a3 3 0 0 1-3 3 9 9 0 1 1-3-18zm-3.5 5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm2 6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm6-1a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm-4-5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z",
    ],
  },

  // 公式 —— 根号 + 变量（新增手柄「常用」段）。
  FormulaOutlined: {
    kind: "paths",
    paths: ["M3 16h3l3-9 3 9", "M12 12h7", "M15 17l4-4", "M19 17l-4-4"],
  },

  // Headings — bold "H1".."H6" text marks so each level is visually distinct
  // (AC: "手柄图标随块型切换" must be observable, not just attribute-different).
  H1Outlined: { kind: "text", label: "H1", weight: 700 },
  H2Outlined: { kind: "text", label: "H2", weight: 700 },
  H3Outlined: { kind: "text", label: "H3", weight: 700 },
  H4Outlined: { kind: "text", label: "H4", weight: 700 },
  H5Outlined: { kind: "text", label: "H5", weight: 700 },
  H6Outlined: { kind: "text", label: "H6", weight: 700 },
  HOutlined: { kind: "text", label: "H", weight: 700 },

  // Task — checked = circle with checkmark, unchecked = empty square.
  TaskAltOutlined: {
    kind: "paths",
    paths: [
      "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.2 14.5L6.4 12l1.4-1.4 3 3 5.4-5.4 1.4 1.4z",
    ],
  },
  CheckBoxOutlineBlankOutlined: {
    kind: "paths",
    paths: [
      "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm0 2v14h14V5z",
    ],
  },

  // Blockquote — quotation mark.
  FormatQuoteOutlined: {
    kind: "paths",
    paths: [
      "M7.5 11a2.5 2.5 0 0 1 2.5 2.5V17a2.5 2.5 0 0 1-2.5 2.5H4A1.5 1.5 0 0 1 2.5 18V11A6.5 6.5 0 0 1 9 4.5v3A3.5 3.5 0 0 0 5.5 11zm10 0a2.5 2.5 0 0 1 2.5 2.5V17a2.5 2.5 0 0 1-2.5 2.5H14A1.5 1.5 0 0 1 12.5 18V11A6.5 6.5 0 0 1 19 4.5v3A3.5 3.5 0 0 0 15.5 11z",
    ],
  },

  // Code — </>
  ColumnsOutlined: {
    kind: "paths",
    paths: ["M3.5 4.5h5v15h-5z M10.5 4.5h3v15h-3z M15.5 4.5h5v15h-5z"],
  },
  columns1: {
    kind: "paths",
    stroke: true,
    paths: [columnStrokePath("columns1")],
  },
  columns2: {
    kind: "paths",
    stroke: true,
    paths: [columnStrokePath("columns2")],
  },
  columns3: {
    kind: "paths",
    stroke: true,
    paths: [columnStrokePath("columns3")],
  },
  columns4: {
    kind: "paths",
    stroke: true,
    paths: [columnStrokePath("columns4")],
  },
  columns5: {
    kind: "paths",
    stroke: true,
    paths: [columnStrokePath("columns5")],
  },
  panelLeft: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.panelLeft.s ?? ""],
  },
  panelRight: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.panelRight.s ?? ""],
  },
  TableGridOutlined: {
    kind: "paths",
    paths: [
      "M3.5 4.5h4.6v4H3.5z M9.7 4.5h4.6v4H9.7z M15.9 4.5h4.6v4h-4.6z",
      "M3.5 10h4.6v4H3.5z M9.7 10h4.6v4H9.7z M15.9 10h4.6v4h-4.6z",
      "M3.5 15.5h4.6v4H3.5z M9.7 15.5h4.6v4H9.7z M15.9 15.5h4.6v4h-4.6z",
    ],
  },
  KanbanOutlined: {
    kind: "paths",
    paths: [
      "M4 19.5V13h3.6v6.5z M10.2 19.5V8h3.6v11.5z M16.4 19.5V4.5h3.6v15z",
      "M3 19.5h18",
    ],
  },
  CssOutlined: {
    kind: "paths",
    paths: ["M9.4 4L7 20 M17 4l-2.4 16 M4.4 9h15.4 M3.6 15h15.4"],
  },
  FlowOutlined: {
    kind: "paths",
    paths: ["M12 3l4.2 4.2L12 11.4 7.8 7.2z M12 11.4v4.2 M9 15.6h6v4.8H9z"],
  },
  BrowserOutlined: {
    kind: "paths",
    paths: [
      "M3 4.5h18v2H3z M3 8h2v11.5H3z M19 8h2v11.5h-2z M3 17.5h18v2H3z",
      "M10.5 10.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z M12.5 13v2l1.8 1",
    ],
  },
  MediaFileOutlined: {
    kind: "paths",
    paths: ["M4 6h11v12H4z M15 10l5-3v10l-5-3z"],
  },
  VideoOutlined: {
    kind: "paths",
    paths: ["M4 6h11v12H4z M15 10l5-3v10l-5-3z"],
  },
  AudioOutlined: {
    kind: "paths",
    paths: [
      "M4 9h4l5-4v14l-5-4H4z",
      "M16 9.5a4 4 0 010 5",
      "M18.5 7a8 8 0 010 10",
    ],
  },

  FileMarkdownOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.markdown.s ?? ""],
  },
  FilePdfOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.pdf.s ?? ""],
  },
  FileWordOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.exportWord.s ?? ""],
  },
  FileZipOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.exportZip.s ?? ""],
  },
  FileTextOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.text.s ?? ""],
  },
  FileHtmlOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.html.s ?? ""],
  },
  FileOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.file.s ?? ""],
  },
  // Office 文件型与 ui/icons 的 docx/xlsx/pptx 同源（两表不漂移）。
  FileDocxOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.docx.s ?? ""],
  },
  FileXlsxOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.xlsx.s ?? ""],
  },
  FilePptxOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.pptx.s ?? ""],
  },
  ScissorsOutlined: {
    kind: "paths",
    paths: [
      "M3.4 4.2l9.2 9.2-1.7 1.7L1.7 5.9z",
      "M20.6 4.2l-9.2 9.2 1.7 1.7 9.2-9.2z",
      "M6 20a2.2 2.2 0 100-4.4A2.2 2.2 0 006 20z",
      "M18 20a2.2 2.2 0 100-4.4A2.2 2.2 0 0018 20z",
    ],
  },
  CodeOutlined: {
    kind: "paths",
    paths: [
      "M9.4 16.6L4.8 12l4.6-4.6L8 6l-6 6 6 6zm5.2-9.2L19.2 12l-4.6 4.6L16 18l6-6-6-6z",
    ],
  },
  CodeOffOutlined: {
    kind: "paths",
    paths: [
      "M9.2 6.4L4.6 11l4.6 4.6L8 17l-6-6 6-6zm5.6 11.2L19.4 13l-4.6-4.6L16 7l6 6-6 6z",
    ],
  },

  // List — three horizontal lines with bullet markers.
  ListOutlined: {
    kind: "paths",
    paths: [
      "M4 6h2v2H4V6zm4 0h12v2H8V6zM4 11h2v2H4v-2zm4 0h12v2H8v-2zM4 16h2v2H4v-2zm4 0h12v2H8v-2z",
    ],
  },

  // 内嵌文件三视图（工具条图标，参照反馈截图）：文本 / 卡片 / 预览。
  TextModeOutlined: {
    kind: "paths",
    paths: [
      "M4 5h16v2.2H4z M4 10.9h7v2.2H4z M13 10.9h7v2.2h-7z M4 16.8h16v2.2H4z",
    ],
  },
  CardViewOutlined: {
    kind: "paths",
    stroke: true,
    paths: [
      "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z",
      "M7 10h3 M12.5 10h4.5 M9.5 14h5",
    ],
  },
  PreviewMediaOutlined: {
    kind: "paths",
    stroke: true,
    paths: [
      "M5 4h14a2.2 2.2 0 0 1 2.2 2.2v11.6A2.2 2.2 0 0 1 19 20H5a2.2 2.2 0 0 1-2.2-2.2V6.2A2.2 2.2 0 0 1 5 4z",
      "M6.5 15l3-3.2 2.6 2.6 1.8-1.8 3.6 3.4",
      "M5 17.5h14",
    ],
  },

  // Table — grid.
  TableChartOutlined: {
    kind: "paths",
    paths: [
      "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm1 2v4h6V5zm0 6v4h6v-4zm0 6v4h6v-4zm8-12v4h6V5zm0 6v4h6v-4zm0 6v4h6v-4z",
    ],
  },

  // Horizontal rule / thematic break.
  HorizontalRuleOutlined: { kind: "paths", paths: ["M3 11h18v2H3z"] },

  // Image.
  ImageOutlined: {
    kind: "paths",
    paths: [
      "M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 2v8l4-4 3 3 4-4 3 3V7zM8 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
    ],
  },

  // 图片描述 —— 工具条「添加描述」按钮（#840）。
  ImageCaptionOutlined: {
    kind: "paths",
    paths: [
      "M4 4h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm1 2v7l4-4 3 3 4-4 3 3V6zM8 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
      "M5 16h14v2H5z",
      "M5 19h9v2H5z",
    ],
  },

  // Crop —— 图片工具条的裁剪按钮（#652）。
  CropOutlined: {
    kind: "paths",
    paths: [
      "M17 15h2V7c0-1.1-.9-2-2-2H9v2h8v8zM7 17V1H5v4H1v2h4v10c0 1.1.9 2 2 2h10v4h2v-4h4v-2H7z",
    ],
  },

  // Cut —— 图片工具条的「剪切」按钮（#767），与 CropOutlined 明显区分。
  CutOutlined: {
    kind: "paths",
    paths: [
      "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm0 2v14h12V5H6z",
      "M8 16l8-8M16 16l-8-8",
    ],
  },

  // Drag handle (six dots) — default/paragraph affordance.
  // 一个点一条 path：DOM 节点数即手柄点数（A-8.1 验收口径）。
  DragHandleOutlined: {
    kind: "paths",
    paths: [
      "M9 6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z",
      "M15 6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z",
      "M9 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z",
      "M15 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z",
      "M9 15a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z",
      "M15 15a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z",
    ],
  },

  // Drag (four dots, compact) — right segment of the two-segment pill handle.
  DragOutlined: {
    kind: "paths",
    paths: [
      "M9 8a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM9 14a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z",
    ],
  },

  // Add (+) — empty-line insert affordance.
  AddOutlined: { kind: "paths", paths: ["M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"] },

  // Alignment — simple rule glyphs, sized for the 18px toolbar slot.
  AlignLeftOutlined: {
    kind: "paths",
    paths: ["M4 5h16v2H4zM4 9h10v2H4zM4 13h16v2H4zM4 17h10v2H4z"],
  },
  AlignCenterOutlined: {
    kind: "paths",
    paths: ["M4 5h16v2H4zM7 9h10v2H7zM4 13h16v2H4zM7 17h10v2H7z"],
  },
  AlignRightOutlined: {
    kind: "paths",
    paths: ["M4 5h16v2H4zM10 9h10v2H10zM4 13h16v2H4zM10 17h10v2H10z"],
  },
  AlignClearOutlined: {
    kind: "paths",
    paths: ["M4 5h16v2H4zM4 11h16v2H4zM4 17h16v2H4z"],
  },
  // 两端对齐 / 分散对齐：与 `ui/icons.ts` 的 alignJustify / alignDistribute
  // 同源（SSOT），供块菜单二级面板与选区工具条共用同一套对齐图形。
  AlignJustifyOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.alignJustify.s ?? ""],
  },
  AlignDistributeOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.alignDistribute.s ?? ""],
  },

  // 缩进 / 反缩进 —— 线条错位 + 指向箭头，语义区别于对齐图标。
  IndentIncreaseOutlined: {
    kind: "paths",
    paths: [
      "M3 21h18v-2H3v2z",
      "M3 3v2h18V3H3z",
      "M11 9h10v2H11z",
      "M11 15h10v2H11z",
      "M3 8l4 4-4 4V8z",
    ],
  },
  IndentDecreaseOutlined: {
    kind: "paths",
    paths: [
      "M3 21h18v-2H3v2z",
      "M3 3v2h18V3H3z",
      "M3 9h10v2H3z",
      "M3 15h10v2H3z",
      "M21 8l-4 4 4 4V8z",
    ],
  },

  // Paragraph / text block — pilcrow.
  TextOutlined: { kind: "text", label: "¶", weight: 700 },

  // Ordered list — numbered list marker; same source as ui/icons `ordered`.
  OrderListOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.ordered.s ?? ""],
  },

  // Unordered (disorder) list — bullet list marker.
  DisorderListOutlined: {
    kind: "paths",
    paths: [
      "M4 6h2v2H4V6zm4 0h12v2H8V6zM4 11h2v2H4v-2zm4 0h12v2H8v-2zM4 16h2v2H4v-2zm4 0h12v2H8v-2z",
    ],
  },

  // Task / todo list — checkbox.
  TodoOutlined: {
    kind: "paths",
    paths: [
      "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm0 2v14h14V5z",
      "M10.94 16L7.07 12.04l1.23-1.23 2.64 2.64 4.75-4.75 1.23 1.23z",
    ],
  },

  // Code block — fenced code.
  CodeblockOutlined: {
    kind: "paths",
    paths: [
      "M9.4 16.6L4.8 12l4.6-4.6L8 6l-6 6 6 6zm5.2-9.2L19.2 12l-4.6 4.6L16 18l6-6-6-6z",
    ],
  },

  // Reference / blockquote — quotation mark.
  ReferenceOutlined: {
    kind: "paths",
    paths: [
      "M7.5 11a2.5 2.5 0 0 1 2.5 2.5V17a2.5 2.5 0 0 1-2.5 2.5H4A1.5 1.5 0 0 1 2.5 18V11A6.5 6.5 0 0 1 9 4.5v3A3.5 3.5 0 0 0 5.5 11zm10 0a2.5 2.5 0 0 1 2.5 2.5V17a2.5 2.5 0 0 1-2.5 2.5H14A1.5 1.5 0 0 1 12.5 18V11A6.5 6.5 0 0 1 19 4.5v3A3.5 3.5 0 0 0 15.5 11z",
    ],
  },

  // Callout — info circle with exclamation.
  CalloutOutlined: {
    kind: "paths",
    paths: [
      "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm-1 11h2v2h-2zm0-6h2v4h-2z",
    ],
  },

  // Data sheet / table — grid.
  DataSheetOutlined: {
    kind: "paths",
    paths: [
      "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm1 2v4h6V5zm0 6v4h6v-4zm0 6v4h6v-4zm8-12v4h6V5zm0 6v4h6v-4zm0 6v4h6v-4z",
    ],
  },

  // Divider / thematic break — horizontal rule.
  DividerOutlined: { kind: "paths", paths: ["M3 11h18v2H3z"] },

  // Paragraph — pilcrow.
  FormatParagraphOutlined: { kind: "text", label: "¶" },

  // Arrows.
  ArrowUpwardOutlined: {
    kind: "paths",
    paths: ["M12 4l7 7-1.4 1.4L13 8.8V20h-2V8.8L6.4 12.4 5 11z"],
  },
  ArrowDownwardOutlined: {
    kind: "paths",
    paths: ["M12 20l7-7-1.4-1.4L13 15.2V4h2v11.2L6.4 11.6 5 13z"],
  },
  // 左右翻页（放大层多图切换 #1564）：与 ui/icons 的 chevronLeft/Right 同源。
  ChevronLeftOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.chevronLeft.s ?? ""],
  },
  ChevronRightOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.chevronRight.s ?? ""],
  },

  // Copy.
  ContentCopyOutlined: {
    kind: "paths",
    paths: [
      "M8 2h12a1 1 0 0 1 1 1v14h-2V4H8V2zM4 6h12a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zm1 2v12h10V8z",
    ],
  },

  // Delete.
  DeleteOutlined: {
    kind: "paths",
    paths: [
      "M6 7h12v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7zm3-3h6l1 2h4v2H4V6h4l1-2z",
    ],
  },

  // 字体色块 / 轮盘色条的形象图标：色块 + 荧光笔笔尖（#1413 / D2）。
  // 与 `ui/icons.ts` 的 `highlighter` 同源，两套表都要注册，避免编辑器内缺图。
  HighlighterOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.highlighter.s ?? ""],
  },

  // Font colour — a bold "A" the selection toolbar tints per swatch (W5 / #328).
  FormatColorTextOutlined: { kind: "text", label: "A", weight: 700 },

  // 格式刷：直立宽扁刷（顶部环柄 + 水平刷带 + 底部小尾），与 ui/icons 的 formatPainter 同源。
  FormatPainterOutlined: {
    kind: "paths",
    stroke: true,
    paths: [UI_ICONS.formatPainter.s ?? ""],
  },

  // 调色板 —— 标注块 / 纯高亮块工具条共用的颜色入口图标（#1658）。
  PaletteOutlined: {
    kind: "paths",
    paths: [
      "M12 3c-4.97 0-9 4.03-9 9s4.03 9 9 9c.83 0 1.5-.67 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16c2.76 0 5-2.24 5-5 0-4.42-4.03-8-9-8zm-5.5 9c-.83 0-1.5-.67-1.5-1.5S5.67 9 6.5 9 8 9.67 8 10.5 7.33 12 6.5 12zm3-4C8.67 8 8 7.33 8 6.5S8.67 5 9.5 5s1.5.67 1.5 1.5S10.33 8 9.5 8zm5 0c-.83 0-1.5-.67-1.5-1.5S13.67 5 14.5 5s1.5.67 1.5 1.5S15.33 8 14.5 8zm3 4c-.83 0-1.5-.67-1.5-1.5S16.67 9 17.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z",
    ],
  },

  // 纯高亮块手柄 —— 圆角矩形框 + 下方两行（#1658）。
  HighlightBlockOutlined: {
    kind: "paths",
    stroke: true,
    paths: ["M4 5.5h16v8H4z", "M4 17.5h11", "M4 21h6.5"],
  },

  // AI 编辑 —— 文本字形，与 H1..H6 同一契约。
  AiEditOutlined: { kind: "text", label: "AI", weight: 700 },

  // 边框色 —— 四条边组成的空心方块。
  BorderColorOutlined: {
    kind: "paths",
    paths: ["M4 4h16v2H4z", "M4 18h16v2H4z", "M4 4h2v16H4z", "M18 4h2v16h-2z"],
  },

  // 字号 —— 「T」字形。
  FontSizeOutlined: {
    kind: "paths",
    paths: ["M4 4h16v3h-6.5v13h-3V7H4z"],
  },

  HeaderRowOutlined: {
    kind: "paths",
    paths: [
      "M4 5h16a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm0 4h16a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm0 4h16a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
    ],
  },

  HeaderColumnOutlined: {
    kind: "paths",
    paths: [
      "M5 4v16a1 1 0 0 1-1 1h2a1 1 0 0 1 1-1V4a1 1 0 0 1-1-1H5zm4 0v16a1 1 0 0 1-1 1h2a1 1 0 0 1 1-1V4a1 1 0 0 1-1-1h-2zm4 0v16a1 1 0 0 1-1 1h2a1 1 0 0 1 1-1V4a1 1 0 0 1-1-1h-2z",
    ],
  },

  DistributeColumnsOutlined: {
    kind: "paths",
    paths: [
      "M3 3h18v2H3zm0 4h18v2H3zm0 4h18v2H3zm0 4h18v2H3zM5 5v2h2V5zm4 0v2h2V5zm4 0v2h2V5zm4 0v2h2V5zM5 9v2h2V9zm4 0v2h2V9zm4 0v2h2V9zm4 0v2h2V9zM5 13v2h2v-2zm4 0v2h2v-2zm4 0v2h2v-2zm4 0v2h2v-2zM5 17v2h2v-2zm4 0v2h2v-2zm4 0v2h2v-2zm4 0v2h2v-2z",
    ],
  },

  LinkRecordOutlined: {
    kind: "paths",
    paths: [
      "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm-1 7.5V14h2v-4.5a2.5 2.5 0 0 1 5 0V14h2v-4.5a4.5 4.5 0 0 0-9 0z",
    ],
  },

  NewJoinMeetingOutlined: {
    kind: "paths",
    paths: [
      "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm-1 7.5V14h2v-4.5a2.5 2.5 0 0 1 5 0V14h2v-4.5a4.5 4.5 0 0 0-9 0zM12 6a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm0 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4z",
    ],
  },

  FeishuclipOutlined: {
    kind: "paths",
    paths: [
      "M7 4h10a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm0 2v14h10V6H7zm5-3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V3z",
    ],
  },

  CopyOutlined: {
    kind: "paths",
    paths: [
      "M8 2h12a1 1 0 0 1 1 1v14h-2V4H8V2zM4 6h12a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zm1 2v12h10V8H5z",
    ],
  },

  TranslateOutlined: {
    kind: "paths",
    paths: [
      "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm-4.5 7.5a2.5 2.5 0 1 1 5 0 2.5 2.5 0 0 1-5 0zm9 0a2.5 2.5 0 1 1 5 0 2.5 2.5 0 0 1-5 0zM7.5 15a3.5 3.5 0 1 0 7 0 3.5 3.5 0 0 0-7 0z",
    ],
  },

  SharewordsOutlined: {
    kind: "paths",
    paths: [
      "M18 6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h12m0-2H6a4 4 0 0 0-4 4v8a4 4 0 0 0 4 4h12a4 4 0 0 0 4-4V8a4 4 0 0 0-4-4zM8 10h8v4H8zm0 6h5v2H8z",
    ],
  },

  BlocklinkOutlined: {
    kind: "paths",
    paths: [
      "M15.5 5.5a3.5 3.5 0 1 1-4.95 4.95 3.5 3.5 0 0 1 4.95-4.95zM10 15.5a3.5 3.5 0 1 1-4.95-4.95 3.5 3.5 0 0 1 4.95 4.95zM15.5 10.5a2 2 0 1 0-2.83 2.83 2 2 0 0 0 2.83-2.83zM10 10.5a2 2 0 1 0-2.83-2.83 2 2 0 0 0 2.83 2.83z",
    ],
  },

  AddCommentOutlined: {
    kind: "paths",
    paths: [
      "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm-1 7.5V14h2v-4.5a2.5 2.5 0 0 1 5 0V14h2v-4.5a4.5 4.5 0 0 0-9 0zM12 6a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm0 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4z",
    ],
  },

  // 图片描述 —— 三行文字 + 右下角斜放的笔（工具条「描述」按钮，#708）。
  TextEditOutlined: {
    kind: "paths",
    paths: [
      "M3 4h9v2H3zM3 8h9v2H3zM3 12h5v2H3z",
      "M14 20h2l5.2-5.2-2-2L14 18z",
      "M19.2 12.8l.75-.75a.5.5 0 0 1 .7 0l1.3 1.3a.5.5 0 0 1 0 .7l-.75.75z",
    ],
  },

  // 窗格图片查看器控制条（#2112）：右旋 / 左旋 / 复位。
  RotateOutlined: {
    kind: "paths",
    paths: [
      "M15.55 5.55L11 1v3.07C7.06 4.56 4 7.92 4 12s3.05 7.44 7 7.93v-2.02c-2.84-.48-5-2.94-5-5.91s2.16-5.43 5-5.91V10l4.55-4.45zM19.93 11c-.17-1.39-.72-2.73-1.62-3.89l-1.42 1.42c.54.75.88 1.6 1.02 2.47h2.02zM13 17.9v2.02c1.39-.17 2.74-.71 3.9-1.61l-1.44-1.44c-.75.54-1.59.89-2.46 1.03zm3.89-2.42l1.42 1.41c.9-1.16 1.45-2.5 1.62-3.89h-2.02c-.14.87-.48 1.72-1.02 2.48z",
    ],
  },
  RotateLeftOutlined: {
    kind: "paths",
    paths: [
      "M8.45 5.55L13 1v3.07c3.94.49 7 3.85 7 7.93s-3.05 7.44-7 7.93v-2.02c2.84-.48 5-2.94 5-5.91s-2.16-5.43-5-5.91V10l-4.55-4.45zM4.07 11c.17-1.39.72-2.73 1.62-3.89l1.42 1.42c-.54.75-.88 1.6-1.02 2.47H4.07zM11 17.9v2.02c-1.39-.17-2.74-.71-3.9-1.61l1.44-1.44c.75.54 1.59.89 2.46 1.03zm-3.89-2.42l-1.42 1.41c-.9-1.16-1.45-2.5-1.62-3.89h2.02c.14.87.48 1.72 1.02 2.48z",
    ],
  },
  ExpandOutlined: {
    kind: "paths",
    stroke: true,
    paths: ["M4 9V4h5 M15 4h5v5 M4 15v5h5 M15 20h5v-5"],
  },
  // 放大层 ± 缩放（#1563）：形状与 `ui/icons` 的 zoomIn / zoomOut 同源，
  // 保证与预览 / PDF / 视频各处「放大镜 ±」同一图形。
  ZoomInOutlined: {
    kind: "paths",
    stroke: true,
    paths: ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z", "M16 16l5 5M11 8v6M8 11h6"],
  },
  ZoomOutOutlined: {
    kind: "paths",
    stroke: true,
    paths: ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z", "M16 16l5 5M8 11h6"],
  },
  // 「重置图片」专用（#1615 二轮：ExpandOutlined 与嵌入展开/全屏观感撞形，
  // RotateOutlined 与旋转撞形）——撤销箭头语义「撤销裁剪恢复整图」，造型与
  // ui/icons 的 undo 同源。
  UndoOutlined: {
    kind: "paths",
    stroke: true,
    paths: ["M4.5 9.5h9a4.5 4.5 0 0 1 0 9H9", "M8 5.5 4.5 9.5 8 13.5"],
  },
  // 放大层「恢复原始尺寸」（#1615）：时钟回退语义，与 UndoOutlined（撤销
  // 裁剪）区分——查看态复位不写回文档。
  RestoreOutlined: {
    kind: "paths",
    paths: [
      "M13 3c-4.97 0-9 4.03-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42C8.27 19.99 10.51 21 13 21c4.97 0 9-4.03 9-9s-4.03-9-9-9zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z",
    ],
  },
  // 放大层「下载原图」：向下箭头入托盘。
  DownloadOutlined: {
    kind: "paths",
    paths: ["M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"],
  },
  // 放大层「关闭预览」：X 形。
  CloseOutlined: {
    kind: "paths",
    paths: [
      "M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
    ],
  },
  // 图片查看器「全屏 / 退出全屏」（image-viewer-browse D6）：14px 密集档，
  // 与 ExpandOutlined 区分——四角箭头朝外为进入、朝内为退出，成对可逆。
  FullscreenOutlined: {
    kind: "paths",
    paths: ["M4 9V4h5", "M15 4h5v5", "M20 15v5h-5", "M9 20H4v-5"],
  },
  ExitFullscreenOutlined: {
    kind: "paths",
    paths: ["M9 4v5H4", "M15 4v5h5", "M20 15h-5v5", "M4 15h5v5"],
  },
  // 图片查看器「上一张 / 下一张」（image-viewer-browse D6）：14px 密集档，
  // 与全屏四角箭头区分——单折角 + 三角，成对可逆。
  PrevOutlined: {
    kind: "paths",
    paths: ["M15 4v16L7 12z", "M5 4v16"],
  },
  NextOutlined: {
    kind: "paths",
    paths: ["M9 4v16l8-8z", "M19 4v16"],
  },
  // 图片查看器「缩略图抽屉」（image-viewer-browse D6）：14px 密集档，
  // 与 ImageOutlined（单图山日）区分——2×2 网格语义「一组图」。
  ThumbnailsOutlined: {
    kind: "paths",
    paths: ["M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"],
  },
  // 缩略图尺寸条（#2167 建、#2169 修订、#2171 补描边）：14px 密集档，与
  // ThumbnailsOutlined（2×2 网格）区分——放大镜（圆环 + 向右下手柄），
  // 语义「尺寸/缩放」。#2171：缺 stroke:true 时圆环被 fill 成实心圆点，
  // 故按线稿渲染（与 LockOutlined 同一条 path 契约）。
  SearchOutlined: {
    kind: "paths",
    stroke: true,
    paths: [
      "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z",
      "M15.5 15.5 21 21",
    ],
  },
  LockOutlined: {
    kind: "paths",
    stroke: true,
    paths: [
      "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z",
      "M7 11V7a5 5 0 0 1 10 0v4",
    ],
  },
};

/**
 * Command id → icon name. The ONE place a command maps to a glyph name; the
 * toolbar, the command palette and the code-block toolbar all resolve through
 * it, so no surface can drift back to printing raw text (#471).
 */
export const COMMAND_ICON_NAME: Readonly<Record<string, string>> = {
  "toggle-bold": "BoldOutlined",
  "toggle-italic": "ItalicOutlined",
  "toggle-underline": "UnderlineOutlined",
  "toggle-strikethrough": "StrikethroughOutlined",
  "toggle-code": "InlineCodeOutlined",
  "toggle-link": "GlobalLinkOutlined",
  "ai-edit": "AiEditOutlined",
  "font-size": "FontSizeOutlined",
  "border-color": "BorderColorOutlined",
  "insert-unordered-list": "DisorderListOutlined",
  "insert-ordered-list": "OrderListOutlined",
  "insert-task-list": "TodoOutlined",
  "insert-quote": "FormatQuoteOutlined",
  "insert-code-block": "CodeblockOutlined",
  "insert-table": "TableGridOutlined",
  "insert-callout": "CalloutOutlined",
  "insert-html": "CodeOutlined",
  "insert-css": "CssOutlined",
  "code-copy": "CopyOutlined",
  "heading-1": "H1Outlined",
  "heading-2": "H2Outlined",
  "heading-3": "H3Outlined",
  "heading-4": "H4Outlined",
  "heading-5": "H5Outlined",
  "heading-6": "H6Outlined",
  paragraph: "FormatParagraphOutlined",
  "structure-check": "TextOutlined",
  "font-serif": "TypographyOutlined",
  "font-mono": "TypographyOutlined",
  "font-sans": "TypographyOutlined",
  "font-clear": "TypographyOutlined",
  "color-red": "FontcolorOutlined",
  "color-blue": "FontcolorOutlined",
  "color-green": "FontcolorOutlined",
  "color-orange": "FontcolorOutlined",
  "color-purple": "FontcolorOutlined",
  "color-yellow": "FontcolorOutlined",
  "color-cyan": "FontcolorOutlined",
  "color-clear": "FontcolorOutlined",
  "bg-red": "StyleSetOutlined",
  "bg-blue": "StyleSetOutlined",
  "bg-green": "StyleSetOutlined",
  "bg-orange": "StyleSetOutlined",
  "bg-purple": "StyleSetOutlined",
  "bg-yellow": "StyleSetOutlined",
  "bg-cyan": "StyleSetOutlined",
  "bg-gray": "StyleSetOutlined",
  "bg-darkred": "StyleSetOutlined",
  "bg-brown": "StyleSetOutlined",
  "bg-olive": "StyleSetOutlined",
  "bg-darkgreen": "StyleSetOutlined",
  "bg-navy": "StyleSetOutlined",
  "bg-indigo": "StyleSetOutlined",
  "bg-slate": "StyleSetOutlined",
  "bg-clear": "StyleSetOutlined",
  "color-reset": "StyleSetOutlined",
  "align-left": "AlignLeftOutlined",
  "align-center": "AlignCenterOutlined",
  "align-right": "AlignRightOutlined",
  "align-clear": "AlignClearOutlined",
  "col-1": "DocColumnsOutlined",
  "col-2": "DocColumnsOutlined",
  "col-3": "DocColumnsOutlined",
  "col-4": "DocColumnsOutlined",
  "col-5": "DocColumnsOutlined",
  "col-clear": "DocColumnsOutlined",
  "turn-into-h1": "H1Outlined",
  "turn-into-h2": "H2Outlined",
  "turn-into-h3": "H3Outlined",
  "turn-into-h4": "H4Outlined",
  "turn-into-h5": "H5Outlined",
  "turn-into-h6": "H6Outlined",
  "turn-into-paragraph": "FormatParagraphOutlined",
  "turn-into-list": "DisorderListOutlined",
  "turn-into-task": "TodoOutlined",
  "turn-into-quote": "FormatQuoteOutlined",
  "turn-into-code": "CodeblockOutlined",
  "turn-into-callout": "CalloutOutlined",
  "turn-into-table": "TableGridOutlined",
  delete: "DeleteTrashOutlined",
  duplicate: "CopyOutlined",
  "move-up": "ArrowUpwardOutlined",
  "move-down": "ArrowDownwardOutlined",
};

/**
 * Resolve the icon NAME for a command, in priority order: an explicit name that
 * is registered, then the SSOT map. `null` means "no icon — caller may print a
 * label".
 */
export function resolveIconName(
  commandId: string,
  declared?: string,
): string | null {
  if (declared && hasIcon(declared)) return declared;
  const mapped = COMMAND_ICON_NAME[commandId];
  if (mapped && hasIcon(mapped)) return mapped;
  return null;
}

/**
 * Fill `el` with the resolved SVG icon. Returns false when nothing was
 * rendered (caller decides the text fallback).
 */
export function renderIconInto(
  el: HTMLElement,
  commandId: string,
  declared?: string,
): boolean {
  const name = resolveIconName(commandId, declared);
  if (!name) return false;
  el.replaceChildren(renderIcon(name));
  return true;
}

/** Known icon names — used as a fallback for unmapped names. */
const FALLBACK_ICON_NAME = "DragHandleOutlined";

/**
 * Icon shown on the block handle before a block type is resolved (and for
 * paragraph/front-matter). Mirrors `blockHandleIcon`'s default so the
 * pre-hover handle and a paragraph hover read as the same affordance.
 */
export const HANDLE_DEFAULT_ICON = FALLBACK_ICON_NAME;

/**
 * Build an `<svg data-icon="name" viewBox="0 0 24 24" fill="currentColor">`
 * element for the given icon name. Always sets the data-icon attribute to
 * `name` (even if the name is not in the registry, so the contract attribute
 * is stable); falls back to the drag-handle paths when the name is unknown.
 */
export function renderIcon(name: string): SVGSVGElement {
  const def = ICON_REGISTRY[name] ?? ICON_REGISTRY[FALLBACK_ICON_NAME];
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("data-icon", name);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  svg.style.width = ICON_SIZE_PX;
  svg.style.height = ICON_SIZE_PX;
  svg.style.flexShrink = "0";
  svg.style.display = "block";

  if (def.kind === "text") {
    const text = document.createElementNS(SVG_NS, "text");
    text.setAttribute("x", "12");
    text.setAttribute("y", "18");
    text.setAttribute("text-anchor", "middle");
    // 16px 的槽位里，字形要填满 24 视野才有与路径图标相当的光学尺寸：
    // 11/13 只有约 7px，块菜单里读作「没图标」（#484）。
    text.setAttribute(
      "font-size",
      def.weight && def.weight >= 700 ? "18" : "17",
    );
    if (def.weight) text.setAttribute("font-weight", String(def.weight));
    text.textContent = def.label;
    svg.appendChild(text);
  } else {
    for (const d of def.paths) {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      if (def.stroke) {
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "currentColor");
        path.setAttribute("stroke-width", "1.7");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
      }
      svg.appendChild(path);
    }
  }
  return svg;
}

/**
 * Action/convert → icon-name maps — the single source of truth for the
 * block-handle menu. Kept here (not in block-handle-dom) so the icon
 * vocabulary has one home; block-handle-dom imports the names it needs.
 */

/** Icon name for a 转换为 menu row targeting a heading level or paragraph. */
export const CONVERT_ICON_NAME: Record<string, string> = {
  h1: "H1Outlined",
  h2: "H2Outlined",
  h3: "H3Outlined",
  h4: "H4Outlined",
  h5: "H5Outlined",
  h6: "H6Outlined",
  paragraph: "FormatParagraphOutlined",
  ordered: "OrderListOutlined",
  bullet: "DisorderListOutlined",
  todo: "TodoOutlined",
  code: "CodeblockOutlined",
  quote: "FormatQuoteOutlined",
  callout: "CalloutOutlined",
};

/** Icon name for a structural action (move/duplicate/delete). */
export const ACTION_ICON_NAME: Record<
  "move-up" | "move-down" | "duplicate" | "delete",
  string
> = {
  "move-up": "ArrowUpwardOutlined",
  "move-down": "ArrowDownwardOutlined",
  // Same vocabulary as COMMAND_ICON_NAME: one delete icon, one copy icon (#484).
  duplicate: "CopyOutlined",
  delete: "DeleteTrashOutlined",
};

/** True when `name` is a registry icon (so a toolbar option can render an SVG). */
export function hasIcon(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(ICON_REGISTRY, name);
}

/** Icon name for the empty-line "+" affordance. */
export const ADD_ICON_NAME = "AddOutlined";
