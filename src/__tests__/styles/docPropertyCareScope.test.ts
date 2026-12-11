// @vitest-environment node
/**
 * #2407 标题样式与关爱缩放范围（doc-property-batch23 / 4.1）CSS 规则锁。
 *
 * jsdom 不加载 doc-property.css / editor.css，故直接读源码断言规则体，
 * 让「标题字号保持现状（A 17px / B 12px）、400 / --app-text-3」「操作控件在锚定浮层 scale 白名单」
 * 「footer 不挂缩放类」这些口径真的能变红。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const readCss = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );

const docCss = readCss("../../styles/doc-property.css");
const editorCss = readCss("../../styles/editor.css");

/** 取单个选择器的规则体（含多行选择器前缀）。 */
function ruleBody(css: string, selector: string): string {
  for (const m of css.matchAll(/(?:^|\n)([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (selectors.includes(selector)) return m[2];
  }
  throw new Error(`未找到选择器：${selector}`);
}

describe("#2407 面板标题样式", () => {
  it("字号各保持改造前现状：A = 17px、B = 12px（B 取 --fs-12 字号档）", () => {
    expect(ruleBody(docCss, ".dpb-a-title")).toMatch(/font-size:\s*17px/);
    expect(ruleBody(docCss, ".dpb-b-title")).toMatch(/font-size:\s*var\(--fs-12\)/);
  });

  it("两变体均为 400、--app-text-3", () => {
    for (const sel of [".dpb-a-title", ".dpb-b-title"]) {
      const body = ruleBody(docCss, sel);
      expect(body).toMatch(/font-weight:\s*400/);
      expect(body).toMatch(/color:\s*var\(--app-text-3\)/);
    }
  });

  it("标题色与「添加字段」按钮 (.dpb-tpl-btn) 同 token", () => {
    const title = ruleBody(docCss, ".dpb-b-title");
    const btn = ruleBody(docCss, ".dpb-tpl-btn");
    const colorOf = (body: string) =>
      /color:\s*var\((--app-text-3)\)/.exec(body)?.[1];
    expect(colorOf(title)).toBe(colorOf(btn));
  });
});

describe("#2407 关爱缩放白名单", () => {
  it("锚定浮层 scale 白名单含 .dpb-tpl-btn / .dpb-ops（操作控件）", () => {
    const block =
      /html\[data-pane-scale-active="true"\]\s*:is\(([\s\S]*?)\)\s*\{[^}]*scale:/.exec(
        editorCss,
      )?.[1];
    expect(block).not.toBeUndefined();
    expect(block).toContain(".dpb-tpl-btn");
    expect(block).toContain(".dpb-ops");
    // 属性浮层菜单原本已在白名单，保持。
    expect(block).toContain(".dpb-menu");
  });

  it(".dpb-panel 仍不在 in-flow zoom 白名单（#1754 字段字号随正文）", () => {
    const inFlow =
      /html\[data-pane-scale-active="true"\]\s*\.app-chrome,([\s\S]*?)\{[^}]*zoom:/.exec(
        editorCss,
      )?.[1];
    expect(inFlow).not.toBeUndefined();
    expect(inFlow).not.toContain(".dpb-panel");
  });
});

describe("#2407 托管日期不缩放", () => {
  it("footer 容器不挂 scale / zoom 类", () => {
    for (const sel of [".dpb-a-foot", ".dpb-b-foot"]) {
      const body = ruleBody(docCss, sel);
      expect(body).not.toMatch(/\bscale\s*:/);
      expect(body).not.toMatch(/\bzoom\s*:/);
    }
  });
});
