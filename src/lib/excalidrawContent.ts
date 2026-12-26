/**
 * 裸 `.md` 的 Obsidian Excalidraw 内容嗅探（excalidraw-editor-2 1.3 / D4）。
 *
 * Obsidian Excalidraw 插件的画布文件扩展名就是 `.md`：YAML frontmatter 声明
 * `excalidraw-plugin:`（`parsed` / `locked` / `raw`），正文含 `## Drawing` 段
 * （段内是三反引号 `json` / `compressed-json` 围栏块）。仅扩展名无法把它和普通
 * Markdown 区分，故打开流程读内容后按此判定，命中即按 excalidraw md 容器打开
 * （页签 `fileKind = excalidraw`，路径仍是 `.md`）。
 *
 * 判定口径与 Rust `excalidraw_markdown` / `index::extract::detect_kind` 一致：
 * frontmatter 含 `excalidraw-plugin:` 且正文存在 `## Drawing` 标题（不要求围栏
 * 可解码——缺块 / 损坏是查看器的可读错误态，不是「不是白板」）。
 */

/** frontmatter 闭合区间（字节偏移，含首尾 `---` 行）；未命中返回 null。 */
function frontmatterRange(text: string): [number, number] | null {
  const lines = text.split(/\r?\n/);
  let start = 0;
  // 允许前导空行。
  while (start < lines.length && lines[start].trim() === "") start += 1;
  if (start >= lines.length || lines[start].trimEnd() !== "---") return null;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].trimEnd() === "---") return [start, i];
  }
  return null;
}

/** frontmatter 是否含 `excalidraw-plugin:` 键（大小写不敏感，允许尾随值）。 */
export function hasExcalidrawPluginFrontmatter(text: string): boolean {
  const range = frontmatterRange(text);
  if (!range) return false;
  const [start, end] = range;
  return text
    .split(/\r?\n/)
    .slice(start, end + 1)
    .some((line) => PLUGIN_KEY_RE.test(line));
}

/** frontmatter 内的 `excalidraw-plugin:` 键（行首，缩进 / 大小写 / 尾随空白容忍）。 */
const PLUGIN_KEY_RE = /^[ \t]*excalidraw-plugin[ \t]*:/i;

/** 正文是否含 `## Drawing` 标题（大小写不敏感，允许尾随空格）。 */
export function hasDrawingSection(text: string): boolean {
  return text
    .split(/\r?\n/)
    .some((line) => /^##[ \t]+drawing[ \t]*$/i.test(line));
}

/**
 * 内容是否为 Obsidian Excalidraw 白板（裸 `.md` 容器）。
 *
 * 两个条件同时命中才判白板；普通 `.md`（无 `excalidraw-plugin:` frontmatter）
 * 恒为 false。
 */
export function isExcalidrawMarkdownContent(content: string): boolean {
  if (!content) return false;
  return hasExcalidrawPluginFrontmatter(content) && hasDrawingSection(content);
}
