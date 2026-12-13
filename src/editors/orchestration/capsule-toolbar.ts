/**
 * 胶囊选区工具条（#572）。
 *
 * 上下两行按钮：上层放高频动作，下层放次级动作；带二级面板的按钮（颜色 / 对齐 /
 * 下划线 / AI）在 pointer 悬停时展开，面板保持展开直到外部点击 / Esc / 选中项。
 * 按钮在 pointerdown 阻止默认行为，避免点击时丢失编辑器选区。
 */
import { iconSvg, type IconName } from "../../ui/icons";
import { renderIcon } from "../icons";
import { createColorRow, type ColorSwatch } from "./color-palette";
import { getUnderlineStyles } from "../../lib/dataSurfaces/store";

export interface CapsuleItem {
  id: string;
  label: string;
  icon: IconName;
  run: () => void;
  /** 所在行：top 上层（高频）/ bottom 下层（次级）；缺省 top（向后兼容）。 */
  row?: "top" | "bottom";
  /** 当前选区处于该动作的激活态时高亮（如选中文字已加粗 → 加粗按钮激活）。 */
  active?: boolean;
  /**
   * 动态图标：按钮渲染时调用，返回当前应显示的图标名。
   * 用于「转换」这类图标随当前块型变化的按钮（#3）。
   */
  dynamicIcon?: () => IconName;
}

export interface CapsulePalette {
  font: readonly ColorSwatch[];
  background: readonly ColorSwatch[];
  apply: (kind: "font" | "background", className: string) => void;
  /** 当前选区已应用的色类（用于色板选中态）。 */
  current?: () => { font?: string; background?: string };
}

/** 对齐二级面板配置：当前块对齐 + 应用回调。 */
export interface CapsuleAlign {
  current: string | null;
  /**
   * 应用对齐值。`left/center/right/justify/distribute` 为块对齐；
   * `indent` / `outdent` 为增加 / 减少缩进（复用块菜单「对齐与缩进」语义）。
   */
  run: (
    value:
      | "left"
      | "center"
      | "right"
      | "justify"
      | "distribute"
      | "indent"
      | "outdent",
  ) => void;
}

/** AI 二级面板配置：把选中文本带入 AI 输入框的三个动作。 */
export interface CapsuleAi {
  run: (id: "ai-rewrite" | "ai-translate" | "ai-polish") => void;
}

/** 转换二级面板配置：块转换目标清单（每项自带图标 / 文案 / 应用回调）。 */
export interface CapsuleConvert {
  items: Array<{ id: string; label: string; icon: IconName; run: () => void }>;
}

/** 下划线二级面板配置：patch 线型/线色（空串=移除该属性），"restore" 恢复默认。 */
export interface CapsuleUnderline {
  run: (patch: { style?: string; color?: string } | "restore") => void;
  /** 当前选区下划线的线型/线色（用于面板选中态与样例取色）。 */
  current?: () => { style?: string; color?: string };
}

export interface CapsuleHandle {
  element: HTMLDivElement;
  destroy: () => void;
}

const GAP = 8;

/**
 * 跨实例互斥（#2380）：同一时刻全局只允许挂一块二级面板。
 * `table.ts` 会跑两条独立实例（表格选区胶囊 + 单元格编辑胶囊），各自持有
 * 独立的 `openPanel` 槽；打开新面板前必须先关掉别的实例遗留的面板。
 * 用函数身份比较，避免字符串 id 误判。
 */
let activePanelCloser: (() => void) | null = null;

/** 面板类型：决定点击按钮时打开哪一块浮层。 */
type PanelKind = "color" | "align" | "underline" | "ai" | "convert";

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  return el;
}

/** 对齐二级面板七项（#8）：左 / 居中 / 右 / 两端 / 分散 + 增加 / 减少缩进。 */
export const ALIGN_OPTIONS: Array<{
  value:
    | "left"
    | "center"
    | "right"
    | "justify"
    | "distribute"
    | "indent"
    | "outdent";
  label: string;
  icon: IconName;
}> = [
  { value: "left", label: "左对齐", icon: "alignLeft" },
  { value: "center", label: "居中", icon: "alignCenter" },
  { value: "right", label: "右对齐", icon: "alignRight" },
  { value: "justify", label: "两端对齐", icon: "alignJustify" },
  { value: "distribute", label: "分散对齐", icon: "alignDistribute" },
  { value: "indent", label: "增加缩进", icon: "indent" },
  { value: "outdent", label: "减少缩进", icon: "outdent" },
];

