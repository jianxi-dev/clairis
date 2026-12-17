import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ICONS } from "../src/ui/icons";

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

async function openMedia(
  page: Page,
  file: string,
  mediaDir?: string[],
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (mediaDir) {
    await page.addInitScript((files) => {
      const w = window as unknown as Record<string, any>;
      const orig = w.__TAURI_INTERNALS__.invoke;
      w.__TAURI_INTERNALS__.invoke = (cmd: string, args: unknown) => {
        if (cmd === "list_media_in_dir") {
          return files.map((p) => {
            const name = p.split("/").pop() ?? p;
            const ext = (name.split(".").pop() ?? "").toLowerCase();
            const kind = ["mp3", "m4a", "wav", "flac", "ogg"].includes(ext)
              ? "audio"
              : "video";
            return {
              path: p,
              name,
              kind,
              target: name.replace(/\.[^.]+$/, ""),
            };
          });
        }
        return orig(cmd, args);
      };
    }, mediaDir);
  }
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((p) => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__(p, "", p.split("/").pop() ?? p);
  }, file);
  await page.locator(".art-video-player").first().waitFor({ timeout: 10000 });
}

async function withRealVideo(page: Page): Promise<void> {
  await page.evaluate(async (b64) => {
    const video = document.querySelector(
      ".art-video-player video",
    ) as HTMLVideoElement;
    video.src = `data:video/mp4;base64,${b64}`;
    await new Promise<void>((resolve) => {
      if (video.readyState >= 1) return resolve();
      video.addEventListener("loadedmetadata", () => resolve(), { once: true });
    });
  }, TINY_MP4);
  await page.waitForTimeout(200);
}

// 缩略图源（thumbVideo）独立于主视频：withRealVideo 只注主视频源，e2e 下
// 缩略图源仍是 mock 路径 → 永无真帧 → 就绪门控（#1953 复测③）永不打开。
async function withRealThumbVideo(page: Page): Promise<void> {
  await page.evaluate(async (b64) => {
    const thumb = document.querySelector(
      '[data-testid="video-thumb-source"]',
    ) as HTMLVideoElement | null;
    if (!thumb) return;
    thumb.src = `data:video/mp4;base64,${b64}`;
    await new Promise<void>((resolve) => {
      if (thumb.readyState >= 1) return resolve();
      thumb.addEventListener("loadedmetadata", () => resolve(), { once: true });
    });
  }, TINY_MP4);
  await page.waitForTimeout(100);
}

test("控制条顺序：上下集夹住播放键，截图→画中画", async ({ page }) => {
  await openMedia(page, "/Users/test/clip.mp4");

  const left = await page
    .locator(".art-controls-left .art-control")
    .evaluateAll((els) => els.map((el) => el.className));
  const right = await page
    .locator(".art-controls-right .art-control")
    .evaluateAll((els) => els.map((el) => el.className));

  const at = (list: string[], sub: string) =>
    list.findIndex((cls) => cls.includes(sub));
  expect(at(left, "art-control-prev")).toBeLessThan(
    at(left, "art-control-playAndPause"),
  );
  expect(at(left, "art-control-playAndPause")).toBeLessThan(
    at(left, "art-control-next"),
  );
  expect(at(right, "art-control-note")).toBeLessThan(
    at(right, "art-control-screenshot"),
  );
  expect(at(right, "art-control-screenshot")).toBeLessThan(
    at(right, "art-control-pip"),
  );
});

/**
 * #1859（supersede #1230）：独立视频页签是 standalone 上下文，控制条提供
 * 「全屏」按钮（点击进网页全屏）。
 * #2455 后「满页面宽度」档改由独立页签保留（内嵌态隐藏），本用例同步断言其存在。
 * 快捷键不变：F 仍可进出网页全屏并联动窗口全屏。
 */
test("[#1859] 独立视频页签有全屏与宽度档，点击进全屏", async ({
  page,
}) => {
  await openMedia(page, "/Users/test/clip.mp4");
  await installFullscreenSpy(page);

  // #2455：宽度档改由独立页签保留（内嵌态隐藏）
  await expect(page.locator(".art-control[data-name='width']")).toHaveCount(1);
  // 全屏按钮：独立页签存在且唯一
  const fullscreen = page.locator(".art-control[data-name='fullscreen']");
  await expect(fullscreen).toHaveCount(1);

  const player = page.locator(".art-video-player").first();
  await fullscreen.click();
  await expect(player).toHaveClass(/art-fullscreen-web/);
  await expect.poll(() => fsCallCount(page)).toBeGreaterThanOrEqual(1);
  await fullscreen.click();
  await expect(player).not.toHaveClass(/art-fullscreen-web/);

  // 快捷键不变：F 仍可进出网页全屏（ArtPlayer 仅在点击命中容器后置 isFocus）
  await player.click();
  await page.keyboard.press("f");
  await expect(player).toHaveClass(/art-fullscreen-web/);
  await page.keyboard.press("f");
  await expect(player).not.toHaveClass(/art-fullscreen-web/);
});

