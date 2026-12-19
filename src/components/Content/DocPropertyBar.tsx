import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { activateLocalContext } from "../../lib/shortcuts";
import { joinStemExt, splitStemExt, stripDocExt } from "../../lib/pathName";
import {
  fileBaseName,
  fileDirName,
  resolveFilePath,
  toRelativePath,
} from "../../lib/fileFieldPaths";
import type { EditorMode } from "../../types";
import {
  isManagedDateKey,
  managedDateDisplay,
  mergeManagedDates,
  coerceFrontmatterValue,
  dedupeLinks,
  dedupeTags,
  dedupeValues,
  findTitleField,
  formatFrontmatterValue,
  formatLinkText,
  parseFrontmatter,
  parseLinkListText,
  parseTagListText,
  renameFrontmatterField,
  setFrontmatterField,
  tagColor,
  toListValue,
  validateFieldValue,
  moveFieldBlock,
  newDocFrontmatter,
  uniqueKey,
  writeFrontmatterOrdered,
  type FrontmatterField,
  type FrontmatterRowId,
  type FrontmatterType,
} from "../../lib/frontmatter";
import {
  applyTemplate,
  BUILTIN_PROP_TEMPLATES,
  type PropTemplateConfig,
} from "../../lib/propTemplates";
import { readDocFieldTypes, writeDocFieldTypes } from "../../lib/docFieldTypes";
import { PROP_FIELD_TYPES, propFieldIcon } from "../../lib/propFieldTypes";
import {
  decodeFieldSelection,
  encodeFieldSelection,
  getFieldSelection,
  setFieldSelection,
  type DocPropertyClipboardPayload,
} from "../../lib/docPropertyClipboard";
import { getFileInfo } from "../../lib/fileInfo";
import { getPanelEditorView } from "../../editors/editorRef";
import { flushTabContent } from "../../editors/contentSync";
import { log } from "../../utils/log";
import { isTauriEnv } from "../../utils/tauri";
import { useEditorStore } from "../../stores/editorStore";
import {
  hasManualCollapsedChoice,
  useDocPropertyPanelStore,
} from "../../stores/docPropertyPanel";
import { useStore } from "../../stores/index";
import Icon from "../Icon";
import type { IconName } from "../../ui/icons";
import SuggestMenu from "./SuggestMenu";
import { useAnchoredPosition } from "../../ui/primitives/useAnchoredPosition";
import {
  aDropIndicator,
  chipDragTarget,
  collectFieldOptions,
  type ChipBox,
  type DropRowBox,
} from "./docPropertyBarGeometry";
import { PANEL_CONTROL_SELECTOR } from "./docPropertyControls";

/**
 * 文档属性面板（doc-property-panel 功能一 · 首通只读）。
 *
 * 数据源 = 当前页签 `content` 实时解析（不存快照）；三模式由外层用 CSS display
 * 控制显隐，本组件保持挂载，折叠等内部状态因此不因切模式丢失。
 * 本票只读：不渲染任何编辑入口（值编辑 / 改名 / 类型菜单 / 行操作 / 增删）。
 */

const EMPTY_OVERRIDES: Record<string, FrontmatterType> = {};

let lastAppliedMode: EditorMode | null = null;
let lastAppliedDefaultsKey = "";
let lastNewDocDefault: { key: string; visible: boolean } = {
  key: "",
  visible: false,
};
/**
 * 默认显隐判定最近一次作用的 docKey，按格（panelId）隔离（#2450 / 第七轮 / #2719）。
 *
 * 提升到模块作用域：面板会因宿主切换（固定宿主 ↔ 正文流 widget）重挂载，
 * 组件内 ref 会归位导致重判，覆盖用户当次展开 / 折叠。
 * 键必须是 panelId 而非 docKey：分屏下每格各有一个 ContentArea，模块级单值
 * 会被另一格写成它的 docKey，本格据此误判「切文档」→ 按自己字段数重置对方面板
 * （#2719 真机：双击标题行，另一格面板跟着刷新）。
 */
const lastDefaultDocKeyByPanel = new Map<string, string>();
/**
 * 完全隐藏态的 hover 显现标记（#2450 / #2617）。
 *
 * 提升到模块作用域：面板会因宿主切换（固定宿主 ↔ 正文流 widget）重挂载，
 * 组件内 useState 会归位，导致「页签右键 → 添加字段」刚开板又被哨兵打回。
 * 按 docKey 隔离，切文档不串。
 */
let lastHoverRevealed: { docKey: string; value: boolean } = {
  docKey: "",
  value: false,
};
/** 新字段就地改名焦点：跨宿主重挂载（固定宿主 ↔ 正文流 widget）保留。 */
const pendingRenameByDoc = new Map<string, string | null>();

/** 手柄拖拽阈值：位移小于 5px 视为点击选中，超过才进入排序（P-4）。 */
const DRAG_THRESHOLD = 5;

/** 新字段占位键名：重名时按 `new-field-2`… 顺延（P-9 首次添加自动建块）。 */
const NEW_FIELD_KEY = "new-field";

/** 落点指示条几何（相对面板 padding box，单位 px）。 */
interface DropIndicatorGeom {
  orientation: "h" | "v";
  top: number;
  left: number | null;
  height: number | null;
}

type DropIndicator = DropIndicatorGeom & { index: number };

interface OpsBarProps {
  count: number;
  canPaste: boolean;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onUp: () => void;
  onDown: () => void;
  onDelete: () => void;
  onClear: () => void;
}

function OpsBar({
  count,
  canPaste,
  onCopy,
  onCut,
  onPaste,
  onUp,
  onDown,
  onDelete,
  onClear,
}: OpsBarProps) {
  const btn = (
    testId: string,
    icon: IconName,
    label: string,
    onClick: () => void,
    disabled = false,
    danger = false,
  ) => (
    <button
      key={testId}
      type="button"
      className={`dpb-ops-btn${danger ? " dpb-ops-btn-danger" : ""}`}
      data-testid={testId}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={14} />
    </button>
  );
  return (
    <div className="dpb-ops" data-testid="dpb-ops">
      <span className="dpb-ops-count" data-testid="dpb-ops-count">
        已选 {count} 项
      </span>
      {btn("dpb-ops-copy", "copy", "复制所选字段", onCopy)}
      {btn("dpb-ops-cut", "cut", "剪切所选字段", onCut)}
      {btn("dpb-ops-paste", "paste", "粘贴到所选行下方", onPaste, !canPaste)}
      {btn("dpb-ops-up", "arrowUp", "上移", onUp)}
      {btn("dpb-ops-down", "arrowDown", "下移", onDown)}
      {btn(
        "dpb-ops-del",
        "trash",
        "删除所选字段（标题位保留）",
        onDelete,
        false,
        true,
      )}
      {btn("dpb-ops-clear", "close", "取消选中", onClear)}
    </div>
  );
}

/** 入口可选类型：直接使用注册表全量 13 项（含「单选」，排在「开关」之前）。 */
/** 类型中文名：注册表派生 + unknown 收编态，不留第二份手写清单。 */
const TYPE_LABEL = {
  ...Object.fromEntries(PROP_FIELD_TYPES.map((t) => [t.id, t.label])),
  unknown: "未识别",
} as Record<FrontmatterType, string>;

/** 字段类型图标：注册表驱动（24×24 描边 1.7，密集档 14px，design-system §2.3）。 */
function TypeIcon({ type }: { type: FrontmatterType }) {
  return <Icon name={propFieldIcon(type)} size={18} className="dpb-ico-svg" />;
}

interface TypeSelectorProps {
  field: FrontmatterField;
  editable: boolean;
  onPick: (field: FrontmatterField, next: FrontmatterType) => void;
}

/** 字段名前的纯图标类型选择器：编辑态按钮弹八类菜单，预览态静态图标。 */
function TypeSelector({ field, editable, onPick }: TypeSelectorProps) {
  // 托管日期键强制只读：类型菜单不可打开、光标不变（P-6）。
  const enabled = editable && !isManagedDateKey(field.key);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const { pos: menuPos, ref: menuRef } = useAnchoredPosition(
    open ? anchor : null,
  );

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, menuRef]);

  const toggle = () => {
    if (!open) {
      const r = btnRef.current?.getBoundingClientRect();
      if (r) {
        setAnchor({
          x: Math.max(8, r.left),
          y: Math.min(window.innerHeight - 240, r.bottom + 4),
        });
      }
    }
    setOpen((v) => !v);
  };

  return (
    <span className="dpb-type-wrap" ref={wrapRef}>
      {enabled ? (
        <button
          ref={btnRef}
          type="button"
          className="dpb-type"
          data-testid="dpb-type"
          title={`${TYPE_LABEL[field.type]}（点击选择类型）`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={toggle}
        >
          <TypeIcon type={field.type} />
        </button>
      ) : (
        <span className="dpb-type dpb-type-ro" title={TYPE_LABEL[field.type]}>
          <TypeIcon type={field.type} />
        </span>
      )}
      {enabled &&
        open &&
        anchor &&
        createPortal(
          <span
            ref={menuRef}
            className="dpb-menu"
            data-testid="dpb-type-menu"
            role="menu"
            aria-label="选择字段类型"
            style={{ left: (menuPos ?? anchor).x, top: (menuPos ?? anchor).y }}
          >
            {PROP_FIELD_TYPES.map((t) => (
              <button
                key={t.id}
                type="button"
                role="menuitem"
                className={`dpb-menu-row${t.id === field.type ? " dpb-menu-row-cur" : ""}`}
                data-testid="dpb-type-option"
                data-type={t.id}
                aria-current={t.id === field.type}
                onClick={() => {
                  setOpen(false);
                  onPick(field, t.id);
                }}
              >
                <span className="dpb-menu-ico">
                  <TypeIcon type={t.id} />
                </span>
                {TYPE_LABEL[t.id]}
              </button>
            ))}
          </span>,
          document.body,
        )}
    </span>
  );
}

interface RenameLabelProps {
  field: FrontmatterField;
  editable: boolean;
  className: string;
  /** 返回 null 表示改名成功，否则为拦截原因。 */
  onSubmit: (fromKey: string, toKey: string) => string | null;
  /** 等于本行键名时自动进入改名聚焦（新字段创建后就地改名）。 */
  autoFocusKey?: string | null;
  onAutoFocusHandled?: (key: string) => void;
  /** 有值即把本名称单元格登记为可选中节点（#1128）。 */
  selectId?: FrontmatterRowId | null;
  selected?: boolean;
}

/** 字段名就地改名（P-6）：编辑态单击变输入，Enter / 失焦提交，托管键锁定。 */
function RenameLabel({
  field,
  editable,
  className,
  onSubmit,
  autoFocusKey = null,
  onAutoFocusHandled,
  selectId = null,
  selected = false,
}: RenameLabelProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const doneRef = useRef(false);
  const errorTimer = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const locked = isManagedDateKey(field.key);
  const renameable = editable && !locked;

  const showError = useCallback((reason: string) => {
    setError(reason);
    if (errorTimer.current !== null) window.clearTimeout(errorTimer.current);
    errorTimer.current = window.setTimeout(() => setError(null), 1500);
  }, []);

  useEffect(
    () => () => {
      if (errorTimer.current !== null) window.clearTimeout(errorTimer.current);
    },
    [],
  );

  const start = useCallback(() => {
    if (!renameable) return;
    doneRef.current = false;
    setDraft(field.key);
    setError(null);
    setEditing(true);
  }, [renameable, field.key]);

  useEffect(() => {
    if (autoFocusKey !== field.key) return;
    start();
    onAutoFocusHandled?.(field.key);
  }, [autoFocusKey, field.key, start, onAutoFocusHandled]);

  const commit = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    const next = draft.trim();
    setEditing(false);
    if (next === field.key) {
      setError(null);
      return;
    }
    if (next === "") {
      showError("字段名不能为空");
      return;
    }
    if (/[:#\r\n]/.test(next)) {
      showError("字段名不能包含 : 或 # 等字符");
      return;
    }
    const reason = onSubmit(field.key, next);
    if (reason) showError(reason);
  };

  return (
    <span
      className="dpb-label-cell"
      data-select-node={selectId != null ? String(selectId) : undefined}
    >
      {editing ? (
        <span className="dpb-rename-row">
          <input
            ref={inputRef}
            className={`dpb-input dpb-rename ${className}`}
            data-testid="dpb-rename-input"
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              } else if (e.key === "Escape") {
                doneRef.current = true;
                setEditing(false);
                setError(null);
              }
            }}
          />
          <button
            type="button"
            className="dpb-name-clear"
            data-testid="dpb-name-clear"
            title="清除字段名"
            aria-label="清除字段名"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setDraft("");
              setError(null);
              inputRef.current?.focus();
            }}
          >
            <Icon name="close" size={14} />
          </button>
        </span>
      ) : (
        <span
          className={`${className}${renameable ? " dpb-label-clickable" : ""}${selected ? " dpb-node-selected" : ""}`}
          data-testid="dpb-label"
          data-renameable={renameable ? "true" : "false"}
          // #2413：取消字段名 title 悬浮提示；改名语义由 aria-label 保留。
          aria-label={renameable ? "点击改名" : undefined}
          role={renameable ? "button" : undefined}
          tabIndex={renameable ? 0 : undefined}
          onClick={renameable ? start : undefined}
          onKeyDown={
            renameable
              ? (e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    start();
                  }
                }
              : undefined
          }
        >
          {field.key}
        </span>
      )}
      {error && (
        <span className="dpb-error" data-testid="dpb-error" role="status">
          {error}
        </span>
      )}
    </span>
  );
}

/** 联系类值的复制文案：注册表文案派生，避免第二份类型字面量清单。 */
const CONTACT_COPY_LABEL: Partial<Record<FrontmatterType, string>> = {
  url: "复制网址",
  email: "复制邮箱",
  phone: "复制电话",
};

function ValueView({
  field,
  editable = false,
  onStartEdit,
}: {
  field: FrontmatterField;
  editable?: boolean;
  onStartEdit?: () => void;
}) {
  if (field.type === "boolean") {
    const on = Boolean(field.value);
    return (
      <span
        className={`dpb-bool ${on ? "dpb-bool-on" : ""}`}
        title={on ? "已开启" : "已关闭"}
      >
        {on ? "◉" : "○"}
      </span>
    );
  }
  // 复选框（checkbox）：方形勾选，与布尔开关（◉/○）区分；只读态同样渲染。
  if (field.type === "checkbox") {
    const on = Boolean(field.value);
    return (
      <span
        className={`dpb-checkbox ${on ? "dpb-checkbox-on" : ""}`}
        title={on ? "已勾选" : "未勾选"}
      >
        {on ? "☑" : "☐"}
      </span>
    );
  }
  if (field.type === "multiselect") {
    const items = toListValue(field.value);
    if (items.length > 0) {
      return (
        <span className="dpb-tags-group" data-testid="dpb-value">
          {items.map((item, i) => {
            const name = String(item);
            return (
              <span
                className="dpb-opt-chip dpb-hash-color"
                key={`${name}-${i}`}
                data-color={tagColor(name)}
              >
                {name}
              </span>
            );
          })}
        </span>
      );
    }
  }
  const copyLabel = CONTACT_COPY_LABEL[field.type];
  if (copyLabel && field.display !== "") {
    // 链接目标：邮箱 mailto:、电话 tel:（剥离显示用的空格 / 连字符，仅留数字与 +）；
    // 网址为 http/https 时渲染为可点链接，点击经系统默认浏览器打开（#2411），
    // 非 http/https（裸域名、其它 scheme）保持纯文本可编辑。
    const isHttpUrl =
      field.type === "url" && /^https?:\/\/\S+$/i.test(field.display);
    const href =
      field.type === "email"
        ? `mailto:${field.display}`
        : field.type === "phone"
          ? `tel:${field.display.replace(/[^\d+]/g, "")}`
          : isHttpUrl
            ? field.display
            : null;
    const valueProps = {
      className: `dpb-v dpb-clamp2${editable ? " dpb-v-clickable" : ""}${
        isHttpUrl ? " dpb-url-link" : ""
      }`,
      "data-testid": isHttpUrl ? "dpb-url-link" : "dpb-value",
      // #2413：取消字段值 title 悬浮提示；完整值语义由 aria-label 保留。
      "aria-label": field.display,
      role: editable ? ("button" as const) : undefined,
      tabIndex: editable ? 0 : undefined,
      onClick: editable
        ? (e: ReactMouseEvent) => {
            e.preventDefault();
            if (isHttpUrl) {
              void invoke("open_file_external", { path: field.display }).catch(
                () => {},
              );
              return;
            }
            onStartEdit?.();
          }
        : undefined,
      onKeyDown: editable
        ? (e: ReactKeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (isHttpUrl) {
                void invoke("open_file_external", {
                  path: field.display,
                }).catch(() => {});
                return;
              }
              onStartEdit?.();
            }
          }
        : undefined,
    };
    return (
      <span
        className="dpb-contact"
        onClick={
          editable
            ? (e: ReactMouseEvent) => {
                const t = e.target as HTMLElement | null;
                if (t?.closest("a, .dpb-copy-btn")) return;
                e.preventDefault();
                onStartEdit?.();
              }
            : undefined
        }
      >
        {href ? (
          <a href={href} {...valueProps}>
            {field.display}
          </a>
        ) : (
          <span {...valueProps}>{field.display}</span>
        )}
        <button
          type="button"
          className="dpb-copy-btn"
          data-testid="dpb-copy"
          title={copyLabel}
          aria-label={copyLabel}
          onClick={() => {
            void navigator.clipboard
              ?.writeText(field.display)
              .catch(() => undefined);
          }}
        >
          <Icon name="copy" size={14} />
        </button>
      </span>
    );
  }
  return (
    <span
      className={`dpb-v dpb-text-wrap${editable ? " dpb-v-clickable" : ""}`}
      data-testid="dpb-value"
      // #2413：取消字段值 title 悬浮提示；完整值语义由 aria-label 保留。
      aria-label={field.display || undefined}
      role={editable ? "button" : undefined}
      tabIndex={editable ? 0 : undefined}
      onClick={editable ? onStartEdit : undefined}
      onKeyDown={
        editable
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onStartEdit?.();
              }
            }
          : undefined
      }
    >
      {field.display}
    </span>
  );
}

/** 进入编辑时的初始文本：数字用原值（不带千分位），日期时间用 `T` 分隔。 */
function rawForEdit(field: FrontmatterField): string {
  const v = field.value;
  if (v === null || v === undefined) return "";
  switch (field.type) {
    case "datetime":
      return String(v).replace(" ", "T");
    case "array":
      return Array.isArray(v) ? v.map((x) => String(x)).join("、") : String(v);
    default:
      return String(v);
  }
}

