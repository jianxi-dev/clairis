import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * #1913 置顶迷你窗壳 + 视频接入（替换原生 PiP）
 * #1914 迷你窗控制与状态同步（可拖进度 + 播放暂停 + ownerId 定向）
 *
 * 锚点：
 * - A-1.1 点击 pip 控件触发迷你窗创建/复用（invoke 调用记录）
 * - A-1.2 原生画中画调用数严格等于 0
 * - A-1.3 迷你窗打开期间主窗口画面隐藏、主实例暂停（无双音轨）；关闭后恢复且进度保持
 * - A-2.1 迷你窗内拖动进度条 → currentTime 立即变化且主窗口进度同步
 * - A-2.2 迷你窗内播放/暂停与主窗口状态一致
 * - A-2.3 关闭迷你窗恢复主窗口画面且进度等于关闭时刻
 * - A-3.1 单例：对另一视频发起画中画不新建第二个窗口（换源路径）
 * - 新增：ownerId 定向（两格播放器场景，只有发起者响应）
 * - 新增：监听器注销数 == 注册数（mock 计数桩）
 *
 * 真实 OS 窗口在浏览器层 e2e 不可见：迷你窗视图经 test-only 钩子
 * `window.__biaoyue_mount_pip_mini__` 挂到当前页断言（生产 no-op）。
 */

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

const ART = path.resolve(process.cwd(), ".artifacts/1913");
const STATES: Array<Record<string, string>> = [];

const ART_1914 = path.resolve(process.cwd(), ".artifacts/1914");
const STATES_1914: Array<Record<string, string>> = [];

async function record(
  page: Page,
  state: string,
  art: string = ART,
): Promise<void> {
  mkdirSync(art, { recursive: true });
  const file = path.join(art, `${state}.png`);
  await page.screenshot({ path: file });
  const entry = {
    state,
    screenshot: path.relative(process.cwd(), file),
    assertion: "passed",
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  };
  if (art === ART_1914) STATES_1914.push(entry);
  else STATES.push(entry);
}

/** media:// 重写为内置 tiny.mp4，让视频真实解码（进度/播放态可断言）。 */
async function installRealVideo(page: Page): Promise<void> {
  await page.addInitScript((b64) => {
    const DATA = `data:video/mp4;base64,${b64}`;
    const proto = HTMLMediaElement.prototype as unknown as Record<
      string,
      unknown
    >;
    const desc = Object.getOwnPropertyDescriptor(proto, "src");
    if (!desc?.get || !desc.set) return;
    Object.defineProperty(proto, "src", {
      configurable: true,
      get: desc.get,
      set(this: HTMLMediaElement, value: string) {
        const next =
          typeof value === "string" && value.startsWith("media://")
            ? DATA
            : value;
        desc.set?.call(this, next);
      },
    });
  }, TINY_MP4);
}

/** A-1.2 探针：给原生 PiP API 装计数（任何调用都记账，断言全程为 0）。 */
async function installNativePipProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__pip_calls__ = { request: 0, exit: 0 };
    const proto = HTMLMediaElement.prototype as unknown as Record<
      string,
      unknown
    >;
    const origReq = proto.requestPictureInPicture;
    proto.requestPictureInPicture = function () {
      (w.__pip_calls__ as { request: number }).request += 1;
      return typeof origReq === "function"
        ? origReq.apply(this, arguments as unknown as [])
        : undefined;
    };
    const doc = Document.prototype as unknown as Record<string, unknown>;
    const origExit = doc.exitPictureInPicture;
    doc.exitPictureInPicture = function () {
      (w.__pip_calls__ as { exit: number }).exit += 1;
      return typeof origExit === "function"
        ? origExit.apply(this, arguments as unknown as [])
        : undefined;
    };
  });
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("http://localhost:1424", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  // test-only 钩子：把迷你窗视图挂到当前页（生产 no-op）
  await page.evaluate(() => {
    (
      window as unknown as Record<string, () => void>
    ).__biaoyue_mount_pip_mini__?.();
  });
}

async function openVideo(page: Page, file: string): Promise<void> {
  await page.evaluate((p) => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__(p, "", p.split("/").pop() ?? p);
  }, file);
  await page.locator(".art-video-player").first().waitFor({ timeout: 10000 });
}

