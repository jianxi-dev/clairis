import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertBoundTextReflow,
  patchBoundTextReflow,
  ROOT,
} from "../../scripts/excalidraw-patches.mjs";

const CHUNK = path.join(
  ROOT,
  "node_modules/@excalidraw/excalidraw/dist/prod/chunk-K2UTITRG.js",
);

/** 提取 `Tt=` / `Ar=` 两个 bound-text 最大宽高函数体。 */
function reflowFns(): { tt: string; ar: string } {
  const code = readFileSync(CHUNK, "utf8");
  const slice = (anchor: string, end: string) => {
    const start = code.indexOf(anchor);
    if (start < 0) return null;
    return code.slice(start, code.indexOf(end, start));
  };
  const tt = slice("Tt=(e,t)=>{let{width:n}=e;", ",Ar=");
  const ar = slice("Ar=(e,t)=>{let{height:n}=e;", ",Bb=");
  if (!tt || !ar) throw new Error("未找到官方 bound-text reflow 函数（Tt/Ar）");
  return { tt, ar };
}

describe("椭圆 / 菱形绑定文字 reflow 公式（excalidraw-editor-3 1.4）", () => {
  it("Tt / Ar 已改为矩形口径 n-Se*2（椭圆 / 菱形不再用内接矩形缩减）", () => {
    const { tt, ar } = reflowFns();
    // 补丁后：非箭头分支直接 `n-Se*2`，不再出现 Math.sqrt(2) / Math.round(n/2)。
    expect(tt).not.toContain("Math.sqrt(2)");
    expect(tt).not.toContain("Math.round(n/2)");
    expect(tt).toContain("n-Se*2");
    expect(ar).not.toContain("Math.sqrt(2)");
    expect(ar).not.toContain("Math.round(n/2)");
    expect(ar).toContain("n-Se*2");
  });

  it("assertBoundTextReflow 严格校验残留 = 0", () => {
    expect(assertBoundTextReflow()).toEqual({ residual: 0 });
  });

  it("patchBoundTextReflow 幂等：已打补丁后不再改写", () => {
    expect(patchBoundTextReflow({ write: false })).toEqual({ rewrites: 0 });
  });
});