test("截图直接写剪贴板并弹胶囊提示，不调用另存为", async ({ page }) => {
  await openMedia(page, "/Users/test/clip.mp4");
  await withRealVideo(page);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__clipWrites = 0;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: async () => {
          w.__clipWrites += 1;
        },
      },
    });
  });
  await page.locator(".art-control[data-name='screenshot']").click();

  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as Record<string, number>).__clipWrites ?? 0,
      ),
    )
    .toBe(1);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as Record<string, unknown[]>)
          .__biaoyue_saved_binaries__?.length ?? 0,
    ),
  ).toBe(0);
  const toast = page.locator('[data-testid="shot-toast"]');
  await expect(toast).toContainText("截图已复制到剪贴板");
  const toastBox = await toast.boundingBox();
  const shotBox = await page
    .locator(".art-control[data-name='screenshot']")
    .boundingBox();
  expect(toastBox).not.toBeNull();
  expect(shotBox).not.toBeNull();
  expect(toastBox!.y + toastBox!.height).toBeLessThanOrEqual(shotBox!.y - 4);
});

test("切换文件后缩略图源跟随新视频", async ({ page }) => {
  await openMedia(page, "/Users/test/a.mp4");
  await withRealVideo(page);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__("/Users/test/b.mp4", "", "b.mp4");
  });
  await expect
    .poll(() =>
      page.locator('[data-testid="video-thumb-source"]').getAttribute("src"),
    )
    .toContain("b.mp4");
});

test("上一集与下一集可点击且不打断播放器", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openMedia(page, "/Users/test/clip.mp4");
  await page.locator(".art-control[data-name='next']").click();
  await page.locator(".art-control[data-name='prev']").click();
  await expect(page.locator(".art-video-player")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("音频文件不显示截图与画中画", async ({ page }) => {
  await openMedia(page, "/Users/test/song.mp3");
  await expect(
    page.locator(".art-control[data-name='screenshot']"),
  ).toBeHidden();
  await expect(page.locator(".art-control[data-name='pip']")).toBeHidden();
});

test("控制条 38px、右侧按钮与图标统一尺寸", async ({ page }) => {
  await openMedia(page, "/Users/test/clip.mp4");
  const height = await page
    .locator(".art-video-player")
    .evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--art-control-height").trim(),
    );
  expect(height).toBe("38px");

  const controls = await page
    .locator(".art-controls-right .art-control")
    .evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return [Math.round(r.width), Math.round(r.height)];
      }),
    );
  for (const [w, h] of controls) {
    expect(w).toBe(38);
    expect(h).toBe(38);
  }

  const iconDetails = await page
    .locator(".art-controls-right .art-control")
    .evaluateAll((els) =>
      els.map((el) => {
        const ic = el.querySelector(".art-icon");
        const r = ic?.getBoundingClientRect();
        return {
          name: (el as HTMLElement).dataset.name || "",
          cls: el.className,
          w: r ? Math.round(r.width) : -1,
          h: r ? Math.round(r.height) : -1,
        };
      }),
    );
  const icons = iconDetails.map((d) => [d.w, d.h]);
  for (const [w, h] of icons) {
    expect(w).toBe(24);
    expect(h).toBe(24);
  }

  const svgDetails = await page
    .locator(".art-controls-right .art-control")
    .evaluateAll((els) =>
      els.map((el) => {
        const sv = el.querySelector(".art-icon svg");
        const r = sv?.getBoundingClientRect();
        return {
          name: (el as HTMLElement).dataset.name || "",
          w: r ? Math.round(r.width) : -1,
          h: r ? Math.round(r.height) : -1,
          html: sv ? sv.outerHTML.slice(0, 80) : "none",
        };
      }),
    );
  const svgs = svgDetails.map((d) => [d.w, d.h]);
  for (const [w, h] of svgs) {
    expect(w).toBe(22);
    expect(h).toBe(22);
  }

  const hints = await page
    .locator(".art-control[data-name='hints'] svg path")
    .first()
    .getAttribute("d");
  expect(hints ?? "").toContain("h15");
});