async function clickPip(page: Page, index = 0): Promise<void> {
  const player = page.locator(".art-video-player").nth(index);
  await player.hover();
  const button = player.locator('[data-name="pip"]');
  await button.waitFor({ state: "visible", timeout: 5000 });
  await button.click();
}

async function nativePipCalls(
  page: Page,
): Promise<{ request: number; exit: number }> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __pip_calls__: { request: number; exit: number };
        }
      ).__pip_calls__,
  );
}

test("A-1.1/A-1.2/A-1.3 点击画中画开置顶迷你窗：invoke 触发、原生 PiP 归零、主窗隐藏且暂停、关闭恢复进度", async ({
  page,
}) => {
  mkdirSync(ART, { recursive: true });
  await installRealVideo(page);
  await installNativePipProbe(page);
  await boot(page);
  await openVideo(page, "/tmp/movies/pip-a.mp4");

  // 起播到可测进度（视频真实解码）
  await page
    .locator(".art-video-player video")
    .first()
    .evaluate((el) => {
      el.currentTime = 3;
      return el.play();
    });
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            document.querySelector(
              ".art-video-player video",
            ) as HTMLVideoElement
          ).currentTime,
      ),
    )
    .toBeGreaterThan(2.5);

  await clickPip(page, 0);

  // A-1.1：窗口创建命令被调用
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __pip_mini_windows__: unknown[] })
            .__pip_mini_windows__.length,
      ),
    )
    .toBe(1);
  const created = await page.evaluate(
    () =>
      (
        window as unknown as {
          __pip_mini_windows__: Array<Record<string, unknown>>;
        }
      ).__pip_mini_windows__[0],
  );
  expect(created.label).toBe("pip-mini");
  expect(created.alwaysOnTop).toBe(true);
  expect(created.url).toContain("pip-a.mp4");
  await record(page, "01-pip-invoke");

  // A-1.2：原生 PiP 调用数严格 0
  expect(await nativePipCalls(page)).toEqual({ request: 0, exit: 0 });
  await record(page, "03-native-pip-zero");

  // A-1.3：主窗口画面隐藏 + 主实例暂停（无双音轨）
  const hidden = await page.evaluate(() => {
    const video = document.querySelector(
      ".art-video-player video",
    ) as HTMLVideoElement;
    const root = video.closest(
      '[data-testid="video-player-root"]',
    ) as HTMLElement | null;
    const player = video.closest(".art-video-player") as HTMLElement;
    const chain = [];
    let el: HTMLElement | null = player;
    while (el && el !== document.body) {
      chain.push({ cls: el.className, display: getComputedStyle(el).display });
      el = el.parentElement;
    }
    return {
      rootDisplay: root ? getComputedStyle(root).display : null,
      chain,
      paused: video.paused,
      pipViewMounted: !!document.querySelector("[data-testid='pip-mini-view']"),
    };
  });
  expect(hidden.rootDisplay).toBe("none");
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            document.querySelector(
              ".art-video-player video",
            ) as HTMLVideoElement
          ).paused,
      ),
    )
    .toBe(true);
  // 迷你窗视图经 test-only 钩子挂载
  expect(hidden.pipViewMounted).toBe(true);
  await record(page, "02-main-hidden");

  // 播放态交接（#1914）：主窗口播放中打开 → 迷你窗继续播放
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const v = document.querySelector(
            "[data-testid='pip-mini-view'] video",
          ) as HTMLVideoElement | null;
          return v ? v.paused : null;
        }),
      { timeout: 10000 },
    )
    .toBe(false);
  await record(page, "06-open-while-playing", ART_1914);

  // 迷你窗内推进进度后关闭 → 主窗恢复且进度等于关闭时刻、恢复播放态
  const miniTime = await page.evaluate(() => {
    const v = document.querySelector(
      "[data-testid='pip-mini-view'] video",
    ) as HTMLVideoElement;
    v.currentTime = 7;
    return v.currentTime;
  });
  await page.locator("[data-testid='pip-mini-close']").click();

  await expect
    .poll(async () =>
      page.evaluate(() => {
        const root = document.querySelector(
          '[data-testid="video-player-root"]',
        ) as HTMLElement;
        return getComputedStyle(root).display;
      }),
    )
    .not.toBe("none");
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            document.querySelector(
              ".art-video-player video",
            ) as HTMLVideoElement
          ).currentTime,
      ),
    )
    .toBeCloseTo(miniTime, 0);
  // 关闭后主实例恢复播放态（以迷你窗关闭态为准）
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            document.querySelector(
              ".art-video-player video",
            ) as HTMLVideoElement
          ).paused,
      ),
    )
    .toBe(false);
  // 迷你窗视图卸载
  await expect(page.locator("[data-testid='pip-mini-view']")).toHaveCount(0);
  await record(page, "04-restore-progress");

  // 全程原生 PiP 仍为 0
  expect(await nativePipCalls(page)).toEqual({ request: 0, exit: 0 });

  writeFileSync(
    path.join(ART, "state-coverage.json"),
    `${JSON.stringify({ task: "1913-pip-mini-window", states: STATES }, null, 2)}\n`,
  );
});

