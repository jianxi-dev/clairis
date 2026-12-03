// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import {
  findPreviewMatchNode,
  previewHitRanges,
  applyPreviewHits,
  clearPreviewHits,
} from "../lib/previewLocate";

const mounted: HTMLElement[] = [];

function mount(html: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.append(root);
  mounted.push(root);
  return root;
}

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.remove();
});

describe("findPreviewMatchNode", () => {
  it("同节点多命中：逐个计数，序数落回同一元素", () => {
    const root = mount(
      '<div class="preview-content"><p id="x">命中命中命中</p></div>',
    );
    const p = root.querySelector("#x") as HTMLElement;
    expect(findPreviewMatchNode(root, "命中", 0)).toBe(p);
    expect(findPreviewMatchNode(root, "命中", 1)).toBe(p);
    expect(findPreviewMatchNode(root, "命中", 2)).toBe(p);
  });

  it("跨节点：按文档顺序累计，序数指向对应文本节点的父元素", () => {
    const root = mount(
      '<div class="preview-content"><p id="a">甲命中</p><p id="b">乙命中</p></div>',
    );
    expect(findPreviewMatchNode(root, "命中", 0)).toBe(
      root.querySelector("#a"),
    );
    expect(findPreviewMatchNode(root, "命中", 1)).toBe(
      root.querySelector("#b"),
    );
  });

  it("越界：序数超出实际出现次数返回 null", () => {
    const root = mount('<div class="preview-content"><p>命中</p></div>');
    expect(findPreviewMatchNode(root, "命中", 1)).toBeNull();
    expect(findPreviewMatchNode(root, "命中", 99)).toBeNull();
  });

  it("大小写不敏感，保留原文大小写无关", () => {
    const root = mount('<div class="preview-content"><p>Hello World</p></div>');
    expect(findPreviewMatchNode(root, "hello", 0)).toBe(
      root.querySelector("p"),
    );
  });

  it("空 needle 与负序数直接无解", () => {
    const root = mount('<div class="preview-content"><p>命中</p></div>');
    expect(findPreviewMatchNode(root, "", 0)).toBeNull();
    expect(findPreviewMatchNode(root, "命中", -1)).toBeNull();
  });

  it("无匹配返回 null", () => {
    const root = mount('<div class="preview-content"><p>无关文本</p></div>');
    expect(findPreviewMatchNode(root, "命中", 0)).toBeNull();
  });

  it("注入标记后仍返回标记的父元素（保持定位语义）", () => {
    const root = mount('<div class="preview-content"><p id="x">属性乙</p></div>');
    applyPreviewHits(root, "属性");
    const p = root.querySelector("#x") as HTMLElement;
    expect(p.querySelector("mark.cm-search-hit")).not.toBeNull();
    expect(findPreviewMatchNode(root, "属性", 0)).toBe(p);
  });
});

describe("previewHitRanges", () => {
  it("同节点多命中：逐个返回，区间落在该文本节点内", () => {
    const root = mount('<div class="preview-content"><p>命中命中命中</p></div>');
    const p = root.querySelector("p") as HTMLElement;
    const text = p.firstChild as Text;
    const ranges = previewHitRanges(root, "命中");
    expect(ranges).toHaveLength(3);
    expect(ranges.map((r) => [r.start, r.end])).toEqual([
      [0, 2],
      [2, 4],
      [4, 6],
    ]);
    for (const r of ranges) expect(r.node).toBe(text);
  });

  it("跨节点：按文档顺序返回，区间与 findPreviewMatchNode 序数一致", () => {
    const root = mount(
      '<div class="preview-content"><p id="a">甲命中</p><p id="b">乙命中</p></div>',
    );
    const ranges = previewHitRanges(root, "命中");
    expect(ranges).toHaveLength(2);
    expect(ranges[0].node).toBe(
      (root.querySelector("#a") as HTMLElement).firstChild,
    );
    expect(ranges[0].start).toBe(1);
    expect(ranges[1].node).toBe(
      (root.querySelector("#b") as HTMLElement).firstChild,
    );
    expect(ranges[1].start).toBe(1);
    // 序数语义：第 0 处 / 第 1 处的父元素与 findPreviewMatchNode 一致。
    expect(findPreviewMatchNode(root, "命中", 0)).toBe(
      root.querySelector("#a"),
    );
    expect(findPreviewMatchNode(root, "命中", 1)).toBe(
      root.querySelector("#b"),
    );
  });

  it("大小写不敏感，区间长度等于小写 needle 长度", () => {
    const root = mount('<div class="preview-content"><p>Hello World</p></div>');
    const ranges = previewHitRanges(root, "hello");
    expect(ranges).toHaveLength(1);
    expect(ranges[0].start).toBe(0);
    expect(ranges[0].end).toBe(5);
  });

  it("空 needle 返回空数组", () => {
    const root = mount('<div class="preview-content"><p>命中</p></div>');
    expect(previewHitRanges(root, "")).toEqual([]);
  });

  it("无匹配返回空数组", () => {
    const root = mount('<div class="preview-content"><p>无关文本</p></div>');
    expect(previewHitRanges(root, "命中")).toEqual([]);
  });
});

describe("applyPreviewHits / clearPreviewHits", () => {
  it("注入：每处命中包一个 mark，节点数与命中数一致", () => {
    const root = mount(
      '<div class="preview-content"><p>命中甲</p><p>命中乙命中丙</p></div>',
    );
    expect(applyPreviewHits(root, "命中")).toBe(3);
    const marks = root.querySelectorAll("mark.cm-search-hit");
    expect(marks).toHaveLength(3);
    expect(Array.from(marks).map((m) => m.textContent)).toEqual([
      "命中",
      "命中",
      "命中",
    ]);
  });

  it("幂等：重复注入不叠加标记", () => {
    const root = mount('<div class="preview-content"><p>命中</p></div>');
    applyPreviewHits(root, "命中");
    applyPreviewHits(root, "命中");
    expect(root.querySelectorAll("mark.cm-search-hit")).toHaveLength(1);
  });

  it("清理：解包 mark，恢复原文本节点", () => {
    const root = mount('<div class="preview-content"><p>命中甲</p></div>');
    applyPreviewHits(root, "命中");
    clearPreviewHits(root);
    expect(root.querySelectorAll("mark.cm-search-hit")).toHaveLength(0);
    expect(root.querySelector("p")?.textContent).toBe("命中甲");
  });

  it("换词重注：旧标记移除、新标记出现", () => {
    const root = mount(
      '<div class="preview-content"><p>属性甲</p><p>普通乙</p></div>',
    );
    applyPreviewHits(root, "属性");
    expect(root.querySelectorAll("mark.cm-search-hit")).toHaveLength(1);
    applyPreviewHits(root, "普通");
    const marks = root.querySelectorAll("mark.cm-search-hit");
    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toBe("普通");
  });

  it("空 needle：不注入任何标记", () => {
    const root = mount('<div class="preview-content"><p>命中</p></div>');
    expect(applyPreviewHits(root, "")).toBe(0);
    expect(root.querySelectorAll("mark.cm-search-hit")).toHaveLength(0);
  });
});
