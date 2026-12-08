/**
 * 容器内部块级渲染（A-5）纯 DOM 测试。
 *
 * `renderBlockDom` 是正文装饰的 DOM 孪生：标题 / 列表 / 行内 markdown 都用
 * 与正文同一套类名与解析助手，这里锁定「不残留源码标记」这条契约。
 */
import { describe, expect, it } from "vitest";
import { renderBlockDom } from "../../editors/decorations/block-dom";

describe("renderBlockDom", () => {
  it("空文本返回空容器（保留 :empty 占位）", () => {
    const el = renderBlockDom("");
    expect(el.children.length).toBe(0);
  });

  it("标题行渲染成对应级别的标题节点，不残留 # 标记", () => {
    const el = renderBlockDom("## 单元格标题");
    const heading = el.querySelector(".cm-heading");
    expect(heading).not.toBeNull();
    expect(heading!.classList.contains("cm-h2")).toBe(true);
    expect(heading!.textContent).toBe("单元格标题");
    expect(el.textContent).not.toContain("##");
  });

  it("列表行渲染成列表节点，不残留 - 标记", () => {
    const el = renderBlockDom("- 单元格列表");
    const list = el.querySelector(".cm-list");
    expect(list).not.toBeNull();
    expect(list!.textContent).toBe("单元格列表");
    expect(el.textContent).not.toContain("- 单元格列表");
  });

  it("多行列表块每行一个列表节点", () => {
    const el = renderBlockDom("- 栏目一\n- 栏目二");
    expect(el.querySelectorAll(".cm-list")).toHaveLength(2);
  });

  it("任务列表行带复选框类", () => {
    const el = renderBlockDom("- [ ] 待办");
    expect(el.querySelector(".cm-task-pending")).not.toBeNull();
    expect(el.querySelector(".cm-task-checkbox")).not.toBeNull();
    expect(el.textContent).not.toContain("[ ]");
  });

  it("有序列表显示同级连续序号的计算值，而非源码字面量", () => {
    const el = renderBlockDom("1. 甲\n1. 乙");
    const markers = Array.from(el.querySelectorAll(".cm-list-marker"));
    expect(markers.map((m) => m.textContent)).toEqual(["1. ", "2. "]);
  });

  it("行内 markdown 交给单元格行内渲染器（粗体 / 行内代码）", () => {
    const el = renderBlockDom("**粗体** 与 `代码`");
    expect(el.querySelector("strong")).not.toBeNull();
    expect(el.querySelector("code")).not.toBeNull();
    expect(el.textContent).not.toContain("**");
  });

  it("列表项内的行内 markdown 同样渲染", () => {
    const el = renderBlockDom("- **粗**列表");
    const list = el.querySelector(".cm-list");
    expect(list).not.toBeNull();
    expect(list!.querySelector("strong")).not.toBeNull();
    expect(el.textContent).not.toContain("**");
  });

  it("标题内的行内 markdown 同样渲染", () => {
    const el = renderBlockDom("## 标题 **粗**");
    const heading = el.querySelector(".cm-heading");
    expect(heading).not.toBeNull();
    expect(heading!.querySelector("strong")).not.toBeNull();
    expect(el.textContent).not.toContain("**");
  });

  it("引用行渲染成引用块，`>` 前缀不进文本", () => {
    const el = renderBlockDom("> 引用一行");
    const quote = el.querySelector(".cm-quote");
    expect(quote).not.toBeNull();
    expect(quote!.textContent).toBe("引用一行");
    expect(el.textContent).not.toContain(">");
  });

  it("连续引用行各占一个引用块元素", () => {
    const el = renderBlockDom("> 甲\n> 乙");
    expect(el.querySelectorAll(".cm-quote")).toHaveLength(2);
  });

  // --- 嵌套标注（#2276 / change quote-nested-blocks 1.2）---------------------
  // 引用容器剥掉外层 `> ` 后，内容里的 `> [!TIP]` 应渲染成标注卡片，内层 `> `
  // 前缀不残留为文本；非法类型回落成普通引用行（不产生半渲染残留）。

  it("引用内的 `> [!TIP]` 渲染成标注卡片，内层 `> ` 不进文本", () => {
    const el = renderBlockDom("> [!TIP] 内层标注\n> 内层内容");
    const card = el.querySelector(".cm-callout");
    expect(card).not.toBeNull();
    expect(card!.getAttribute("data-callout-type")).toBe("tip");
    expect(card!.querySelector(".cm-callout-title")?.textContent).toBe(
      "内层标注",
    );
    expect(card!.querySelector(".cm-callout-content")?.textContent).toContain(
      "内层内容",
    );
    expect(el.textContent).not.toContain("[!TIP]");
    expect(el.textContent).not.toContain("> ");
  });

  it("相邻嵌套标注各成一张卡片（不合并）", () => {
    const el = renderBlockDom(
      "> [!TIP] 甲\n> 甲内容\n> [!WARNING] 乙\n> 乙内容",
    );
    const cards = el.querySelectorAll(".cm-callout");
    expect(cards).toHaveLength(2);
    expect(cards[0]!.getAttribute("data-callout-type")).toBe("tip");
    expect(cards[1]!.getAttribute("data-callout-type")).toBe("warning");
    expect(cards[0]!.textContent).toContain("甲内容");
    expect(cards[0]!.textContent).not.toContain("[!WARNING]");
  });

  it("非法类型 `[!FOO]` 回落成普通引用行，不出半渲染卡片", () => {
    const el = renderBlockDom("> [!FOO] 非法\n> 内容");
    expect(el.querySelector(".cm-callout")).toBeNull();
    const quote = el.querySelector(".cm-quote");
    expect(quote).not.toBeNull();
    expect(quote!.textContent).toContain("[!FOO]");
  });

  it("标注前后的普通行仍是普通行，不被标注吞并", () => {
    // `> 前言\n> > [!TIP] 内层\n> > 内层内容\n> 结尾` 剥掉外层 `> ` 后即此串。
    const el = renderBlockDom("前言\n> [!TIP] 内层\n> 内层内容\n结尾");
    expect(el.querySelectorAll(".cm-callout")).toHaveLength(1);
    const topLines = Array.from(el.children).filter(
      (child) => child.classList.contains("cm-line"),
    );
    expect(topLines.map((el) => el.textContent)).toEqual(["前言", "结尾"]);
    expect(el.textContent).not.toContain("[!TIP]");
  });

  // --- 分栏（#2277 / change quote-nested-blocks 1.3）-----------------------
  // 引用容器剥掉外层 `> ` 后，内容里的 `::: {.col-N}` 围栏应渲染成分栏容器
  // （与顶层 / 标注内容区同一条 `cm-columns` 词汇），`:::` 标记不残留为文本；
  // 未闭合围栏回落成普通行（不把半截围栏当分栏）。

  it("`::: {.col-2}` 渲染成分栏容器，`:::` 标记不进文本", () => {
    const el = renderBlockDom("::: {.col-2}\n左栏\n\n右栏\n:::");
    const columns = el.querySelector(".cm-columns");
    expect(columns).not.toBeNull();
    expect(columns!.classList.contains("cm-columns-2")).toBe(true);
    expect(columns!.querySelectorAll(".cm-column")).toHaveLength(2);
    expect(columns!.querySelector('.cm-column[data-col="0"]')?.textContent).toContain(
      "左栏",
    );
    expect(columns!.querySelector('.cm-column[data-col="1"]')?.textContent).toContain(
      "右栏",
    );
    expect(el.textContent).not.toContain(":::");
    expect(el.textContent).not.toContain("{.col-2}");
  });

  it("嵌套分栏只渲染一层（显示态不递归开 widget）", () => {
    // 栏内再写一个分栏围栏：显示态 renderBlockDom 只建一层容器，内层围栏按普通
    // 行渲染——否则 widget 套 widget 会无限递归（#2277 嵌套编辑器启用 columns 的
    // 前提）。
    const el = renderBlockDom("::: {.col-2}\n::: {.col-2}\n内左\n\n内右\n:::\n\n右栏\n:::");
    expect(el.querySelectorAll(".cm-columns")).toHaveLength(1);
    expect(el.textContent).toContain("内左");
  });

  it("分栏前后的普通行仍是普通行，不被分栏吞并", () => {
    const el = renderBlockDom("前言\n::: {.col-2}\n左\n\n右\n:::\n结尾");
    expect(el.querySelectorAll(".cm-columns")).toHaveLength(1);
    const topLines = Array.from(el.children).filter(
      (child) => child.classList.contains("cm-line"),
    );
    expect(topLines.map((el) => el.textContent)).toEqual(["前言", "结尾"]);
  });

  it("分栏块紧邻多行普通行不吞行", () => {
    const el = renderBlockDom(
      "前言\n::: {.col-2}\n左\n\n右\n:::\n结尾一\n结尾二",
    );
    const topLines = Array.from(el.children).filter((child) =>
      child.classList.contains("cm-line"),
    );
    expect(topLines.map((el) => el.textContent)).toEqual([
      "前言",
      "结尾一",
      "结尾二",
    ]);
  });

  it("未闭合的分栏围栏回落成普通行，不出半渲染容器", () => {
    const el = renderBlockDom("::: {.col-2}\n左栏");
    expect(el.querySelector(".cm-columns")).toBeNull();
    expect(el.textContent).toContain("::: {.col-2}");
  });

  it("声明 cols: 时按百分比分配栏宽", () => {
    const el = renderBlockDom("::: {.col-2 cols:40,60}\n左\n\n右\n:::");
    const cols = el.querySelectorAll<HTMLElement>(".cm-column");
    expect(cols[0]?.style.flex).toBe("0 0 calc(40% - 8px)");
    expect(cols[1]?.style.flex).toBe("0 0 calc(60% - 8px)");
  });

  it("标注内容里的分栏围栏同样渲染（标注侧同受益）", () => {
    // `> [!NOTE]` 的 content 剥掉 `> ` 后即此串（与 e2e 探针同形）。
    const el = renderBlockDom("标题\n::: {.col-2}\n左栏\n\n右栏\n:::");
    const columns = el.querySelector(".cm-columns");
    expect(columns).not.toBeNull();
    expect(columns!.querySelectorAll(".cm-column")).toHaveLength(2);
    expect(el.textContent).not.toContain(":::");
  });
});
