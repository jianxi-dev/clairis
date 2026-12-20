import { describe, it, expect } from "vitest";
import { renderMarkdown, takeDarkVars } from "../renderers/markdown";

describe("renderMarkdown 代码块", () => {
  it("有语言标注时输出语法高亮与语言标签", () => {
    const html = renderMarkdown("```js\nconst a = 1;\n```");
    expect(html).toContain("code-block");
    expect(html).toContain("tok-keyword");
    expect(html).toContain("code-lang");
    expect(html).toContain("code-copy");
  });

  it("无语言标注时回退为朴素代码块", () => {
    const html = renderMarkdown("```\nplain text\n```");
    expect(html).toContain("code-block");
    expect(html).not.toContain("tok-");
    expect(html).not.toContain("code-lang");
  });

  it("不支持的语言回退为朴素代码块", () => {
    const html = renderMarkdown("```brainfuck\n+++\n```");
    expect(html).toContain("code-block");
    expect(html).not.toContain("tok-");
  });

  it("代码块内的标签被转义，不产生脚本", () => {
    const html = renderMarkdown("```js\n<script>alert(1)</script>\n```");
    expect(html).not.toContain("<script>");
    // 高亮会把标签拆成多个 span，只验证尖括号已被转义
    expect(html).toContain("&lt;");
    expect(html).toContain("&gt;");
  });

  it("多语言高亮互不串味", () => {
    const py = renderMarkdown("```python\ndef f():\n    return 1\n```");
    expect(py).toContain("tok-keyword");
    const css = renderMarkdown("```css\n.a { color: red }\n```");
    expect(css).toContain("tok-");
  });
});

describe("renderMarkdown Callout", () => {
  it("NOTE 提示转换为带类型的 callout", () => {
    const html = renderMarkdown("> [!NOTE] 小提示\n> 正文内容");
    expect(html).toContain('data-callout="note"');
    expect(html).toContain("小提示");
    expect(html).toContain("正文内容");
    expect(html).not.toContain("<blockquote");
  });

  it("未知类型名（含符号）保持 blockquote，不渲染成卡片", () => {
    const html = renderMarkdown("> [!TL;DR] 太长不看\n> 内容");
    expect(html).toContain("<blockquote");
    expect(html).not.toContain("data-callout");
    expect(html).toContain("太长不看");
  });

  it("[! 后带空格的未知类型名同样保持 blockquote", () => {
    const html = renderMarkdown("> [! TL] 要点\n> 内容");
    expect(html).toContain("<blockquote");
    expect(html).not.toContain("data-callout");
    expect(html).toContain("要点");
  });

  it("] 前带尾部空格的类型名识别为 callout", () => {
    const html = renderMarkdown("> [!NOTE ] 尾部空格\n> 内容");
    expect(html).toContain('data-callout="note"');
    expect(html).toContain("尾部空格");
    expect(html).not.toContain("<blockquote");
  });

  it("未写标题时不补类型默认名", () => {
    const html = renderMarkdown("> [!TIP]\n> 正文内容");
    expect(html).toContain('data-callout="tip"');
    expect(html).not.toContain("提示");
    expect(html).toMatch(/<div class="callout-title"><\/div>/);
  });

  it("带减号后缀时渲染为可折叠的 details", () => {
    const html = renderMarkdown("> [!WARNING]- 折叠标题\n> 内容");
    expect(html).toContain("<details");
    expect(html).toContain("<summary");
    expect(html).toContain("折叠标题");
  });

  it("普通引用保持 blockquote", () => {
    const html = renderMarkdown("> 只是一句引用");
    expect(html).toContain("<blockquote");
    expect(html).not.toContain("callout");
  });
});

describe("renderMarkdown 公式", () => {
  it("行内公式渲染为 katex", () => {
    const html = renderMarkdown("质能方程 $E=mc^2$ 成立");
    expect(html).toContain("katex");
    expect(html).not.toContain("data-math");
  });

  it("块级公式渲染为独立块", () => {
    const html = renderMarkdown("$$\nE=mc^2\n$$");
    expect(html).toContain("katex-block");
    expect(html).toContain("katex-display");
  });

  it("货币写法不被当成公式", () => {
    const html = renderMarkdown("价格是 $100 元");
    expect(html).not.toContain("katex");
  });

  it("公式语法错误时回退为无效占位而非抛异常", () => {
    const html = renderMarkdown("$\\frac{1}{$");
    expect(html).toContain("无效公式");
    expect(html).not.toContain("katex-error");
    expect(html).not.toContain("katex");
  });
});