test("进度条悬停显示当前位置缩略图，移开消失", async ({ page }) => {
  await openMedia(page, "/Users/test/clip.mp4");
  await withRealVideo(page);
  await withRealThumbVideo(page);
  const progress = page.locator(".art-progress").first();
  const box = await progress.boundingBox();
  if (!box) throw new Error("进度条不可测量");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const thumb = page.locator('[data-testid="video-thumb"]');
  await expect(thumb).toHaveCount(1);
  const tb = (await thumb.boundingBox())!;
  // 缩略图底边紧贴可见进度轨道上侧（锚定轨道实际 Y，非写死偏移）。
  // #1953：基准从 .art-progress 外壳改为 .art-control-progress-inner——外壳顶
  // 比轨道顶高 ~11.5px，按外壳量会把悬空误判为贴合。
  const trackBox = await page
    .locator(".art-control-progress-inner")
    .first()
    .boundingBox();
  if (!trackBox) throw new Error("可见进度轨道不可测量");
  const gap = trackBox.y - (tb.y + tb.height);
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(12);
  // 缩略图显示时，Artplayer 自带的时间气泡隐藏——同屏只留一个时间来源（#1953）。
  // 就绪门控下气泡在真帧绘入后才隐藏（等待期作即时反馈），故轮询到就绪。
  await expect
    .poll(() =>
      page.evaluate(() => {
        const tip = document.querySelector(
          ".art-video-player .art-progress-tip",
        ) as HTMLElement | null;
        return tip ? getComputedStyle(tip).display : "absent";
      }),
    )
    .toBe("none");
  await page.mouse.move(box.x + box.width / 2, box.y - 80);
  await expect(page.locator('[data-testid="video-thumb"]')).toHaveCount(0);
});

test("缩略图底边贴近可见进度轨道（#1953 复测）", async ({ page }) => {
  await openMedia(page, "/Users/test/clip.mp4");
  await withRealVideo(page);
  const progress = page.locator(".art-progress").first();
  const box = await progress.boundingBox();
  if (!box) throw new Error("进度条不可测量");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const thumb = page.locator('[data-testid="video-thumb"]');
  await expect(thumb).toHaveCount(1);
  const tb = (await thumb.boundingBox())!;
  // 量可见轨道 .art-control-progress-inner（3px 高），而非 .art-progress 外壳
  // （外壳含 10px 上内边距 + 6px 控件行 + 5px 下内边距，轨道居中其中）。
  // 旧实现按外壳顶定位 → 缩略图底边悬在可见线上方 ~19.5px，必失败。
  const trackBox = await page
    .locator(".art-control-progress-inner")
    .first()
    .boundingBox();
  if (!trackBox) throw new Error("可见进度轨道不可测量");
  const gap = trackBox.y - (tb.y + tb.height);
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThanOrEqual(12);
});

test("缩略图等真帧就绪才亮出，无空白闪切（#1953 复测③）", async ({ page }) => {
  await openMedia(page, "/Users/test/clip.mp4");
  await withRealVideo(page);
  await withRealThumbVideo(page);
  const progress = page.locator(".art-progress").first();
  const box = await progress.boundingBox();
  if (!box) throw new Error("进度条不可测量");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const thumb = page.locator('[data-testid="video-thumb"]');
  await expect(thumb).toHaveCount(1);
  // 弹层出现即应有真帧：空白画布全像素 alpha=0，绘帧后存在不透明像素。
  // 像素级判定（而非 dataURL 长度）——纯色测试片绘帧后 PNG 同样极小压缩。
  // 证明「亮出即有真帧」，而非先空白盒再被真帧替换（#1953 复测③）。
  await expect
    .poll(() =>
      page.evaluate(() => {
        const canvas = document.querySelector(
          '[data-testid="video-thumb"] canvas',
        ) as HTMLCanvasElement | null;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return false;
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] > 0) return true;
        }
        return false;
      }),
    )
    .toBe(true);
  await expect(thumb).toHaveCSS("opacity", "1");
  const tb = (await thumb.boundingBox())!;
  const trackBox = await page
    .locator(".art-control-progress-inner")
    .first()
    .boundingBox();
  if (!trackBox) throw new Error("可见进度轨道不可测量");
  const gap = trackBox.y - (tb.y + tb.height);
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThanOrEqual(12);

  // 反向钉死门控语义：真帧不可得（源被卸载）时弹层必须不亮——
  // 旧实现此时会亮空白盒（本用例失败），新实现保留时间气泡作反馈。
  await page.mouse.move(box.x + box.width / 2, box.y - 80);
  await expect(page.locator('[data-testid="video-thumb"]')).toHaveCount(0);
  await page.evaluate(() => {
    const thumbSource = document.querySelector(
      '[data-testid="video-thumb-source"]',
    ) as HTMLVideoElement | null;
    thumbSource?.removeAttribute("src");
    thumbSource?.load();
  });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('[data-testid="video-thumb"]')).toHaveCount(1);
  await page.waitForTimeout(400);
  await expect(page.locator('[data-testid="video-thumb"]')).toHaveCSS(
    "opacity",
    "0",
  );
  const tipDisplay = await page.evaluate(() => {
    const tip = document.querySelector(
      ".art-video-player .art-progress-tip",
    ) as HTMLElement | null;
    return tip ? getComputedStyle(tip).display : "absent";
  });
  expect(tipDisplay).not.toBe("none");
});

