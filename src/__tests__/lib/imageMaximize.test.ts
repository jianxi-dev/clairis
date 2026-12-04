import { describe, it, expect } from "vitest";
import {
  MAXIMIZE_KEY_PAN_STEP,
  MAXIMIZE_MAX_SCALE,
  MAXIMIZE_MIN_SCALE,
  MAXIMIZE_SAFE_LAYOUT_PX,
  clampPan,
  effectiveMaxScale,
  panByKeyboard,
  restoreViewportCenter,
  viewportCenterRatio,
} from "../../lib/imageMaximize";

/**
 * #2070 图片查看放大层纯函数。
 *
 * 覆盖票面要求的分支：图片大于/小于 stage、边距为负/为正（体现为 scrollWidth
 * 与 clientWidth 的关系）、缩到 1×（内容贴合可视区）。
 */

describe("viewportCenterRatio（视口中心内容点比例）", () => {
  it("内容大于可视区：按比例取值", () => {
    const [rx, ry] = viewportCenterRatio({
      scrollLeft: 100,
      scrollTop: 50,
      clientWidth: 200,
      clientHeight: 100,
      scrollWidth: 400,
      scrollHeight: 300,
    });
    // (100 + 100) / 400 = 0.5；(50 + 50) / 300 ≈ 0.333
    expect(rx).toBeCloseTo(0.5, 6);
    expect(ry).toBeCloseTo(100 / 300, 6);
  });

  it("内容小于可视区：退化为 0.5（中心）", () => {
    const [rx, ry] = viewportCenterRatio({
      scrollLeft: 0,
      scrollTop: 0,
      clientWidth: 400,
      clientHeight: 300,
      scrollWidth: 400,
      scrollHeight: 300,
    });
    expect(rx).toBe(0.5);
    expect(ry).toBe(0.5);
  });

  it("滚到最右：比例接近 1", () => {
    const [rx] = viewportCenterRatio({
      scrollLeft: 200,
      scrollTop: 0,
      clientWidth: 200,
      clientHeight: 100,
      scrollWidth: 400,
      scrollHeight: 100,
    });
    // (200 + 100) / 400 = 0.75；最大偏移 200 时比例 0.75（中心不可能到内容末端）。
    expect(rx).toBeCloseTo(0.75, 6);
  });
});

describe("restoreViewportCenter（按新尺寸还原滚动偏移）", () => {
  it("尺寸不变：偏移还原为原值", () => {
    const ratio = viewportCenterRatio({
      scrollLeft: 100,
      scrollTop: 50,
      clientWidth: 200,
      clientHeight: 100,
      scrollWidth: 400,
      scrollHeight: 300,
    });
    const restored = restoreViewportCenter(ratio, {
      clientWidth: 200,
      clientHeight: 100,
      scrollWidth: 400,
      scrollHeight: 300,
    });
    expect(restored.scrollLeft).toBeCloseTo(100, 6);
    expect(restored.scrollTop).toBeCloseTo(50, 6);
  });

  it("放大后（内容变大）：视口中心对应的内容点不变", () => {
    // 写入前：内容 400×300，视口 200×100，偏移 (100,50) → 中心内容点 (200,100)。
    const ratio = viewportCenterRatio({
      scrollLeft: 100,
      scrollTop: 50,
      clientWidth: 200,
      clientHeight: 100,
      scrollWidth: 400,
      scrollHeight: 300,
    });
    // 写入后：内容变 800×600（放大一倍），视口不变。
    const restored = restoreViewportCenter(ratio, {
      clientWidth: 200,
      clientHeight: 100,
      scrollWidth: 800,
      scrollHeight: 600,
    });
    // 新偏移应使中心仍落在内容点 (400,200)：scrollLeft = 400 - 100 = 300。
    expect(restored.scrollLeft).toBeCloseTo(300, 6);
    expect(restored.scrollTop).toBeCloseTo(150, 6);
  });

  it("缩到 1×（内容贴合可视区）：偏移钳到 0", () => {
    const ratio = viewportCenterRatio({
      scrollLeft: 100,
      scrollTop: 50,
      clientWidth: 200,
      clientHeight: 100,
      scrollWidth: 400,
      scrollHeight: 300,
    });
    const restored = restoreViewportCenter(ratio, {
      clientWidth: 400,
      clientHeight: 300,
      scrollWidth: 400,
      scrollHeight: 300,
    });
    expect(restored.scrollLeft).toBe(0);
    expect(restored.scrollTop).toBe(0);
  });

  it("内容小于可视区（正边距态）：偏移钳到 0，不写负值", () => {
    const restored = restoreViewportCenter([0.5, 0.5], {
      clientWidth: 400,
      clientHeight: 300,
      scrollWidth: 200,
      scrollHeight: 100,
    });
    expect(restored.scrollLeft).toBe(0);
    expect(restored.scrollTop).toBe(0);
  });

  it("内容略大于可视区：不越界", () => {
    const restored = restoreViewportCenter([1, 1], {
      clientWidth: 200,
      clientHeight: 100,
      scrollWidth: 250,
      scrollHeight: 150,
    });
    expect(restored.scrollLeft).toBe(50);
    expect(restored.scrollTop).toBe(50);
  });
});