describe("renderMarkdown 排版细节", () => {
  it("中西文之间插入间距，代码内不插", () => {
    const spaced = renderMarkdown("中文abc混合");
    expect(spaced).toContain("cjk-pad");

    const inCode = renderMarkdown("`中文abc`");
    const codeStart = inCode.indexOf("<code>");
    const codeEnd = inCode.indexOf("</code>");
    expect(inCode.slice(codeStart, codeEnd)).not.toContain("cjk-pad");
  });

  it("图片带 title 时输出 figure 与 figcaption", () => {
    const html = renderMarkdown('![替代文本](/a.png "图注")');
    expect(html).toContain("<figure");
    expect(html).toContain("<figcaption>图注</figcaption>");
  });

  it("表格包在横向滚动容器里", () => {
    const html = renderMarkdown("| a | b |\n| --- | --- |\n| 1 | 2 |");
    expect(html).toContain("table-wrap");
    expect(html).toContain("<table>");
  });

  it("链接补上 target=_blank", () => {
    const html = renderMarkdown("[链接](https://example.com)");
    expect(html).toContain('target="_blank"');
  });

  it("宽元素带 wide 类以走宽通道", () => {
    const html = renderMarkdown("```js\nlet a\n```\n\n| a |\n| - |\n| 1 |");
    expect(html).toContain('class="code-block wide"');
    expect(html).toContain('class="table-wrap wide"');
  });
});

describe("renderMarkdown 图片属性块", () => {
  it("属性块宽度/高度落到 img 上且不露文本", () => {
    const html = renderMarkdown(
      "![pic](/a.png){width=420 height=200 align=left}",
    );
    expect(html).toContain('width="420"');
    expect(html).toContain('height="200"');
    expect(html).toContain("text-align:left");
    expect(html).not.toContain("width=420");
    expect(html).not.toContain("align=left");
  });

  it("旧宽度注释仍生效（向后兼容）", () => {
    const html = renderMarkdown("![pic](/a.png)<!--w=635-->");
    expect(html).toContain('width="635"');
    expect(html).not.toContain("w=635");
    expect(html).not.toContain("<!--");
  });

  it("括号路径不被截断，属性块正常应用", () => {
    const html = renderMarkdown("![pic](assets/image%20(1).png){width=300}");
    expect(html).toContain('width="300"');
    expect(html).toContain("assets/image%20(1).png");
    expect(html).not.toContain("width=300");
  });

  it("代码块里的属性块保持字面文本", () => {
    const html = renderMarkdown("```\n![pic](/a.png){width=300}\n```");
    expect(html).toContain("width=300");
    expect(html).not.toContain('width="300"');
  });
});

describe("renderMarkdown 图片语法引用的视频（#2282）", () => {
  it("图片语法视频带 {width} 时占位拿到宽度且属性文本不露", () => {
    const html = renderMarkdown("![clip](<assets/clip.mp4>){width=863}", {
      resolveMedia: (href) => `media://localhost/${href}`,
    });
    expect(html).toContain("preview-media-slot");
    expect(html).toContain('width="863"');
    expect(html).toContain("width: 863px");
    expect(html).not.toContain("width=863");
    expect(html).not.toContain("{width");
  });

  it("图片语法视频无属性块时保持默认占位（不回归）", () => {
    const html = renderMarkdown("![clip](assets/clip.mp4)", {
      resolveMedia: (href) => `media://localhost/${href}`,
    });
    expect(html).toContain("preview-media-slot");
    expect(html).not.toContain("data-img-width");
  });

  it("无尖括号但含空格的中文 / 破折号文件名仍渲染成视频占位", () => {
    const name =
      "【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk - 001 - 【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk.mp4";
    const html = renderMarkdown(`![${name}](assets/${name}){width=863}`, {
      resolveMedia: (href) =>
        `media://localhost/${encodeURIComponent(href).replace(/%2F/g, "/")}`,
    });
    expect(html).toContain("preview-media-slot");
    expect(html).toContain("media://localhost/");
    expect(html).not.toContain("![");
    expect(html).not.toContain("width=863");
  });

  it("引用前一段有内联 <u> 标签时不把路径切进标签属性（#2566 回归）", () => {
    const name =
      "【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk - 001 - 【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk.mp4";
    const doc = `先把这份稿子拆<u style="text-decoration-style:sketch-pencil">成一张分层全</u>景图，<u style="text-decoration-style:filled-dot;text-decoration-color:#f2962c">再给结构化整理。时</u>间菲利

![${name}](assets/${name}){width=863}
`;
    const html = renderMarkdown(doc, {
      resolveMedia: (href) =>
        `media://localhost/${encodeURIComponent(href).replace(/%2F/g, "/")}`,
    });
    expect(html).toContain("preview-media-slot");
    expect(html).toContain('data-media-src="media://localhost/');
    expect(html).not.toContain("t<assets");
    expect(html).not.toContain("![");
    expect(html).toContain('class="u-underline-sketch-pencil"');
    expect(html).toContain('class="u-underline-filled-dot"');
    expect((html.match(/<u[ >]/g) || []).length).toBe(2);
  });

  it("尖括号包裹与无空格裸路径引用保持原样（不回归）", () => {
    const angle = renderMarkdown("![clip](<assets/my clip.mp4>)", {
      resolveMedia: (href) => `media://localhost/${href}`,
    });
    expect(angle).toContain("preview-media-slot");
    expect(angle).not.toContain("&lt;assets");

    const bare = renderMarkdown("![clip](assets/clip.mp4)", {
      resolveMedia: (href) => `media://localhost/${href}`,
    });
    expect(bare).toContain("preview-media-slot");
    expect(bare).not.toContain("&lt;assets");
  });
});

