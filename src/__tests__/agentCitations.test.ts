// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import {
  renderAssistantMarkdown,
  splitCitations,
} from "../lib/agent/citations";
import type { AgentCitation } from "../hooks/useAiEntry";

function citation(id: string, sourceId = "alpha", title = "甲笔记"): AgentCitation {
  return {
    evidenceId: id,
    sourceRef: {
      sourceId,
      docKey: `${sourceId}:说明.md`,
      kind: "markdown",
      title,
      locator: { headingPath: ["说明"] },
      quote: "资料树根层文件。",
      revision: "r1",
      capturedAt: "2026-01-01T00:00:00.000Z",
    },
  };
}

const CITATIONS = [citation("ev-3"), citation("ev-7", "beta", "乙笔记")];

describe("splitCitations —— 引用标记切分（#3135）", () => {
  it("短横线 [[ev-3]] 归一到 citation", () => {
    const segments = splitCitations("答 [[ev-3]]", CITATIONS);
    expect(segments).toHaveLength(2);
    const chip = segments[1];
    expect(chip.kind).toBe("citation");
    if (chip.kind === "citation") {
      expect(chip.citation.evidenceId).toBe("ev-3");
      expect(chip.index).toBe(1);
    }
  });

  it("冒号 [[ev:3]] 简写归一到 citation", () => {
    const segments = splitCitations("答 [[ev:3]]", CITATIONS);
    const chip = segments[1];
    expect(chip.kind).toBe("citation");
    if (chip.kind === "citation") {
      expect(chip.citation.evidenceId).toBe("ev-3");
    }
  });

  it("规范形 [[ev:ev-3]] 继续可用", () => {
    const segments = splitCitations("答 [[ev:ev-3]]", CITATIONS);
    const chip = segments[1];
    expect(chip.kind).toBe("citation");
    if (chip.kind === "citation") {
      expect(chip.citation.evidenceId).toBe("ev-3");
    }
  });

  it("未知标记丢弃，text 段不含 [[ev", () => {
    const segments = splitCitations("前 [[ev-99]] 后", CITATIONS);
    expect(segments.every((s) => s.kind === "text")).toBe(true);
    const text = segments
      .map((s) => (s.kind === "text" ? s.text : ""))
      .join("");
    expect(text).toBe("前  后");
    expect(text).not.toContain("[[ev");
  });

  it("多个标记按 citations 顺序编号", () => {
    const segments = splitCitations("[[ev-3]] 与 [[ev-7]]", CITATIONS);
    const chips = segments.filter((s) => s.kind === "citation");
    expect(chips).toHaveLength(2);
    expect(chips.map((c) => (c.kind === "citation" ? c.index : 0))).toEqual([
      1, 2,
    ]);
  });
});

describe("renderAssistantMarkdown —— 助手回答 Markdown 渲染（#3135）", () => {
  it("标题 / 加粗 / 列表走 Markdown 渲染，不出源码标记", () => {
    const html = renderAssistantMarkdown("## 标题\n\n**加粗** 与\n\n- 甲\n- 乙", []);
    expect(html).toContain("<h2");
    expect(html).toContain("标题");
    expect(html).toContain("<strong>加粗</strong>");
    expect(html).toContain("<li");
    expect(html).not.toContain("## 标题");
    expect(html).not.toContain("**加粗**");
  });

  it("表格渲染为 table，不撑成源码文本", () => {
    const html = renderAssistantMarkdown("| 列A | 列B |\n| --- | --- |\n| 1 | 2 |", []);
    expect(html).toContain("<table");
    expect(html).toContain("<th");
    expect(html).not.toContain("| --- |");
  });

  it("短横线 [[ev-3]] 渲染为 chip button，属性齐全", () => {
    const html = renderAssistantMarkdown("答 [[ev-3]]", CITATIONS);
    expect(html).toContain('data-citation-chip="ev-3"');
    expect(html).toContain('data-citation-source-id="alpha"');
    expect(html).toContain('title="甲笔记"');
    expect(html).toContain(">1</button>");
    expect(html).not.toContain("[[ev-3]]");
  });

  it("冒号与规范形标记同样渲染为 chip", () => {
    for (const marker of ["[[ev:3]]", "[[ev:ev-3]]"]) {
      const html = renderAssistantMarkdown(`答 ${marker}`, CITATIONS);
      expect(html).toContain('data-citation-chip="ev-3"');
      expect(html).not.toContain(marker);
    }
  });

  it("未知标记不残留、不出 chip", () => {
    const html = renderAssistantMarkdown("答 [[ev-99]]", CITATIONS);
    expect(html).not.toContain("[[ev-99]]");
    expect(html).not.toContain("data-citation-chip");
    expect(html).toContain("答");
  });

  it("引用标记夹在块级结构中不拆断结构", () => {
    const html = renderAssistantMarkdown("## 标题 [[ev-3]]\n\n正文 [[ev-7]]", CITATIONS);
    expect(html).toContain("<h2");
    expect(html.match(/data-citation-chip/g) ?? []).toHaveLength(2);
  });

  it("chip 属性值经 HTML 转义（title 含引号不破壳）", () => {
    const tricky = [citation("ev-3", "al\"pha", "标\"题")];
    const html = renderAssistantMarkdown("答 [[ev-3]]", tricky);
    expect(html).toContain("data-citation-source-id=\"al&quot;pha\"");
    expect(html).toContain("title=\"标&quot;题\"");
    expect(html).not.toContain('source-id="al"pha"');
  });

  it("无引用标记时退化为纯 Markdown 渲染", () => {
    const html = renderAssistantMarkdown("纯 **文本**", []);
    expect(html).toContain("<strong>文本</strong>");
    expect(html).not.toContain("data-citation-chip");
  });
});