test("全屏态仍有二级菜单", async ({ page }) => {
  await openMedia(page, "/Users/test/clip.mp4");
  await withRealVideo(page);
  await page.locator(".art-video-player").first().click();
  await page.keyboard.press("f");
  await page.waitForTimeout(300);
  await page.locator(".art-control[data-name='rate']").hover();
  await expect(page.locator(".rate-menu")).toHaveCount(1);
  await page.keyboard.press("f");
});

test("二级菜单 hover 显隐且以鼠标为中心，快捷键浮层 168px", async ({
  page,
}) => {
  await openMedia(page, "/Users/test/clip.mp4");
  await withRealVideo(page);

  const subtitle = page.locator(".art-control[data-name='subtitle']");
  const sbox = await subtitle.boundingBox();
  if (!sbox) throw new Error("字幕按钮不可测量");
  await page.mouse.move(sbox.x + sbox.width / 2, sbox.y + sbox.height / 2);
  const menu = page.locator('div[style*="width: 230px"]').first();
  await expect(menu).toBeVisible({ timeout: 2000 });
  const mbox = (await menu.boundingBox())!;
  expect(
    Math.abs(mbox.x + mbox.width / 2 - (sbox.x + sbox.width / 2)),
  ).toBeLessThanOrEqual(2);

  await page.mouse.move(200, 300);
  await expect(menu).toHaveCount(0, { timeout: 2000 });

  const hints = page.locator(".art-control[data-name='hints']");
  await hints.hover();
  const hintsPanel = page.getByTestId("hints-panel");
  await expect(hintsPanel).toBeVisible({ timeout: 2000 });
  expect(Math.round((await hintsPanel.boundingBox())!.width)).toBe(168);
  await page.mouse.move(200, 300);
  await expect(hintsPanel).toHaveCount(0, { timeout: 2000 });
});

test("快捷键总览含媒体家族条目", async ({ page }) => {
  await openMedia(page, "/Users/test/clip.mp4");
  await page.keyboard.press("Shift+Slash");
  const overlay = page.locator('[data-testid="shortcut-overlay"]');
  await expect(overlay).toBeVisible();
  expect(
    await page.locator('[data-shortcut-id^="media-"]').count(),
  ).toBeGreaterThanOrEqual(10);
});

test("倍速菜单收窄到 88px，旋转按钮逆时针 90°", async ({ page }) => {
  await openMedia(page, "/Users/test/clip.mp4");
  await withRealVideo(page);

  await page.locator('.art-control[data-name="rate"]').click();
  const menu = page.locator(".rate-menu");
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  expect(Math.round(box.width)).toBe(88);

  await page.keyboard.press("Escape");
  await page.locator('.art-control[data-name="rotate"]').click();
  const rotation = await page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>(
      ".art-video-player video",
    );
    return video?.style.transform ?? "";
  });
  expect(rotation).toMatch(/rotate\((?:-90|270)deg\)/);
});