describe("renderMarkdown 安全", () => {
  it("剥离脚本标签与事件属性", () => {
    const html = renderMarkdown(
      '<div onclick="alert(1)">x</div><script>alert(2)</script>',
    );
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("<script");
  });

  it("保留内嵌 HTML 的结构与 style 属性（fixed 外逃由 contain 兜住）", () => {
    const html = renderMarkdown('<div style="color: red">红字</div>');
    expect(html).toContain("<div");
    expect(html).toContain("style");
    expect(html).toContain("红字");
  });

  it("禁止 iframe 与 form", () => {
    const html = renderMarkdown(
      '<iframe src="https://evil.test"></iframe><form><input></form>',
    );
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<form");
  });

  it("任务列表 checkbox 保留，其余 input 被剥离属性", () => {
    const html = renderMarkdown("- [x] 已完成\n- [ ] 未完成");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("checked");
  });

  it("高亮后的代码块不会产出真实标签或事件属性", () => {
    const html = renderMarkdown('```html\n<img src=x onerror="alert(1)">\n```');
    // 高亮只把 onerror 当作属性名文本输出，不产生真实标签 / 事件处理器
    expect(html).not.toContain("<img");
    expect(html).not.toContain("onerror=");
  });
});

describe("renderMarkdown Callout 正文不重复", () => {
  it("标题与正文各出现一次（blockquote 内有空白文本节点时也不重复）", () => {
    const html = renderMarkdown("> [!NOTE] 小标题\n> 正文内容");
    expect(html.match(/小标题/g)?.length).toBe(1);
    expect(html.match(/正文内容/g)?.length).toBe(1);
  });

  it("多段落 callout 的后续段落只出现一次", () => {
    const html = renderMarkdown("> [!TIP] 标题\n>\n> 第一段\n>\n> 第二段");
    expect(html.match(/第一段/g)?.length).toBe(1);
    expect(html.match(/第二段/g)?.length).toBe(1);
  });
});

describe("renderMarkdown Callout 多行软换行", () => {
  it("标注正文多行之间插入 <br>，不再合并成一段", () => {
    const html = renderMarkdown("> [!NOTE] 标题\n> 第一行\n> 第二行");
    expect(html).toContain("第一行<br>第二行");
  });

  it("纯高亮多行之间插入 <br>", () => {
    const html = renderMarkdown("> [!highlight]\n> A\n> B");
    expect(html).toContain("A<br>B");
  });

  it("列表项之间不插入多余 <br>", () => {
    const html = renderMarkdown("> [!NOTE] 标题\n> - 甲\n> - 乙");
    expect(html).toContain("<li");
    expect(html).not.toContain("</li><br>");
  });
});

describe("renderMarkdown Mermaid", () => {
  it("mermaid 代码块输出渲染容器，源码保留在 pre 里", () => {
    const html = renderMarkdown("```mermaid\ngraph TD\nA-->B\n```");
    expect(html).toContain('class="mermaid-block wide"');
    expect(html).toContain('class="mermaid"');
    expect(html).toContain("A--&gt;B");
  });

  it("mermaid 不带语言标签与复制按钮", () => {
    const html = renderMarkdown("```mermaid\ngraph TD\n```");
    expect(html).not.toContain("code-lang");
    expect(html).not.toContain("code-copy");
  });
});