/** AI 二级面板三项（#4）：合并改写 / 翻译 / 润色到一个按钮。 */
const AI_OPTIONS: Array<{
  id: "ai-rewrite" | "ai-translate" | "ai-polish";
  label: string;
  icon: IconName;
}> = [
  { id: "ai-rewrite", label: "改写", icon: "edit" },
  { id: "ai-translate", label: "翻译", icon: "globe" },
  { id: "ai-polish", label: "润色", icon: "sparkle" },
];

/**
 * 颜色入口（#10）：标准 `FormatColorTextOutlined` 图标（与色板同源，16px 槽位），
 * 按当前文字色着色；下方叠一枚背景色块（绝对定位，不挤动 A 的居中）。
 */
function colorGlyphEl(
  current: { font?: string; background?: string },
  palette: CapsulePalette,
): HTMLElement {
  const fontColor = current.font
    ? palette.font.find((c) => c.className === current.font)?.swatch ||
      "var(--app-text)"
    : "var(--app-text)";
  const bg = current.background
    ? palette.background.find((c) => c.className === current.background)
        ?.swatch || "transparent"
    : "transparent";
  const icon = renderIcon("FormatColorTextOutlined");
  icon.setAttribute("aria-hidden", "true");
  icon.style.color = fontColor;
  const swatch = document.createElement("span");
  swatch.className = "capsule-color-swatch";
  swatch.style.background = bg;
  const wrap = document.createElement("span");
  wrap.className = "capsule-color-glyph";
  wrap.append(icon, swatch);
  if (current.font) wrap.dataset.fontClass = current.font;
  if (current.background) wrap.dataset.bgClass = current.background;
  return wrap;
}

/** 二级面板小三角（#2364）：竖向 caret，贴图标右缘、中线对齐图标中线。 */
function caretEl(): HTMLElement {
  const el = document.createElement("span");
  el.className = "capsule-caret";
  el.setAttribute("aria-hidden", "true");
  return el;
}

/** 色类 → 实色（与 `color-palette.ts` 色板同源，用于字形取色）。 */