test("全屏下指针滑入底部显示按钮栏与浮层，画面无 letterbox", async ({
  page,
}) => {
  const evidenceDir = path.resolve(process.cwd(), ".artifacts/699");
  mkdirSync(evidenceDir, { recursive: true });
  const shot = async (name: string): Promise<void> => {
    await page.screenshot({ path: path.join(evidenceDir, name) });
  };

  // media:// 是 Tauri 自定义协议，mock 浏览器无处理器；重写为内置 tiny.mp4，
  // 让视频真实播放，控制条才能按 ArtPlayer 的 3s 自动隐藏逻辑收起。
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

  await openMedia(page, "/Users/test/clip.mp4");

  const player = page.locator(".art-video-player").first();
  const rate = page.locator(".art-control[data-name='rate']");

  await player
    .locator("video")
    .evaluate((el) => void (el as HTMLVideoElement).play());

  await expect
    .poll(() =>
      page.evaluate(() => {
        const v = document.querySelector(
          ".art-video-player video",
        ) as HTMLVideoElement | null;
        return v ? !v.paused && v.readyState > 2 : false;
      }),
    )
    .toBe(true, { timeout: 10000 });

  await page.mouse.move(600, 400);
  await expect(player).toHaveClass(/art-control-show/);
  await shot("01-non-fullscreen-bar.png");

  // #1862：单击画面只切控制条显隐，不再 toggle 播放；视频保持播放中，
  // 控制条才会按 3s 自动隐藏。
  await player.click();
  await page.waitForTimeout(350);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const v = document.querySelector(
          ".art-video-player video",
        ) as HTMLVideoElement | null;
        return v ? !v.paused && v.readyState > 2 : false;
      }),
    )
    .toBe(true, { timeout: 10000 });
  await page.keyboard.press("f");
  await expect(player).toHaveClass(/art-fullscreen-web/);
  await page.mouse.move(600, 40);
  await expect(player).not.toHaveClass(/art-control-show/, { timeout: 8000 });
  await shot("02-fullscreen-before-move.png");

  const viewport = { width: 900, height: 700 };
  await page.setViewportSize(viewport);

  await page.mouse.move(viewport.width / 2, viewport.height - 20);
  await expect(player).toHaveClass(/art-control-show/);
  await shot("03-fullscreen-after-move.png");

  await rate.hover();
  await expect(page.locator(".rate-menu")).toHaveCount(1);
  await shot("04-popover-open.png");

  const box = (await player.boundingBox())!;
  expect(Math.abs(box.width - viewport.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.height - viewport.height)).toBeLessThanOrEqual(1);

  writeFileSync(
    path.join(evidenceDir, "state-coverage.json"),
    JSON.stringify(
      {
        states: [
          {
            state: "non-fullscreen-bar",
            screenshot: "01-non-fullscreen-bar.png",
            assertion: "指针滑入后 .art-video-player 含 art-control-show",
          },
          {
            state: "fullscreen-before-move",
            screenshot: "02-fullscreen-before-move.png",
            assertion: "进入网页全屏后按钮栏自动收起（无 art-control-show）",
          },
          {
            state: "fullscreen-after-move",
            screenshot: "03-fullscreen-after-move.png",
            assertion: "resize 后指针滑入底部，按钮栏重新出现",
          },
          {
            state: "popover-open",
            screenshot: "04-popover-open.png",
            assertion: "悬停倍速打开恰好 1 个 .rate-menu",
          },
          {
            state: "no-letterbox",
            screenshot: "03-fullscreen-after-move.png",
            assertion: "播放器宽高均等于视口尺寸（±1px）",
          },
        ],
      },
      null,
      2,
    ),
  );
});

test("[#901] 字幕面板只列与当前视频同名的字幕", async ({ page }) => {
  const dir = "/Users/test/sub901";
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((d) => {
    const w = window as unknown as Record<string, any>;
    const orig = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (cmd: string, args: unknown) => {
      if (cmd === "list_media_in_dir") {
        return [
          {
            path: `${d}/clip.mp4`,
            name: "clip.mp4",
            kind: "video",
            target: "clip",
          },
          {
            path: `${d}/clip.srt`,
            name: "clip.srt",
            kind: "subtitle",
            target: "clip",
          },
          {
            path: `${d}/other.srt`,
            name: "other.srt",
            kind: "subtitle",
            target: "other",
          },
        ];
      }
      return orig(cmd, args);
    };
  }, dir);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((p) => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__(p, "", p.split("/").pop() ?? p);
  }, `${dir}/clip.mp4`);
  await page.locator(".art-video-player").first().waitFor({ timeout: 10000 });

  const subtitle = page.locator(".art-control[data-name='subtitle']");
  const sbox = await subtitle.boundingBox();
  if (!sbox) throw new Error("字幕按钮不可测量");
  await page.mouse.move(sbox.x + sbox.width / 2, sbox.y + sbox.height / 2);
  const menu = page.locator('div[style*="width: 230px"]').first();
  await expect(menu).toBeVisible({ timeout: 2000 });

  await expect(menu).toContainText("clip.srt");
  await expect(menu).not.toContainText("other.srt");
});

/** 记录窗口全屏能力调用次数（mock 环境无真实窗口，用 invoke 计数断言）。 */
async function installFullscreenSpy(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__TAURI_INTERNALS__.metadata = { currentWindow: { label: "main" } };
    w.__fsCalls = [];
    const orig = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (cmd: string, args: unknown) => {
      if (cmd === "plugin:window|set_fullscreen") w.__fsCalls.push(cmd);
      return orig(cmd, args);
    };
  });
}

const fsCallCount = (page: Page): Promise<number> =>
  page.evaluate(
    () => (window as unknown as Record<string, number[]>).__fsCalls.length,
  );

