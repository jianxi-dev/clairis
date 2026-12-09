/**
 * 全屏状态对账（#944 / #1148）。
 *
 * 背景：`VideoPlayer` 的网页全屏（ArtPlayer `fullscreenWeb`）与 Tauri 窗口原生全屏
 * （`isFullscreen()`）是两套状态。既有同步只走「网页 → 窗口」单向
 * （`syncWindowFullscreen`），系统级退出原生全屏（Esc / 三指手势 / Cmd+Ctrl+F）
 * 不触发任何网页事件，于是网页状态残留、`setDecorations(false)` 遗留。
 *
 * #1148：窗口原生全屏是**窗口级**动作（窗口全屏按钮 / TabBar 空白双击），
 * 不得反向驱动视频网页全屏。故本模块只处理「网页残留 true 而原生已退出」
 * 的反向复位，不再把「原生已进入」对账成网页全屏。
 *
 * 本模块只做纯决策：给出目标状态与需要执行的副作用，不碰窗口 API，
 * 由调用方按返回值动作。状态一致时全部返回 `null` / `false`，
 * 调用方据此跳过 → 连续 resize 事件天然幂等。
 */

/** 对账结果；`null` / `false` 一律表示「无需动作」。 */
export interface FullscreenReconcileResult {
  /** 目标网页全屏（ArtPlayer `fullscreenWeb`）；`null` = 不变 */
  webFullscreen: boolean | null;
  /** 目标窗口装饰（`setDecorations`）；`null` = 不变 */
  decorations: boolean | null;
  /** 目标原生全屏（`setFullscreen`）；`null` = 不变 */
  nativeFullscreen: boolean | null;
  /** 是否把宽度档复位到进入全屏前（由调用方持有该值） */
  resetWidthMode: boolean;
}

/** 无动作（两态一致，或窗口级全屏进入不联动视频）。 */
const IDLE: FullscreenReconcileResult = {
  webFullscreen: null,
  decorations: null,
  nativeFullscreen: null,
  resetWidthMode: false,
};

/**
 * 计算网页全屏与原生全屏的同步动作。
 *
 * 组合：
 * - `(true, true)` / `(false, false)`：已同步 → 无动作。
 * - `(false, true)`：原生被外部进入（窗口全屏按钮 / TabBar 空白双击）→ 只做窗口级
 *   全屏，视频保持原位、不获得网页全屏（#1148）→ 无动作。
 * - `(true, false)`：原生已被系统级退出而网页残留 → 复位网页状态、恢复装饰、复位宽度档。
 *
 * 注意：「网页全屏 true + 原生全屏 false」也是 `widthMode === "page"` 的合法设计态，
 * 调用方须先排除该档位再调用本函数，否则会把 page 档误判为漂移。
 */
export function reconcileFullscreen(
  webFullscreen: boolean,
  nativeFullscreen: boolean,
): FullscreenReconcileResult {
  if (webFullscreen === nativeFullscreen) {
    return IDLE;
  }
  if (webFullscreen) {
    // 原生全屏已退出（系统级 Esc / 手势 / Cmd+Ctrl+F）：反向复位。
    return {
      webFullscreen: false,
      decorations: true,
      nativeFullscreen: null,
      resetWidthMode: true,
    };
  }
  // 原生全屏已被外部进入（窗口全屏按钮 / TabBar 空白双击）：窗口级全屏不联动
  // 视频网页全屏（#1148）——视频保持原位，既不补网页状态也不动装饰。
  return IDLE;
}

/**
 * 窗口全屏动作的 in-flight 守卫（#1838）。
 *
 * `syncWindowFullscreen` 与 `onResized` 对账都无守卫：进入全屏的
 * `setDecorations(false) → setFullscreen(true)` 与退出全屏的
 * `setFullscreen(false) → setDecorations(true)` 各是两段异步链，期间任何
 * 反向触发（Esc / 双击 / resize 对账）都会并发再发一条链。两条链的
 * `.then` 完成顺序不保证，后发先至时先发链的收尾会覆盖后发链的目标态
 * （表现为退出卡顿 / 画面错乱 / 状态互相覆盖）。
 *
 * 守卫语义：同一时刻只允许一条链在飞；新目标与在飞目标相同则合并
 * （跳过重复链），不同则**排队**（在飞链收尾后按最新目标补一条）。
 * 排队而非丢弃：退出全屏的收尾不能被进入链的收尾覆盖。
 */
export interface WindowFullscreenGuard {
  /** 发起一次窗口全屏动作；返回 false 表示被合并进在飞链（未新发）。 */
  run(on: boolean): boolean;
  /** 当前是否有链在飞（供测试与探针）。 */
  readonly inFlight: boolean;
  /** 丢弃在飞链与排队目标（卸载兜底）。 */
  reset(): void;
}

export function createWindowFullscreenGuard(
  apply: (on: boolean) => Promise<unknown>,
): WindowFullscreenGuard {
  let inFlight = false;
  let queued: boolean | null = null;
  let flyingTarget: boolean | null = null;

  const drain = (): void => {
    if (inFlight || queued === null) return;
    const next = queued;
    queued = null;
    flyingTarget = null;
    void run(next);
  };

  const run = (on: boolean): boolean => {
    if (inFlight) {
      // 排队目标始终更新为最新；无排队时与在飞同向才合并。
      if (queued !== null || flyingTarget !== on) queued = on;
      return false;
    }
    flyingTarget = on;
    inFlight = true;
    apply(on)
      .catch(() => {})
      .finally(() => {
        inFlight = false;
        drain();
      });
    return true;
  };

  return {
    run,
    get inFlight() {
      return inFlight;
    },
    reset() {
      queued = null;
    },
  };
}
