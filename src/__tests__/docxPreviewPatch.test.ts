import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

/**
 * #3464 分块渲染补丁守卫：
 * - `assertPatched()` 通过（样式复用 + 分块渲染两补丁就绪，旧同步实现残留 0）；
 * - 补丁产物含 `renderElementsChunked`，且 `renderSections` 为 async；
 * - 分块渲染语义（数组拍平 / null 跳过 / into 追加）由 dist 源码静态断言。
 *
 * 小 fixture 在 jsdom 下渲染远快于 12ms 阈值，不会触发让出；行为一致性由
 * 既有 docx 渲染测试（docxStream / docxSliceHtmlCache / docxVirtualization）覆盖。
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const distPath = path.join(
  repoRoot,
  "node_modules/docx-preview/dist/docx-preview.mjs",
);

describe("docx-preview 分块渲染补丁（#3464）", () => {
  it("--check 通过：两补丁就绪（退出码 0 + 输出含分块渲染就绪）", () => {
    const out = execFileSync(
      process.execPath,
      [path.join(repoRoot, "scripts/docx-preview-patches.mjs"), "--check"],
      { encoding: "utf8" },
    );
    expect(out).toContain("check OK");
    expect(out).toContain("分块渲染补丁就绪");
  });

  it("dist 含 renderElementsChunked 且 renderSections 为 async", () => {
    const code = fs.readFileSync(distPath, "utf8");
    expect(code).toContain("renderElementsChunked");
    expect(code).toMatch(/async renderSections\(document\)/);
    expect(code).toMatch(/await this\.renderElementsChunked\(/);
  });

  it("renderElementsChunked 保留 flatMap 语义（拍平 / null 跳过 / into 追加）", () => {
    const code = fs.readFileSync(distPath, "utf8");
    const method = code.slice(
      code.indexOf("async renderElementsChunked"),
      code.indexOf("renderContainer(elem, tagName, props)"),
    );
    expect(method).toContain("asArray(rendered)");
    expect(method).toContain("continue");
    expect(method).toContain("isString(c) ? document.createTextNode(c) : c");
    expect(method).toContain("scheduler.yield");
  });
});