test("[#905] 截图控件是 camera 图形，与播放角标 play 不同形", async ({
  page,
}) => {
  await openMedia(page, "/Users/test/clip.mp4");

  const shotIcon = page.locator(".art-control[data-name='screenshot'] svg");
  await expect(shotIcon).toHaveCount(1);
  await expect(shotIcon).toHaveAttribute("data-icon", "camera");
  const shotD =
    (await shotIcon.locator("path").first().getAttribute("d")) ?? "";
  expect(shotD.length, "截图图标缺形状").toBeGreaterThan(0);
  expect(shotD, "截图与播放复用了同一条 path").not.toBe(ICONS.play.d);
});

// #2453：MD 内嵌视频控制条默认隐藏，指针滑入显示、移出延时隐藏；
// 独立视频页签保持既有显隐（不默认隐藏）。断言计算 opacity（QG-4），
// 不断言元素存在。media:// 在 mock 浏览器无处理器，重写为内置 tiny.mp4。
async function installRealVideoSrc(page: Page): Promise<void> {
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
          typeof value === "string" &&
          (value.startsWith("media://") || value.startsWith("asset:"))
            ? DATA
            : value;
        desc.set?.call(this, next);
      },
    });
    const origSet = proto.setAttribute as (
      this: Element,
      name: string,
      value: string,
    ) => void;
    proto.setAttribute = function (name: string, value: string) {
      if (
        name === "src" &&
        typeof value === "string" &&
        (value.startsWith("media://") || value.startsWith("asset:"))
      ) {
        value = DATA;
      }
      origSet.call(this, name, value);
    } as typeof proto.setAttribute;
  }, TINY_MP4);
}

async function openEmbeddedDoc(page: Page): Promise<void> {
  await installRealVideoSrc(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__(
      "/tmp/2453/doc.md",
      "![clip](assets/clip.mp4)\n",
      "doc.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  await page
    .locator(".preview-media-slot .art-video-player")
    .first()
    .waitFor({ timeout: 10000 });
}

function embeddedBottomOpacity(page: Page): Promise<number> {
  return page.evaluate(() => {
    const el = document.querySelector(
      ".preview-media-slot .art-video-player .art-bottom",
    ) as HTMLElement | null;
    return el ? Number(getComputedStyle(el).opacity) : -1;
  });
}

test("[#2453] 内嵌视频控制条默认隐藏，滑入显示、移出延时隐藏", async ({
  page,
}) => {
  const evidenceDir = path.resolve(process.cwd(), ".artifacts/2453");
  mkdirSync(evidenceDir, { recursive: true });
  const shot = async (name: string): Promise<void> => {
    await page.screenshot({ path: path.join(evidenceDir, name) });
  };

  await openEmbeddedDoc(page);
  const player = page
    .locator(".preview-media-slot .art-video-player")
    .first();

  // 默认隐藏：指针不在视频区域时控制条 opacity = 0
  await expect
    .poll(() => embeddedBottomOpacity(page), { timeout: 5000 })
    .toBe(0);
  await shot("01-embedded-default-hidden.png");

  // 滑入显示：opacity 严格为 1
  const box = (await player.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect
    .poll(() => embeddedBottomOpacity(page), { timeout: 3000 })
    .toBe(1);
  await shot("02-embedded-hover-visible.png");

  // 移出延时隐藏：回到 0，无残留常显
  await page.mouse.move(80, 80);
  await expect
    .poll(() => embeddedBottomOpacity(page), { timeout: 3000 })
    .toBe(0);
  await shot("03-embedded-leave-hidden.png");

  writeFileSync(
    path.join(evidenceDir, "state-coverage.json"),
    JSON.stringify(
      {
        states: [
          {
            state: "embedded-default-hidden",
            screenshot: "01-embedded-default-hidden.png",
            assertion: "passed",
          },
          {
            state: "embedded-hover-visible",
            screenshot: "02-embedded-hover-visible.png",
            assertion: "passed",
          },
          {
            state: "embedded-leave-hidden",
            screenshot: "03-embedded-leave-hidden.png",
            assertion: "passed",
          },
        ],
      },
      null,
      2,
    ),
  );
});

test("[#2453] 独立视频页签控制条不默认隐藏", async ({ page }) => {
  await openMedia(page, "/Users/test/clip.mp4");
  const player = page.locator(".art-video-player").first();
  const box = (await player.boundingBox())!;
  // 独立页签初始即显示（ArtPlayer 既有行为），指针移出后仍不默认隐藏
  await page.mouse.move(80, 80);
  const opacity = await page.evaluate(() => {
    const el = document.querySelector(
      ".art-video-player .art-bottom",
    ) as HTMLElement | null;
    return el ? Number(getComputedStyle(el).opacity) : -1;
  });
  expect(opacity).toBeGreaterThan(0);
  // 滑入仍显示
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const el = document.querySelector(
            ".art-video-player .art-bottom",
          ) as HTMLElement | null;
          return el ? Number(getComputedStyle(el).opacity) : -1;
        }),
      { timeout: 3000 },
    )
    .toBeGreaterThan(0);
});

