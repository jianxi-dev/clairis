import { describe, it, expect } from "vitest";
import { renderMarkdown, renderContentText } from "../renderers/markdown";

describe("renderMarkdown — 行内代码不解析媒体 / 内嵌（#3255）", () => {
  it("行内代码里的白板语法保持代码文本，不出内嵌容器", () => {
    const html = renderMarkdown("- [ ] `![alt](x.excalidraw)` 内嵌块");
    expect(html).toContain("<code>");
    expect(html).toContain("![alt](x.excalidraw)");
    expect(html).not.toContain("preview-embed-excalidraw");
    expect(html).not.toContain("<img");
  });

  it("独占段的真实白板引用仍出内嵌容器", () => {
    const html = renderMarkdown("![白板](demo.excalidraw)");
    expect(html).toContain("preview-embed-excalidraw");
  });
});

describe("renderMarkdown — GFM 任务列表 & sanitize", () => {
  it("任务列表已完成项渲染为 checked checkbox", () => {
    const html = renderMarkdown("- [x] 已完成事项");
    expect(html).toContain("<input");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("checked");
    expect(html).toContain("disabled");
    expect(html).toContain("已完成事项");
  });

  it("任务列表未完成项渲染为未勾选 checkbox", () => {
    const html = renderMarkdown("- [ ] 待办事项");
    expect(html).toContain("<input");
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain("checked");
    expect(html).toContain("disabled");
  });

  it("6 空格旧式嵌套任务归一化为嵌套 checkbox，不残留字面 - [ ]", () => {
    const html = renderMarkdown(
      "- [ ] sdlk\n- [ ] sdlkf\n      - [ ] \n      - [ ] \n",
    );
    expect(html).not.toContain("- [ ]");
    expect(html.match(/type="checkbox"/g) ?? []).toHaveLength(4);
    expect(html).toContain("<ul>");
  });

  it("6 空格任务下的围栏内 - [ ] 不被渲染成 checkbox/列表", () => {
    const html = renderMarkdown(
      "- [ ] a\n      - [ ] b\n      ```js\n      - [ ] c\n      ```",
    );
    // 只有 a、b 两个真实任务项；fence 内的 c 是代码文本（被语法高亮拆成 span）。
    expect(html.match(/type="checkbox"/g) ?? []).toHaveLength(2);
    expect(html).toContain("<code");
    expect(html).toContain("code-block");
  });

  it("恶意 input 属性被剥离（仅 checkbox+disabled 放行）", () => {
    const html = renderMarkdown(
      '<input type="text" name="x" onerror="alert(1)">\n\nplain',
    );
    // sanitize 后 type/name/onerror 均不在 input 上
    expect(html).not.toContain('type="text"');
    expect(html).not.toContain("onerror");
    expect(html).not.toContain('name="x"');
  });

  it("script 依旧被剥离", () => {
    const html = renderMarkdown("<script>alert(1)</script>safe");
    expect(html).not.toContain("<script");
    expect(html).toContain("safe");
  });
});

describe("renderMarkdown — callout 三色属性", () => {
  it("把首行属性块写成卡片 CSS 变量", () => {
    const html = renderMarkdown(
      "> [!NOTE]{bg=green border=red text=gray} 标题\n> 正文",
    );
    expect(html).toContain(
      "--callout-bg: color-mix(in srgb, #419e34 10%, transparent)",
    );
    expect(html).toContain("--callout-border: #f0000e");
    expect(html).toContain("--callout-text: #8b8f96");
  });

  it("纯高亮块无标题栏、带 emoji 覆盖位、不印「纯高亮」", () => {
    const html = renderMarkdown("> [!HIGHLIGHT]\n> 正文");
    expect(html).toContain('data-callout="highlight"');
    expect(html).toContain("callout-mark");
    expect(html).toContain('data-callout-emoji="🖍️"');
    expect(html).not.toContain("纯高亮");
    // 纯高亮不建标题槽（图标由 emoji 内联承担）。
    expect(html).not.toContain("callout-title");
  });

  it("空标题的标注块不补默认名，只留空标题槽", () => {
    const html = renderMarkdown("> [!NOTE]\n> 正文");
    expect(html).toContain('data-callout="note"');
    expect(html).toContain("callout-title");
    expect(html).not.toContain("注释");
  });

  it("旧语法不产生属性变量", () => {
    const html = renderMarkdown("> [!NOTE] 标题");
    expect(html).not.toContain("--callout-bg");
    expect(html).not.toContain("--callout-border");
    expect(html).not.toContain("--callout-text");
  });

  it("带 emoji= 的标注块渲染真实 emoji 节点并标记自定义属性", () => {
    const html = renderMarkdown("> [!NOTE]{emoji=📌} 标题\n> 正文");
    expect(html).toContain('data-callout="note"');
    expect(html).toContain("data-callout-custom-emoji");
    expect(html).toContain("callout-title-emoji");
    expect(html).toContain("📌");
  });

  it("无 emoji= 的标注块不设自定义属性（类型 glyph 保留）", () => {
    const html = renderMarkdown("> [!NOTE] 标题\n> 正文");
    expect(html).not.toContain("data-callout-custom-emoji");
    expect(html).not.toContain("callout-title-emoji");
  });
});

describe("renderContentText — content 层净化展示（设计 D6）", () => {
  it("剥离 script 标签，脚本不执行", () => {
    const { html, warnings } = renderContentText(
      "正文<script>alert(1)</script>结尾",
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("alert(1)");
    expect(html).toContain("正文");
    expect(html).toContain("结尾");
    expect(warnings).toEqual([]);
  });

  it("剥离事件属性，不渲染任意 HTML 行为", () => {
    const { html } = renderContentText('<div onclick="alert(1)">红字</div>');
    expect(html).not.toContain("onclick");
    expect(html).toContain("红字");
  });

  it("外链图片 src 被剥离并告警，不加载外链", () => {
    const { html, warnings } = renderContentText(
      "![图](https://evil.test/x.png)",
    );
    expect(html).not.toContain("https://evil.test");
    expect(html).not.toContain("<img");
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain("外链");
  });

  it("缺失 src 的图片被剥离并告警", () => {
    const { html, warnings } = renderContentText('<img alt="无源图">');
    expect(html).not.toContain("<img");
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain("缺少本地 src");
  });

  it("外链链接 href 被剥离并告警，保留链接文本", () => {
    const { html, warnings } = renderContentText("[点我](https://evil.test)");
    expect(html).not.toContain("https://evil.test");
    expect(html).not.toContain("href");
    expect(html).toContain("点我");
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain("外链");
  });

  it("本地图片与本地链接保留，不误伤", () => {
    const { html, warnings } = renderContentText(
      "![本地图](assets/pic.png) [本地文档](notes.md)",
    );
    expect(html).toContain("assets/pic.png");
    expect(html).toContain("notes.md");
    expect(warnings).toEqual([]);
  });

  it("合法 riddle 题目文本正常展示", () => {
    const { html } = renderContentText("一轮圆圆挂天边（打一天体）");
    expect(html).toContain("一轮圆圆挂天边");
  });
});