function splitDatetime(raw: string): { date: string; time: string } {
  const text = raw.trim();
  const full =
    /^(\d{4})[-/](\d{2})[-/](\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)$/.exec(text);
  if (full) {
    return { date: `${full[1]}-${full[2]}-${full[3]}`, time: full[4] };
  }
  const dateOnly = /^(\d{4})[-/](\d{2})[-/](\d{2})/.exec(text);
  return {
    date: dateOnly ? `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}` : "",
    time: "",
  };
}

/** 软键盘档位：数字 / 网址 / 邮箱 / 电话各自唤起对应键盘，其余不设。 */
function inputModeFor(
  type: FrontmatterType,
): "numeric" | "url" | "email" | "tel" | undefined {
  switch (type) {
    case "number":
      return "numeric";
    case "url":
      return "url";
    case "email":
      return "email";
    case "phone":
      return "tel";
    default:
      return undefined;
  }
}

const CAL_WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function localYmd(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function ymdOf(year: number, month: number, day: number): string {
  return `${year}-${pad2(month + 1)}-${pad2(day)}`;
}

interface CalCell {
  date: string;
  day: number;
}

/** 周一为首列的月历格子；月份外的空位为 null。 */
function calCells(year: number, month: number): (CalCell | null)[] {
  const offset = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: (CalCell | null)[] = [];
  for (let i = 0; i < offset; i += 1) cells.push(null);
  for (let d = 1; d <= days; d += 1) {
    cells.push({ date: ymdOf(year, month, d), day: d });
  }
  return cells;
}

function clampStep(value: number, max: number): number {
  const span = max + 1;
  return ((value % span) + span) % span;
}

/** 时分滚轮循环：23→00 / 00→23、59→00 / 00→59（#2189）。 */
function wrapStep(value: number, max: number): number {
  return clampStep(value, max);
}

// Tab 停靠点排除 `tabindex="-1"`：滚轮行与非当前日历格是 roving tabindex。
// 滚轮列（role=listbox）与底部提示是 tabindex=0 的非 button/input 元素，单独纳入。
const DPB_DT_FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), [tabindex="0"]:not(button):not(input)';

const DBLCLICK_MS = 300;
const DBLCLICK_PX = 6;

// 面板内 Tab 到边界回绕，不逃逸到编辑器（#1257：Tab 被 CM6 当缩进写入正文）。
function moveDtFocus(panel: HTMLElement, forward: boolean): void {
  const all = Array.from(panel.querySelectorAll<HTMLElement>(DPB_DT_FOCUSABLE));
  const foot = panel.querySelector(".dpb-dt-foot");
  const stops = foot
    ? [
        ...all.filter((el) => !foot.contains(el)),
        ...all.filter((el) => foot.contains(el)),
      ]
    : all;
  if (stops.length === 0) return;
  const active = document.activeElement as HTMLElement | null;
  const index = active ? stops.indexOf(active) : -1;
  let next: HTMLElement;
  if (index !== -1) {
    next = forward
      ? stops[(index + 1) % stops.length]
      : stops[(index - 1 + stops.length) % stops.length];
  } else {
    const following = active
      ? stops.find(
          (el) =>
            active.compareDocumentPosition(el) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        )
      : undefined;
    const preceding = active
      ? stops
          .slice()
          .reverse()
          .find(
            (el) =>
              el.compareDocumentPosition(active) &
              Node.DOCUMENT_POSITION_FOLLOWING,
          )
      : undefined;
    next = forward
      ? (following ?? stops[0])
      : (preceding ?? stops[stops.length - 1]);
  }
  next.focus();
}

interface TimeWheelProps {
  label: string;
  testId: string;
  value: number;
  max: number;
  onChange: (next: number) => void;
}

/** 时分滚轮列：滚动吸附、点击行选中、方向键增减；行不作为 Tab 停靠点。 */
function TimeWheel({ label, testId, value, max, onChange }: TimeWheelProps) {
  const scrollRef = useRef<HTMLSpanElement>(null);
  const valueRef = useRef(value);
  const lastPropRef = useRef(value);
  const localCommitRef = useRef<number | null>(null);
  const suppressRef = useRef(false);
  const scrollTimer = useRef<number | null>(null);
  const suppressTimer = useRef<number | null>(null);

  const span = max + 1;
  // 整段重复 5 份，滚动停在中间那份；越过相邻份时按周期平移 scrollTop，
  // 视觉内容完全一致所以无跳变，且内容无伪元素垫高处，首尾也不出现空白带。
  const copies = 5;
  const middle = 2;

  const beginSuppress = useCallback(() => {
    suppressRef.current = true;
    if (suppressTimer.current !== null)
      window.clearTimeout(suppressTimer.current);
    suppressTimer.current = window.setTimeout(() => {
      suppressRef.current = false;
      suppressTimer.current = null;
    }, 80);
  }, []);

  // 视口高被外部（关爱缩放 / 日历列测量）撑到超过一份内容（span×行高）时，
  // 物理端会铺不满而出现空白带。这里把视口收敛到不超过一份，5 份拷贝两端
  // 各一整份的余量才始终成立。
  const clampViewport = useCallback(() => {
    const el = scrollRef.current;
    if (!el || el.clientHeight === 0) return;
    const items = el.querySelectorAll<HTMLElement>("[data-dpb-wheel-item]");
    if (items.length === 0) return;
    const copyH = items[0].offsetHeight * span;
    el.style.maxHeight = el.clientHeight > copyH ? `${copyH}px` : "";
  }, [span]);

  useLayoutEffect(() => {
    clampViewport();
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(clampViewport);
    ro.observe(el);
    return () => ro.disconnect();
  }, [clampViewport]);

  const centerIndex = useCallback(
    (index: number) => {
      const el = scrollRef.current;
      if (!el || el.clientHeight === 0) return;
      const items = el.querySelectorAll<HTMLElement>("[data-dpb-wheel-item]");
      const item = items[index];
      if (!item) return;
      const top = item.offsetTop - (el.clientHeight - item.offsetHeight) / 2;
      beginSuppress();
      el.scrollTo({ top: Math.max(0, top), behavior: "auto" });
    },
    [beginSuppress],
  );

  const alignValue = useCallback(
    (next: number) => centerIndex(middle * span + next),
    [centerIndex, middle, span],
  );

  const push = useCallback(
    (next: number) => {
      if (scrollTimer.current !== null) {
        window.clearTimeout(scrollTimer.current);
        scrollTimer.current = null;
      }
      if (next === valueRef.current) {
        alignValue(next);
        return;
      }
      localCommitRef.current = next;
      alignValue(next);
      onChange(next);
    },
    [alignValue, onChange],
  );

  useEffect(
    () => () => {
      if (scrollTimer.current !== null)
        window.clearTimeout(scrollTimer.current);
      if (suppressTimer.current !== null)
        window.clearTimeout(suppressTimer.current);
    },
    [],
  );

  useEffect(() => {
    const raf = requestAnimationFrame(() => alignValue(valueRef.current));
    return () => cancelAnimationFrame(raf);
  }, [alignValue]);

  useEffect(() => {
    valueRef.current = value;
    if (lastPropRef.current === value) return;
    lastPropRef.current = value;
    // 自己发起的滚动 / 点击 / 键盘已就位，跳过二次对齐以免 23↔00 回绕时跳动。
    if (localCommitRef.current === value) {
      localCommitRef.current = null;
      return;
    }
    alignValue(value);
  }, [value, alignValue]);

  const commitNearest = useCallback(() => {
    if (suppressRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    const items = Array.from(
      el.querySelectorAll<HTMLElement>("[data-dpb-wheel-item]"),
    );
    if (items.length === 0) return;
    const center = el.scrollTop + el.clientHeight / 2;
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    items.forEach((item, index) => {
      const mid = item.offsetTop + item.offsetHeight / 2;
      const dist = Math.abs(mid - center);
      if (dist < bestDist) {
        bestDist = dist;
        best = index;
      }
    });
    const copy = Math.floor(best / span);
    if (copy !== middle) {
      const target = best + (middle - copy) * span;
      const delta = items[target].offsetTop - items[best].offsetTop;
      best = target;
      beginSuppress();
      el.scrollTop += delta;
    }
    const next = best % span;
    if (next !== valueRef.current) {
      localCommitRef.current = next;
      onChange(next);
    }
  }, [beginSuppress, middle, onChange, span]);

  return (
    <span
      ref={scrollRef}
      className="dpb-dt-wheel"
      data-testid={testId}
      role="listbox"
      aria-label={label}
      tabIndex={0}
      onScroll={() => {
        if (suppressRef.current) return;
        const el = scrollRef.current;
        if (!el) return;
        // 接近物理首尾（留两行余量）即回中段，避免停在滚不动的位置而露出
        // 空白带；回中后同一手势可继续滚到下一份，循环不会断。
        const itemH =
          el.querySelector<HTMLElement>("[data-dpb-wheel-item]")
            ?.offsetHeight ?? 0;
        const edge = itemH * 2;
        if (
          el.scrollTop <= edge ||
          el.scrollTop >= el.scrollHeight - el.clientHeight - edge
        ) {
          alignValue(valueRef.current);
          return;
        }
        if (scrollTimer.current !== null)
          window.clearTimeout(scrollTimer.current);
        scrollTimer.current = window.setTimeout(() => {
          scrollTimer.current = null;
          commitNearest();
        }, 90);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowRight") {
          e.preventDefault();
          push(wrapStep(value + 1, max));
        } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
          e.preventDefault();
          push(wrapStep(value - 1, max));
        }
      }}
    >
      {Array.from({ length: span * copies }, (_, index) => {
        const i = index % span;
        const primary = Math.floor(index / span) === middle;
        const selected = primary && i === value;
        return (
          <button
            key={index}
            type="button"
            tabIndex={-1}
            data-dpb-wheel-item=""
            data-testid={primary ? `${testId}-item` : undefined}
            data-value={pad2(i)}
            className={`dpb-dt-wheel-item${selected ? " dpb-dt-wheel-sel" : ""}`}
            aria-selected={selected}
            onClick={() => push(i)}
          >
            {pad2(i)}
          </button>
        );
      })}
    </span>
  );
}

interface DatetimeEditorProps {
  field: FrontmatterField;
  editable: boolean;
  onCommit: (key: string, value: unknown) => void;
}

/**
 * 日期时间值编辑器：单一 popover 面板（月历网格 + 时分滚轮）。
 * 面板内操作只改内部状态，Enter / 失焦 / 点击外部才提交（沿用 onBlur 链路）。
 */