test("A-1.3b 暂停态打开画中画：迷你窗保持暂停，关闭后主窗仍暂停", async ({
  page,
}) => {
  mkdirSync(ART_1914, { recursive: true });
  await installRealVideo(page);
  await boot(page);
  await openVideo(page, "/tmp/movies/pip-a.mp4");

  // 主窗暂停态（C-6 打开即暂停）
  await page
    .locator(".art-video-player video")
    .first()
    .evaluate((el) => {
      el.currentTime = 3;
    });
  await clickPip(page, 0);
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __pip_mini_windows__: unknown[] })
            .__pip_mini_windows__.length,
      ),
    )
    .toBe(1);

  // 迷你窗保持暂停（打开前主实例暂停）
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const v = document.querySelector(
            "[data-testid='pip-mini-view'] video",
          ) as HTMLVideoElement | null;
          return v ? v.paused : null;
        }),
      { timeout: 10000 },
    )
    .toBe(true);

  // 关闭 → 主窗恢复且保持暂停
  await page.locator("[data-testid='pip-mini-close']").click();
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            document.querySelector(
              ".art-video-player video",
            ) as HTMLVideoElement
          ).paused,
      ),
    )
    .toBe(true);
  await record(page, "07-open-while-paused", ART_1914);
});

test("A-2.1 迷你窗内拖动进度条：currentTime 立即变化且主窗口进度同步", async ({
  page,
}) => {
  mkdirSync(ART_1914, { recursive: true });
  await installRealVideo(page);
  await boot(page);
  await openVideo(page, "/tmp/movies/pip-a.mp4");

  await page
    .locator(".art-video-player video")
    .first()
    .evaluate((el) => {
      el.currentTime = 3;
      return el.play();
    });
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            document.querySelector(
              ".art-video-player video",
            ) as HTMLVideoElement
          ).currentTime,
      ),
    )
    .toBeGreaterThan(2.5);

  await clickPip(page, 0);
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __pip_mini_windows__: unknown[] })
            .__pip_mini_windows__.length,
      ),
    )
    .toBe(1);

  // 等迷你窗视频元数据就绪（duration > 0）
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const v = document.querySelector(
            "[data-testid='pip-mini-view'] video",
          ) as HTMLVideoElement;
          return v.duration || 0;
        }),
      { timeout: 10000 },
    )
    .toBeGreaterThan(0);

  // 迷你窗内拖进度条：input range 值变化 → currentTime 立即 seek
  const before = await page.evaluate(() => {
    const v = document.querySelector(
      "[data-testid='pip-mini-view'] video",
    ) as HTMLVideoElement;
    return v.currentTime;
  });
  const slider = page.locator("[data-testid='pip-mini-progress']");
  await expect(slider).toBeVisible();
  const target = await page.evaluate(() => {
    const v = document.querySelector(
      "[data-testid='pip-mini-view'] video",
    ) as HTMLVideoElement;
    return Math.max(1, Math.floor((v.duration || 0) * 0.66));
  });
  await slider.fill(String(target));

  const after = await page.evaluate(() => {
    const v = document.querySelector(
      "[data-testid='pip-mini-view'] video",
    ) as HTMLVideoElement;
    return v.currentTime;
  });
  expect(after).not.toBeCloseTo(before, 0);
  expect(after).toBeGreaterThan(before + 5);
  await record(page, "01-pip-progress-drag", ART_1914);

  // 主窗口记录的进度与迷你窗一致（300ms 节流回传 → 主实例 seek）
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (
              document.querySelector(
                ".art-video-player video",
              ) as HTMLVideoElement
            ).currentTime,
        ),
      { timeout: 5000 },
    )
    .toBeCloseTo(after, 0);
  await record(page, "03-main-progress-sync", ART_1914);

  writeFileSync(
    path.join(ART_1914, "state-coverage.json"),
    `${JSON.stringify({ task: "1914-pip-mini-controls", states: STATES_1914 }, null, 2)}\n`,
  );
});