// #2455 反转：用户要求内嵌态恢复「全屏 / 上一集下一集（左右箭头组）」，仅「满页面
// 宽度」档仍由独立页签保留。断言真实 DOM 节点数（QG-4），不断言元素存在。
test("[#2455] 内嵌态恢复全屏/左右箭头，仍隐藏满宽档；独立页签全保留", async ({
  page,
}) => {
  const evidenceDir = path.resolve(process.cwd(), ".artifacts/2455-2467");
  mkdirSync(evidenceDir, { recursive: true });
  const shot = async (name: string): Promise<void> => {
    await page.screenshot({ path: path.join(evidenceDir, name) });
  };

  // ── 态 1：内嵌态默认隐藏（控制条收起，#2453 交互不变） ──
  await openEmbeddedDoc(page);
  const embedded = page
    .locator(".preview-media-slot .art-video-player")
    .first();
  await embedded.waitFor({ timeout: 10000 });
  await expect
    .poll(() => embeddedBottomOpacity(page), { timeout: 5000 })
    .toBe(0);
  await shot("01-embedded-default-hidden.png");

  // ── 态 2：内嵌态滑入显示后，恢复项各 1、满宽档仍 0 ──
  const ebox = (await embedded.boundingBox())!;
  await page.mouse.move(ebox.x + ebox.width / 2, ebox.y + ebox.height / 2);
  await expect
    .poll(() => embeddedBottomOpacity(page), { timeout: 3000 })
    .toBe(1);
  for (const name of ["fullscreen", "prev", "next"]) {
    await expect(
      embedded.locator(`.art-control[data-name='${name}']`),
    ).toHaveCount(1);
  }
  await expect(
    embedded.locator(".art-control[data-name='width']"),
  ).toHaveCount(0);
  // 保留项仍在：倍速 / 字幕 / 旋转 / 播放列表 / 画面 / 循环 / 截图 / 画中画 / 时间戳笔记 / 快捷键
  for (const name of [
    "rate",
    "subtitle",
    "rotate",
    "playlist",
    "visual",
    "loop",
    "screenshot",
    "pip",
    "note",
    "hints",
  ]) {
    await expect(embedded.locator(`.art-control[data-name='${name}']`)).toHaveCount(
      1,
    );
  }
  await shot("02-embedded-hover-restored-controls.png");

  // ── 态 3：切到独立视频页签，四个按钮均存在 ──
  await openMedia(page, "/Users/test/clip.mp4");
  const independent = page.locator(".art-video-player").first();
  await independent.waitFor({ timeout: 10000 });
  for (const name of ["fullscreen", "width", "prev", "next"]) {
    await expect(
      independent.locator(`.art-control[data-name='${name}']`),
    ).toHaveCount(1);
  }
  await shot("03-independent-keeps-all.png");

  // ── 态 4：切回内嵌文档，按钮集各自保持、无残留 ──
  // 先关掉独立视频页签，避免其媒体面板仍在 DOM 中干扰内嵌面板定位。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    const st = w.__biaoyue_store__.getState();
    const entry = Object.entries(st.tabs).find(
      ([, t]: [string, any]) => t.path === "/Users/test/clip.mp4",
    );
    if (entry) st.closeTab(entry[0]);
  });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__(
      "/tmp/2455/doc.md",
      "![clip](assets/clip.mp4)\n",
      "doc.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  const embedded2 = page
    .locator(".preview-media-slot .art-video-player")
    .first();
  await embedded2.waitFor({ timeout: 10000 });
  for (const name of ["fullscreen", "prev", "next"]) {
    await expect(
      embedded2.locator(`.art-control[data-name='${name}']`),
    ).toHaveCount(1);
  }
  await expect(
    embedded2.locator(".art-control[data-name='width']"),
  ).toHaveCount(0);
  await shot("04-switch-back-embedded-still-restored.png");
});