function DatetimeEditor({ field, editable, onCommit }: DatetimeEditorProps) {
  const dateOnly = field.type === "date";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [cal, setCal] = useState({ year: 0, month: 0 });
  const [view, setView] = useState<"day" | "month" | "year">("day");
  const [yearPage, setYearPage] = useState(0);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const slotRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const skipInputFocusRef = useRef(false);
  const doneRef = useRef(false);
  const pointerInsideRef = useRef(false);
  const lastDownRef = useRef<{ t: number; x: number; y: number } | null>(null);
  const calRef = useRef<HTMLSpanElement>(null);
  const [wheelH, setWheelH] = useState<number | null>(null);

  const errorTimer = useRef<number | null>(null);
  const latest = useRef({ draft: "", touched: false });
  latest.current = { draft, touched };
  const parsedDraft = splitDatetime(draft);
  const datePart = parsedDraft.date;
  const timePart = parsedDraft.time ? parsedDraft.time.slice(0, 5) : "00:00";
  const { pos, ref: panelRef } = useAnchoredPosition(
    editing && anchor ? anchor : null,
  );
  const panelNodeRef = useRef<HTMLElement | null>(null);
  panelNodeRef.current = panelRef.current;

  useEffect(
    () => () => {
      if (errorTimer.current !== null) window.clearTimeout(errorTimer.current);
    },
    [],
  );

  const restoreFocus = () => {
    requestAnimationFrame(() => {
      const el = slotRef.current?.querySelector(
        '[data-testid="dpb-value"]',
      ) as HTMLElement | null;
      el?.focus();
    });
  };

  const finish = useCallback(
    (mode: "commit" | "cancel") => {
      if (doneRef.current) return;
      doneRef.current = true;
      const { draft: nextDraft, touched: tc } = latest.current;
      setEditing(false);
      if (mode === "cancel" || !tc) {
        setError(null);
        restoreFocus();
        return;
      }
      const result = validateFieldValue(
        dateOnly ? "date" : "datetime",
        nextDraft,
      );
      if (!result.ok) {
        setError(result.reason);
        restoreFocus();
        return;
      }
      setError(null);
      onCommit(field.key, result.value);
      restoreFocus();
    },
    [dateOnly, field.key, onCommit],
  );

  const finishRef = useRef(finish);
  finishRef.current = finish;

  useEffect(() => {
    if (!editing) return;
    if (skipInputFocusRef.current) {
      skipInputFocusRef.current = false;
      return;
    }
    inputRef.current?.focus();
  }, [editing]);

  useEffect(() => {
    if (!editing) return;
    const el = calRef.current;
    if (!el) return;
    // 用布局高度（offsetHeight）而非 getBoundingClientRect：面板在关爱缩放下
    // 由父级 CSS scale 缩放，rect 返回的是已缩放高度，写进 px token 会被再缩放
    // 一次（#2334 大档滚轮远长于日历）。offsetHeight 不受 scale 影响。
    const update = () => setWheelH(el.offsetHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [editing]);

  useEffect(() => {
    if (!editing) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node | null;
      // 面板已 portal 到 body（#1652）：wrapRef 不再是面板祖先，需单独判定。
      if (t && wrapRef.current?.contains(t)) return;
      if (t && panelRef.current?.contains(t)) return;
      finishRef.current(latest.current.touched ? "commit" : "cancel");
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [editing, panelRef]);

  // 面板已 portal 到 body：点过日历 / 滚轮 / 今天 / 清除后焦点在面板控件上，
  // Esc 不再冒泡到 .dpb-dt-editor 包装器，故在 document 捕获层兜底（#2189）。
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const t = e.target as Node | null;
      if (t && wrapRef.current?.contains(t)) return;
      if (t && panelNodeRef.current?.contains(t)) {
        e.preventDefault();
        e.stopPropagation();
        finishRef.current("cancel");
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [editing]);

  // 面板已 portal 到 body（#1652）：锚点取自 .dpb-panel 内（zoom 容器），
  // 倍率变化会让槽位移动而面板留在原地，故跟随 --pane-scale-factor 重测。
  useEffect(() => {
    if (!editing) return;
    const remeasure = () => {
      // 编辑态锚定可见输入框（.dpb-dt-editor），不是外层 slot：字号变大后
      // slot 的 inline 行盒会让槽底比输入框底低约 2px，面板会多出这段间隙。
      const el = wrapRef.current ?? slotRef.current;
      const r = el?.getBoundingClientRect();
      if (!r) return;
      setAnchor({ x: Math.max(8, r.left), y: r.bottom + 4 });
    };
    remeasure();
    const root = document.documentElement;
    const observer = new MutationObserver(remeasure);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["data-pane-scale-active", "style"],
    });
    return () => observer.disconnect();
  }, [editing]);

  const start = () => {
    if (!editable) return;
    const raw = rawForEdit(field);
    const now = new Date();
    const parsed = splitDatetime(raw);
    const date = parsed.date || localYmd(now);
    const [y, m] = date.split("-").map(Number);
    const initialDraft =
      raw ||
      (dateOnly
        ? date
        : `${date}T${pad2(now.getHours())}:${pad2(now.getMinutes())}`);
    setDraft(initialDraft);
    setCal({ year: y, month: m - 1 });
    setYearPage(Math.floor(y / 12) * 12);
    setView("day");
    setTouched(false);
    setError(null);
    doneRef.current = false;
    skipInputFocusRef.current = false;
    const r = slotRef.current?.getBoundingClientRect();
    // 锚点只给初值，夹取交给 useAnchoredPosition 按面板实测尺寸算（#1652）。
    setAnchor(r ? { x: Math.max(8, r.left), y: r.bottom + 4 } : null);
    setEditing(true);
  };

  const focusPicker = () => {
    skipInputFocusRef.current = true;
    const panel = panelRef.current;
    if (!panel) return;
    if (dateOnly) {
      const selected = datePart
        ? panel.querySelector<HTMLElement>(
            `[data-testid="dpb-cal-day"][data-date="${datePart}"]`,
          )
        : null;
      const target =
        selected ??
        panel.querySelector<HTMLElement>('[data-testid="dpb-cal-day"]');
      target?.focus();
      return;
    }
    panel.querySelector<HTMLElement>('[data-testid="dpb-time-hour"]')?.focus();
  };

  const onSlotPointerDown = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const target = e.target as Node | null;
    if (target && panelRef.current?.contains(target)) {
      lastDownRef.current = null;
      return;
    }
    const now = Date.now();
    const prev = lastDownRef.current;
    lastDownRef.current = { t: now, x: e.clientX, y: e.clientY };
    if (
      editing &&
      prev &&
      now - prev.t <= DBLCLICK_MS &&
      Math.abs(e.clientX - prev.x) <= DBLCLICK_PX &&
      Math.abs(e.clientY - prev.y) <= DBLCLICK_PX
    ) {
      e.preventDefault();
      skipInputFocusRef.current = true;
      focusPicker();
    }
  };

  const hour = Number(timePart.slice(0, 2)) || 0;
  const minute = Number(timePart.slice(3, 5)) || 0;
  const cells = editing ? calCells(cal.year, cal.month) : [];
  const focusDate =
    datePart && datePart.startsWith(`${cal.year}-${pad2(cal.month + 1)}`)
      ? datePart
      : ymdOf(cal.year, cal.month, 1);

  const composeDraft = (date: string, time: string) =>
    dateOnly ? date : `${date}T${time}`;

  // 日期字段的显式选择（日格 / 今天）立即提交：先写同步快照，再走唯一出口，
  // 让随后的 blur / 外部 pointerdown 读到新值且被 doneRef 挡住（D4）。
  const commitNow = (value: string) => {
    latest.current = { draft: value, touched: true };
    setDraft(value);
    setTouched(true);
    finishRef.current("commit");
  };

  const pickDay = (date: string) => {
    if (dateOnly) {
      commitNow(date);
      return;
    }
    setDraft(`${date}T${timePart}`);
    setTouched(true);
  };

  const shiftMonth = (delta: number) => {
    const d = new Date(Date.UTC(cal.year, cal.month + delta, 1));
    setCal({ year: d.getUTCFullYear(), month: d.getUTCMonth() });
  };

  const shiftPeriod = (delta: number) => {
    if (view === "day") shiftMonth(delta);
    else if (view === "month") setCal({ ...cal, year: cal.year + delta });
    else setYearPage(yearPage + delta * 12);
  };

  const moveDay = (deltaDays: number) => {
    const [y, m, d] = focusDate.split("-").map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + deltaDays));
    const date = ymdOf(
      next.getUTCFullYear(),
      next.getUTCMonth(),
      next.getUTCDate(),
    );
    setCal({ year: next.getUTCFullYear(), month: next.getUTCMonth() });
    setDraft(composeDraft(date, timePart));
    setTouched(true);
    requestAnimationFrame(() => {
      wrapRef.current
        ?.querySelector<HTMLElement>(
          `[data-testid="dpb-cal-day"][data-date="${date}"]`,
        )
        ?.focus();
    });
  };

  const changeHour = (h: number) => {
    const date = datePart || localYmd(new Date());
    setDraft(composeDraft(date, `${pad2(h)}:${pad2(minute)}`));
    setTouched(true);
  };

  const changeMinute = (m: number) => {
    const date = datePart || localYmd(new Date());
    setDraft(composeDraft(date, `${pad2(hour)}:${pad2(m)}`));
    setTouched(true);
  };

  const pickToday = () => {
    const now = new Date();
    const date = localYmd(now);
    const value = composeDraft(
      date,
      `${pad2(now.getHours())}:${pad2(now.getMinutes())}`,
    );
    if (dateOnly) {
      commitNow(value);
      return;
    }
    setDraft(value);
    setCal({ year: now.getFullYear(), month: now.getMonth() });
    setYearPage(Math.floor(now.getFullYear() / 12) * 12);
    setView("day");
    setTouched(true);
  };

  const clearNow = () => {
    latest.current = { draft: "", touched: true };
    setDraft("");
    setTouched(true);
    finishRef.current("commit");
  };

  if (!editing) {
    return (
      <span
        className="dpb-value-slot"
        ref={slotRef}
        onPointerDown={onSlotPointerDown}
      >
        <ValueView field={field} editable={editable} onStartEdit={start} />
        {error && (
          <span className="dpb-error" data-testid="dpb-error" role="status">
            {error}
          </span>
        )}
      </span>
    );
  }

  return (
    <span
      className="dpb-value-slot"
      ref={slotRef}
      onPointerDown={onSlotPointerDown}
    >
      <span
        ref={wrapRef}
        className="dpb-dt-editor"
        data-testid="dpb-datetime-editor"
        onPointerDown={() => {
          pointerInsideRef.current = true;
        }}
        onBlur={(e) => {
          const wrap = wrapRef.current;
          if (!wrap) return;
          const next = e.relatedTarget as Node | null;
          if (next && wrap.contains(next)) return;
          if (next && panelRef.current?.contains(next)) return;
          if (pointerInsideRef.current) {
            pointerInsideRef.current = false;
            return;
          }
          finishRef.current(latest.current.touched ? "commit" : "cancel");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            finishRef.current(latest.current.touched ? "commit" : "cancel");
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            finishRef.current("cancel");
          } else if (e.key === "Tab") {
            e.preventDefault();
            e.stopPropagation();
            if (panelRef.current) moveDtFocus(panelRef.current, !e.shiftKey);
          }
        }}
      >
        <input
          ref={inputRef}
          className="dpb-input dpb-dt-input"
          data-testid="dpb-datetime-input"
          type="text"
          aria-label={dateOnly ? "日期" : "日期时间"}
          placeholder={dateOnly ? "YYYY-MM-DD" : "YYYY-MM-DD HH:mm"}
          value={draft}
          style={{
            width: `${Math.max(draft.length + 2, dateOnly ? 12 : 18)}ch`,
          }}
          onChange={(e) => {
            setDraft(e.target.value);
            setTouched(true);
          }}
        />
        {createPortal(
          <span
            ref={panelRef}
            className="dpb-menu dpb-dt-panel"
            data-testid="dpb-datetime-panel"
            role="dialog"
            aria-label={dateOnly ? "日期选择" : "日期时间选择"}
            onPointerDown={() => {
              pointerInsideRef.current = true;
            }}
            onKeyDown={(e) => {
              if (e.key === "Tab") {
                e.preventDefault();
                e.stopPropagation();
                moveDtFocus(e.currentTarget as HTMLElement, !e.shiftKey);
                return;
              }
              if (e.key !== "Escape") return;
              e.preventDefault();
              e.stopPropagation();
              finishRef.current("cancel");
            }}
            style={
              {
                left: (pos ?? anchor ?? { x: 0, y: 0 }).x,
                top: (pos ?? anchor ?? { x: 0, y: 0 }).y,
                "--dpb-dt-wheel-h": wheelH ? `${wheelH}px` : undefined,
              } as React.CSSProperties
            }
          >
            <span className="dpb-dt-main">
              <span className="dpb-dt-cal-col" ref={calRef}>
                <span className="dpb-dt-head">
                  <button
                    type="button"
                    className="dpb-dt-nav"
                    data-testid="dpb-cal-prev"
                    aria-label={
                      view === "day"
                        ? "上一月"
                        : view === "month"
                          ? "上一年"
                          : "上一页"
                    }
                    onClick={() => shiftPeriod(-1)}
                  >
                    <Icon name="chevronLeft" size={14} />
                  </button>
                  <span className="dpb-dt-head-mid">
                    <button
                      type="button"
                      className="dpb-dt-title-btn"
                      data-testid="dpb-cal-year"
                      onClick={() => {
                        setYearPage(Math.floor(cal.year / 12) * 12);
                        setView("year");
                      }}
                    >
                      {view === "year"
                        ? `${yearPage}–${yearPage + 11}`
                        : cal.year}
                      年
                    </button>
                    {view !== "year" && (
                      <button
                        type="button"
                        className="dpb-dt-title-btn"
                        data-testid="dpb-cal-month"
                        onClick={() => setView("month")}
                      >
                        {cal.month + 1}月
                      </button>
                    )}
                  </span>
                  <button
                    type="button"
                    className="dpb-dt-nav"
                    data-testid="dpb-cal-next"
                    aria-label={
                      view === "day"
                        ? "下一月"
                        : view === "month"
                          ? "下一年"
                          : "下一页"
                    }
                    onClick={() => shiftPeriod(1)}
                  >
                    <Icon name="chevronRight" size={14} />
                  </button>
                </span>
                {view === "day" ? (
                  <span
                    className="dpb-dt-grid"
                    data-testid="dpb-cal-grid"
                    onKeyDown={(e) => {
                      if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        moveDay(-1);
                      } else if (e.key === "ArrowRight") {
                        e.preventDefault();
                        moveDay(1);
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        moveDay(-7);
                      } else if (e.key === "ArrowDown") {
                        e.preventDefault();
                        moveDay(7);
                      }
                    }}
                  >
                    {CAL_WEEKDAYS.map((w) => (
                      <span key={w} className="dpb-dt-wd">
                        {w}
                      </span>
                    ))}
                    {cells.map((cell, i) =>
                      cell === null ? (
                        <span
                          key={`blank-${i}`}
                          className="dpb-dt-cell dpb-dt-blank"
                        />
                      ) : (
                        <button
                          key={cell.date}
                          type="button"
                          className={`dpb-dt-cell${
                            cell.date === datePart ? " dpb-dt-cell-sel" : ""
                          }`}
                          data-testid="dpb-cal-day"
                          data-date={cell.date}
                          aria-pressed={cell.date === datePart}
                          autoFocus={cell.date === focusDate}
                          tabIndex={cell.date === focusDate ? 0 : -1}
                          onClick={() => pickDay(cell.date)}
                        >
                          {cell.day}
                        </button>
                      ),
                    )}
                  </span>
                ) : view === "month" ? (
                  <span className="dpb-dt-views" data-testid="dpb-cal-months">
                    {Array.from({ length: 12 }, (_, i) => (
                      <button
                        key={i}
                        type="button"
                        className={`dpb-dt-cell${
                          i === cal.month ? " dpb-dt-cell-sel" : ""
                        }`}
                        data-testid="dpb-cal-month-cell"
                        aria-pressed={i === cal.month}
                        onClick={() => {
                          setCal({ year: cal.year, month: i });
                          setView("day");
                        }}
                      >
                        {i + 1}月
                      </button>
                    ))}
                  </span>
                ) : (
                  <span className="dpb-dt-views" data-testid="dpb-cal-years">
                    {Array.from({ length: 12 }, (_, i) => {
                      const y = yearPage + i;
                      return (
                        <button
                          key={y}
                          type="button"
                          className={`dpb-dt-cell${
                            y === cal.year ? " dpb-dt-cell-sel" : ""
                          }`}
                          data-testid="dpb-cal-year-cell"
                          aria-pressed={y === cal.year}
                          onClick={() => {
                            setCal({ year: y, month: cal.month });
                            setYearPage(Math.floor(y / 12) * 12);
                            setView("month");
                          }}
                        >
                          {y}
                        </button>
                      );
                    })}
                  </span>
                )}
                <span className="dpb-dt-foot">
                  <span className="dpb-dt-foot-btns">
                    <button
                      type="button"
                      className="dpb-dt-today dpb-dt-clear"
                      data-testid="dpb-dt-clear"
                      onClick={clearNow}
                    >
                      清除
                    </button>
                    <button
                      type="button"
                      className="dpb-dt-today"
                      data-testid="dpb-cal-today"
                      onClick={pickToday}
                    >
                      今天
                    </button>
                  </span>
                </span>
              </span>
              {!dateOnly && (
                <span className="dpb-dt-time">
                  <TimeWheel
                    label="小时"
                    testId="dpb-time-hour"
                    value={hour}
                    max={23}
                    onChange={changeHour}
                  />
                  <TimeWheel
                    label="分钟"
                    testId="dpb-time-minute"
                    value={minute}
                    max={59}
                    onChange={changeMinute}
                  />
                </span>
              )}
            </span>
          </span>,
          document.body,
        )}
      </span>
      {error && (
        <span className="dpb-error" data-testid="dpb-error" role="status">
          {error}
        </span>
      )}
    </span>
  );
}

interface ValueEditorProps {
  field: FrontmatterField;
  editable: boolean;
  onCommit: (key: string, value: unknown) => void;
}

function ValueEditor({ field, editable, onCommit }: ValueEditorProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const errorTimer = useRef<number | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  // 文本类值一律走多行文本域：进入编辑即 white-space: pre-wrap + 自动增高，
  // 首次超宽就换行（修「须先按回车才换行」缺陷）。
  const multiline = field.type === "text" || field.type === "unknown";

  /** 文本域高度随内容自适应（auto-resize）：先收口到一行再撑到内容高。 */
  const autoresize = useCallback(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  useLayoutEffect(() => {
    if (editing && multiline) autoresize();
  }, [editing, multiline, draft, autoresize]);

  const startEdit = () => {
    if (!editable) return;
    const raw = rawForEdit(field);
    setDraft(raw);
    setError(null);
    setEditing(true);
  };

  const cancel = () => {
    setEditing(false);
    setDraft(rawForEdit(field));
    setError(null);
  };

  const showError = useCallback((reason: string) => {
    setError(reason);
    if (errorTimer.current !== null) window.clearTimeout(errorTimer.current);
    errorTimer.current = window.setTimeout(() => setError(null), 1500);
  }, []);

  useEffect(
    () => () => {
      if (errorTimer.current !== null) window.clearTimeout(errorTimer.current);
    },
    [],
  );

  const commit = () => {
    const result = validateFieldValue(field.type, draft);
    setEditing(false);
    if (!result.ok) {
      setDraft(rawForEdit(field));
      showError(result.reason);
      return;
    }
    setError(null);
    onCommit(field.key, result.value);
  };

  if (field.type === "boolean") {
    if (!editable) return <ValueView field={field} />;
    const on = Boolean(field.value);
    return (
      <button
        type="button"
        className={`dpb-switch${on ? " dpb-switch-on" : ""}`}
        data-testid="dpb-value"
        role="switch"
        aria-checked={on}
        aria-label={on ? "布尔值 已开启" : "布尔值 已关闭"}
        title={on ? "已开启" : "已关闭"}
        onClick={() => onCommit(field.key, !on)}
      >
        {on ? "◉" : "○"}
      </button>
    );
  }

  if (field.type === "checkbox") {
    if (!editable) return <ValueView field={field} />;
    const on = Boolean(field.value);
    return (
      <button
        type="button"
        className={`dpb-checkbox${on ? " dpb-checkbox-on" : ""}`}
        data-testid="dpb-value"
        role="checkbox"
        aria-checked={on}
        aria-label={on ? "复选框 已勾选" : "复选框 未勾选"}
        title={on ? "已勾选" : "未勾选"}
        onClick={() => onCommit(field.key, !on)}
      >
        {on ? "☑" : "☐"}
      </button>
    );
  }

  if (editing) {
    const shared = {
      value: draft,
      onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        setDraft(e.target.value),
      onBlur: commit,
    };
    if (multiline) {
      return (
        <textarea
          ref={areaRef}
          className="dpb-input dpb-textarea"
          data-testid="dpb-input"
          data-field-type={field.type}
          rows={1}
          autoFocus
          {...shared}
          onKeyDown={(e) => {
            // Enter 提交、Shift+Enter 换行：既保留既有 Enter 提交语义，
            // 又让多行文本域可插入换行。
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              cancel();
            }
          }}
        />
      );
    }
    const inputType = field.type === "date" ? "date" : "text";
    return (
      <input
        className="dpb-input"
        data-testid="dpb-input"
        data-field-type={field.type}
        type={inputType}
        inputMode={inputModeFor(field.type)}
        autoFocus
        {...shared}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            cancel();
          }
        }}
      />
    );
  }

  return (
    <>
      <ValueView field={field} editable={editable} onStartEdit={startEdit} />
      {error && (
        <span className="dpb-error" data-testid="dpb-error" role="status">
          {error}
        </span>
      )}
    </>
  );
}

function TagIcon() {
  return (
    <svg
      className="dpb-tag-ico"
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20.59 13.41 12 22 2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <line x1="7" y1="7" x2="7.01" y2="7" />
    </svg>
  );
}

function TagsValue({
  field,
  selected = false,
}: {
  field: FrontmatterField;
  selected?: boolean;
}) {
  const tags = toListValue(field.value);
  if (tags.length === 0) return <ValueView field={field} />;
  return (
    <span className="dpb-tags-group" data-select-node="tags">
      {tags.map((tag, i) => {
        const name = String(tag);
        return (
          <span
            className={`dpb-tag dpb-hash-color${selected ? " dpb-node-selected" : ""}`}
            key={`${name}-${i}`}
            data-color={tagColor(name)}
          >
            <TagIcon />
            {name}
          </span>
        );
      })}
    </span>
  );
}

function fileNameOf(path: string | null, fallback: string): string {
  if (path) {
    const parts = path.split("/");
    const last = parts[parts.length - 1];
    if (last) return last;
  }
  return fallback;
}

function menuAnchorOf(el: HTMLElement | null): { x: number; y: number } | null {
  const r = el?.getBoundingClientRect();
  if (!r) return null;
  return {
    x: Math.max(8, r.left),
    y: Math.min(window.innerHeight - 200, r.bottom + 4),
  };
}

interface EditorProps {
  field: FrontmatterField;
  onCommit: (key: string, value: unknown) => void;
}

/** chip 拖动排序：5px 阈值；删除 / 改名按钮不启动拖动（P-5 / D7）。 */
function useChipReorder(items: string[], onCommit: (next: string[]) => void) {
  return useCallback(
    (from: number) => (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest(".dpb-chip-x, .dpb-tag-x, .dpb-tag-name")) return;
      const host = target?.closest("[data-dpb-chips]") as HTMLElement | null;
      if (!host) return;
      const boxes: ChipBox[] = Array.from(
        host.querySelectorAll<HTMLElement>("[data-chip-index]"),
      ).map((el) => {
        const r = el.getBoundingClientRect();
        return {
          index: Number(el.getAttribute("data-chip-index")),
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
        };
      });
      const startX = e.clientX;
      const startY = e.clientY;
      let started = false;
      let pos = from;

      const onMove = (ev: PointerEvent) => {
        if (!started) {
          if (
            Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) <
            DRAG_THRESHOLD
          ) {
            return;
          }
          started = true;
        }
        pos = chipDragTarget(boxes, ev.clientX, ev.clientY);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        if (!started || pos === from) return;
        const next = items.filter((_, i) => i !== from);
        next.splice(pos > from ? pos - 1 : pos, 0, items[from]);
        onCommit(next);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [items, onCommit],
  );
}

/** 非编辑态的 chip 值区：点击 / Enter / Space 进入编辑态（D7）。 */
function ChipValueArea({
  guardSelector,
  onStartEdit,
  hint = "点击编辑",
  children,
}: {
  guardSelector: string;
  onStartEdit: () => void;
  /** 多选值区已有「选择已有选项」下拉，传 null 时不渲染悬浮提示。 */
  hint?: string | null;
  children: ReactNode;
}) {
  return (
    <span
      className="dpb-chip-edit"
      data-testid="dpb-chip-value"
      role="button"
      tabIndex={0}
      title={hint ?? undefined}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest(guardSelector)) return;
        onStartEdit();
      }}
      onKeyDown={(e) => {
        // 子控件（改名输入 / 胶囊按钮）自身处理 Enter / Space，避免冒泡成「进入编辑态」
        if (e.currentTarget !== e.target) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onStartEdit();
        }
      }}
    >
      {children}
    </span>
  );
}