test("A-2.2 迷你窗内播放/暂停：状态切换且关闭后主窗口与迷你窗一致", async ({
  page,
}) => {
  mkdirSync(ART_1914, { recursive: true });
  await installRealVideo(page);
  await boot(page);
  await openVideo(page, "/tmp/movies/pip-a.mp4");

  // 主窗暂停态打开（C-6：打开视频不自动播放）
  await page
    .locator(".art-video-player video")
    .first()
    .evaluate((el) => {
      el.currentTime = 3;
    });
  await clickPip(page, 0);
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __pip_mini_windows__: unknown[] })
            .__pip_mini_windows__.length,
      ),
    )
    .toBe(1);

  const miniPausedBefore = await page.evaluate(() => {
    const v = document.querySelector(
      "[data-testid='pip-mini-view'] video",
    ) as HTMLVideoElement;
    return v.paused;
  });
  // 主窗暂停态打开 → 迷你窗也暂停态
  expect(miniPausedBefore).toBe(true);

  // 迷你窗内点播放
  const toggle = page.locator("[data-testid='pip-mini-play-toggle']");
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const v = document.querySelector(
          "[data-testid='pip-mini-view'] video",
        ) as HTMLVideoElement;
        return v.paused;
      }),
    )
    .toBe(false);
  await record(page, "02-pip-play-toggle", ART_1914);

  // 关闭迷你窗 → 主窗口恢复且为播放态（以迷你窗状态为准）
  await page.locator("[data-testid='pip-mini-close']").click();
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const root = document.querySelector(
          '[data-testid="video-player-root"]',
        ) as HTMLElement;
        return getComputedStyle(root).display;
      }),
    )
    .not.toBe("none");
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            document.querySelector(
              ".art-video-player video",
            ) as HTMLVideoElement
          ).paused,
      ),
    )
    .toBe(false);
});

test("ownerId 定向：两格播放器只有发起者响应迷你窗事件", async ({ page }) => {
  mkdirSync(ART_1914, { recursive: true });
  await installRealVideo(page);
  await boot(page);
  await openVideo(page, "/tmp/movies/pip-a.mp4");
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_store__.getState().splitPane("row");
  });
  await openVideo(page, "/tmp/movies/pip-b.mp4");
  await expect(page.locator(".art-video-player")).toHaveCount(2);

  // 第一格起播并打开迷你窗
  await page
    .locator(".art-video-player video")
    .first()
    .evaluate((el) => {
      el.currentTime = 3;
      return el.play();
    });
  await clickPip(page, 0);
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __pip_mini_windows__: unknown[] })
            .__pip_mini_windows__.length,
      ),
    )
    .toBe(1);
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const v = document.querySelector(
            "[data-testid='pip-mini-view'] video",
          ) as HTMLVideoElement;
          return v.duration || 0;
        }),
      { timeout: 10000 },
    )
    .toBeGreaterThan(0);

  // 迷你窗内拖进度 → 只有属主格（第一格）进度同步，第二格不变
  const slider = page.locator("[data-testid='pip-mini-progress']");
  await expect(slider).toBeVisible();
  const target = await page.evaluate(() => {
    const v = document.querySelector(
      "[data-testid='pip-mini-view'] video",
    ) as HTMLVideoElement;
    return Math.max(1, Math.floor((v.duration || 0) * 0.7));
  });
  await slider.fill(String(target));

  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (
              document.querySelectorAll(
                ".art-video-player video",
              )[0] as HTMLVideoElement
            ).currentTime,
        ),
      { timeout: 5000 },
    )
    .toBeGreaterThan(10);
  const secondTime = await page.evaluate(
    () =>
      (
        document.querySelectorAll(
          ".art-video-player video",
        )[1] as HTMLVideoElement
      ).currentTime,
  );
  expect(secondTime).toBeLessThan(5);
  await record(page, "05-owner-id-routed", ART_1914);

  // 关闭 → 只有属主格恢复显示，第二格全程不受影响
  await page.locator("[data-testid='pip-mini-close']").click();
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const roots = document.querySelectorAll(
          '[data-testid="video-player-root"]',
        );
        return Array.from(roots).map(
          (r) => getComputedStyle(r as HTMLElement).display,
        );
      }),
    )
    .toEqual(["flex", "flex"]);
});