describe("renderMarkdown 内嵌 HTML 深色适配", () => {
  it("浅色内联底色换成带兜底的变量，并产出深色取值", () => {
    renderMarkdown('<div style="background-color:#ffffff">块</div>');
    const vars = takeDarkVars();
    expect(Object.keys(vars)).toEqual(["dc-1"]);
    expect(vars["dc-1"]).toMatch(/^#[0-9a-f]{6}$/);
    expect(vars["dc-1"]).not.toBe("#ffffff");
  });

  it("深色内联文字色提亮，且已经是深色底的不动", () => {
    renderMarkdown('<span style="color:#222222">字</span>');
    const light = takeDarkVars()["dc-1"];
    renderMarkdown('<div style="background-color:#1a1a1a">深底</div>');
    expect(Object.keys(takeDarkVars())).toHaveLength(0);
    expect(light).toBeTruthy();
  });

  it("半透明内联底色不转换（叠加效果依赖底下背景）", () => {
    renderMarkdown(
      '<div style="background-color:rgba(255,255,255,0.15)">块</div>',
    );
    expect(Object.keys(takeDarkVars())).toHaveLength(0);
  });

  it("alpha=1 的 rgba 视为实心色，仍正常转换", () => {
    renderMarkdown(
      '<div style="background-color:rgba(255,255,255,1)">块</div>',
    );
    const vars = takeDarkVars();
    expect(Object.keys(vars)).toHaveLength(1);
    expect(vars["dc-1"]).not.toBe("#ffffff");
  });
});

describe("renderMarkdown YAML frontmatter", () => {
  it("文档开头的 frontmatter 不参与渲染（Obsidian 阅读视图默认隐藏）", () => {
    const html = renderMarkdown("---\ntags:\n  - 笔记\n---\n# 标题\n\n正文");
    expect(html).not.toContain("tags:");
    expect(html).not.toContain("笔记");
    expect(html).toContain("<h1>标题</h1>");
    expect(html).toContain("正文");
  });

  it("带 BOM 前缀的 frontmatter 同样剥离", () => {
    const html = renderMarkdown("\uFEFF---\ntags:\n  - 笔记\n---\n# 标题");
    expect(html).not.toContain("tags:");
    expect(html).toContain("<h1>标题</h1>");
  });

  it("非 frontmatter 的 --- 水平线仍正常渲染", () => {
    const html = renderMarkdown("# 标题\n\n---\n\n正文");
    expect(html).toContain("<hr");
    expect(html).toContain("<h1>标题</h1>");
  });
});

describe("renderMarkdown 块级 HTML 闭合", () => {
  it("</div> 闭合后紧跟的 markdown 不被吞进 HTML 块", () => {
    const html = renderMarkdown(
      '<div style="color:red">\n  <div>卡片</div>\n</div>\n\n### 后续标题',
    );
    expect(html).toContain("<h3>后续标题</h3>");
    expect(html).toContain("卡片");
  });

  it("嵌套 div 深度匹配，HTML 卡片与其后 markdown 互不干扰", () => {
    const md =
      '<div style="margin:20px 0;">\n' +
      '  <div style="padding:20px;">\n' +
      "    <div>❓ 问题一</div>\n" +
      "    <div>✅ 回答一</div>\n" +
      "  </div>\n" +
      "</div>\n\n" +
      "## 📞 Q&A\n\n" +
      "正文段落";
    const html = renderMarkdown(md);
    expect(html).toContain("❓ 问题一");
    expect(html).toContain("<h2>📞 Q&amp;A</h2>");
    expect(html).toContain("<p>正文段落</p>");
    expect(html).not.toContain("&lt;div");
  });

  it("块内自闭合标签不影响深度计数", () => {
    const md =
      '<div style="margin:20px 0;">\n' +
      '  <div class="a"/>\n' +
      "  <div>内容</div>\n" +
      "</div>\n\n" +
      "## 后续标题";
    const html = renderMarkdown(md);
    expect(html).toContain("<h2>后续标题</h2>");
    expect(html).toContain("内容");
  });

  it("未闭合的 HTML 块按空行兜底结束（保持原有行为）", () => {
    const html = renderMarkdown("<div>\n内容\n\n## 标题");
    expect(html).toContain("<div>");
    expect(html).toContain("<h2>标题</h2>");
  });
});

describe("renderMarkdown 块对齐围栏 div", () => {
  it("::: {.align-center} 渲染成带 layout-align-center 的 div", () => {
    const html = renderMarkdown("::: {.align-center}\n正文\n:::");
    expect(html).toContain('class="layout-align-center"');
    expect(html).toContain("正文");
    expect(html).not.toContain(":::");
  });

  it("左 / 右对齐分别渲染成对应类名", () => {
    expect(renderMarkdown("::: {.align-left}\n正文\n:::")).toContain(
      "layout-align-left",
    );
    expect(renderMarkdown("::: {.align-right}\n正文\n:::")).toContain(
      "layout-align-right",
    );
  });

  it("两端 / 分散对齐分别渲染成对应类名", () => {
    expect(renderMarkdown("::: {.align-justify}\n正文\n:::")).toContain(
      "layout-align-justify",
    );
    expect(renderMarkdown("::: {.align-distribute}\n正文\n:::")).toContain(
      "layout-align-distribute",
    );
  });

  it("围栏内是 markdown，仍被解析", () => {
    const html = renderMarkdown("::: {.align-center}\n## 标题\n:::");
    expect(html).toContain("layout-align-center");
    expect(html).toContain("<h2>");
  });

  it("没有闭合 ::: 的半截包裹原样留下", () => {
    const html = renderMarkdown("::: {.align-center}\n正文");
    expect(html).toContain(":::");
    expect(html).not.toContain("layout-align-center");
  });
});

describe("renderMarkdown 块缩进围栏 div", () => {
  it("::: {.indent-1} 渲染成带 layout-indent-1 的 div，无字面 :::", () => {
    const html = renderMarkdown("::: {.indent-1}\n正文\n:::");
    expect(html).toContain('class="layout-indent-1"');
    expect(html).toContain("正文");
    expect(html).not.toContain(":::");
  });

  it("缩进档位 1..4 分别渲染成对应类名", () => {
    for (const n of [1, 2, 3, 4]) {
      expect(renderMarkdown(`::: {.indent-${n}}\n正文\n:::`)).toContain(
        `layout-indent-${n}`,
      );
    }
  });

  it("围栏内是 markdown，仍被解析", () => {
    const html = renderMarkdown("::: {.indent-2}\n## 标题\n:::");
    expect(html).toContain("layout-indent-2");
    expect(html).toContain("<h2>");
  });

  it("没有闭合 ::: 的半截缩进包裹原样留下", () => {
    const html = renderMarkdown("::: {.indent-1}\n正文");
    expect(html).toContain(":::");
    expect(html).not.toContain("layout-indent-1");
  });

  it("缩进与对齐围栏混排各自渲染", () => {
    const html = renderMarkdown(
      "::: {.indent-1}\n甲\n:::\n\n::: {.align-center}\n乙\n:::",
    );
    expect(html).toContain("layout-indent-1");
    expect(html).toContain("layout-align-center");
    expect(html).not.toContain(":::");
  });
});

describe("renderMarkdown 预览分栏围栏 div", () => {
  it("::: {.col-2} 渲染成带 layout-col-2 的容器，内部 markdown 仍解析", () => {
    const html = renderMarkdown("::: {.col-2}\n## 左\n\n## 右\n:::");
    expect(html).toContain('class="layout-col-2"');
    expect(html).toContain("<h2>左</h2>");
    expect(html).toContain("<h2>右</h2>");
    expect(html).not.toContain(":::");
  });

  it("cols=N 属性与 .col-N 等价", () => {
    const html = renderMarkdown("::: {cols=3}\n左\n\n右\n\n中\n:::");
    expect(html).toContain('class="layout-col-3"');
    expect(html).not.toContain(":::");
  });

  it("没有闭合 ::: 的半截包裹原样留下", () => {
    const html = renderMarkdown("::: {.col-2}\n正文");
    expect(html).toContain(":::");
    expect(html).not.toContain("layout-col-2");
  });
});

describe("renderMarkdown 缩进媒体引用（预览/文本视图）", () => {
  it("4 空格缩进的 md 嵌入不再退化成缩进代码块", () => {
    const html = renderMarkdown(
      "    ![note](assets/note.md){width=420 align=left}",
    );
    expect(html).toContain("preview-embed-md");
    expect(html).toContain('data-embed-path="assets/note.md"');
    expect(html).not.toContain("code-block");
  });

  it("围栏代码块内的缩进媒体引用仍保持源码代码块", () => {
    const html = renderMarkdown("```\n    ![note](assets/note.md)\n```");
    expect(html).toContain("code-block");
    expect(html).not.toContain("preview-embed-md");
  });
});
