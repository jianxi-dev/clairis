import type { FileKind } from "../types";
import { renderMarkdown } from "./markdown";
import { renderText } from "./text";

export {
  renderMarkdown,
  renderContentText,
  takeDarkVars,
  wireMediaFallbacks,
  wirePreviewCropImages,
  wireVideoFirstFrames,
} from "./markdown";
export { rewriteHtmlPaths, buildAssetUrl } from "./html";
export { renderText, renderTextPreview } from "./text";
export { renderMermaid } from "./mermaid";

/**
 * Render document content to HTML based on its file kind.
 * Returns processed HTML that PreviewView can render directly
 * (via dangerouslySetInnerHTML for safe types, or pass to HtmlPreview for html).
 */
export function renderByKind(kind: FileKind, content: string): string {
  switch (kind) {
    case "markdown":
      return renderMarkdown(content);
    case "html":
      return content; // Raw — HtmlPreview handles srcdoc + path rewriting
    case "text":
      return renderText(content);
    default:
      return renderText(content);
  }
}
