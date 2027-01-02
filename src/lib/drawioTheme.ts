/**
 * 应用主题色 → drawio 编辑态 CSS 变量映射（drawio-editing-feedback 第二轮 #7）。
 *
 * drawio 的按钮 / 高亮 / 选中态使用自己的 `--primary-color` / `--accent-*` /
 * `--dark-accent-*` 等变量（默认蓝色系）。宿主从当前主题计算值里读取应用
 * accent 与面板颜色，经 postMessage 注入 iframe 的 documentElement 样式变量，
 * 使编辑态（退出编辑、更多图形按钮、选中高亮等）跟随应用主题，包括暖色与
 * 后续新增主题（无需为每个主题写死）。
 */

const cache = new Map<string, string>();

function cssVar(name: string): string {
  try {
    const value = getComputedStyle(document.documentElement)
      .getPropertyValue(name)
      .trim();
    return value;
  } catch {
    return "";
  }
}

/** 读取当前应用主题下 drawio 需要覆盖的 CSS 变量（每次主题变化时重读）。 */
export function readDrawioThemeVars(): Record<string, string> {
  cache.clear();
  const accent = cssVar("--app-accent") || "#6366f1";
  const accentFill = cssVar("--app-accent-fill") || accent;
  const accentSoft =
    cssVar("--app-accent-soft") ||
    `color-mix(in srgb, ${accent} 12%, transparent)`;
  const onAccent = cssVar("--app-on-accent") || "#ffffff";
  const bg = cssVar("--app-bg") || "#f7f7f6";
  const surface = cssVar("--app-surface") || "#fbfaf8";
  const sunken = cssVar("--app-sunken") || surface;
  const text = cssVar("--app-text") || "#222222";
  const text2 = cssVar("--app-text-2") || text;
  const border = cssVar("--app-border") || "#dadada";
  const borderStrong = cssVar("--app-border-strong") || border;

  const primaryHover = `color-mix(in srgb, ${accentFill} 85%, black)`;
  const accentHover = `color-mix(in srgb, ${accent} 18%, transparent)`;
  const darkAccent = accentFill;
  const darkAccentText = onAccent;
  const vars: Record<string, string> = {
    // 面板 / 底色（使暖色、暗色与亮色都跟随应用主题）
    "--ge-panel-color": surface,
    "--toolbar-color": surface,
    "--workspace-color": bg,
    "--inactive-color": sunken,
    "--active-color": accentSoft,
    // 强调色（primary 按钮、更多图形、活动页签、选中、链接）
    "--primary-color": accentFill,
    "--primary-hover-color": primaryHover,
    "--primary-text-color": onAccent,
    "--accent-color": accentSoft,
    "--accent-hover-color": accentHover,
    "--accent-text-color": accent,
    "--border-color": border,
    "--highlight-color": accentSoft,
    "--text-color": text,
    "--scrollbar-hover-color": borderStrong,
    // 深色分支（color-scheme: dark 时 light-dark() 取这些）
    "--dark-toolbar-color": surface,
    "--ge-dark-panel-color": surface,
    "--dark-color": bg,
    "--dark-border-color": border,
    "--dark-text-color": text2,
    "--dark-accent-color": darkAccent,
    "--dark-accent-text-color": darkAccentText,
    "--dark-active-accent-color": primaryHover,
    "--dark-highlight-color": sunken,
    "--dark-header-color": surface,
  };
  return vars;
}