export function createCapsuleToolbar(
  primary: CapsuleItem[],
  secondary: CapsuleItem[],
  onClose: () => void,
  palette: CapsulePalette,
  anchor: { x: number; y: number },
  align?: CapsuleAlign,
  underline?: CapsuleUnderline,
  ai?: CapsuleAi,
  convert?: CapsuleConvert,
): CapsuleHandle {
  const root = node("div", "app-capsule-toolbar");
  root.dataset.testid = "selection-capsule";
  root.setAttribute("role", "toolbar");
  root.setAttribute("aria-label", "选区工具条");

  const rows = node("div", "capsule-rows");
  const topRow = node("div", "capsule-row");
  const bottomRow = node("div", "capsule-row capsule-row-secondary");
  rows.append(topRow, bottomRow);
  root.appendChild(rows);

  /** 当前打开的面板（同时只开一块），以及打开它的按钮。 */
  let openPanel: {
    kind: PanelKind;
    el: HTMLElement;
    btn: HTMLButtonElement;
  } | null = null;

  const closePanel = () => {
    openPanel?.btn.classList.remove("is-panel-open");
    openPanel?.el.remove();
    openPanel = null;
    root.classList.remove("is-palette");
    if (activePanelCloser === closePanel) activePanelCloser = null;
  };

  // 面板位置（#2364）：顶边 = 按钮下缘 + 4px；左边 = 按钮中心 - 面板半宽。
  // 下方放不下且上方放得下时，底边 = 按钮上缘 - 4px。左右溢出视口时平移夹住。
  const placePanel = (panel: HTMLElement, btn: HTMLButtonElement): void => {
    const rootRect = root.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const width = panel.offsetWidth || 0;
    const height = panel.offsetHeight || 0;
    let left = btnRect.left - rootRect.left + btnRect.width / 2 - width / 2;
    left = Math.min(
      Math.max(left, GAP - rootRect.left),
      window.innerWidth - width - GAP - rootRect.left,
    );
    const belowTop = btnRect.bottom - rootRect.top + 4;
    let top = belowTop;
    if (btnRect.bottom + 4 + height > window.innerHeight - GAP) {
      const aboveTop = btnRect.top - rootRect.top - height - 4;
      if (btnRect.top - height - 4 > GAP) top = aboveTop;
    }
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  };

  // 三角位置（#2364 / 第三轮）：右缘 = 图标右缘 + 2px（与图标留缝，不再贴死），
  // 顶边 = 图标中线 - 三角半高。颜色按钮的字形是 .capsule-color-glyph（16px 槽），
  // 与 .capsule-btn-icon 同尺寸，同一摆位即居中。
  const placeCaret = (btn: HTMLButtonElement): void => {
    const icon =
      btn.querySelector<HTMLElement>(".capsule-btn-icon") ??
      btn.querySelector<HTMLElement>(".capsule-color-glyph");
    const caret = btn.querySelector<HTMLElement>(".capsule-caret");
    if (!icon || !caret) return;
    const iconRect = icon.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const width = caret.offsetWidth || 0;
    const height = caret.offsetHeight || 0;
    const left = iconRect.right - btnRect.left + 2 - width;
    const top = iconRect.top + iconRect.height / 2 - btnRect.top - height / 2;
    caret.style.left = `${left}px`;
    caret.style.top = `${top}px`;
  };

  const openPanelOf = (
    kind: PanelKind,
    build: () => HTMLElement,
    btn: HTMLButtonElement,
  ) => {
    if (openPanel?.kind === kind) {
      closePanel();
      return;
    }
    closePanel();
    if (activePanelCloser && activePanelCloser !== closePanel) {
      activePanelCloser();
    }
    const panel = build();
    root.appendChild(panel);
    openPanel = { kind, el: panel, btn };
    activePanelCloser = closePanel;
    root.classList.add("is-palette");
    btn.classList.add("is-panel-open");
    requestAnimationFrame(() => {
      if (openPanel?.el === panel) {
        placePanel(panel, btn);
        placeCaret(btn);
      }
    });
  };

  const iconElOf = (item: CapsuleItem): HTMLElement => {
    if (item.id === "capsule-font") {
      return colorGlyphEl(palette.current?.() ?? {}, palette);
    }
    const name = item.dynamicIcon ? item.dynamicIcon() : item.icon;
    const wrap = node("span", "capsule-btn-icon");
    wrap.innerHTML = iconSvg(name, 16);
    return wrap;
  };

  const buttonOf = (item: CapsuleItem): HTMLButtonElement => {
    const btn = node("button", "capsule-btn");
    btn.type = "button";
    btn.dataset.action = item.id;
    btn.title = item.label;
    btn.setAttribute("aria-label", item.label);
    if (item.active) btn.classList.add("is-active");
    const hasPanel = openFnFor(item.id) !== null;
    if (hasPanel) btn.classList.add("has-panel");
    btn.appendChild(iconElOf(item));
    if (hasPanel) btn.appendChild(caretEl());
    btn.addEventListener("pointerdown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      item.run();
    });
    return btn;
  };

  const placeCarets = () => {
    for (const btn of root.querySelectorAll<HTMLButtonElement>(
      ".capsule-btn.has-panel",
    )) {
      placeCaret(btn);
    }
  };

  const paintRows = () => {
    topRow.replaceChildren();
    bottomRow.replaceChildren();
    for (const item of primary) {
      if (item.row === "bottom") bottomRow.appendChild(buttonOf(item));
      else topRow.appendChild(buttonOf(item));
    }
    for (const item of secondary) {
      if (item.row === "bottom") bottomRow.appendChild(buttonOf(item));
      else topRow.appendChild(buttonOf(item));
    }
    // 首帧即定位：按钮已入 DOM，getBoundingClientRect 此刻已可读，无需等下一帧。
    // 只在 rAF 里定位会让「工具条一可见就被测量」的调用方（如 e2e/外部探测）
    // 读到尚未写入的 caret.style.left（#2364 的 5px 抖动根因）。rAF 重试一次，
    // 兜住首帧同步布局后图标尺寸仍变（字体/替换图标加载）的极小概率。
    placeCarets();
    requestAnimationFrame(placeCarets);
  };

  const paintPalette = () => {
    const btn = findButton("capsule-font") ?? findButton("capsule-bg");
    if (!btn) return;
    openPanelOf(
      "color",
      () => {
        const panel = node("div", "capsule-panel");
        panel.dataset.testid = "capsule-color-panel";
        const section = (label: string, kind: "font" | "background") => {
          const head = node("div", "capsule-panel-label");
          head.textContent = label;
          panel.appendChild(head);
          panel.appendChild(
            createColorRow(
              kind,
              kind === "font" ? palette.font : palette.background,
              (k, className) =>
                palette.apply(k as "font" | "background", className),
              () => palette.current?.()[kind] ?? "",
            ),
          );
        };
        section("字体颜色", "font");
        section("背景颜色", "background");
        const restore = node("button", "capsule-panel-restore");
        restore.type = "button";
        restore.textContent = "恢复默认";
        restore.dataset.testid = "capsule-color-restore";
        restore.addEventListener("pointerdown", (e) => e.preventDefault());
        restore.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          palette.apply("font", "");
          palette.apply("background", "");
        });
        panel.appendChild(restore);
        return panel;
      },
      btn,
    );
  };

  const paintAlignPanel = () => {
    if (!align) return;
    const btn = findButton("align");
    if (!btn) return;
    openPanelOf(
      "align",
      () => {
        const panel = node("div", "capsule-panel capsule-panel-align");
        panel.dataset.testid = "capsule-align-panel";
        for (const option of ALIGN_OPTIONS) {
          const btn = node("button", "capsule-panel-option");
          btn.type = "button";
          btn.innerHTML = iconSvg(option.icon, 16);
          const text = node("span", "capsule-panel-option-label");
          text.textContent = option.label;
          btn.appendChild(text);
          btn.dataset.testid = `capsule-align-${option.value}`;
          if (align.current === option.value) btn.classList.add("is-active");
          btn.addEventListener("pointerdown", (e) => e.preventDefault());
          btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            align.run(option.value);
          });
          panel.appendChild(btn);
        }
        return panel;
      },
      btn,
    );
  };

  const paintUnderlinePanel = () => {
    if (!underline) return;
    const btn = findButton("format-underline");
    if (!btn) return;
    openPanelOf(
      "underline",
      () => {
        const panel = node("div", "capsule-panel");
        panel.dataset.testid = "capsule-underline-panel";

        const readCurrent = () => underline.current?.() ?? {};
        const swatches: HTMLButtonElement[] = [];
        const samples: Array<{ el: HTMLButtonElement; value: string }> = [];
        const repaint = () => {
          const state = readCurrent();
          for (const dot of swatches) {
            dot.classList.toggle(
              "is-active",
              (dot.dataset.swatch ?? "") === (state.color ?? ""),
            );
          }
          for (const sample of samples) {
            sample.el.classList.toggle(
              "is-active",
              sample.value === state.style,
            );
            // 样例线取色：原生线走 text-decoration-color（border-top-color 跟随
            // currentColor），自绘/波浪线走 --u-color。两者都写在按钮上，
            // 线元素继承。
            sample.el.style.color = state.color ?? "";
            if (state.color)
              sample.el.style.setProperty("--u-color", state.color);
            else sample.el.style.removeProperty("--u-color");
          }
        };

        const colorHead = node("div", "capsule-panel-label");
        colorHead.textContent = "颜色";
        panel.appendChild(colorHead);
        const colorRow = node("div", "capsule-panel-row");
        for (const color of palette.font) {
          const dot = node("button", "capsule-swatch");
          dot.type = "button";
          dot.title = color.label;
          dot.dataset.swatch = color.swatch;
          dot.setAttribute("aria-label", `下划线${color.label}`);
          if (color.swatch) dot.style.background = color.swatch;
          else dot.classList.add("is-default");
          dot.addEventListener("pointerdown", (e) => e.preventDefault());
          dot.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            underline.run({ color: color.swatch });
            repaint();
          });
          swatches.push(dot);
          colorRow.appendChild(dot);
        }
        panel.appendChild(colorRow);

        const styleHead = node("div", "capsule-panel-label");
        styleHead.textContent = "线型";
        panel.appendChild(styleHead);
        // 两排（#2452）：按面预设每排 4 项切分；不足 8 项时按实际项数渲染。
        const styles = underlineStyles();
        const UNDERLINE_STYLE_ROWS = [styles.slice(0, 4), styles.slice(4)];
        for (const rowStyles of UNDERLINE_STYLE_ROWS) {
          if (rowStyles.length === 0) continue;
          const styleRow = node("div", "capsule-panel-row");
          for (const style of rowStyles) {
            const sample = node("button", "capsule-panel-sample");
            sample.type = "button";
            sample.title = style.label;
            sample.setAttribute("aria-label", `下划线${style.label}`);
            // 样例只画一条固定宽度的线（无文字），线型都落在这条线上。
            const line = node("span", "capsule-panel-sample-line");
            if (isCustomUnderlineStyle(style.value)) {
              line.classList.add(`capsule-underline-${style.value}`);
            } else if (style.value === "wavy") {
              // 波浪走 mask/gradient（原生 wavy 无法用 border 画），
              // 与正文自绘型同思路：实底 + SVG mask，取 --u-color。
              line.classList.add("capsule-underline-wavy");
            } else {
              line.style.borderTopStyle = style.value;
            }
            sample.appendChild(line);
            sample.addEventListener("pointerdown", (e) => e.preventDefault());
            sample.addEventListener("click", (e) => {
              e.preventDefault();
              e.stopPropagation();
              underline.run({ style: style.value });
              repaint();
            });
            samples.push({ el: sample, value: style.value });
            styleRow.appendChild(sample);
          }
          panel.appendChild(styleRow);
        }

        const restore = node("button", "capsule-panel-restore");
        restore.type = "button";
        restore.textContent = "恢复默认";
        restore.dataset.testid = "capsule-underline-restore";
        restore.addEventListener("pointerdown", (e) => e.preventDefault());
        restore.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          underline.run("restore");
          repaint();
        });
        panel.appendChild(restore);

        repaint();
        return panel;
      },
      btn,
    );
  };

  const paintAiPanel = () => {
    if (!ai) return;
    const btn = findButton("ai-polish");
    if (!btn) return;
    openPanelOf(
      "ai",
      () => {
        const panel = node("div", "capsule-panel capsule-panel-ai");
        panel.dataset.testid = "capsule-ai-panel";
        for (const option of AI_OPTIONS) {
          const btn = node("button", "capsule-panel-option");
          btn.type = "button";
          btn.innerHTML = iconSvg(option.icon, 16);
          const text = node("span", "capsule-panel-option-label");
          text.textContent = option.label;
          btn.appendChild(text);
          btn.dataset.testid = `capsule-ai-${option.id}`;
          btn.addEventListener("pointerdown", (e) => e.preventDefault());
          btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            ai.run(option.id);
          });
          panel.appendChild(btn);
        }
        return panel;
      },
      btn,
    );
  };

  const paintConvertPanel = () => {
    if (!convert) return;
    const btn = findButton("convert");
    if (!btn) return;
    openPanelOf(
      "convert",
      () => {
        const panel = node("div", "capsule-panel capsule-panel-convert");
        panel.dataset.testid = "capsule-convert-panel";
        for (const option of convert.items) {
          const btn = node("button", "capsule-panel-option");
          btn.type = "button";
          btn.innerHTML = iconSvg(option.icon, 16);
          const text = node("span", "capsule-panel-option-label");
          text.textContent = option.label;
          btn.appendChild(text);
          btn.dataset.testid = `capsule-convert-${option.id}`;
          btn.addEventListener("pointerdown", (e) => e.preventDefault());
          btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            option.run();
          });
          panel.appendChild(btn);
        }
        return panel;
      },
      btn,
    );
  };

  for (const item of [...primary, ...secondary]) {
    if (item.id === "capsule-font" || item.id === "capsule-bg") {
      item.run = paintPalette;
    }
    if (item.id === "align" && align) {
      item.run = paintAlignPanel;
    }
    if (item.id === "format-underline" && underline) {
      item.run = paintUnderlinePanel;
    }
    if (item.id === "ai-polish" && ai) {
      item.run = paintAiPanel;
    }
    if (item.id === "convert" && convert) {
      item.run = paintConvertPanel;
    }
  }

  paintRows();

  document.body.appendChild(root);

  function close(): void {
    cleanup();
    root.remove();
    onClose();
  }

  const onOutside = (e: PointerEvent) => {
    if (root.contains(e.target as Node)) return;
    close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  const onScroll = (e: Event) => {
    if (e.target instanceof Node && root.contains(e.target)) return;
    close();
  };

  document.addEventListener("pointerdown", onOutside, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("scroll", onScroll, true);

  /**
   * 悬停展开（#5）：指针进入带面板的按钮即开面板。
   * 面板一旦打开即保持，直到外部 pointerdown / Esc / 选中某项才关——
   * 指针移出工具条+面板并集不再自动关闭（2026-12-08 用户推翻原「离开即关」）。
   * 点击按钮仍作回退（按钮 run 里 `openPanelOf` 同面板再点关闭）。
   */
  const HOVER_OPEN_MS = 90;
  let openTimer = 0;

  const clearTimers = () => {
    window.clearTimeout(openTimer);
    openTimer = 0;
  };

  const scheduleOpen = (open: () => void) => {
    window.clearTimeout(openTimer);
    openTimer = window.setTimeout(() => {
      open();
    }, HOVER_OPEN_MS);
  };

  for (const item of [...primary, ...secondary]) {
    const btn = findButton(item.id);
    if (!btn) continue;
    const open = openFnFor(item.id);
    btn.addEventListener("pointerenter", () => {
      if (!open) {
        // 悬停无面板按钮：关掉已开面板（用户滑入其他按钮即收起）。
        if (openPanel) closePanel();
        return;
      }
      // 已开面板正是该按钮打开的：不重复调度，否则 90ms 后 openPanelOf 的
      // 同 kind 分支会把面板关掉（#2380：按钮间滑动时旧面板被 toggle 消失）。
      if (openPanel?.btn === btn) return;
      closePanel();
      scheduleOpen(open);
    });
  }

  function openFnFor(id: string): (() => void) | null {
    if (id === "capsule-font" || id === "capsule-bg") return paintPalette;
    if (id === "align") return align ? paintAlignPanel : null;
    if (id === "format-underline")
      return underline ? paintUnderlinePanel : null;
    if (id === "ai-polish") return ai ? paintAiPanel : null;
    if (id === "convert") return convert ? paintConvertPanel : null;
    return null;
  }

  function findButton(id: string): HTMLButtonElement | null {
    return root.querySelector<HTMLButtonElement>(
      `.capsule-btn[data-action="${id}"]`,
    );
  }

  function cleanup(): void {
    clearTimers();
    document.removeEventListener("pointerdown", onOutside, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", onScroll, true);
  }

  const place = (x: number, y: number) => {
    const rect = root.getBoundingClientRect();
    const left = Math.min(
      Math.max(x - rect.width / 2, GAP),
      window.innerWidth - rect.width - GAP,
    );
    const top = Math.max(y - rect.height - GAP, GAP);
    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
  };

  requestAnimationFrame(() => {
    if (!root.isConnected) return;
    place(anchor.x, anchor.y);
    root.classList.add("is-open");
  });

  return {
    element: root,
    destroy: () => {
      cleanup();
      root.remove();
    },
  };
}

const NATIVE_UNDERLINE_STYLES = new Set([
  "solid",
  "dashed",
  "dotted",
  "double",
  "wavy",
]);

/** 合法下划线线型值域（与 Rust `UNDERLINE_STYLES` 对账）。 */
export const UNDERLINE_STYLE_VALUES = [
  "solid",
  "dashed",
  "dotted",
  "wavy",
  "double",
  "hollow-dot",
  "filled-dot",
  "sketch-pencil",
  "sketch-marker",
] as const;

// 面未加载时的兜底预设（与 underline-styles.default.json 同源；面加载后按面数据渲染）。
const FALLBACK_UNDERLINE_STYLES: Array<{ value: string; label: string }> = [
  { value: "solid", label: "实线" },
  { value: "dashed", label: "虚线" },
  { value: "dotted", label: "点线" },
  { value: "wavy", label: "波浪" },
  { value: "hollow-dot", label: "空圆心" },
  { value: "filled-dot", label: "实圆心" },
  { value: "sketch-pencil", label: "手绘铅笔" },
  { value: "sketch-marker", label: "手绘马克笔" },
];

/** 下划线预设：读 underline-styles 面有效集合（DS-19），未加载回落兜底常量。 */
function underlineStyles(): Array<{ value: string; label: string }> {
  const items = getUnderlineStyles();
  if (items.length === 0) return FALLBACK_UNDERLINE_STYLES;
  return items.map((item) => ({ value: item.style, label: item.label }));
}

/** 非原生线型（无 text-decoration-style 实现）走 CSS 自绘。 */
function isCustomUnderlineStyle(value: string): boolean {
  return !NATIVE_UNDERLINE_STYLES.has(value);
}