describe("clampPan（平移钳制）", () => {
  it("图片大于 stage：钳到 ±(差/2)", () => {
    const c = clampPan(999, -999, 800, 600, 200, 100);
    expect(c.tx).toBe(300);
    expect(c.ty).toBe(-250);
  });

  it("图片小于 stage：恒 0（无空白可拖）", () => {
    const c = clampPan(50, 50, 100, 80, 400, 300);
    expect(c.tx).toBe(0);
    expect(c.ty).toBe(0);
  });

  it("恰好等于 stage：恒 0", () => {
    const c = clampPan(10, 10, 200, 100, 200, 100);
    expect(c.tx).toBe(0);
    expect(c.ty).toBe(0);
  });
});

describe("panByKeyboard（键盘平移）", () => {
  it("ArrowRight 右移一步", () => {
    const r = panByKeyboard("ArrowRight", 0, 0, 800, 600, 200, 100);
    expect(r.tx).toBe(MAXIMIZE_KEY_PAN_STEP);
    expect(r.changed).toBe(true);
  });

  it("ArrowLeft 左移一步", () => {
    const r = panByKeyboard("ArrowLeft", 0, 0, 800, 600, 200, 100);
    expect(r.tx).toBe(-MAXIMIZE_KEY_PAN_STEP);
  });

  it("ArrowDown 下移一步", () => {
    const r = panByKeyboard("ArrowDown", 0, 0, 800, 600, 200, 100);
    expect(r.ty).toBe(MAXIMIZE_KEY_PAN_STEP);
  });

  it("ArrowUp 上移一步", () => {
    const r = panByKeyboard("ArrowUp", 0, 0, 800, 600, 200, 100);
    expect(r.ty).toBe(-MAXIMIZE_KEY_PAN_STEP);
  });

  it("图片小于 stage：平移被钳为 0，changed=false", () => {
    const r = panByKeyboard("ArrowRight", 0, 0, 100, 80, 400, 300);
    expect(r.tx).toBe(0);
    expect(r.ty).toBe(0);
    expect(r.changed).toBe(false);
  });

  it("已到右边界：继续右移不变", () => {
    const r = panByKeyboard("ArrowRight", 300, 0, 800, 600, 200, 100);
    expect(r.tx).toBe(300);
    expect(r.changed).toBe(false);
  });

  it("从中间右移不越界", () => {
    const r = panByKeyboard("ArrowRight", 280, 0, 800, 600, 200, 100);
    expect(r.tx).toBe(300);
  });
});

describe("effectiveMaxScale（按图片尺寸动态封顶，#2091）", () => {
  it("小图：安全布局对应倍率 > 20× 时取 20×", () => {
    // 200×150：12000/200 = 60 > 20 → 上限 20×。
    expect(effectiveMaxScale(200, 150)).toBe(MAXIMIZE_MAX_SCALE);
  });

  it("大图：压到安全布局对应倍率", () => {
    // 2400×1600：12000/2400 = 5×。
    expect(effectiveMaxScale(2400, 1600)).toBe(5);
  });

  it("竖图大图：按最长边（高）封顶", () => {
    // 2700×4000：12000/4000 = 3×。
    expect(effectiveMaxScale(2700, 4000)).toBe(3);
  });

  it("基准为 0：退回 natural 尺寸", () => {
    expect(effectiveMaxScale(0, 0, 2400, 1600)).toBe(5);
    expect(effectiveMaxScale(0, 0, 200, 150)).toBe(MAXIMIZE_MAX_SCALE);
  });

  it("基准与 natural 均不可用：退回 MAXIMIZE_MAX_SCALE", () => {
    expect(effectiveMaxScale(0, 0)).toBe(MAXIMIZE_MAX_SCALE);
    expect(effectiveMaxScale(0, 0, 0, 0)).toBe(MAXIMIZE_MAX_SCALE);
  });

  it("极大图：触底 MAXIMIZE_MIN_SCALE（不低于既有下限）", () => {
    // 12000/80000 = 0.15 < 0.2 → 触底 0.2×。
    expect(effectiveMaxScale(80000, 60000)).toBe(MAXIMIZE_MIN_SCALE);
  });

  it("边界：安全布局恰好等于 20× 时取 20×", () => {
    // 12000/600 = 20 → 恰好 20×。
    expect(effectiveMaxScale(600, 400)).toBe(MAXIMIZE_MAX_SCALE);
  });

  it("未触底时布局最长边不超安全上限", () => {
    // 安全布局对应倍率 ≥ MIN 时（未触底），maxDim × scale ≤ SAFE。
    for (const [w, h] of [
      [2400, 1600],
      [2700, 4000],
      [200, 150],
      [600, 400],
    ]) {
      const maxDim = Math.max(w, h);
      const cap = MAXIMIZE_SAFE_LAYOUT_PX / maxDim;
      if (cap >= MAXIMIZE_MIN_SCALE) {
        expect(maxDim * effectiveMaxScale(w, h)).toBeLessThanOrEqual(
          MAXIMIZE_SAFE_LAYOUT_PX + 1e-6,
        );
      }
    }
  });
});
