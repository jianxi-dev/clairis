import { resolveDocMediaHref } from "../mediaUrl";

/**
 * 演示入口纯逻辑（markdown-presentation change 任务 4）。
 *
 * 只做「能否进入演示」与「媒体解析」两件事，不碰 DOM / store：
 * - `canPresent`：空 / 纯空白 / 只有 frontmatter 的文档不可进入（design D5）；
 * - `resolvePresentationMedia`：把 `resolveDocMediaHref` 绑定到当前文档路径，
 *   供 `Presentation` 的 `resolveMedia` 透传给既有渲染管线（与预览态同口径）。
 */

/** 剥掉 frontmatter 后纯空白 → 无可演示内容。 */
export function canPresent(markdown: string | null | undefined): boolean {
  if (typeof markdown !== "string") return false;
  return markdown.trim() !== "";
}

/**
 * 绑定文档路径的媒体解析回调。文档无路径（未保存）时返回 null 解析器，
 * 渲染管线按既有回退（文字占位）处理，与预览态一致。
 */
export function resolvePresentationMedia(
  docPath: string | null,
): (href: string) => string | null {
  if (!docPath) return () => null;
  return (href: string) => resolveDocMediaHref(href, docPath);
}