/** 列表值编辑（array）：`[[` 弹文档菜单、chip 可移除 / 拖动排序、按需输入（P-3 / D7）。 */
function LinkListEditor({ field, onCommit }: EditorProps) {
  const tabs = useStore((s) => s.tabs);
  const items = toListValue(field.value);
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const commit = (next: string[]) => {
    const merged = dedupeLinks(next);
    if (
      merged.length === items.length &&
      merged.every((v, i) => v === items[i])
    ) {
      return;
    }
    onCommit(field.key, merged);
  };

  const reorder = useChipReorder(items, commit);

  const docNames = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const tab of Object.values(tabs)) {
      const name = fileNameOf(tab.path, tab.title);
      if (name && !seen.has(name)) {
        seen.add(name);
        out.push(name);
      }
    }
    return out.sort((a, b) => a.localeCompare(b, "zh"));
  }, [tabs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? docNames.filter((d) => d.toLowerCase().includes(q))
      : docNames;
    return list.slice(0, 9);
  }, [docNames, query]);

  useLayoutEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const exitEdit = () => {
    setEditing(false);
    setInput("");
    setQuery("");
    setMenuOpen(false);
  };

  const renderChips = () =>
    items.map((item, i) => (
      <span
        className="dpb-link-chip"
        key={`${item}-${i}`}
        // #2413：取消字段值 title 悬浮提示；完整链接语义由 aria-label 保留。
        aria-label={item}
        data-chip-index={i}
        onPointerDown={reorder(i)}
      >
        <span className="dpb-link-chip-text">{formatLinkText(item)}</span>
        <button
          type="button"
          className="dpb-chip-x"
          data-testid="dpb-link-chip-x"
          aria-label={`移除 ${item}`}
          onClick={() => commit(items.filter((_, idx) => idx !== i))}
        >
          ×
        </button>
      </span>
    ));

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setInput(value);
    const idx = value.lastIndexOf("[[");
    if (idx >= 0) {
      setQuery(value.slice(idx + 2));
      setSel(0);
      setAnchor(menuAnchorOf(inputRef.current));
      setMenuOpen(true);
    } else if (menuOpen) {
      setMenuOpen(false);
    }
  };

  const pick = (index: number) => {
    const name = filtered[index];
    if (!name) return;
    commit([...items, `[[${name}]]`]);
    setInput("");
    setQuery("");
    setSel(0);
    setAnchor(menuAnchorOf(inputRef.current));
    setMenuOpen(true);
    inputRef.current?.focus();
  };

  const move = (delta: 1 | -1) => {
    setSel((s) => {
      const n = filtered.length;
      if (n === 0) return 0;
      return Math.min(n - 1, Math.max(0, s + delta));
    });
  };

  const handleBlur = () => {
    const raw = input.trim();
    if (raw && !raw.includes("[[")) {
      commit([...items, ...parseLinkListText(raw)]);
    }
    exitEdit();
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text");
    if (!text || (!text.includes("[[") && !/[、，,\r\n]/.test(text))) return;
    e.preventDefault();
    commit([...items, ...parseLinkListText(text)]);
    setInput("");
    setMenuOpen(false);
  };

  return (
    <span className="dpb-linklist" ref={wrapRef} data-dpb-chips>
      {editing ? (
        <>
          {renderChips()}
          <input
            ref={inputRef}
            className="dpb-input dpb-link-input"
            data-testid="dpb-link-input"
            value={input}
            placeholder="[[ 链接文档"
            autoFocus
            onChange={handleChange}
            onBlur={handleBlur}
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                exitEdit();
              }
            }}
          />
        </>
      ) : (
        <ChipValueArea
          guardSelector=".dpb-chip-x, .dpb-tag-x, .dpb-tag-name, .dpb-tag-rename"
          onStartEdit={() => setEditing(true)}
        >
          {renderChips()}
        </ChipValueArea>
      )}
      {menuOpen && (
        <SuggestMenu
          rows={filtered.map((d) => ({ id: d, label: d }))}
          selected={sel}
          onPick={pick}
          onMove={move}
          onEmptyEnter={exitEdit}
          onClose={exitEdit}
          anchor={anchor}
          context="属性面板 [[ 文档菜单打开"
          localId="local-doc-menu-pick"
          hostRef={wrapRef}
          testId="dpb-doc-menu"
          rowTestId="dpb-doc-menu-row"
          emptyText="没有匹配文档"
        />
      )}
    </span>
  );
}

/** 文件 chip：图标 + 文件名（basename）；title 暴露完整存储值。 */
function FileChip({
  value,
  editable,
  onOpen,
  onRemove,
}: {
  value: string;
  editable: boolean;
  onOpen: (value: string) => void;
  onRemove?: (value: string) => void;
}) {
  return (
    <span className="dpb-file-chip">
      <button
        type="button"
        className="dpb-file-chip-main"
        data-testid="dpb-file-chip"
        // #2413：取消字段值 title 悬浮提示；完整路径语义由 aria-label 保留。
        aria-label={value}
        onClick={() => onOpen(value)}
      >
        <Icon name="attachment" size={14} />
        <span className="dpb-file-chip-name">{fileBaseName(value)}</span>
      </button>
      {editable && onRemove && (
        <button
          type="button"
          className="dpb-chip-x"
          data-testid="dpb-file-chip-x"
          aria-label={`移除 ${fileBaseName(value)}`}
          onClick={() => onRemove(value)}
        >
          ×
        </button>
      )}
    </span>
  );
}

/** 只读文件值（预览态）：chip 可点开，无移除、无添加。 */
function FilesValue({
  field,
  onOpen,
}: {
  field: FrontmatterField;
  onOpen: (value: string) => void;
}) {
  const items = toListValue(field.value);
  if (items.length === 0) {
    return <ValueView field={field} />;
  }
  return (
    <span className="dpb-filelist">
      {items.map((item, i) => (
        <FileChip
          key={`${item}-${i}`}
          value={item}
          editable={false}
          onOpen={onOpen}
        />
      ))}
    </span>
  );
}

/**
 * 文件和媒体值编辑（file）：单击值区弹系统文件框，多选写入字符串数组。
 *
 * 存储口径：文档有绝对路径时存相对文档目录的 POSIX 路径，否则存原样返回值；
 * 打开时再解析回绝对路径。不做附件复制 / 缩略图（D4）。
 */
function FileField({
  field,
  editable,
  docPath,
  onCommit,
}: EditorProps & { editable: boolean; docPath: string }) {
  const items = toListValue(field.value);

  const openFile = async (value: string) => {
    if (/^https?:\/\//i.test(value)) {
      await navigator.clipboard?.writeText(value).catch(() => undefined);
      return;
    }
    try {
      const path = resolveFilePath(value, docPath);
      const result = await invoke<{ content: string; path: string }>(
        "open_file_direct",
        { path },
      );
      useStore.getState().openFile(result.path, result.content);
    } catch (e) {
      log.warn("DocPropertyBar", "打开文件失败", e);
    }
  };

  const pick = async () => {
    let picked: string | string[] | null;
    try {
      picked = await open({
        multiple: true,
        directory: false,
        title: "选择文件",
      });
    } catch (e) {
      log.warn("DocPropertyBar", "打开文件选择框失败", e);
      return;
    }
    if (picked === null) return;
    const paths = (Array.isArray(picked) ? picked : [picked]).filter(
      (p): p is string => typeof p === "string" && p !== "",
    );
    if (paths.length === 0) return;
    const normalized = paths.map((p) =>
      docPath ? toRelativePath(p, fileDirName(docPath)) : p,
    );
    const merged = dedupeValues([...items, ...normalized]);
    if (merged.length === items.length) return;
    onCommit(field.key, merged);
  };

  if (!editable) {
    return <FilesValue field={field} onOpen={openFile} />;
  }

  return (
    <span className="dpb-filelist" data-dpb-chips>
      {items.map((item, i) => (
        <FileChip
          key={`${item}-${i}`}
          value={item}
          editable
          onOpen={openFile}
          onRemove={(v) =>
            onCommit(
              field.key,
              items.filter((x) => x !== v),
            )
          }
        />
      ))}
      <button
        type="button"
        className="dpb-file-empty"
        data-testid="dpb-file-empty"
        aria-label="选择文件"
        title="选择文件"
        onClick={pick}
      />
    </span>
  );
}

interface OptionMenuProps {
  anchor: { x: number; y: number } | null;
  options: string[];
  checked: ReadonlySet<string>;
  multiple: boolean;
  hostRef: RefObject<HTMLElement | null>;
  onPickRow: (value: string) => void;
  onAdd: (value: string) => void;
  onClose: () => void;
  testId: string;
  label: string;
}

/**
 * 选项菜单（下拉 / 复选同构）：行集由调用方从页签 frontmatter 聚合，
 * 当前值 / 已选值 aria-checked；底部新增值输入行。多选时点击行只切换不关闭。
 */
function OptionMenu({
  anchor,
  options,
  checked,
  multiple,
  hostRef,
  onPickRow,
  onAdd,
  onClose,
  testId,
  label,
}: OptionMenuProps) {
  const boundsOf = useCallback(
    () =>
      (hostRef.current?.closest(
        '[data-testid="doc-property-host"]',
      ) as HTMLElement | null) ?? null,
    [hostRef],
  );
  const { pos, ref: menuRef } = useAnchoredPosition(anchor, { boundsOf });
  const [draft, setDraft] = useState("");
  const [sel, setSel] = useState(0);
  const prevAnchorRef = useRef<typeof anchor>(null);

  useEffect(() => {
    if (!anchor) return;
    const off = activateLocalContext(`属性面板${label}`);
    return off;
  }, [anchor, label]);

  useEffect(() => {
    if (!anchor || prevAnchorRef.current === anchor) return;
    prevAnchorRef.current = anchor;
    const idx = options.findIndex((o) => checked.has(o));
    setSel(idx >= 0 ? idx : 0);
  }, [anchor, options, checked]);

  const activeSel =
    options.length === 0 ? 0 : Math.min(sel, options.length - 1);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      // 行内输入框（按需输入）自行处理按键，避免菜单拦截 Enter 添加。
      if (
        target &&
        target !== host &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA") &&
        e.key !== "Escape"
      ) {
        return;
      }
      let handled = true;
      if (e.key === "ArrowDown") {
        setSel((s) => Math.min(options.length - 1, s + 1));
      } else if (e.key === "ArrowUp") {
        setSel((s) => Math.max(0, s - 1));
      } else if (e.key === "Enter") {
        const value = options[activeSel];
        if (value !== undefined) onPickRow(value);
        else handled = false;
      } else if (e.key === "Escape") onClose();
      else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    host.addEventListener("keydown", onKey, { capture: true });
    return () => host.removeEventListener("keydown", onKey, { capture: true });
  }, [hostRef, options, activeSel, onPickRow, onClose]);

  useLayoutEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (hostRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [hostRef, menuRef, onClose]);

  if (!anchor) return null;

  return createPortal(
    <span
      ref={menuRef}
      className="dpb-menu dpb-option-menu"
      data-testid={testId}
      role="menu"
      aria-label={label}
      style={{ left: (pos ?? anchor).x, top: (pos ?? anchor).y }}
    >
      {options.length === 0 ? (
        <span className="dpb-menu-empty">没有已有选项</span>
      ) : (
        options.map((opt, i) => {
          const on = checked.has(opt);
          return (
            <button
              key={opt}
              type="button"
              role={multiple ? "menuitemcheckbox" : "menuitemradio"}
              aria-checked={on}
              className={`dpb-menu-row${i === activeSel ? " dpb-menu-row-cur" : ""}${on ? " dpb-option-on" : ""}`}
              data-testid={`${testId}-row`}
              data-value={opt}
              data-color={tagColor(opt)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPickRow(opt)}
            >
              <span
                className="dpb-menu-swatch dpb-hash-color"
                data-color={tagColor(opt)}
                aria-hidden="true"
              />
              <span className="dpb-menu-ico">
                {on ? (multiple ? "✓" : "●") : ""}
              </span>
              <span className="dpb-menu-label">{opt}</span>
            </button>
          );
        })
      )}
      <span className="dpb-menu-add">
        <input
          className="dpb-input dpb-menu-add-input"
          data-testid={`${testId}-add`}
          value={draft}
          placeholder="+ 新增选项，Enter 添加"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              const value = draft.trim();
              if (value) {
                onAdd(value);
                setDraft("");
              }
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }
          }}
        />
      </span>
    </span>,
    document.body,
  );
}

/** 复选值编辑（multiselect）：自由文本 chip，按需输入、可删除 / 拖动排序（P-3 / D7）。 */
function MultiselectEditor({ field, onCommit }: EditorProps) {
  const tabs = useStore((s) => s.tabs);
  const items = toListValue(field.value);
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const caretRef = useRef<HTMLButtonElement>(null);

  const options = useMemo(
    () => collectFieldOptions(Object.values(tabs), field.key, items),
    [tabs, field.key, items],
  );

  const commit = (next: string[]) => {
    const merged = dedupeValues(next);
    if (
      merged.length === items.length &&
      merged.every((v, i) => v === items[i])
    ) {
      return;
    }
    onCommit(field.key, merged);
  };

  const reorder = useChipReorder(items, commit);

  useLayoutEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const exitEdit = () => {
    setEditing(false);
    setInput("");
    setMenuOpen(false);
  };

  const addItem = () => {
    const value = input.trim();
    if (!value) return;
    commit([...items, value]);
    setInput("");
    inputRef.current?.focus();
  };

  const toggleOption = (value: string) => {
    const next = items.includes(value)
      ? items.filter((v) => v !== value)
      : [...items, value];
    commit(next);
    caretRef.current?.focus();
  };

  const openMenu = () => {
    const r =
      caretRef.current?.getBoundingClientRect() ??
      wrapRef.current?.getBoundingClientRect();
    if (r) {
      setAnchor({
        x: Math.max(8, r.left),
        y: Math.min(window.innerHeight - 240, r.bottom + 4),
      });
    }
    setMenuOpen(true);
  };

  const renderChips = () =>
    items.map((item, i) => (
      <span
        className="dpb-opt-chip dpb-hash-color"
        key={`${item}-${i}`}
        data-color={tagColor(item)}
        data-chip-index={i}
        onPointerDown={reorder(i)}
      >
        <span className="dpb-opt-chip-text">{item}</span>
        <button
          type="button"
          className="dpb-chip-x"
          data-testid="dpb-opt-chip-x"
          aria-label={`移除 ${item}`}
          onClick={() => commit(items.filter((_, idx) => idx !== i))}
        >
          ×
        </button>
      </span>
    ));

  return (
    <span className="dpb-optlist" ref={wrapRef} data-dpb-chips>
      {editing ? (
        <>
          {renderChips()}
          <input
            ref={inputRef}
            className="dpb-input dpb-ms-input"
            data-testid="dpb-ms-input"
            value={input}
            placeholder="+ 选项"
            autoFocus
            onChange={(e) => setInput(e.target.value)}
            onBlur={(e) => {
              const next = e.relatedTarget as Node | null;
              if (next && wrapRef.current?.contains(next)) return;
              if (input.trim()) addItem();
              exitEdit();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addItem();
              } else if (e.key === "Escape") {
                e.preventDefault();
                exitEdit();
              }
            }}
          />
          <button
            ref={caretRef}
            type="button"
            className="dpb-opt-afford"
            data-testid="dpb-opt-menu-btn"
            title="选择已有选项"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (menuOpen ? setMenuOpen(false) : openMenu())}
          >
            ▾
          </button>
        </>
      ) : (
        <ChipValueArea
          guardSelector=".dpb-chip-x, .dpb-tag-x, .dpb-tag-name, .dpb-tag-rename"
          onStartEdit={() => setEditing(true)}
          hint={null}
        >
          {renderChips()}
        </ChipValueArea>
      )}
      {menuOpen && anchor && (
        <OptionMenu
          anchor={anchor}
          options={options}
          checked={new Set(items)}
          multiple
          hostRef={wrapRef}
          onPickRow={toggleOption}
          onAdd={(value) => commit([...items, value])}
          onClose={() => setMenuOpen(false)}
          testId="dpb-ms-menu"
          label="复选选项"
        />
      )}
    </span>
  );
}

/** 标签编辑：聚焦即列全部已知标签、就地改名、删除、拖动排序、按需输入（P-5 / D8）。 */
function TagEditor({
  field,
  onCommit,
  selected = false,
}: EditorProps & { selected?: boolean }) {
  const tabs = useStore((s) => s.tabs);
  const propAliasMap = useEditorStore((s) => s.config.propAliasMap);
  const tags = toListValue(field.value);
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const wrapRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const knownTags = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const tab of Object.values(tabs)) {
      const overrides = readTabDocFieldTypes(tab);
      const parsed = parseFrontmatter(tab.content, propAliasMap);
      for (const f of parsed.fields) {
        // 特殊 tags 键按既有 array 存储，其值同样是标签建议来源（P-5）。
        const effective = overrides[f.key] ?? f.type;
        if (effective !== "tags" && f.key !== "tags") continue;
        for (const value of toListValue(f.value)) {
          const name = String(value);
          if (name && !seen.has(name)) {
            seen.add(name);
            out.push(name);
          }
        }
      }
    }
    return out;
  }, [tabs, propAliasMap]);

  const filtered = useMemo(() => {
    const q = input.trim().toLowerCase();
    // P-5：聚焦即列全部已知标签，长列表由菜单自身滚动承载（不截断）。
    return q ? knownTags.filter((t) => t.toLowerCase().includes(q)) : knownTags;
  }, [knownTags, input]);

  const commit = (next: string[]) => {
    const merged = dedupeTags(next);
    if (
      merged.length === tags.length &&
      merged.every((v, i) => v === tags[i])
    ) {
      return;
    }
    onCommit(field.key, merged);
  };

  const reorder = useChipReorder(tags, commit);

  useLayoutEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    setAnchor(menuAnchorOf(inputRef.current));
    setSel(0);
    setMenuOpen(true);
  }, [editing]);

  const exitEdit = () => {
    setEditing(false);
    setInput("");
    setMenuOpen(false);
  };

  const addTag = (name: string) => {
    const value = name.trim();
    if (!value) return;
    commit([...tags, value]);
    setInput("");
    setSel(0);
    setAnchor(menuAnchorOf(inputRef.current));
    setMenuOpen(true);
    inputRef.current?.focus();
  };

  const removeTag = (name: string) => {
    commit(tags.filter((t) => t !== name));
  };

  const commitRename = () => {
    if (renaming === null) return;
    const next = draft.trim();
    const old = renaming;
    setRenaming(null);
    if (!next || next === old) return;
    commit(tags.map((t) => (t === old ? next : t)));
  };

  const renderChips = () =>
    tags.map((tag, i) =>
      renaming === tag ? (
        <input
          key={`${tag}-${i}`}
          className="dpb-input dpb-tag-rename"
          data-testid="dpb-tag-rename"
          value={draft}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitRename();
            } else if (e.key === "Escape") {
              setRenaming(null);
            }
          }}
        />
      ) : (
        <span
          className={`dpb-tag dpb-hash-color${selected ? " dpb-node-selected" : ""}`}
          key={`${tag}-${i}`}
          data-color={tagColor(tag)}
          data-chip-index={i}
          onPointerDown={reorder(i)}
        >
          <TagIcon />
          <button
            type="button"
            className="dpb-tag-name"
            data-testid="dpb-tag-name"
            title="点击改名"
            onClick={() => {
              setRenaming(tag);
              setDraft(tag);
            }}
          >
            {tag}
          </button>
          <button
            type="button"
            className="dpb-tag-x"
            data-testid="dpb-tag-x"
            aria-label={`删除标签 ${tag}`}
            onClick={() => removeTag(tag)}
          >
            ×
          </button>
        </span>
      ),
    );

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setInput(value);
    setSel(0);
    setAnchor(menuAnchorOf(inputRef.current));
    setMenuOpen(true);
  };

  const pick = (index: number) => {
    const name = filtered[index];
    if (name) addTag(name);
  };

  const move = (delta: 1 | -1) => {
    setSel((s) => {
      const n = filtered.length;
      if (n === 0) return 0;
      return Math.min(n - 1, Math.max(0, s + delta));
    });
  };

  const handleBlur = () => {
    if (input.trim()) addTag(input);
    exitEdit();
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text");
    if (!text || !/[、，,\r\n]/.test(text)) return;
    e.preventDefault();
    commit([...tags, ...parseTagListText(text)]);
    setInput("");
    setMenuOpen(false);
  };

  return (
    <span
      className="dpb-tags-editor"
      ref={wrapRef}
      data-select-node="tags"
      data-dpb-chips
    >
      {editing ? (
        <>
          <span className="dpb-tags-group">{renderChips()}</span>
          <input
            ref={inputRef}
            className="dpb-input dpb-tag-input"
            data-testid="dpb-tag-input"
            value={input}
            placeholder="+ 标签"
            autoFocus
            onChange={handleChange}
            onBlur={handleBlur}
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                exitEdit();
              }
            }}
          />
        </>
      ) : (
        <ChipValueArea
          guardSelector=".dpb-chip-x, .dpb-tag-x, .dpb-tag-name, .dpb-tag-rename"
          onStartEdit={() => setEditing(true)}
        >
          <span className="dpb-tags-group">{renderChips()}</span>
        </ChipValueArea>
      )}
      {menuOpen && (
        <SuggestMenu
          rows={filtered.map((t) => ({ id: t, label: t, icon: <TagIcon /> }))}
          selected={sel}
          onPick={pick}
          onMove={move}
          onEmptyEnter={() => addTag(input)}
          onClose={exitEdit}
          anchor={anchor}
          context="属性面板标签建议菜单打开"
          localId="local-tag-menu-pick"
          hostRef={wrapRef}
          testId="dpb-tag-menu"
          rowTestId="dpb-tag-menu-row"
          emptyText="没有匹配的已有标签，Enter 用输入值新建"
        />
      )}
    </span>
  );
}

