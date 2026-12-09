import { describe, expect, it } from "vitest";
import {
  createWindowFullscreenGuard,
  reconcileFullscreen,
} from "../../lib/fullscreenReconcile";

/**
 * 全屏状态对账（#944）。
 *
 * webFullscreen = ArtPlayer fullscreenWeb（网页全屏，铺满 webview）
 * nativeFullscreen = Tauri 窗口原生全屏（isFullscreen()）
 *
 * 合法态：同真（整屏全屏）、同假（普通窗口）、以及「网页全屏 + 窗口非全屏」
 * （widthMode === "page"，由调用方在墙外排除，不属本纯函数职责）。
 * 漂移态：网页残留 true 而原生已退出（系统级 Esc / 手势 / Cmd+Ctrl+F）。
 * #1148：原生被外部进入（窗口全屏按钮 / TabBar 空白双击）只做窗口级全屏，
 * 不再对账成网页全屏（视频保持原位）。
 */
describe("reconcileFullscreen 全屏状态对账", () => {
  it("同真：整屏全屏已同步，无需任何动作", () => {
    expect(reconcileFullscreen(true, true)).toEqual({
      webFullscreen: null,
      decorations: null,
      nativeFullscreen: null,
      resetWidthMode: false,
    });
  });

  it("同假：普通窗口已同步，无需任何动作", () => {
    expect(reconcileFullscreen(false, false)).toEqual({
      webFullscreen: null,
      decorations: null,
      nativeFullscreen: null,
      resetWidthMode: false,
    });
  });

  it("网页 true / 原生 false：系统级退出原生全屏 → 反向复位网页状态 + 恢复装饰 + 复位宽度档", () => {
    expect(reconcileFullscreen(true, false)).toEqual({
      webFullscreen: false,
      decorations: true,
      // 原生已退出，不重复调用 setFullscreen
      nativeFullscreen: null,
      resetWidthMode: true,
    });
  });

  it("网页 false / 原生 true：外部进入原生全屏只做窗口级全屏，不联动视频（#1148）", () => {
    expect(reconcileFullscreen(false, true)).toEqual({
      webFullscreen: null,
      decorations: null,
      // 原生已激活，不重复调用 setFullscreen
      nativeFullscreen: null,
      resetWidthMode: false,
    });
  });

  it("幂等：按返回值执行后，再次对账必定无动作（连续 resize 不抖动）", () => {
    for (const [web, native] of [
      [true, true],
      [true, false],
      [false, true],
      [false, false],
    ] as const) {
      const first = reconcileFullscreen(web, native);
      const nextWeb = first.webFullscreen ?? web;
      const nextNative = first.nativeFullscreen ?? native;
      expect(reconcileFullscreen(nextWeb, nextNative)).toEqual({
        webFullscreen: null,
        decorations: null,
        nativeFullscreen: null,
        resetWidthMode: false,
      });
    }
  });
});

describe("createWindowFullscreenGuard 窗口全屏动作守卫（#1838）", () => {
  const tick = async (n = 4): Promise<void> => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  };

  it("在飞链期间的反向触发被排队，收尾后按最新目标补发", async () => {
    const started: boolean[] = [];
    const releases: Array<() => void> = [];
    const guard = createWindowFullscreenGuard((on) => {
      started.push(on);
      return new Promise<void>((resolve) => {
        releases.push(resolve);
      });
    });

    expect(guard.run(true)).toBe(true);
    // 进入链未收尾时触发退出：不得并发第二条链，须排队。
    expect(guard.run(false)).toBe(false);
    expect(started).toEqual([true]);
    expect(guard.inFlight).toBe(true);

    releases[0]();
    await tick();
    // 排队目标在收尾后补发，顺序为进入 → 退出（后发覆盖先发）。
    expect(started).toEqual([true, false]);
    // 补发的退出链自身在飞，须由调用方收尾。
    expect(guard.inFlight).toBe(true);
    releases[1]();
    await tick();
    expect(guard.inFlight).toBe(false);
  });

  it("在飞链期间的同向触发被合并（不重发）", async () => {
    const started: boolean[] = [];
    const releases: Array<() => void> = [];
    const guard = createWindowFullscreenGuard((on) => {
      started.push(on);
      return new Promise<void>((resolve) => {
        releases.push(resolve);
      });
    });

    guard.run(true);
    expect(guard.run(true)).toBe(false);
    releases[0]();
    await tick();
    expect(started).toEqual([true]);
  });

  it("连续反向触发只保留最新目标（排队被更晚目标覆盖）", async () => {
    const started: boolean[] = [];
    const releases: Array<() => void> = [];
    const guard = createWindowFullscreenGuard((on) => {
      started.push(on);
      return new Promise<void>((resolve) => {
        releases.push(resolve);
      });
    });

    guard.run(true);
    guard.run(false);
    guard.run(true);
    releases[0]();
    await tick();
    // 排队态只留最后一次目标 true，收尾后补发一次。
    expect(started).toEqual([true, true]);
    releases[1]();
    await tick();
    expect(started).toEqual([true, true]);
  });

  it("reset 丢弃排队目标且不影响已发链", async () => {
    const started: boolean[] = [];
    const releases: Array<() => void> = [];
    const guard = createWindowFullscreenGuard((on) => {
      started.push(on);
      return new Promise<void>((resolve) => {
        releases.push(resolve);
      });
    });

    guard.run(true);
    guard.run(false);
    guard.reset();
    releases[0]();
    await tick();
    expect(started).toEqual([true]);
  });

  it("应用链 reject 也收尾并放行排队目标（不被失败链卡死）", async () => {
    const started: boolean[] = [];
    const guard = createWindowFullscreenGuard((on) => {
      started.push(on);
      return on ? Promise.reject(new Error("boom")) : Promise.resolve();
    });

    guard.run(true);
    await tick();
    expect(guard.inFlight).toBe(false);
    guard.run(false);
    await tick();
    expect(started).toEqual([true, false]);
  });
});
