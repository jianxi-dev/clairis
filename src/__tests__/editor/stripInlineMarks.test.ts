import { describe, expect, it } from "vitest";
import { stripInlineMarks } from "../../editors/orchestration/toolbar-shared";

describe("stripInlineMarks", () => {
  it("removes u open tags with attributes and their closing tag", () => {
    expect(
      stripInlineMarks('<u style="text-decoration-style:dotted">x</u> **y**'),
    ).toBe("x y");
  });

  it("removes span wrappers of color families", () => {
    expect(stripInlineMarks('<span class="mdb-color-red">红</span> 文')).toBe(
      "红 文",
    );
  });

  it("removes strikethrough and inline code", () => {
    expect(stripInlineMarks("~~删~~ 和 `代码`")).toBe("删 和 代码");
  });

  it("keeps Pandoc block fences intact", () => {
    const doc = "::: {.align-left}\ntext\n:::";
    expect(stripInlineMarks(doc)).toBe(doc);
  });

  it("keeps links untouched", () => {
    const doc = "[标题](https://example.com)";
    expect(stripInlineMarks(doc)).toBe(doc);
  });

  it("strips inline marks inside a fence but leaves the fence lines", () => {
    expect(stripInlineMarks("::: {.align-center}\n**粗**\n:::")).toBe(
      "::: {.align-center}\n粗\n:::",
    );
  });
});