test("监听器干净退出：迷你窗关闭后注销数 == 注册数", async ({ page }) => {
  mkdirSync(ART_1914, { recursive: true });
  await installRealVideo(page);
  await boot(page);
  await openVideo(page, "/tmp/movies/pip-a.mp4");
  await clickPip(page, 0);
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __pip_mini_windows__: unknown[] })
            .__pip_mini_windows__.length,
      ),
    )
    .toBe(1);
  await page.locator("[data-testid='pip-mini-close']").click();
  await expect(page.locator("[data-testid='pip-mini-view']")).toHaveCount(0);

  // 迷你窗视图监听器无残留：source 事件 handler 全部注销；
  // close 事件只剩主窗 VideoPlayer 的 1 个（迷你窗那个已注销）。
  const residual = await page.evaluate(() => {
    const reg = (window as unknown as Record<string, unknown>)
      .__mock_event_handlers__;
    if (!reg) return { source: 0, close: 0 };
    const count = (k: string) => {
      const v = reg[k];
      return Array.isArray(v) ? v.length : v != null ? 1 : 0;
    };
    return { source: count("pip-mini-source"), close: count("pip-mini-close") };
  });
  expect(residual.source).toBe(0);
  expect(residual.close).toBe(1);
  await record(page, "04-listener-cleanup", ART_1914);

  writeFileSync(
    path.join(ART_1914, "state-coverage.json"),
    `${JSON.stringify({ task: "1914-pip-mini-controls", states: STATES_1914 }, null, 2)}\n`,
  );
});

test("A-3.1 单例：对另一视频发起画中画替换窗内源，窗口数严格为 1", async ({
  page,
}) => {
  mkdirSync(ART, { recursive: true });
  await installRealVideo(page);
  await installNativePipProbe(page);
  await boot(page);
  await openVideo(page, "/tmp/movies/pip-a.mp4");
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_store__.getState().splitPane("row");
  });
  await openVideo(page, "/tmp/movies/pip-b.mp4");
  await expect(page.locator(".art-video-player")).toHaveCount(2);

  await clickPip(page, 0);
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __pip_mini_windows__: unknown[] })
            .__pip_mini_windows__.length,
      ),
    )
    .toBe(1);

  // 对第二个视频发起画中画：不得新建第二个窗口
  await clickPip(page, 1);
  await page.waitForTimeout(300);
  const windows = await page.evaluate(
    () =>
      (
        window as unknown as {
          __pip_mini_windows__: Array<Record<string, unknown>>;
        }
      ).__pip_mini_windows__,
  );
  expect(windows.length).toBe(1);
  // 换源：窗内源指向新视频（窗口表 url 为原始 media:// 源）
  expect(windows[0].url).toContain("pip-b.mp4");
  expect(await nativePipCalls(page)).toEqual({ request: 0, exit: 0 });
  await record(page, "05-single-window-replace-source");

  writeFileSync(
    path.join(ART, "state-coverage.json"),
    `${JSON.stringify({ task: "1913-pip-mini-window", states: STATES }, null, 2)}\n`,
  );
});