// #2467：编辑态覆盖层根 pointer-events:none，右键命中的是 `.cm-media-widget` 占位
// 而非 `$player`，旧 handler 的 `$player.contains` 直接 return → 画面不动。修复后按
// paneId@slotKey 精确匹配回本播放器，右键切播放/暂停；同格两个视频各匹配各的。
test("[#2467] 编辑态右键画面切播放/暂停（按占位精确匹配）", async ({
  page,
}) => {
  const evidenceDir = path.resolve(process.cwd(), ".artifacts/2455-2467");
  mkdirSync(evidenceDir, { recursive: true });
  const shot = async (name: string): Promise<void> => {
    await page.screenshot({ path: path.join(evidenceDir, name) });
  };

  await installRealVideoSrc(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__(
      "/tmp/2467/doc.md",
      "![clip](assets/clip.mp4)\n",
      "doc.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await player.waitFor({ timeout: 10000 });
  const slot = page.locator(".cm-media-widget[data-media-kind='video']").first();
  await slot.waitFor({ timeout: 10000 });

  const readPaused = () =>
    page.evaluate(
      () =>
        (
          document.querySelector(
            "[data-media-pane] .art-video-player video",
          ) as HTMLVideoElement
        )?.paused ?? true,
    );

  expect(await readPaused()).toBe(true);
  const sb = (await slot.boundingBox())!;
  // 占位中心可能落在浮层下，用 elementFromPoint 找真实命中点。
  const pt = await page.evaluate(() => {
    const el = document.querySelector(
      ".cm-media-widget[data-media-kind='video']",
    ) as HTMLElement;
    const r = el.getBoundingClientRect();
    for (const fy of [0.1, 0.2, 0.3, 0.5, 0.7, 0.9]) {
      const x = r.x + r.width / 2;
      const y = r.y + r.height * fy;
      if (document.elementFromPoint(x, y) === el) return { x, y };
    }
    return null;
  });
  expect(pt).not.toBeNull();
  await page.mouse.click(pt!.x, pt!.y, { button: "right" });
  await expect.poll(readPaused, { timeout: 5000 }).toBe(false);
  await shot("05-edit-rightclick-playing.png");

  await page.mouse.click(pt!.x, pt!.y, { button: "right" });
  await expect.poll(readPaused, { timeout: 5000 }).toBe(true);
  await shot("06-edit-rightclick-paused.png");

  // 控制条按钮右键不切播放（inChrome 守卫）。
  await page.locator("[data-media-pane] .art-control[data-name='loop']").click({
    button: "right",
  });
  await expect.poll(readPaused, { timeout: 3000 }).toBe(true);
  await shot("07-chrome-rightclick-no-toggle.png");

  writeFileSync(
    path.join(evidenceDir, "state-coverage.json"),
    JSON.stringify(
      {
        states: [
          {
            state: "embedded-controls-visible",
            screenshot: "02-embedded-hover-restored-controls.png",
            assertion: "passed",
          },
          {
            state: "edit-rightclick-playing",
            screenshot: "05-edit-rightclick-playing.png",
            assertion: "passed",
          },
          {
            state: "edit-rightclick-paused",
            screenshot: "06-edit-rightclick-paused.png",
            assertion: "passed",
          },
          {
            state: "chrome-rightclick-no-toggle",
            screenshot: "07-chrome-rightclick-no-toggle.png",
            assertion: "passed",
          },
          {
            state: "standalone-regression",
            screenshot: "03-independent-keeps-all.png",
            assertion: "passed",
          },
        ],
      },
      null,
      2,
    ),
  );
});

// #2467：同格两个内嵌视频，右键各自占位只切自己，不互相误触。
test("[#2467] 同格两个内嵌视频右键互不误触", async ({ page }) => {
  await installRealVideoSrc(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__(
      "/tmp/2467/two.md",
      "![a](assets/a.mp4)\n\n![b](assets/b.mp4)\n",
      "two.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page
    .locator("[data-media-pane] .art-video-player")
    .first()
    .waitFor({ timeout: 10000 });
  await page.waitForTimeout(600);

  const readPaused = () =>
    page.evaluate(() =>
      Array.from(
        document.querySelectorAll("[data-media-pane] .art-video-player video"),
      ).map((v) => (v as HTMLVideoElement).paused),
    );
  expect(await readPaused()).toEqual([true, true]);

  const pt = await page.evaluate(() => {
    const slots = document.querySelectorAll(
      ".cm-media-widget[data-media-kind='video']",
    );
    const el = slots[1] as HTMLElement;
    const r = el.getBoundingClientRect();
    for (const fy of [0.1, 0.2, 0.3, 0.5, 0.7, 0.9]) {
      const x = r.x + r.width / 2;
      const y = r.y + r.height * fy;
      if (document.elementFromPoint(x, y) === el) return { x, y };
    }
    return null;
  });
  expect(pt).not.toBeNull();
  await page.mouse.click(pt!.x, pt!.y, { button: "right" });
  await page.waitForTimeout(400);
  expect(await readPaused()).toEqual([true, false]);
  await page.mouse.click(pt!.x, pt!.y, { button: "right" });
  await page.waitForTimeout(400);
  expect(await readPaused()).toEqual([true, true]);
});
