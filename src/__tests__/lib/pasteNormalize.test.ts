import { describe, expect, it } from "vitest";
import { normalizePastedText } from "../../lib/pasteNormalize";

describe("pasteNormalize（跨格式粘贴规范化 / #2882）", () => {
  it("markdown：富文本转合法 Markdown，不外露原始标签", () => {
    const out = normalizePastedText(
      { html: "<b>粗</b><p>段</p>", plain: "粗 段" },
      "markdown",
    );
    expect(out).toContain("**粗**");
    expect(out).toContain("段");
    expect(out).not.toContain("<b>");
    expect(out).not.toContain("<p>");
  });

  it("markdown：链接/列表/引用/代码转换且剥 script/style", () => {
    const out = normalizePastedText(
      {
        html: '<p>看 <a href="https://example.com/a">这里</a></p><script>alert(1)</script><style>p{color:red}</style><ul><li>甲</li><li>乙</li></ul><blockquote>引</blockquote>',
      },
      "markdown",
    );
    expect(out).toContain("[这里](https://example.com/a)");
    expect(out).toContain("- 甲");
    expect(out).toContain("> 引");
    expect(out).not.toContain("alert");
    expect(out).not.toContain("color:red");
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<style");
  });

  it("markdown：非法协议链接降级为文本", () => {
    const out = normalizePastedText(
      { html: '<a href="javascript:alert(1)">点我</a>' },
      "markdown",
    );
    expect(out).toBe("点我");
    expect(out).not.toContain("javascript:");
  });

  it("html：只保留安全子集，剥 script/on*/class/id/data-*", () => {
    const out = normalizePastedText(
      {
        html: '<div class="c" id="i" data-x="1"><b onclick="x()">粗</b><script>alert(1)</script><a href="https://example.com" class="k">链</a><a href="javascript:1">坏</a></div>',
      },
      "html",
    );
    expect(out).toContain("<b>粗</b>");
    expect(out).not.toContain("<script");
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("class=");
    expect(out).not.toContain("data-x");
    expect(out).toContain('href="https://example.com"');
    expect(out).not.toContain("javascript:");
  });

  it("plain：取纯文本并去不可见字符，无标签", () => {
    const out = normalizePastedText(
      {
        html: "<b>粗</b>",
        plain: "\u200b粗\u00a0段\ufeff",
      },
      "plain",
    );
    expect(out).toBe("粗 段");
    expect(out).not.toContain("<b>");
  });

  it("plain：缺 plain 时从 HTML 提取文本", () => {
    const out = normalizePastedText({ html: "<p>甲</p><p>乙</p>" }, "plain");
    expect(out).toContain("甲");
    expect(out).toContain("乙");
    expect(out).not.toContain("<");
  });

  it("空输入返回空串", () => {
    expect(normalizePastedText({}, "markdown")).toBe("");
    expect(normalizePastedText({ html: "", plain: "" }, "html")).toBe("");
    expect(normalizePastedText({}, "plain")).toBe("");
  });

  it("1MB 级富文本截断有界（确定性：不判绝对耗时，#2964）", () => {
    const big = "<p>" + "字".repeat(400_000) + "</p>".repeat(30_000);
    const out = normalizePastedText({ html: big }, "plain");
    expect(out.length).toBeLessThanOrEqual(1_000_000);
    expect(out.length).toBeGreaterThan(0);
    // 4MB 级超输入同样有界：入口截断，不因输入更大而失去边界。
    const huge = "<p>" + "字".repeat(1_600_000) + "</p>".repeat(120_000);
    const outHuge = normalizePastedText({ html: huge }, "plain");
    expect(outHuge.length).toBeLessThanOrEqual(1_000_000);
    expect(outHuge.length).toBeGreaterThan(0);
  });
});