/**
 * 下拉值编辑（select）：点击值区打开选项菜单，行集 = 同键已有值 + 底部新增行；
 * 当前值高亮，不回落自由文本框（D9 / #1316）。
 */
function SelectEditor({
  field,
  editable,
  onCommit,
}: EditorProps & { editable: boolean }) {
  const tabs = useStore((s) => s.tabs);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const slotRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const caretRef = useRef<HTMLButtonElement>(null);

  const options = useMemo(
    () =>
      collectFieldOptions(
        Object.values(tabs),
        field.key,
        toListValue(field.value),
      ),
    [tabs, field.key, field.value],
  );
  const checked = useMemo(
    () => new Set(toListValue(field.value)),
    [field.value],
  );
  const selectValue = toListValue(field.value)[0] ?? "";

  useLayoutEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);

  const startEdit = () => {
    if (!editable) return;
    setDraft(selectValue);
    setEditing(true);
  };

  const commit = () => {
    if (!editing) return;
    setEditing(false);
    const next = draft.trim();
    if (next === selectValue) return;
    onCommit(field.key, next);
  };

  const cancel = () => {
    setEditing(false);
    setDraft(selectValue);
  };

  const openMenu = () => {
    if (!editable) return;
    const r = caretRef.current?.getBoundingClientRect();
    if (r) {
      setAnchor({
        x: Math.max(8, r.left),
        y: Math.min(window.innerHeight - 240, r.bottom + 4),
      });
    }
    setOpen(true);
  };

  const pick = (value: string) => {
    setDraft(value);
    setEditing(false);
    onCommit(field.key, value);
    setOpen(false);
  };

  return (
    <span className="dpb-select" ref={wrapRef}>
      <span className="dpb-value-slot" ref={slotRef}>
        {editing ? (
          <input
            ref={inputRef}
            className="dpb-input dpb-select-input"
            data-testid="dpb-select-input"
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                cancel();
              }
            }}
          />
        ) : selectValue ? (
          <span
            className="dpb-select-value dpb-hash-color"
            data-testid="dpb-value"
            data-color={tagColor(selectValue)}
            // #2413：取消字段值 title 悬浮提示；完整值语义由 aria-label 保留。
            aria-label={selectValue}
            role={editable ? "button" : undefined}
            tabIndex={editable ? 0 : undefined}
            onClick={editable ? startEdit : undefined}
            onKeyDown={
              editable
                ? (e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      startEdit();
                    }
                  }
                : undefined
            }
          >
            {selectValue}
          </span>
        ) : (
          <ValueView
            field={field}
            editable={editable}
            onStartEdit={startEdit}
          />
        )}
      </span>
      <button
        ref={caretRef}
        type="button"
        className="dpb-select-caret"
        data-testid="dpb-select-open"
        title="选择已有选项"
        aria-haspopup="menu"
        aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          openMenu();
        }}
      >
        ▾
      </button>
      {open && anchor && (
        <OptionMenu
          anchor={anchor}
          options={options}
          checked={checked}
          multiple={false}
          hostRef={wrapRef}
          onPickRow={pick}
          onAdd={pick}
          onClose={() => setOpen(false)}
          testId="dpb-select-menu"
          label="下拉选项"
        />
      )}
    </span>
  );
}

/** 值单元格：列表 / 复选 / 下拉走专用编辑器，其余走通用值编辑器。 */
function FieldValue({
  field,
  editable,
  docPath = "",
  onCommit,
}: EditorProps & { editable: boolean; docPath?: string }) {
  // 托管日期键在组件内部强制只读：调用点漏传 editable 也不漂移（P-6）。
  const effectiveEditable = editable && !isManagedDateKey(field.key);
  if (
    effectiveEditable &&
    (field.type === "datetime" || field.type === "date")
  ) {
    return (
      <DatetimeEditor field={field} editable={editable} onCommit={onCommit} />
    );
  }
  if (field.type === "file") {
    return (
      <FileField
        field={field}
        editable={effectiveEditable}
        docPath={docPath}
        onCommit={onCommit}
      />
    );
  }
  if (effectiveEditable && field.type === "array") {
    return <LinkListEditor field={field} onCommit={onCommit} />;
  }
  if (effectiveEditable && field.type === "select") {
    return (
      <SelectEditor
        field={field}
        editable={effectiveEditable}
        onCommit={onCommit}
      />
    );
  }
  if (effectiveEditable && field.type === "multiselect") {
    return <MultiselectEditor field={field} onCommit={onCommit} />;
  }
  // 任意键声明为标签类型（非仅特殊 tags 行）复用同一套胶囊 + 建议编辑器。
  if (field.type === "tags") {
    return (
      <TagsCell
        field={field}
        editable={effectiveEditable}
        onCommit={onCommit}
      />
    );
  }
  return (
    <ValueEditor
      field={field}
      editable={effectiveEditable}
      onCommit={onCommit}
    />
  );
}

/** 标签单元格：预览态只读胶囊，编辑态可增删改名。 */
function TagsCell({
  field,
  editable,
  onCommit,
  selected = false,
}: EditorProps & { editable: boolean; selected?: boolean }) {
  if (!editable) return <TagsValue field={field} selected={selected} />;
  return <TagEditor field={field} onCommit={onCommit} selected={selected} />;
}

/**
 * 路径级类型覆盖读取器，供标签建议聚合声明为标签的字段。
 *
 * 覆盖键按 `docId || docKey` 落盘（见组件内 `typeKey`）；页签侧优先用
 * `path`（稳定标识），缺失时回落 `id`，两者都无则无覆盖。
 */
function readTabDocFieldTypes(tab: {
  id?: string;
  path?: string | null;
}): Record<string, FrontmatterType> {
  const key = tab.path ?? tab.id ?? "";
  return key ? readDocFieldTypes(key) : {};
}

interface MoreMenuProps {
  templates: readonly PropTemplateConfig[];
  onApply: (template: PropTemplateConfig) => void;
  onAddField: () => void;
  onCopyFromFile: () => void;
  onSelectAll: () => void;
  canCopyFile: boolean;
}

function MoreMenu({
  templates,
  onApply,
  onAddField,
  onCopyFromFile,
  onSelectAll,
  canCopyFile,
}: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const { pos: menuPos, ref: menuRef } = useAnchoredPosition(
    open ? anchor : null,
    { align: "center" },
  );
  const closeTimer = useRef<number | null>(null);
  const openTimer = useRef<number | null>(null);
  const cancelClose = useCallback(() => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);
  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setOpen(false);
    }, 120);
  }, [cancelClose]);
  const cancelOpen = useCallback(() => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onResize = () => setOpen(false);
    const onScroll = (e: Event) => {
      const t = e.target as Node;
      if (t && menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("click", onOutside);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("click", onOutside);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, menuRef]);

  useEffect(
    () => () => {
      cancelClose();
      cancelOpen();
    },
    [cancelClose, cancelOpen],
  );

  const openMenu = () => {
    cancelClose();
    cancelOpen();
    const r = btnRef.current?.getBoundingClientRect();
    if (r) {
      // 菜单顶边贴住按钮下缘：间隙由菜单自身顶部 10px 透明内边距桥接（R2），
      // 不再留 4px 空白死区让 pointerleave 判定落空（#2725）。
      setAnchor({
        x: r.left + r.width / 2,
        y: Math.min(window.innerHeight - 220, r.bottom),
      });
    }
    setOpen(true);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="dpb-tpl-btn"
        data-testid="dpb-more"
        title="更多"
        aria-label="更多"
        aria-haspopup="menu"
        aria-expanded={open}
        onPointerEnter={() => {
          if (open) {
            cancelClose();
            return;
          }
          cancelOpen();
          openTimer.current = window.setTimeout(() => {
            openTimer.current = null;
            openMenu();
          }, 90);
        }}
        onPointerLeave={(e) => {
          const to = e.relatedTarget as Node | null;
          if (to && btnRef.current?.contains(to)) return;
          cancelOpen();
          if (!open) return;
          if (to && menuRef.current?.contains(to)) return;
          scheduleClose();
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          openMenu();
        }}
        onClick={openMenu}
      >
        <Icon name="more" size={14} />
      </button>
      {open &&
        anchor &&
        createPortal(
          <span
            ref={menuRef}
            className="dpb-menu"
            data-testid="dpb-more-menu"
            role="menu"
            aria-label="更多操作"
            style={{ left: (menuPos ?? anchor).x, top: (menuPos ?? anchor).y }}
            onPointerEnter={cancelClose}
            onPointerLeave={(e) => {
              const to = e.relatedTarget as Node | null;
              if (to && menuRef.current?.contains(to)) return;
              if (to && btnRef.current?.contains(to)) return;
              scheduleClose();
            }}
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              const rows = Array.from(
                menuRef.current?.querySelectorAll<HTMLElement>(
                  '[role="menuitem"]',
                ) ?? [],
              );
              if (rows.length === 0) return;
              const i = rows.indexOf(document.activeElement as HTMLElement);
              const next =
                e.key === "ArrowDown"
                  ? (i + 1) % rows.length
                  : (i - 1 + rows.length) % rows.length;
              rows[next]?.focus();
            }}
          >
            <button
              type="button"
              role="menuitem"
              className="dpb-menu-row"
              data-testid="dpb-menu-add-field"
              onClick={() => {
                setOpen(false);
                onAddField();
              }}
            >
              <span className="dpb-menu-ico">
                <Icon name="plus" size={14} />
              </span>
              <span className="dpb-menu-label">添加字段</span>
            </button>
            {canCopyFile && (
              <button
                type="button"
                role="menuitem"
                className="dpb-menu-row"
                data-testid="dpb-menu-copy-from-file"
                onClick={() => {
                  setOpen(false);
                  onCopyFromFile();
                }}
              >
                <span className="dpb-menu-ico">
                  <Icon name="copyFile" size={14} />
                </span>
                <span className="dpb-menu-label">从文件复制</span>
              </button>
            )}
            <TemplateSubmenu
              templates={templates}
              parentMenuRef={menuRef}
              onApply={(t) => {
                setOpen(false);
                onApply(t);
              }}
              onClose={() => setOpen(false)}
            />
            <button
              type="button"
              role="menuitem"
              className="dpb-menu-row"
              data-testid="dpb-menu-select-all"
              onClick={() => {
                setOpen(false);
                onSelectAll();
              }}
            >
              <span className="dpb-menu-ico">
                <Icon name="selectAll" size={14} />
              </span>
              <span className="dpb-menu-label">全选</span>
            </button>
          </span>,
          document.body,
        )}
    </>
  );
}

interface TemplateSubmenuProps {
  templates: readonly PropTemplateConfig[];
  /** 父菜单面板：二级定位时避让它，避免与父菜单重叠（#2553）。 */
  parentMenuRef: RefObject<HTMLElement | null>;
  onApply: (template: PropTemplateConfig) => void;
  onClose: () => void;
}

function TemplateSubmenu({
  templates,
  parentMenuRef,
  onApply,
  onClose,
}: TemplateSubmenuProps) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const { pos: menuPos, ref: menuRef } = useAnchoredPosition(
    open ? anchor : null,
    { avoid: () => parentMenuRef.current },
  );
  const closeTimer = useRef<number | null>(null);
  const openTimer = useRef<number | null>(null);
  const cancelClose = useCallback(() => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);
  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setOpen(false);
    }, 120);
  }, [cancelClose]);
  const cancelOpen = useCallback(() => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        onClose();
      }
    };
    const onResize = () => setOpen(false);
    const onScroll = (e: Event) => {
      const t = e.target as Node;
      if (t && menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("click", onOutside);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("click", onOutside);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, menuRef, onClose]);

  useEffect(
    () => () => {
      cancelClose();
      cancelOpen();
    },
    [cancelClose, cancelOpen],
  );

  const openSub = () => {
    cancelClose();
    cancelOpen();
    const r = btnRef.current?.getBoundingClientRect();
    if (r) {
      setAnchor({
        x: Math.min(window.innerWidth - 160, r.right + 4),
        y: Math.max(8, r.top),
      });
    }
    setOpen(true);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        role="menuitem"
        className="dpb-menu-row"
        data-testid="dpb-menu-from-template"
        aria-haspopup="menu"
        aria-expanded={open}
        onPointerEnter={() => {
          if (open) {
            cancelClose();
            return;
          }
          cancelOpen();
          openTimer.current = window.setTimeout(() => {
            openTimer.current = null;
            openSub();
          }, 90);
        }}
        onPointerLeave={(e) => {
          const to = e.relatedTarget as Node | null;
          if (to && btnRef.current?.contains(to)) return;
          cancelOpen();
          if (!open) return;
          if (to && menuRef.current?.contains(to)) return;
          scheduleClose();
        }}
        onClick={openSub}
      >
        <span className="dpb-menu-ico">
          <Icon name="grid" size={14} />
        </span>
        <span className="dpb-menu-label">从模版复制</span>
        <span className="dpb-menu-key">›</span>
      </button>
      {open &&
        anchor &&
        createPortal(
          <span
            ref={menuRef}
            className="dpb-menu dpb-submenu"
            data-testid="dpb-template-menu"
            role="menu"
            aria-label="属性模板"
            style={{ left: (menuPos ?? anchor).x, top: (menuPos ?? anchor).y }}
            onPointerEnter={cancelClose}
            onPointerLeave={(e) => {
              const to = e.relatedTarget as Node | null;
              if (to && menuRef.current?.contains(to)) return;
              if (to && btnRef.current?.contains(to)) return;
              scheduleClose();
            }}
          >
            {templates.length === 0 ? (
              <span className="dpb-menu-row dpb-menu-empty">没有可用模板</span>
            ) : (
              templates.map((t) => (
                <button
                  key={t.name}
                  type="button"
                  role="menuitem"
                  className="dpb-menu-row"
                  data-testid="dpb-template-option"
                  data-name={t.name}
                  onClick={() => {
                    setOpen(false);
                    onApply(t);
                  }}
                >
                  <span className="dpb-menu-ico">
                    <Icon name="grid" size={14} />
                  </span>
                  <span className="dpb-menu-label">{t.name}</span>
                </button>
              ))
            )}
          </span>,
          document.body,
        )}
    </>
  );
}

interface TitleValueProps {
  field: FrontmatterField | null;
  editable: boolean;
  onCommit: (key: string, value: unknown) => void;
}

function TitleValue({ field, editable, onCommit }: TitleValueProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const text = field?.display || "未命名";

  const start = () => {
    const raw = field?.value == null ? "" : String(field.value);
    setDraft(stripDocExt(raw));
    setEditing(true);
  };

  const commit = () => {
    setEditing(false);
    const next = draft;
    const prev = stripDocExt(field?.value == null ? "" : String(field.value));
    if (next === prev) return;
    onCommit(field?.key ?? "title", next);
  };

  if (!editable) {
    return (
      <span className="dpb-a-title" title={field?.display || undefined}>
        {text}
      </span>
    );
  }

  if (editing) {
    return (
      <input
        className="dpb-input dpb-title-input"
        data-testid="dpb-title-input"
        value={draft}
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            setEditing(false);
          }
        }}
      />
    );
  }

  return (
    <span
      className="dpb-a-title dpb-title-clickable"
      data-testid="dpb-title"
      title="点击编辑标题"
      role="button"
      tabIndex={0}
      onClick={start}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          start();
        }
      }}
    >
      {text}
    </span>
  );
}

interface DocPropertyBarProps {
  content: string;
  mode: EditorMode;
  /** 新建（未落盘）文档：默认显隐走全局 newDocVisible。 */
  isNewDoc?: boolean;
  /** 文档标识：切换文档时隔离用户判定的类型。 */
  docKey?: string;
  /** 跨会话稳定的文档标识（文件路径；未落盘回退页签 id），供类型覆盖持久化。 */
  docId?: string;
  /** 所在格 id：写回必须落在本格编辑器，分屏下不能取全局活动视图（#1016）。 */
  panelId?: string;
}

