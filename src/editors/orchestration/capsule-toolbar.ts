/**
 * 胶囊选区工具条（#572）。
 *
 * 上下两行按钮：上层放高频动作，下层放次级动作；颜色按钮在原位展开 12 色条，
 * 不另起浮层。按钮在 pointerdown 阻止默认行为，避免点击时丢失编辑器选区。
 */
import { iconSvg, type IconName } from "../../ui/icons";
import { createColorRow, type ColorSwatch } from "./color-palette";

export interface CapsuleItem {
  id: string;
  label: string;
  icon: IconName;
  run: () => void;
  /** 所在行：top 上层（高频）/ bottom 下层（次级）；缺省 top（向后兼容）。 */
  row?: "top" | "bottom";
  /** 当前选区处于该动作的激活态时高亮（如选中文字已加粗 → 加粗按钮激活）。 */
  active?: boolean;
}

export interface CapsulePalette {
  font: readonly ColorSwatch[];
  background: readonly ColorSwatch[];
  apply: (kind: "font" | "background", className: string) => void;
  /** 当前选区已应用的色类（用于色板选中态）。 */
  current?: () => { font?: string; background?: string };
}

export interface CapsuleHandle {
  element: HTMLDivElement;
  destroy: () => void;
}

const GAP = 8;

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  return el;
}

/** 对齐二级面板配置：当前块对齐 + 应用回调。 */
export interface CapsuleAlign {
  current: string | null;
  run: (value: "left" | "center" | "right" | "justify" | "distribute") => void;
}

/** 下划线二级面板配置：patch 线型/线色（空串=移除该属性），"restore" 恢复默认。 */
export interface CapsuleUnderline {
  run: (patch: { style?: string; color?: string } | "restore") => void;
  /** 当前选区下划线的线型/线色（用于面板选中态与样例取色）。 */
  current?: () => { style?: string; color?: string };
}

export function createCapsuleToolbar(
  primary: CapsuleItem[],
  secondary: CapsuleItem[],
  onClose: () => void,
  palette: CapsulePalette,
  anchor: { x: number; y: number },
  align?: CapsuleAlign,
  underline?: CapsuleUnderline,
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

  const buttonOf = (item: CapsuleItem): HTMLButtonElement => {
    const btn = node("button", "capsule-btn");
    btn.type = "button";
    btn.dataset.action = item.id;
    btn.title = item.label;
    btn.setAttribute("aria-label", item.label);
    if (item.active) btn.classList.add("is-active");
    btn.innerHTML = iconSvg(item.icon, 16);
    btn.addEventListener("pointerdown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      item.run();
    });
    return btn;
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
    root.classList.remove("is-palette");
  };

  const paintPalette = () => {
    // 颜色再点一次收起浮层；浮层挂在胶囊根下、绝对定位在胶囊下方。
    const openedEl = root.querySelector<HTMLElement>(".capsule-panel");
    if (openedEl?.dataset.testid === "capsule-color-panel") {
      openedEl.remove();
      root.classList.remove("is-palette");
      return;
    }
    openedEl?.remove();
    root.classList.remove("is-palette");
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
    root.appendChild(panel);
    root.classList.add("is-palette");
  };

  const ALIGN_OPTIONS: Array<{
    value: "left" | "center" | "right" | "justify" | "distribute";
    label: string;
  }> = [
    { value: "left", label: "左对齐" },
    { value: "center", label: "居中对齐" },
    { value: "right", label: "右对齐" },
    { value: "justify", label: "两端对齐" },
    { value: "distribute", label: "分散对齐" },
  ];

  const paintAlignPanel = () => {
    if (!align) return;
    const openedEl = root.querySelector<HTMLElement>(".capsule-panel");
    if (openedEl?.dataset.testid === "capsule-align-panel") {
      openedEl.remove();
      root.classList.remove("is-palette");
      return;
    }
    openedEl?.remove();
    root.classList.remove("is-palette");
    const panel = node("div", "capsule-panel capsule-panel-align");
    panel.dataset.testid = "capsule-align-panel";
    for (const option of ALIGN_OPTIONS) {
      const btn = node("button", "capsule-panel-option");
      btn.type = "button";
      btn.textContent = option.label;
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
    root.appendChild(panel);
    root.classList.add("is-palette");
  };

  const UNDERLINE_STYLES: Array<{ value: string; label: string }> = [
    { value: "solid", label: "实线" },
    { value: "dashed", label: "虚线" },
    { value: "dotted", label: "点线" },
    { value: "wavy", label: "波浪" },
  ];

  const paintUnderlinePanel = () => {
    if (!underline) return;
    const openedEl = root.querySelector<HTMLElement>(".capsule-panel");
    if (openedEl?.dataset.testid === "capsule-underline-panel") {
      openedEl.remove();
      root.classList.remove("is-palette");
      return;
    }
    openedEl?.remove();
    root.classList.remove("is-palette");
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
        sample.el.classList.toggle("is-active", sample.value === state.style);
        sample.el.style.textDecorationColor = state.color ?? "currentColor";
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
    const styleRow = node("div", "capsule-panel-row");
    for (const style of UNDERLINE_STYLES) {
      const sample = node("button", "capsule-panel-sample");
      sample.type = "button";
      sample.textContent = "文字";
      sample.title = style.label;
      sample.setAttribute("aria-label", `下划线${style.label}`);
      sample.style.textDecorationLine = "underline";
      sample.style.textDecorationStyle = style.value;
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
    root.appendChild(panel);
    root.classList.add("is-palette");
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
  const onScroll = () => close();

  document.addEventListener("pointerdown", onOutside, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("scroll", onScroll, true);

  function cleanup(): void {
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
