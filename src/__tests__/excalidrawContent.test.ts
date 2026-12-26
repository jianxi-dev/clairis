import { describe, expect, it } from "vitest";
import {
  hasDrawingSection,
  hasExcalidrawPluginFrontmatter,
  isExcalidrawMarkdownContent,
} from "../lib/excalidrawContent";
import { fileTypeOf, fileTypeOfContent } from "../lib/fileType";

const WHITEBOARD = [
  "---",
  "excalidraw-plugin: parsed",
  "tags: [excalidraw]",
  "---",
  "",
  "# Excalidraw Data",
  "",
  "## Drawing",
  "```compressed-json",
  "abc",
  "```",
].join("\n");

describe("isExcalidrawMarkdownContent", () => {
  it("frontmatter 含 excalidraw-plugin 且有 ## Drawing → 命中", () => {
    expect(isExcalidrawMarkdownContent(WHITEBOARD)).toBe(true);
  });

  it("locked / raw 值同样命中", () => {
    for (const plugin of ["locked", "raw", "parsed"]) {
      const text = WHITEBOARD.replace("excalidraw-plugin: parsed", `excalidraw-plugin: ${plugin}`);
      expect(isExcalidrawMarkdownContent(text)).toBe(true);
    }
  });

  it("普通 md（无 excalidraw-plugin frontmatter）不命中", () => {
    expect(isExcalidrawMarkdownContent("# 标题\n\n## Drawing\n\n正文\n")).toBe(false);
    expect(
      isExcalidrawMarkdownContent("---\ntags: [笔记]\n---\n\n## Drawing\n\n正文\n"),
    ).toBe(false);
  });

  it("有插件 frontmatter 但缺 ## Drawing 不命中", () => {
    expect(
      isExcalidrawMarkdownContent(
        "---\nexcalidraw-plugin: parsed\n---\n\n# Excalidraw Data\n\n无 Drawing 段\n",
      ),
    ).toBe(false);
  });

  it("前导空行 / CRLF / 大小写变体仍命中", () => {
    expect(isExcalidrawMarkdownContent(`\n\n${WHITEBOARD}`)).toBe(true);
    expect(isExcalidrawMarkdownContent(WHITEBOARD.replace(/\n/g, "\r\n"))).toBe(true);
    expect(
      isExcalidrawMarkdownContent(WHITEBOARD.replace("## Drawing", "## drawing")),
    ).toBe(true);
  });

  it("空内容不命中", () => {
    expect(isExcalidrawMarkdownContent("")).toBe(false);
  });
});

describe("fileTypeOfContent", () => {
  it("裸 .md 白板升级为 excalidraw", () => {
    expect(fileTypeOfContent("/库/思考致富.md", WHITEBOARD)).toBe("excalidraw");
  });

  it("普通 .md 仍为 markdown", () => {
    expect(fileTypeOfContent("/a.md", "# 标题\n\n正文\n")).toBe("markdown");
  });

  it("复合扩展名不受内容影响", () => {
    expect(fileTypeOfContent("/a.excalidraw.md", "")).toBe("excalidraw");
    expect(fileTypeOfContent("/a.excalidraw.svg", "")).toBe("excalidraw");
  });

  it("无内容时退回纯路径判定", () => {
    expect(fileTypeOfContent("/a.md", "")).toBe("markdown");
    expect(fileTypeOfContent("/a.md", null)).toBe("markdown");
  });

  it("fileTypeOf 保持纯路径（裸 .md 仍 markdown）", () => {
    expect(fileTypeOf("/库/思考致富.md")).toBe("markdown");
  });
});

describe("嗅探组成函数", () => {
  it("hasExcalidrawPluginFrontmatter 只认 frontmatter 内的键", () => {
    expect(hasExcalidrawPluginFrontmatter(WHITEBOARD)).toBe(true);
    // 正文里出现同字符串但 frontmatter 没有 → 不命中。
    expect(
      hasExcalidrawPluginFrontmatter("# t\n\nexcalidraw-plugin: parsed\n\n## Drawing\n"),
    ).toBe(false);
  });

  it("hasDrawingSection 只认二级标题", () => {
    expect(hasDrawingSection(WHITEBOARD)).toBe(true);
    expect(hasDrawingSection("### Drawing\n")).toBe(false);
    expect(hasDrawingSection("正文 ## Drawing\n")).toBe(false);
  });
});