export default function DocPropertyBar({
  content,
  mode,
  isNewDoc = false,
  docKey = "",
  docId = "",
  panelId = "main",
}: DocPropertyBarProps) {
  const variant = useDocPropertyPanelStore((s) => s.variant);
  const tabTitle = useStore((s) =>
    docKey ? s.tabs[docKey]?.title : undefined,
  );
  const hidden = useDocPropertyPanelStore((s) =>
    docKey ? (s.docs[docKey]?.hidden ?? false) : false,
  );
  const collapsed = useDocPropertyPanelStore((s) =>
    docKey ? (s.docs[docKey]?.collapsed ?? false) : false,
  );
  const fullyHidden = useDocPropertyPanelStore((s) =>
    docKey ? (s.docs[docKey]?.fullyHidden ?? false) : false,
  );
  const setCollapsed = useDocPropertyPanelStore((s) => s.setCollapsed);
  const setFullyHidden = useDocPropertyPanelStore((s) => s.setFullyHidden);
  const setCollapsedManual = useDocPropertyPanelStore(
    (s) => s.setCollapsedManual,
  );
  const setHidden = useDocPropertyPanelStore((s) => s.setHidden);
  const applyModeDefault = useDocPropertyPanelStore((s) => s.applyModeDefault);
  const paletteRequest = useDocPropertyPanelStore((s) => s.paletteRequest);
  const consumePaletteRequest = useDocPropertyPanelStore(
    (s) => s.consumePaletteRequest,
  );
  const propertyBar = useEditorStore((s) => s.config.propertyBar);
  const propTemplates =
    useEditorStore((s) => s.config.propTemplates) ?? BUILTIN_PROP_TEMPLATES;
  const propAliasMap = useEditorStore((s) => s.config.propAliasMap);
  const previewDefault = propertyBar?.displayDefault?.preview ?? "show";
  const editDefault = propertyBar?.displayDefault?.edit ?? "show";

  const [selMap, setSelMap] = useState<Record<string, FrontmatterRowId[]>>({});
  // D11：frontmatter 缺失 created/updated 时，footer 以文件元信息回退展示
  // （创建时间 / 修改时间，本地日期）；打开时只读，不写回文件。
  const [fileTimes, setFileTimes] = useState<{
    created: string | null;
    updated: string | null;
  }>({ created: null, updated: null });
  const [clipboard, setClipboard] =
    useState<DocPropertyClipboardPayload | null>(() => getFieldSelection());
  const [drop, setDrop] = useState<DropIndicator | null>(null);
  const [pendingRenameKey, setPendingRenameKeyState] = useState<string | null>(
    () => pendingRenameByDoc.get(docKey) ?? null,
  );
  const setPendingRenameKey = useCallback(
    (key: string | null) => {
      pendingRenameByDoc.set(docKey, key);
      setPendingRenameKeyState(key);
    },
    [docKey],
  );
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [ghost, setGhost] = useState<{
    type: FrontmatterType;
    x: number;
    y: number;
  } | null>(null);
  const suppressItemClick = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const bBodyRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const selected = useMemo(
    () => new Set(selMap[docKey] ?? []),
    [selMap, docKey],
  );
  const selectedRef = useRef<Set<FrontmatterRowId>>(selected);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  const applySelection = useCallback(
    (ids: FrontmatterRowId[]) => {
      const next = new Set(ids);
      selectedRef.current = next;
      setSelMap((prev) => ({ ...prev, [docKey]: [...next] }));
    },
    [docKey],
  );

  useEffect(() => {
    if (isNewDoc || !docId || !docId.includes("/")) {
      setFileTimes({ created: null, updated: null });
      return;
    }
    let alive = true;
    getFileInfo(docId).then((info) => {
      if (!alive || !info) return;
      setFileTimes({
        created:
          info.created != null ? localYmd(new Date(info.created * 1000)) : null,
        updated:
          info.modified != null
            ? localYmd(new Date(info.modified * 1000))
            : null,
      });
    });
    return () => {
      alive = false;
    };
  }, [docId, isNewDoc]);

  const lastDocKeyRef = useRef(docKey);
  useEffect(() => {
    if (lastDocKeyRef.current === docKey) return;
    lastDocKeyRef.current = docKey;
    selectedRef.current = new Set();
    setSelMap((prev) => ({ ...prev, [docKey]: [] }));
    // 剪贴板是模块级单例：跨页签 / 跨文档保留，只同步镜像给本组件渲染。
    setClipboard(getFieldSelection());
  }, [docKey]);

  // 进入预览 / 编辑模式时应用配置默认档；从源码态切回保留用户状态（P-1）。
  // 面板会因宿主切换（固定宿主 ↔ 正文流 widget）重挂载，模式记忆必须跨重挂载，
  // 故提升到模块作用域（#1157）。
  // 新建文档（#2617）：模式默认档不得覆盖 newDocVisible——新文档默认显隐是
  // 全局设置（缺省可见，仅托管日期时折叠），若被「编辑默认：显示」立刻展开，
  // 折叠态就永远不出现。
  useEffect(() => {
    if (mode !== "preview" && mode !== "edit") return;
    const defaultsKey = `${previewDefault}/${editDefault}`;
    const defaultsChanged = lastAppliedDefaultsKey !== defaultsKey;
    lastAppliedDefaultsKey = defaultsKey;
    const prev = lastAppliedMode;
    lastAppliedMode = mode;
    if (prev !== null && prev !== "preview" && prev !== "edit") return;
    if (prev === mode && !defaultsChanged) return;
    if (isNewDoc) return;
    applyModeDefault(mode, propertyBar, docKey);
  }, [
    mode,
    previewDefault,
    editDefault,
    propertyBar,
    applyModeDefault,
    isNewDoc,
    docKey,
  ]);

  // 新建文档默认显隐（newDocVisible）；跨宿主重挂载只认首次，避免恢复被重置。
  // 缺省 true：新文档只有托管日期，面板默认可见（折叠态由仅日期逻辑决定）；
  // 显式设为隐藏时以其为准。
  useEffect(() => {
    if (!isNewDoc) return;
    const visible = propertyBar?.newDocVisible ?? true;
    const known = lastNewDocDefault;
    lastNewDocDefault = { key: docKey, visible };
    // 新文档首次挂载：store 创建文档时已按 newDocVisible 设定显隐，保留当前态
    // （隐藏态无宿主，首次挂载可能发生在用户手动恢复之后，不能再按默认值覆盖）。
    if (known.key !== docKey) return;
    if (known.visible === visible) return;
    setHidden(docKey, !visible);
  }, [isNewDoc, propertyBar?.newDocVisible, setHidden, docKey]);

  // 窄窗（<720px）自动胶囊：只覆盖「用户从未手动选择」的形态，且不写偏好。
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 719px)");
    const apply = () =>
      useDocPropertyPanelStore.getState().setNarrow(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  const [hoverRevealedState, setHoverRevealedState] = useState(false);
  const hoverRevealed = fullyHidden
    ? lastHoverRevealed.docKey === docKey
      ? lastHoverRevealed.value
      : hoverRevealedState
    : false;
  const setHoverRevealed = useCallback(
    (v: boolean) => {
      lastHoverRevealed = { docKey, value: v };
      setHoverRevealedState(v);
    },
    [docKey],
  );

  const handleCommitField = useCallback(
    (key: string, value: unknown) => {
      const view = getPanelEditorView(panelId);
      if (!view) return;
      // 节流期间 store 快照滞后；先 flush，再基于 fresh 快照算写回区间。
      if (docKey) flushTabContent(docKey);
      const base = docKey
        ? (useStore.getState().tabs[docKey]?.content ?? content)
        : content;
      const result = setFrontmatterField(base, key, value);
      if (result.text === base) return;
      view.dispatch({
        changes: { from: result.from, to: result.to, insert: result.block },
      });
      const titleKey = findTitleField(
        parseFrontmatter(base, propAliasMap).fields,
        propAliasMap,
      )?.key;
      if (titleKey && key === titleKey && docKey) {
        // 页签标题保留原扩展名（面板只显示/编辑主名，#1263）。
        const tab = useStore.getState().tabs[docKey];
        const ext = tab ? splitStemExt(tab.title).ext : "";
        const stem = String(value ?? "").trim();
        useStore
          .getState()
          .setTabTitle(
            docKey,
            stem ? joinStemExt(stem, ext) : (tab?.title ?? ""),
          );
      }
    },
    [content, docKey, panelId, propAliasMap],
  );

  const [tplStatus, setTplStatus] = useState<string | null>(null);
  const tplStatusTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (tplStatusTimer.current !== null)
        window.clearTimeout(tplStatusTimer.current);
    },
    [],
  );
  const showTplStatus = useCallback((text: string) => {
    setTplStatus(text);
    if (tplStatusTimer.current !== null)
      window.clearTimeout(tplStatusTimer.current);
    tplStatusTimer.current = window.setTimeout(() => setTplStatus(null), 3000);
  }, []);

  const typeKey = docId || docKey;
  const [overrideMap, setOverrideMap] = useState<
    Record<string, Record<string, FrontmatterType>>
  >({});
  const [loadedTypeKey, setLoadedTypeKey] = useState<string | null>(null);
  // 原为渲染阶段直接 setState（React 反模式：嵌套更新超限 -> Maximum
  // update depth，真机取证 componentStack 指向本组件；下沉链路放大触发）。
  // 改为 effect 驱动。
  useEffect(() => {
    if (!typeKey || loadedTypeKey === typeKey) return;
    setLoadedTypeKey(typeKey);
    setOverrideMap((prev) => {
      if (prev[typeKey]) return prev;
      const stored = readDocFieldTypes(typeKey);
      if (Object.keys(stored).length === 0) return prev;
      return { ...prev, [typeKey]: stored };
    });
  }, [typeKey, loadedTypeKey]);
  useEffect(() => {
    for (const [id, types] of Object.entries(overrideMap)) {
      if (id) writeDocFieldTypes(id, types);
    }
  }, [overrideMap]);

  const handleApplyTemplate = useCallback(
    (template: PropTemplateConfig) => {
      const parsedNow = parseFrontmatter(content, propAliasMap);
      const base = parsedNow.present ? parsedNow.fields : [];
      const { fields: next, added, skipped } = applyTemplate(base, template);
      if (added === 0) {
        showTplStatus(
          `模板「${template.name}」没有新增字段（${skipped} 个键已存在）`,
        );
        return;
      }
      const result = writeFrontmatterOrdered(content, next);
      if (result.text !== content) {
        getPanelEditorView(panelId)?.dispatch({
          changes: { from: result.from, to: result.to, insert: result.block },
        });
      }
      const baseKeys = new Set(base.map((f) => f.key));
      setOverrideMap((prev) => {
        const cur = prev[typeKey] ?? {};
        const merged = { ...cur };
        for (const field of next) {
          if (!baseKeys.has(field.key)) merged[field.key] = field.type;
        }
        return { ...prev, [typeKey]: merged };
      });
      showTplStatus(
        `套用模板「${template.name}」→ 新增 ${added} 个字段${skipped ? `，跳过 ${skipped} 个已有键` : ""}`,
      );
    },
    [content, propAliasMap, showTplStatus, typeKey, panelId],
  );

  const handleCopyFromFile = useCallback(async () => {
    if (!isTauriEnv()) return;
    let picked: string | string[] | null;
    try {
      picked = await open({
        multiple: false,
        directory: false,
        title: "选择要复制属性的文件",
        filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
      });
    } catch (e) {
      log.warn("DocPropertyBar", "打开文件选择框失败", e);
      return;
    }
    if (picked === null) return;
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (typeof path !== "string" || path === "") return;

    let text: string;
    try {
      const result = await invoke<{ content: string; path: string }>(
        "open_file_direct",
        { path },
      );
      text = result.content;
    } catch (e) {
      log.warn("DocPropertyBar", "读取所选文件失败", e);
      showTplStatus(`读取文件失败：${path.split(/[\\/]/).pop() ?? path}`);
      return;
    }

    const base = parseFrontmatter(content, propAliasMap);
    const baseFields = base.present ? base.fields : [];
    const incoming = parseFrontmatter(text, propAliasMap).fields;
    if (incoming.length === 0) {
      showTplStatus("所选文件没有属性字段");
      return;
    }

    const taken = new Set(baseFields.map((f) => f.key));
    const byKey = new Map(baseFields.map((f) => [f.key, f]));
    let added = 0;
    let overwritten = 0;
    for (const field of incoming) {
      if (byKey.has(field.key)) {
        byKey.set(field.key, { ...byKey.get(field.key)!, value: field.value });
        overwritten += 1;
        continue;
      }
      const key = uniqueKey(field.key, taken);
      taken.add(key);
      byKey.set(key, { ...field, key });
      added += 1;
    }
    if (added === 0 && overwritten === 0) return;

    const next = [...byKey.values()];
    const result = writeFrontmatterOrdered(content, next);
    if (result.text !== content) {
      getPanelEditorView(panelId)?.dispatch({
        changes: { from: result.from, to: result.to, insert: result.block },
      });
    }
    setOverrideMap((prev) => {
      const cur = prev[typeKey] ?? {};
      const merged = { ...cur };
      for (const field of next) merged[field.key] = field.type;
      return { ...prev, [typeKey]: merged };
    });
    const renamed = added + overwritten;
    showTplStatus(
      `从文件复制 → 新增 ${added} 个字段、覆盖 ${overwritten} 个字段（共 ${renamed} 项）`,
    );
  }, [content, propAliasMap, showTplStatus, typeKey, panelId]);

  const [typeErrors, setTypeErrors] = useState<Record<string, string>>({});
  const typeErrorTimer = useRef<number | null>(null);
  const typeOverrides = overrideMap[typeKey] ?? EMPTY_OVERRIDES;

  useEffect(
    () => () => {
      if (typeErrorTimer.current !== null)
        window.clearTimeout(typeErrorTimer.current);
    },
    [],
  );

  const showTypeError = useCallback((key: string, reason: string) => {
    setTypeErrors((prev) => ({ ...prev, [key]: reason }));
    if (typeErrorTimer.current !== null)
      window.clearTimeout(typeErrorTimer.current);
    typeErrorTimer.current = window.setTimeout(() => {
      setTypeErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }, 1500);
  }, []);

  const handlePickType = useCallback(
    (field: FrontmatterField, next: FrontmatterType) => {
      if (next === field.type) return;
      setOverrideMap((prev) => {
        const cur = prev[typeKey] ?? {};
        return { ...prev, [typeKey]: { ...cur, [field.key]: next } };
      });
      const result = coerceFrontmatterValue(next, field.value);
      if (!result.ok) {
        showTypeError(field.key, result.reason);
        return;
      }
      if (JSON.stringify(result.value) !== JSON.stringify(field.value)) {
        handleCommitField(field.key, result.value);
      }
    },
    [typeKey, handleCommitField, showTypeError],
  );

  const handleRename = useCallback(
    (fromKey: string, toKey: string): string | null => {
      const result = renameFrontmatterField(content, fromKey, toKey);
      if (!result.ok) return result.reason;
      if (result.text !== content) {
        const view = getPanelEditorView(panelId);
        view?.dispatch({
          changes: { from: result.from, to: result.to, insert: result.block },
        });
      }
      setOverrideMap((prev) => {
        const cur = prev[typeKey];
        if (!cur || !(fromKey in cur)) return prev;
        const next = { ...cur };
        next[toKey] = next[fromKey];
        delete next[fromKey];
        return { ...prev, [typeKey]: next };
      });
      return null;
    },
    [content, typeKey, panelId],
  );

  const parsed = useMemo(
    () => parseFrontmatter(content, propAliasMap),
    [content, propAliasMap],
  );

  useEffect(() => {
    if (!docKey) return;
    const tf = findTitleField(parsed.fields, propAliasMap);
    if (!tf) return;
    const stem = stripDocExt(String(tf.value ?? "").trim());
    if (!stem) return;
    const tab = useStore.getState().tabs[docKey];
    if (!tab) return;
    const expected = joinStemExt(stem, splitStemExt(tab.title).ext);
    if (tab.title !== expected) {
      useStore.getState().setTabTitle(docKey, expected);
    }
  }, [content, docKey, propAliasMap, parsed.fields]);
  // 撤销 / 删字段后键已不存在：剪掉失效类型覆盖，避免同键重建时被旧类型劫持（#1045）。
  // 布局恢复（#2078）先建空内容骨架再异步回填：content 为空时 parsed.fields 恒为空，
  // 若此时剪枝会把刚读回的类型覆盖（标签 / 多选等）全部删掉并写回 localStorage，
  // 表现为重启后类型被重置为列表。空内容阶段不剪枝，等回填后再按真实字段核对。
  useEffect(() => {
    if (!typeKey || content === "") return;
    setOverrideMap((prev) => {
      const cur = prev[typeKey];
      if (!cur) return prev;
      const present = new Set(parsed.fields.map((f) => f.key));
      const next: Record<string, FrontmatterType> = {};
      for (const [key, type] of Object.entries(cur)) {
        if (present.has(key)) next[key] = type;
      }
      if (Object.keys(next).length === Object.keys(cur).length) return prev;
      return { ...prev, [typeKey]: next };
    });
  }, [typeKey, parsed, content]);
  const allFields = useMemo(() => {
    if (Object.keys(typeOverrides).length === 0) return parsed.fields;
    return parsed.fields.map((f) => {
      const t = typeOverrides[f.key];
      return t && t !== f.type
        ? { ...f, type: t, display: formatFrontmatterValue(f.value, t) }
        : f;
    });
  }, [parsed, typeOverrides]);
  // 托管日期排除出可编辑列表：不渲染字段行、不计入字段数，写回时原样并回。
  const fields = useMemo(
    () => allFields.filter((f) => !isManagedDateKey(f.key)),
    [allFields],
  );
  // 可编辑用户字段数：默认显隐判定只看这个计数——为 0（仅托管日期或无字段）
  // 时默认折叠，≥1 时默认展开。
  const userFieldCount = fields.length;

  // 默认显隐策略（#2450 / #2719）：无用户字段（仅托管日期 / 无字段）默认
  // 折叠 + 自动隐藏——不渲染面板，鼠标滑入面板区域显现（折叠标题行）、滑出隐藏；
  // 有用户字段默认展开且不隐藏。仅在没有手动标记时生效；用户手动展开 / 折叠后
  // 写标记，模式切换与面板宿主重挂载都不覆盖。切文档（docKey 变）按新文档字段数
  // 重新判定。#2719：手动标记按文档记忆，不再被其他文档污染。
  useEffect(() => {
    // 只在切文档 / 字段数变化时重算，依赖不含 fullyHidden / collapsed——
    // 否则本 effect 的 set 会触发重渲染 → 重跑 → 再 set，分屏下两格互为触发源，
    // 直接无限循环（#2719 真机：Maximum update depth exceeded）。
    const lastKey = lastDefaultDocKeyByPanel.get(panelId) ?? "";
    const isDocSwitch = lastKey !== docKey;
    lastDefaultDocKeyByPanel.set(panelId, docKey);
    const manual = hasManualCollapsedChoice(docKey);
    if (isDocSwitch) {
      if (userFieldCount > 0) {
        setFullyHidden(docKey, false);
        setCollapsed(docKey, false);
      } else if (manual) {
        setFullyHidden(docKey, false);
      } else {
        setFullyHidden(docKey, true);
        setCollapsed(docKey, true);
      }
      return;
    }
    // 同文档：字段数从 0 → ≥1（用户添加了字段）才退出隐藏；手动折叠标记优先，
    // 默认判定不得覆盖用户选择（#2360）。
    if (userFieldCount > 0) {
      setFullyHidden(docKey, false);
      return;
    }
    if (manual) {
      setFullyHidden(docKey, false);
    }
  }, [userFieldCount, docKey, panelId, setCollapsed, setFullyHidden]);
  // 手动展开 / 折叠写入标记后立即退出自动隐藏态：effect 要等下一次渲染才看到
  // 标记，期间面板仍被哨兵取代（#2450 手动选择不被默认覆盖）。
  const handleFoldToggle = useCallback(() => {
    setFullyHidden(docKey, false);
    setCollapsedManual(!collapsed, docKey);
  }, [collapsed, setCollapsedManual, setFullyHidden, docKey]);
  const managedDates = useMemo(() => {
    const present = new Map(
      allFields.filter((f) => isManagedDateKey(f.key)).map((f) => [f.key, f]),
    );
    const out: { key: string; label: string; text: string }[] = [];
    for (const key of ["updated", "created"] as const) {
      const field = present.get(key);
      // 键存在但值非法时不回退（避免把文件时间冒充用户值）；键缺失才回退。
      const text = field ? managedDateDisplay(field.value) : fileTimes[key];
      if (text) {
        out.push({
          key,
          label: key === "created" ? "创建" : "修改",
          text,
        });
      }
    }
    return out;
  }, [allFields, fileTimes]);
  const titleField = findTitleField(fields, propAliasMap) ?? null;
  const titleView = titleField
    ? {
        ...titleField,
        display: titleField.display
          ? stripDocExt(titleField.display)
          : stripDocExt(tabTitle ?? "") || "未命名",
      }
    : null;
  const tagsField = fields.find((f) => f.key === "tags") ?? null;
  const rest = fields.filter((f) => f !== titleField && f !== tagsField);
  const editable = mode === "edit";

  // B 标签列整列对齐（D3）：量取面板内最长实际名称，超过 8em 基准时统一加宽；
  // ResizeObserver 兜底正文字号 / 窗口宽度变化引起的重排。
  useLayoutEffect(() => {
    const body = bBodyRef.current;
    if (!body || variant !== "B" || collapsed) return;
    const measure = () => {
      let max = 0;
      body
        .querySelectorAll<HTMLElement>(
          '[data-testid="dpb-row"] [data-testid="dpb-label"]',
        )
        .forEach((el) => {
          // 轨道被撑宽后标签会被拉伸，scrollWidth 恒等于轨道宽；
          // 临时按 max-content 量自然内容宽再还原，避免测量回音。
          const prev = el.style.width;
          el.style.width = "max-content";
          const natural = el.getBoundingClientRect().width;
          el.style.width = prev;
          if (natural > max) max = natural;
        });
      // 录入框宽度由 .dpb-rename 的 100% 跟随轨道（见 doc-property.css），
      // 不参与轨道测量：编辑态轨道与展示态同为 8em 基准 / 最长名，值列不跳。
      // 清除钮绝对定位在录入框内右侧，故轨道无需为它让位（#2446 / #2476）。
      const base = parseFloat(getComputedStyle(body).fontSize) * 8;
      const target = max;
      if (target > base) {
        body.style.setProperty("--dpb-label-col", `${target}px`);
      } else {
        body.style.removeProperty("--dpb-label-col");
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [variant, collapsed, fields, pendingRenameKey]);

  const titleIdx = titleField ? fields.indexOf(titleField) : -1;
  const tagsIdx = tagsField ? fields.indexOf(tagsField) : -1;
  const selectMode = editable && selected.size > 0;
  // 可选中节点 = 全部字段（含标题位）+ 标签行；值不参与选中（#1128）。
  // #2406：全选选择集纳入 title，故标题位不再排除。
  // rowId 口径须与渲染一致：tags 行用 "tags"，其余用数字索引（否则计数与实际高亮不符）。
  const selectableIds = useMemo(() => {
    const ids: FrontmatterRowId[] = [];
    fields.forEach((_, i) => ids.push(i === tagsIdx ? "tags" : i));
    return ids;
  }, [fields, tagsIdx]);

  const numericSelected = useCallback((): number[] => {
    return [...selectedRef.current]
      .filter((x): x is number => typeof x === "number")
      .sort((a, b) => a - b);
  }, []);

  // 结构写回前把托管日期并回用户排好的行序，只补缺失项、不还原顺序。
  const withManagedDates = useCallback(
    (editable: FrontmatterField[]): FrontmatterField[] =>
      mergeManagedDates(editable, parsed.fields, allFields),
    [allFields, parsed.fields],
  );

  const commitFields = useCallback(
    (next: FrontmatterField[], nextSel: FrontmatterRowId[]) => {
      const view = getPanelEditorView(panelId);
      if (!view) {
        log.error(
          "DocPropertyBar",
          `结构变更写回失败：本格编辑器未就绪（panelId=${panelId}）`,
        );
        applySelection(nextSel);
        return;
      }
      // 先 flush，再基于 fresh 快照算写回区间（节流期间 content prop 可能滞后）。
      if (docKey) flushTabContent(docKey);
      const base = docKey
        ? (useStore.getState().tabs[docKey]?.content ?? content)
        : content;
      const result = writeFrontmatterOrdered(base, withManagedDates(next));
      if (result.text !== base) {
        view.dispatch({
          changes: { from: result.from, to: result.to, insert: result.block },
        });
      }
      applySelection(nextSel);
    },
    [content, docKey, panelId, withManagedDates, applySelection],
  );

  const handleAutoFocusHandled = useCallback(
    (key: string) => {
      if (pendingRenameByDoc.get(docKey) === key) setPendingRenameKey(null);
    },
    [docKey, setPendingRenameKey],
  );

  /** 控件区插入：空态先建 frontmatter 块；指定类型空字段单事务写回，一次可撤销。 */
  const insertField = useCallback(
    (type: FrontmatterType, index?: number, preferredKey?: string) => {
      const base = parsed.present
        ? fields
        : parseFrontmatter(newDocFrontmatter(), propAliasMap).fields;
      const at = Math.max(0, Math.min(base.length, index ?? base.length));
      const key = uniqueKey(
        preferredKey ?? NEW_FIELD_KEY,
        base.map((f) => f.key),
      );
      commitFields(
        [
          ...base.slice(0, at),
          { key, type, value: "", display: "" },
          ...base.slice(at),
        ],
        [],
      );
      setOverrideMap((prev) => {
        const cur = prev[typeKey] ?? {};
        return { ...prev, [typeKey]: { ...cur, [key]: type } };
      });
      setPendingRenameKey(preferredKey ? null : key);
    },
    [
      parsed.present,
      fields,
      propAliasMap,
      commitFields,
      typeKey,
      setPendingRenameKey,
    ],
  );

  const toggleRow = useCallback(
    (id: FrontmatterRowId) => {
      const next = new Set(selectedRef.current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      applySelection([...next]);
    },
    [applySelection],
  );

  // #2406：只做全选（含 title），无反选；重复点击保持全选。
  const handleSelectAll = useCallback(
    () => applySelection(selectableIds),
    [selectableIds, applySelection],
  );

  const handleClear = useCallback(() => applySelection([]), [applySelection]);

  const handleCopy = useCallback(
    (cut: boolean) => {
      const nums = numericSelected();
      const wantsTags = selectedRef.current.has("tags") && tagsIdx >= 0;
      const idxs = wantsTags ? [...nums, tagsIdx] : nums;
      if (idxs.length === 0) return;
      const payload = encodeFieldSelection(fields, idxs);
      setFieldSelection(payload);
      setClipboard(payload);
      if (!cut) return;
      const dropSet = new Set(nums);
      const next = fields.filter((_, i) => !dropSet.has(i));
      if (wantsTags) {
        const ti = next.findIndex((f) => f.key === "tags");
        if (ti >= 0) next[ti] = { ...next[ti], value: [], display: "" };
      }
      commitFields(next, []);
    },
    [fields, tagsIdx, numericSelected, commitFields],
  );

  const handlePaste = useCallback(() => {
    const payload = clipboard ?? getFieldSelection();
    const clones = decodeFieldSelection(payload);
    if (clones.length === 0) return;
    const nums = numericSelected();
    const anchor = nums.length > 0 ? Math.max(...nums) : fields.length - 1;
    const insertAt = Math.max(0, Math.min(fields.length, anchor + 1));
    const taken = new Set(fields.map((f) => f.key));
    const pasted = clones.map((f) => {
      const key = uniqueKey(f.key, taken);
      taken.add(key);
      return key === f.key ? f : { ...f, key };
    });
    commitFields(
      [...fields.slice(0, insertAt), ...pasted, ...fields.slice(insertAt)],
      [],
    );
    // 载荷带类型：登记覆盖，避免空值回解析把 select / 布尔等降级成未识别。
    setOverrideMap((prev) => {
      const cur = prev[typeKey] ?? {};
      const merged = { ...cur };
      for (const f of pasted) merged[f.key] = f.type;
      return { ...prev, [typeKey]: merged };
    });
  }, [clipboard, fields, numericSelected, commitFields, typeKey]);

  const handleDelete = useCallback(() => {
    // #2412：title / tags 不再排除，选中即真删除（tags 不再置空保留）。
    const nums = numericSelected();
    if (nums.length === 0 && !selectedRef.current.has("tags")) return;
    const dropSet = new Set(nums);
    if (selectedRef.current.has("tags")) dropSet.add(tagsIdx);
    const next = fields.filter((_, i) => !dropSet.has(i));
    commitFields(next, []);
  }, [fields, tagsIdx, numericSelected, commitFields]);

  /** B 态行内单行删除：把该行设为唯一选中后复用批量删除，保持单事务可撤销（P-4）。 */
  const handleDeleteRow = useCallback(
    (id: FrontmatterRowId) => {
      applySelection([id]);
      handleDelete();
    },
    [applySelection, handleDelete],
  );

  const handleMove = useCallback(
    (delta: 1 | -1) => {
      const nums = numericSelected();
      if (nums.length === 0) return;
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      if (delta < 0 && min === 0) return;
      if (delta > 0 && max === fields.length - 1) return;
      const target = delta > 0 ? max + 2 : min - 1;
      const next = moveFieldBlock(fields, nums, target);
      const moved = nums.map((i) => fields[i]);
      const newSel = moved.map((f) => next.indexOf(f)).filter((i) => i >= 0);
      commitFields(next, newSel);
    },
    [fields, numericSelected, commitFields],
  );

  const rowIdFromEl = (el: Element): FrontmatterRowId | null => {
    const raw = el.getAttribute("data-row-id");
    if (raw == null) return null;
    return raw === "tags" ? "tags" : Number(raw);
  };

  const dropRows = (): HTMLElement[] => {
    const root = panelRef.current;
    if (!root) return [];
    return Array.from(
      root.querySelectorAll<HTMLElement>("[data-row-id]"),
    ).filter((el) => el.getAttribute("data-row-id") !== "tags");
  };

  const computeDropIndex = (clientX: number, clientY: number): number => {
    const rows = dropRows();
    if (rows.length === 0) return fields.length;
    if (variant === "B") {
      for (const el of rows) {
        const r = el.getBoundingClientRect();
        if (clientY < r.top + r.height / 2) {
          return Number(el.getAttribute("data-row-id"));
        }
      }
      return fields.length;
    }
    // A 态胶囊换行：DOM 顺序不等于垂直顺序，按视觉行（centerY）分组，
    // 行内再用水平中线区分 before / after。
    const groups: {
      top: number;
      bottom: number;
      center: number;
      chips: { id: number; cx: number }[];
    }[] = [];
    for (const el of rows) {
      const r = el.getBoundingClientRect();
      const cy = r.top + r.height / 2;
      const g = groups.find((v) => Math.abs(v.center - cy) <= 2);
      if (g) {
        g.top = Math.min(g.top, r.top);
        g.bottom = Math.max(g.bottom, r.bottom);
        g.chips.push({
          id: Number(el.getAttribute("data-row-id")),
          cx: r.left + r.width / 2,
        });
      } else {
        groups.push({
          top: r.top,
          bottom: r.bottom,
          center: cy,
          chips: [
            {
              id: Number(el.getAttribute("data-row-id")),
              cx: r.left + r.width / 2,
            },
          ],
        });
      }
    }
    groups.sort((a, b) => a.top - b.top);
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (clientY < g.top) return Math.min(...g.chips.map((c) => c.id));
      if (clientY > g.bottom) continue;
      const chips = [...g.chips].sort((a, b) => a.cx - b.cx);
      for (const c of chips) {
        if (clientX < c.cx) return c.id;
      }
      const next = groups[i + 1];
      return next ? Math.min(...next.chips.map((c) => c.id)) : fields.length;
    }
    return fields.length;
  };

  const dropTopFor = (index: number): number => {
    const root = panelRef.current;
    if (!root) return 0;
    const panelRect = root.getBoundingClientRect();
    // #2890：拖拽标识线位置必须按「字段在 fields 中的真实行」计算。tags 行
    // 不参与行拖拽排序（dropRows 过滤），但它是可插入字段的位置锚点；仅 dates
    // 或只有 tags 时 rows 为空，旧实现直接 return 0 把线画到面板顶部。这里
    // 按 index 找到实际行（tags 单独映射），无行时落到控件区下方（首行位置）。
    const rowForField = (fieldIndex: number): HTMLElement | null => {
      if (fieldIndex < 0 || fieldIndex >= fields.length) return null;
      const field = fields[fieldIndex];
      if (field === tagsField) {
        return root.querySelector<HTMLElement>('[data-row-id="tags"]');
      }
      return root.querySelector<HTMLElement>(`[data-row-id="${fieldIndex}"]`);
    };
    const lastIndex = index >= fields.length ? fields.length - 1 : index;
    const el = rowForField(lastIndex);
    if (el) {
      const r = el.getBoundingClientRect();
      return (index >= fields.length ? r.bottom : r.top) - panelRect.top;
    }
    const picker = root.querySelector<HTMLElement>(
      '[data-testid="dpb-field-palette"]',
    );
    if (picker) {
      return picker.getBoundingClientRect().bottom - panelRect.top;
    }
    return 0;
  };

  const dropIndicatorFor = (index: number): DropIndicator => {
    if (variant === "B") {
      return {
        index,
        orientation: "h",
        top: dropTopFor(index),
        left: null,
        height: null,
      };
    }
    const root = panelRef.current;
    const rowsEls = dropRows();
    if (!root || rowsEls.length === 0) {
      return { index, orientation: "v", top: 0, left: 0, height: 0 };
    }
    const panelRect = root.getBoundingClientRect();
    const originX = panelRect.left + root.clientLeft;
    const originY = panelRect.top + root.clientTop;
    const boxes: DropRowBox[] = rowsEls.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        id: Number(el.getAttribute("data-row-id")),
        left: r.left - originX,
        top: r.top - originY,
        width: r.width,
        height: r.height,
      };
    });
    const g = aDropIndicator(index, boxes, fields.length);
    return {
      index,
      orientation: "v",
      top: g.top,
      left: g.left,
      height: g.height,
    };
  };

  const onHandlePointerDown = (
    e: React.PointerEvent<HTMLSpanElement>,
    id: FrontmatterRowId,
  ) => {
    if (!editable) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const movable = typeof id === "number";
    let started = false;
    let over: number | null = null;

    const onMove = (ev: PointerEvent) => {
      if (!started) {
        if (
          Math.abs(ev.clientY - startY) + Math.abs(ev.clientX - startX) <
          DRAG_THRESHOLD
        ) {
          return;
        }
        if (!movable) return;
        started = true;
      }
      over = computeDropIndex(ev.clientX, ev.clientY);
      setDrop(dropIndicatorFor(over));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDrop(null);
      if (!started) {
        toggleRow(id);
        return;
      }
      if (over == null) return;
      const nums = [...selectedRef.current]
        .filter((x): x is number => typeof x === "number")
        .sort((a, b) => a - b);
      const moveIdxs = nums.includes(id as number) ? nums : [id as number];
      const next = moveFieldBlock(fields, moveIdxs, over);
      const moved = moveIdxs.map((i) => fields[i]);
      const newSel = moved.map((f) => next.indexOf(f)).filter((i) => i >= 0);
      commitFields(next, newSel);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const onPanelClickCapture = (e: React.MouseEvent) => {
    if (!editable || selectedRef.current.size === 0) return;
    const t = e.target as HTMLElement | null;
    if (!t || typeof t.closest !== "function") return;
    if (t.closest('[data-testid="dpb-row-handle"]')) return;
    const rowEl = t.closest("[data-row-id]");
    if (!rowEl) return;
    e.preventDefault();
    e.stopPropagation();
    const id = rowIdFromEl(rowEl);
    if (id != null) toggleRow(id);
  };

  // 双击标题行（整行含空白区）切换折叠 / 展开（#2720）。标题行 = B 的
  // .dpb-b-head / A 的 .dpb-a-line；控件（倒三角 / 更多菜单 / 添加字段 / 行）
  // 自身已有单击行为，双击落在其上 SHALL NOT 触发折叠，避免与 #2725 的
  // MoreMenu hover / 点击逻辑抢事件。单击空白区不触发（双击才触发）。
  const onPanelDoubleClickCapture = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement | null;
    if (!t || typeof t.closest !== "function") return;
    const head = t.closest(".dpb-b-head, .dpb-a-line");
    if (!head) return;
    if (t.closest(PANEL_CONTROL_SELECTOR)) return;
    e.preventDefault();
    e.stopPropagation();
    handleFoldToggle();
  };

  // 面板是 `.cm-content`（contenteditable）的子节点：点击面板空白 / 边缘时，
  // 浏览器原生行为会把焦点与选区送进 contenteditable，正文出现光标（#2414）。
  // 在面板根拦截 mousedown 的默认行为即可阻断；控件（输入框 / 按钮 / 值区 /
  // 行）自身已处理聚焦，必须放行，否则改名、编辑、拖动全失效。
  const onPanelMouseDownCapture = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement | null;
    if (!t || typeof t.closest !== "function") return;
    if (t.closest(PANEL_CONTROL_SELECTOR)) return;
    e.preventDefault();
  };

  useEffect(() => {
    if (!editable || selected.size === 0) return;
    const onDocClick = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || typeof t.closest !== "function") return;
      if (t.closest("[data-row-id]")) return;
      if (t.closest('[data-testid="dpb-ops"]')) return;
      if (t.closest('[data-testid="dpb-tools"]')) return;
      // 「更多」菜单 portal 到 body，点菜单项（如全选）不应被当作面板外点击清空选中。
      if (t.closest(".dpb-menu")) return;
      if (selectedRef.current.size > 0) applySelection([]);
    };
    document.addEventListener("click", onDocClick);
    return () => document.removeEventListener("click", onDocClick);
  }, [editable, selected.size, applySelection]);

  // 「添加字段」：内联选择区开关。展开时若处于折叠态先展开卡片（选择区在卡内）。
  const togglePalette = useCallback(() => {
    if (!paletteOpen) {
      setFullyHidden(docKey, false);
      setCollapsed(docKey, false);
    }
    setPaletteOpen((v) => !v);
  }, [paletteOpen, setCollapsed, setFullyHidden]);

  useEffect(() => {
    if (!paletteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const t = e.target as Element | null;
      if (t && typeof t.closest === "function" && panelRef.current?.contains(t))
        e.stopPropagation();
      setPaletteOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [paletteOpen, panelRef]);

  // 页签右键菜单「添加字段」：仅本面板文档匹配时开板并滚入视野。
  // 预览态 / 隐藏态不响应也不消费，请求保留到条件满足（如切回编辑态）。
  useEffect(() => {
    if (!paletteRequest || paletteRequest.docKey !== docKey) return;
    if (!editable || hidden) return;
    setFullyHidden(docKey, false);
    setCollapsed(docKey, false);
    setPaletteOpen(true);
    consumePaletteRequest(paletteRequest.seq);
    window.requestAnimationFrame(() => {
      pickerRef.current?.scrollIntoView({ block: "nearest" });
    });
  }, [
    paletteRequest,
    docKey,
    editable,
    hidden,
    collapsed,
    setCollapsed,
    setFullyHidden,
    consumePaletteRequest,
  ]);

  useEffect(() => {
    if (hidden) setPaletteOpen(false);
  }, [hidden]);

  const hitFieldArea = (clientX: number, clientY: number): boolean => {
    const panel = panelRef.current;
    if (!panel) return false;
    const el = document.elementFromPoint(clientX, clientY);
    if (!el || typeof el.closest !== "function") return false;
    if (!panel.contains(el)) return false;
    if (el.closest('[data-testid="dpb-tools"]')) return false;
    if (el.closest(".dpb-b-head")) return false;
    if (el.closest(".dpb-b-foot")) return false;
    if (el.closest(".dpb-ops")) return false;
    if (el.closest(".dpb-menu")) return false;
    if (el.closest(".dpb-picker")) return false;
    return true;
  };

  const onPaletteItemPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    type: FrontmatterType,
  ) => {
    if (!editable) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let started = false;
    let over: number | null = null;
    let inside = false;

    const onMove = (ev: PointerEvent) => {
      if (!started) {
        if (
          Math.abs(ev.clientY - startY) + Math.abs(ev.clientX - startX) <
          DRAG_THRESHOLD
        ) {
          return;
        }
        started = true;
        suppressItemClick.current = true;
      }
      inside = hitFieldArea(ev.clientX, ev.clientY);
      over = inside ? computeDropIndex(ev.clientX, ev.clientY) : null;
      setDrop(over != null ? dropIndicatorFor(over) : null);
      setGhost({ type, x: ev.clientX, y: ev.clientY });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setGhost(null);
      setDrop(null);
      if (!started) return;
      if (inside && over != null) {
        insertField(type, over, type === "tags" ? "tags" : undefined);
      }
      window.setTimeout(() => {
        suppressItemClick.current = false;
      }, 0);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // 新增字段与改类型菜单共用注册表全量 13 项（含「单选」，排在「开关」前）。
  const pickerTypes = paletteOpen ? PROP_FIELD_TYPES : [];

  const paletteBlock =
    paletteOpen && editable ? (
      <div
        ref={pickerRef}
        className="dpb-picker"
        data-testid="dpb-field-palette"
        role="group"
        aria-label="添加字段控件区"
      >
        <div className="dpb-picker-head">
          <button
            type="button"
            className="dpb-picker-close"
            data-testid="dpb-palette-close"
            title="关闭"
            aria-label="关闭字段类型选择区"
            onClick={() => setPaletteOpen(false)}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
        <div className="dpb-picker-body">
          <div className="dpb-picker-items">
            {pickerTypes.map((t) => (
              <button
                key={t.id}
                type="button"
                className="dpb-picker-item"
                data-testid="dpb-palette-item"
                data-type={t.id}
                title={t.label}
                onPointerDown={(e) => onPaletteItemPointerDown(e, t.id)}
                onClick={() => {
                  if (suppressItemClick.current) {
                    suppressItemClick.current = false;
                    return;
                  }
                  insertField(
                    t.id,
                    undefined,
                    t.id === "tags" ? "tags" : undefined,
                  );
                }}
              >
                <span className="dpb-picker-ico">
                  <TypeIcon type={t.id} />
                </span>
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    ) : null;

  const dragGhost =
    ghost &&
    createPortal(
      <span
        className="dpb-drag-ghost"
        data-testid="dpb-drag-ghost"
        style={{ left: ghost.x, top: ghost.y }}
      >
        <TypeIcon type={ghost.type} />
        {TYPE_LABEL[ghost.type]}
      </span>,
      document.body,
    );

  // 隐藏态（⌘⇧Y / 新建默认）：面板不渲染，只留右缘一条竖向恢复条。
  // 点击恢复面板；不聚焦正文（恢复入口不该抢走光标，#2617）。
  if (hidden) {
    return (
      <button
        type="button"
        className="dpb-reopen"
        data-testid="dpb-reopen"
        aria-label="显示文档属性"
        title="显示文档属性（⌘⇧Y）"
        onClick={() => setHidden(docKey, false)}
      >
        <Icon name="chevronLeft" size={12} />
      </button>
    );
  }

  // #2450：完全隐藏态默认不渲染面板，只留一条与面板同位的透明 hover 哨兵；
  // 鼠标滑入哨兵显示面板，移出恢复隐藏。哨兵与面板同宽同高占位，故显示前后
  // 正文不跳动。手动展开 / 折叠写标记后不再进入本态（见上方默认显隐 effect）。
  if (fullyHidden && !hoverRevealed) {
    return (
      <div
        className="dpb-reveal-zone"
        data-testid="dpb-reveal-zone"
        aria-hidden="true"
        onMouseEnter={() => setHoverRevealed(true)}
      />
    );
  }

  // D8：预览态也渲染折叠控件（常显、可点击）；编辑态仍由 CSS 默认透明、
  // 标题行 hover/focus 显现。折叠只改展示，不写回内容。
  const foldTriangle = (
    <button
      type="button"
      className="dpb-fold-triangle"
      data-testid="dpb-fold-triangle"
      aria-expanded={!collapsed}
      aria-label={collapsed ? "展开" : "折叠"}
      title={collapsed ? "展开" : "折叠"}
      onClick={handleFoldToggle}
    >
      <Icon name="foldTriangle" size={14} className="dpb-fold-triangle-icon" />
    </button>
  );

  const managedDatesView =
    managedDates.length > 0 ? (
      <span className="dpb-dates" data-testid="dpb-managed-dates">
        {managedDates.map((d) => (
          <span
            className="dpb-date"
            data-testid="dpb-managed-date"
            data-key={d.key}
            key={d.key}
          >
            {/* 托管日期值斜体 + 下角标 C/M（doc-property-batch23 / 1.1）；
                汉字「创建 / 修改」标签已取消，键义由下角标承载。 */}
            <span className="dpb-date-value">{d.text}</span>
            <sub className="dpb-date-sub">
              {d.key === "created" ? "C" : "M"}
            </sub>
          </span>
        ))}
      </span>
    ) : null;

  const opsBar =
    editable && selected.size > 0 && !collapsed ? (
      <OpsBar
        count={selected.size}
        canPaste={clipboard !== null && clipboard.fields.length > 0}
        onCopy={() => handleCopy(false)}
        onCut={() => handleCopy(true)}
        onPaste={handlePaste}
        onUp={() => handleMove(-1)}
        onDown={() => handleMove(1)}
        onDelete={handleDelete}
        onClear={handleClear}
      />
    ) : null;

  const dropLine = drop ? (
    <span
      className="dpb-drop-line"
      data-testid="dpb-drop-line"
      data-orientation={drop.orientation}
      style={
        drop.orientation === "v"
          ? { top: drop.top, left: drop.left ?? 0, height: drop.height ?? 0 }
          : { top: drop.top }
      }
    />
  ) : null;

  if (variant === "B") {
    return (
      <div
        ref={panelRef}
        className={`dpb-panel dpb-b${editable ? "" : " dpb-readonly"}${selectMode ? " select-mode" : ""}${drop ? " dpb-dragging" : ""}${collapsed ? " dpb-collapsed" : ""}`}
        data-testid="dpb-b"
        onClickCapture={onPanelClickCapture}
        onDoubleClickCapture={onPanelDoubleClickCapture}
        onMouseDownCapture={onPanelMouseDownCapture}
        onMouseLeave={fullyHidden ? () => setHoverRevealed(false) : undefined}
      >
        <div className="dpb-b-head">
          {foldTriangle}
          <span className="dpb-b-title">文档属性</span>
          <span className="dpb-b-tools" data-testid="dpb-tools">
            {editable && (
              <MoreMenu
                templates={propTemplates}
                onApply={handleApplyTemplate}
                onAddField={togglePalette}
                onCopyFromFile={handleCopyFromFile}
                onSelectAll={handleSelectAll}
                canCopyFile={isTauriEnv()}
              />
            )}
            {tplStatus && (
              <span
                className="dpb-tpl-status"
                data-testid="dpb-tpl-status"
                role="status"
              >
                {tplStatus}
              </span>
            )}
          </span>
          {opsBar}
        </div>
        {!collapsed && (
          <div className="dpb-b-body" ref={bBodyRef}>
            {paletteBlock}
            {dropLine}
            {fields.map((field, i) => {
              const rowId: FrontmatterRowId = field === tagsField ? "tags" : i;
              return (
                <div
                  className={`dpb-b-row${i === fields.length - 1 ? " dpb-b-row-last" : ""}${selected.has(rowId) ? " dpb-row-selected" : ""}`}
                  key={field.key}
                  data-testid="dpb-row"
                  data-key={field.key}
                  data-row-id={rowId}
                  data-locked={isManagedDateKey(field.key) ? "true" : undefined}
                >
                  <span
                    className="dpb-b-handle"
                    data-testid="dpb-row-handle"
                    aria-label="点击选中（可多选）· 拖动排序"
                    onPointerDown={(e) => onHandlePointerDown(e, rowId)}
                  >
                    {editable ? "⠿" : ""}
                  </span>
                  <span className="dpb-b-type">
                    <TypeSelector
                      field={field}
                      editable={editable}
                      onPick={handlePickType}
                    />
                  </span>
                  <RenameLabel
                    field={field}
                    editable={editable}
                    className="dpb-b-label"
                    selectId={rowId}
                    selected={selected.has(rowId)}
                    onSubmit={handleRename}
                    autoFocusKey={pendingRenameKey}
                    onAutoFocusHandled={handleAutoFocusHandled}
                  />
                  <span className="dpb-b-value">
                    {field === tagsField ? (
                      <TagsCell
                        field={field}
                        editable={editable}
                        onCommit={handleCommitField}
                        selected={selected.has("tags")}
                      />
                    ) : (
                      <FieldValue
                        field={
                          field === titleField && titleView ? titleView : field
                        }
                        editable={editable}
                        docPath={docId}
                        onCommit={handleCommitField}
                      />
                    )}
                    {typeErrors[field.key] && (
                      <span
                        className="dpb-error"
                        data-testid="dpb-error"
                        role="status"
                      >
                        {typeErrors[field.key]}
                      </span>
                    )}
                  </span>
                  <span className="dpb-b-x">
                    {editable && !selectMode ? (
                      // #2412：title / tags 行放开删除，与其余字段共用同一删除链路。
                      <button
                        type="button"
                        className="dpb-row-x"
                        data-testid="dpb-row-del"
                        title="删除该字段"
                        aria-label={`删除字段 ${field.key}`}
                        onClick={() => handleDeleteRow(rowId)}
                      >
                        <Icon name="close" size={14} />
                      </button>
                    ) : null}
                  </span>
                </div>
              );
            })}
            {managedDatesView && (
              <div className="dpb-b-foot" data-testid="dpb-foot">
                {managedDatesView}
              </div>
            )}
            {dragGhost}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      ref={panelRef}
      className={`dpb-panel dpb-a${editable ? "" : " dpb-readonly"}${selectMode ? " select-mode" : ""}${drop ? " dpb-dragging" : ""}${collapsed ? " dpb-collapsed" : ""}`}
      data-testid="dpb-a"
      onClickCapture={onPanelClickCapture}
      onDoubleClickCapture={onPanelDoubleClickCapture}
      onMouseDownCapture={onPanelMouseDownCapture}
      onMouseLeave={fullyHidden ? () => setHoverRevealed(false) : undefined}
    >
      <div className="dpb-a-line">
        {foldTriangle}
        {titleField ? (
          <span
            className={`dpb-a-title-cell${selected.has(titleIdx) ? " dpb-row-selected" : ""}`}
            data-row-id={titleIdx}
          >
            {editable && (
              <span
                className="dpb-row-handle dpb-row-handle-title"
                data-testid="dpb-row-handle"
                aria-label="点击选中标题位"
                onPointerDown={(e) => onHandlePointerDown(e, titleIdx)}
              >
                ⠿
              </span>
            )}
            <TitleValue
              field={titleView}
              editable={editable}
              onCommit={handleCommitField}
            />
          </span>
        ) : (
          <span className="dpb-a-title">（无标题）</span>
        )}
        <span className="dpb-a-spacer" />
        <span className="dpb-a-tools" data-testid="dpb-tools">
          {editable && (
            <MoreMenu
              templates={propTemplates}
              onApply={handleApplyTemplate}
              onAddField={togglePalette}
              onCopyFromFile={handleCopyFromFile}
              onSelectAll={handleSelectAll}
              canCopyFile={isTauriEnv()}
            />
          )}
          {tplStatus && (
            <span
              className="dpb-tpl-status"
              data-testid="dpb-tpl-status"
              role="status"
            >
              {tplStatus}
            </span>
          )}
        </span>
        {opsBar}
      </div>
      {!collapsed && (
        <>
          {paletteBlock}
          {dropLine}
          <div className="dpb-a-meta">
            {rest.map((field) => {
              const rowId = fields.indexOf(field);
              return (
                <span
                  className={`dpb-chip${selected.has(rowId) ? " dpb-row-selected" : ""}`}
                  key={field.key}
                  data-testid="dpb-row"
                  data-key={field.key}
                  data-row-id={rowId}
                  data-locked={isManagedDateKey(field.key) ? "true" : undefined}
                >
                  {editable && (
                    <span
                      className="dpb-row-handle"
                      data-testid="dpb-row-handle"
                      aria-label="点击选中（可多选）· 拖动排序"
                      onPointerDown={(e) => onHandlePointerDown(e, rowId)}
                    >
                      ⠿
                    </span>
                  )}
                  {editable && (
                    <TypeSelector
                      field={field}
                      editable={editable}
                      onPick={handlePickType}
                    />
                  )}
                  <RenameLabel
                    field={field}
                    editable={editable}
                    className="dpb-k"
                    selectId={rowId}
                    selected={selected.has(rowId)}
                    onSubmit={handleRename}
                    autoFocusKey={pendingRenameKey}
                    onAutoFocusHandled={handleAutoFocusHandled}
                  />
                  <FieldValue
                    field={field}
                    editable={editable && !isManagedDateKey(field.key)}
                    docPath={docId}
                    onCommit={handleCommitField}
                  />
                  {typeErrors[field.key] && (
                    <span
                      className="dpb-error"
                      data-testid="dpb-error"
                      role="status"
                    >
                      {typeErrors[field.key]}
                    </span>
                  )}
                  {editable && !selectMode ? (
                    <button
                      type="button"
                      className="dpb-row-x"
                      data-testid="dpb-row-del"
                      title="删除该字段"
                      aria-label={`删除字段 ${field.key}`}
                      onClick={() => handleDeleteRow(rowId)}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  ) : null}
                </span>
              );
            })}
            {tagsField && (
              <span
                className={`dpb-chip${selected.has("tags") ? " dpb-row-selected" : ""}`}
                data-testid="dpb-row"
                data-key="tags"
                data-row-id="tags"
              >
                {editable && (
                  <span
                    className="dpb-row-handle"
                    data-testid="dpb-row-handle"
                    aria-label="点击选中标签行"
                    onPointerDown={(e) => onHandlePointerDown(e, "tags")}
                  >
                    ⠿
                  </span>
                )}
                {editable && <TypeIcon type="array" />}
                <RenameLabel
                  field={tagsField}
                  editable={editable}
                  className="dpb-k"
                  selectId="tags"
                  selected={selected.has("tags")}
                  onSubmit={handleRename}
                  autoFocusKey={pendingRenameKey}
                  onAutoFocusHandled={handleAutoFocusHandled}
                />
                <TagsCell
                  field={tagsField}
                  editable={editable}
                  onCommit={handleCommitField}
                  selected={selected.has("tags")}
                />
                {/* #2412：A 变体 tags 行同样放开删除，与 B 变体行为一致。 */}
                {editable && !selectMode && (
                  <button
                    type="button"
                    className="dpb-row-x"
                    data-testid="dpb-row-del"
                    title="删除该字段"
                    aria-label="删除字段 tags"
                    onClick={() => handleDeleteRow("tags")}
                  >
                    <Icon name="close" size={14} />
                  </button>
                )}
              </span>
            )}
          </div>
        </>
      )}
      {!collapsed && managedDatesView && (
        <div className="dpb-a-foot" data-testid="dpb-foot">
          {managedDatesView}
        </div>
      )}
      {dragGhost}
    </div>
  );
}
