import { describe, expect, it } from "vitest";
import { paginateSlides } from "../../lib/presentation/paginate";

describe("paginateSlides", () => {
  it("按顶层 --- 分页，index 从 0 递增", () => {
    const slides = paginateSlides(
      "# 标题\n\n第一页\n\n---\n\n第二页\n\n---\n\n第三页",
    );
    expect(slides).toHaveLength(3);
    expect(slides.map((s) => s.index)).toEqual([0, 1, 2]);
    expect(slides[0].markdown).toContain("第一页");
    expect(slides[1].markdown).toContain("第二页");
    expect(slides[2].markdown).toContain("第三页");
  });

  it("无 --- 时整篇为 1 页", () => {
    const slides = paginateSlides("只有一页内容");
    expect(slides).toHaveLength(1);
    expect(slides[0]).toEqual({ index: 0, markdown: "只有一页内容" });
  });

  it("代码围栏内的 --- 不误切", () => {
    const src = [
      "```js",
      "const a = 1;",
      "---",
      "const b = 2;",
      "```",
      "",
      "---",
      "",
      "第二页",
    ].join("\n");
    const slides = paginateSlides(src);
    expect(slides).toHaveLength(2);
    expect(slides[0].markdown).toContain("const a = 1;");
    expect(slides[0].markdown).toContain("const b = 2;");
    expect(slides[1].markdown).toContain("第二页");
  });

  it("~~~ 围栏内的 --- 不误切", () => {
    const src = [
      "~~~text",
      "---",
      "~~~",
      "",
      "第一页",
      "",
      "---",
      "",
      "第二页",
    ].join("\n");
    const slides = paginateSlides(src);
    expect(slides).toHaveLength(2);
    expect(slides[0].markdown).toContain("第一页");
    expect(slides[1].markdown).toContain("第二页");
  });

  it("带语言标记与缩进的围栏正确开合", () => {
    const src = ["  ```ts", "  ---", "  ```", "", "---", "", "第二页"].join(
      "\n",
    );
    const slides = paginateSlides(src);
    expect(slides).toHaveLength(2);
    expect(slides[0].markdown).toContain("---");
    expect(slides[1].markdown).toContain("第二页");
  });

  it("连续 --- 与尾随 --- 产生的空页丢弃", () => {
    const slides = paginateSlides("第一页\n\n---\n\n---\n\n第二页\n\n---");
    expect(slides).toHaveLength(2);
    expect(slides[0].markdown).toContain("第一页");
    expect(slides[1].markdown).toContain("第二页");
  });

  it("首分隔符（***）前空页丢弃", () => {
    const slides = paginateSlides("***\n\n第一页\n\n---\n\n第二页");
    expect(slides).toHaveLength(2);
    expect(slides[0].markdown).toContain("第一页");
    expect(slides[1].markdown).toContain("第二页");
  });

  it("空文档 → 1 页空正文", () => {
    const slides = paginateSlides("");
    expect(slides).toHaveLength(1);
    expect(slides[0]).toEqual({ index: 0, markdown: "" });
  });

  it("纯空白文档 → 1 页空正文", () => {
    const slides = paginateSlides("   \n\n  \n");
    expect(slides).toHaveLength(1);
    expect(slides[0].markdown).toBe("");
  });

  it("frontmatter 不参与分页，其 --- 不误切", () => {
    const src = [
      "---",
      "title: 演示",
      "tags: [a, b]",
      "---",
      "",
      "第一页",
      "",
      "---",
      "",
      "第二页",
    ].join("\n");
    const slides = paginateSlides(src);
    expect(slides).toHaveLength(2);
    expect(slides[0].markdown).toContain("第一页");
    expect(slides[1].markdown).toContain("第二页");
  });

  it("只有 frontmatter 的文档 → 1 页空正文", () => {
    const src = "---\ntitle: 空\n---\n";
    const slides = paginateSlides(src);
    expect(slides).toHaveLength(1);
    expect(slides[0].markdown).toBe("");
  });

  it("支持 *** 与 ___ 等价 thematic break", () => {
    const slides = paginateSlides("第一页\n\n***\n\n第二页\n\n___\n\n第三页");
    expect(slides).toHaveLength(3);
  });

  it("不修改入参字符串", () => {
    const src = "第一页\n\n---\n\n第二页";
    const before = src;
    paginateSlides(src);
    expect(src).toBe(before);
  });
});
