import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

async function openPlayer(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/Users/test/clip.mp4", "", "clip.mp4");
  });
  await page.locator(".art-video-player").first().waitFor({ timeout: 10000 });
  await page.evaluate(async (b64) => {
    const video = document.querySelector(
      ".art-video-player video",
    ) as HTMLVideoElement;
    video.src = `data:video/mp4;base64,${b64}`;
    await new Promise<void>((resolve) => {
      if (video.readyState >= 1) return resolve();
      video.addEventListener("loadedmetadata", () => resolve(), { once: true });
    });
    video.pause();
  }, TINY_MP4);
  await page.waitForTimeout(300);
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const player = document.querySelector(".art-video-player")!;
    const box = player.getBoundingClientRect();
    const host = player.parentElement!.getBoundingClientRect();
    const video = player.querySelector("video")!;
    return {
      w: box.width,
      h: box.height,
      hostW: host.width,
      hostH: host.height,
      naturalRatio: video.videoWidth / video.videoHeight,
      boxRatio: box.width / box.height,
    };
  });
}

async function resizePane(page: Page, ratio: number): Promise<void> {
  const branchId = await page.evaluate((r) => {
    const st = window as unknown as Record<string, any>;
    st.__biaoyue_store__.getState().splitPane("row");
    const root = st.__biaoyue_store__.getState().paneRoot;
    st.__biaoyue_store__.getState().setPaneRatio(root.id, r);
    return root.id as string;
  }, ratio);
  expect(branchId).toBeTruthy();
}

test("分栏尺寸变化后视频按新容器重新适配", async ({ page }) => {
  await openPlayer(page);
  await resizePane(page, 0.72);

  await expect
    .poll(
      async () => {
        const m = await measure(page);
        return Math.abs(m.boxRatio - m.naturalRatio) < 0.02
          ? "fitted"
          : "stale";
      },
      { timeout: 3000 },
    )
    .toBe("fitted");

  const m = await measure(page);
  expect(m.h).toBeLessThanOrEqual(m.hostH + 1);
  expect(m.w).toBeLessThanOrEqual(m.hostW + 1);
  expect(Math.max(m.w / m.hostW, m.h / m.hostH)).toBeGreaterThan(0.98);
});

test("返回单栏后视频仍保持原始宽高比", async ({ page }) => {
  await openPlayer(page);
  await resizePane(page, 0.3);
  await page.evaluate(() => {
    const st = window as unknown as Record<string, any>;
    st.__biaoyue_store__.getState().collapsePanes();
  });

  await expect
    .poll(
      async () => {
        const m = await measure(page);
        return Math.abs(m.boxRatio - m.naturalRatio) < 0.02
          ? "fitted"
          : "stale";
      },
      { timeout: 3000 },
    )
    .toBe("fitted");
});

async function rotateFrame(page: Page): Promise<void> {
  await page.evaluate(() => {
    const btn = document.querySelector(
      '.art-video-player .art-control[data-name="rotate"]',
    );
    if (!btn) throw new Error("rotate control not found");
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

// media:// 在 mock 浏览器无处理器，重写为内置 tiny.mp4（同 video-controls.spec.ts）。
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
      "/tmp/2454/doc.md",
      "![clip](assets/clip.mp4)\n",
      "doc.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  await page
    .locator("[data-media-pane] .art-video-player")
    .first()
    .waitFor({ timeout: 10000 });
  await page.waitForTimeout(300);
}

async function embeddedMeasure(page: Page) {
  return page.evaluate(() => {
    const player = document.querySelector(
      "[data-media-pane] .art-video-player",
    ) as HTMLElement;
    const host = player.parentElement!.getBoundingClientRect();
    const box = player.getBoundingClientRect();
    const video = player.querySelector("video") as HTMLVideoElement;
    const vr = video.getBoundingClientRect();
    return {
      w: box.width,
      h: box.height,
      hostW: host.width,
      hostH: host.height,
      vw: vr.width,
      vh: vr.height,
      naturalRatio: video.videoWidth / video.videoHeight,
      boxRatio: box.width / box.height,
      transform: video.style.transform,
    };
  });
}

async function videoVisible(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const player = document.querySelector(".art-video-player")!;
    const video = player.querySelector("video") as HTMLVideoElement;
    if (!video.videoWidth || !video.videoHeight) return false;
    const rect = video.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return false;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    return !!hit && (hit === video || player.contains(hit));
  });
}

test("旋转 90° 后画面按新方向铺满播放器（#1844）", async ({ page }) => {
  await openPlayer(page);

  const base = await measure(page);
  expect(Math.abs(base.boxRatio - base.naturalRatio)).toBeLessThan(0.06);

  await rotateFrame(page);

  await expect
    .poll(
      async () => {
        const m = await measure(page);
        return Math.abs(m.boxRatio - 1 / m.naturalRatio) < 0.06
          ? "fitted"
          : "stale";
      },
      { timeout: 3000 },
    )
    .toBe("fitted");

  // 填充断言：旋转后视频渲染框 ≈ 播放器框（旧半修复在此只填 75%，bbox 超框）。
  const fill = await page.evaluate(() => {
    const player = document.querySelector(".art-video-player") as HTMLElement;
    const video = player.querySelector("video") as HTMLVideoElement;
    const pr = player.getBoundingClientRect();
    const vr = video.getBoundingClientRect();
    return {
      pw: Math.round(pr.width),
      ph: Math.round(pr.height),
      vw: Math.round(vr.width),
      vh: Math.round(vr.height),
    };
  });
  console.log("[rotate-fill]", JSON.stringify(fill));
  expect(Math.abs(fill.vw - fill.pw)).toBeLessThanOrEqual(3);
  expect(Math.abs(fill.vh - fill.ph)).toBeLessThanOrEqual(3);
  expect(await videoVisible(page)).toBe(true);

  await rotateFrame(page);
  await rotateFrame(page);
  await rotateFrame(page);

  await expect
    .poll(
      async () => {
        const m = await measure(page);
        return Math.abs(m.boxRatio - m.naturalRatio) < 0.06
          ? "fitted"
          : "stale";
      },
      { timeout: 3000 },
    )
    .toBe("fitted");
});

test("[#2454] 内嵌视频旋转 180° 仍按容器适配，90°/270° 与回 0° 行为不变", async ({
  page,
}) => {
  const evidenceDir = path.resolve(process.cwd(), ".artifacts/2454");
  mkdirSync(evidenceDir, { recursive: true });
  const shot = async (name: string): Promise<void> => {
    await page.screenshot({ path: path.join(evidenceDir, name) });
  };

  await openEmbeddedDoc(page);

  // 0°：autoSize 原比例，外框比例 = 视频自然比例。
  const base = await embeddedMeasure(page);
  expect(Math.abs(base.boxRatio - base.naturalRatio)).toBeLessThan(0.02);
  await shot("01-rotate-0.png");

  // 旋转方向为逆时针：0 → 270 → 180 → 90 → 0。
  await rotateFrame(page);
  await expect
    .poll(
      async () => {
        const m = await embeddedMeasure(page);
        return Math.abs(m.boxRatio - 1 / m.naturalRatio) < 0.02
          ? "fitted"
          : "stale";
      },
      { timeout: 3000 },
    )
    .toBe("fitted");
  await shot("02-rotate-270.png");

  await rotateFrame(page);
  const at180 = await embeddedMeasure(page);
  expect(at180.transform).toContain("rotate(180deg)");
  // 180° 外框比例必须仍为视频自然比例（无 letterbox 黑边）；
  // 旧实现走 autoSize，容器比例不同时外框比例偏离自然比例。
  await expect
    .poll(
      async () => {
        const m = await embeddedMeasure(page);
        return Math.abs(m.boxRatio - m.naturalRatio) < 0.02
          ? "fitted"
          : "stale";
      },
      { timeout: 3000 },
    )
    .toBe("fitted");
  // 填充断言：180° 下 video 渲染框 ≈ 外框（铺满，无黑边错位）。
  const fill180 = await embeddedMeasure(page);
  expect(Math.abs(fill180.vw - fill180.w)).toBeLessThanOrEqual(3);
  expect(Math.abs(fill180.vh - fill180.h)).toBeLessThanOrEqual(3);
  await shot("03-rotate-180.png");

  await rotateFrame(page);
  await expect
    .poll(
      async () => {
        const m = await embeddedMeasure(page);
        return Math.abs(m.boxRatio - 1 / m.naturalRatio) < 0.02
          ? "fitted"
          : "stale";
      },
      { timeout: 3000 },
    )
    .toBe("fitted");
  await shot("04-rotate-90.png");

  // 回 0°：恢复 autoSize 原比例，无残留旋转。
  await rotateFrame(page);
  await expect
    .poll(
      async () => {
        const m = await embeddedMeasure(page);
        return m.transform.includes("rotate(0deg)") &&
          Math.abs(m.boxRatio - m.naturalRatio) < 0.02
          ? "restored"
          : "stale";
      },
      { timeout: 3000 },
    )
    .toBe("restored");
  await shot("05-rotate-back-0.png");

  writeFileSync(
    path.join(evidenceDir, "state-coverage.json"),
    JSON.stringify(
      {
        states: [
          { state: "rotate-0", screenshot: "01-rotate-0.png", assertion: "passed" },
          { state: "rotate-270", screenshot: "02-rotate-270.png", assertion: "passed" },
          { state: "rotate-180", screenshot: "03-rotate-180.png", assertion: "passed" },
          { state: "rotate-90", screenshot: "04-rotate-90.png", assertion: "passed" },
          { state: "rotate-back-0", screenshot: "05-rotate-back-0.png", assertion: "passed" },
        ],
      },
      null,
      2,
    ),
  );
});

test("旋转 ⇄ 转回横向时按钮降档随实宽重估（#1844 复测）", async ({ page }) => {
  await openPlayer(page);

  const classes = () =>
    page.evaluate(() => {
      const player = document.querySelector(".art-video-player")!;
      return {
        compact: player.classList.contains("vp-compact"),
        ultra: player.classList.contains("vp-ultra"),
        width: Math.round(player.getBoundingClientRect().width),
      };
    });

  // 宽容器（e2e 视口）下两档均不应置位
  const base = await classes();
  expect(base.compact).toBe(false);
  expect(base.ultra).toBe(false);

  // 旋转 90°：$player 收窄成纵向框（<560 → vp-ultra）
  await rotateFrame(page);
  await expect
    .poll(async () => (await classes()).ultra, { timeout: 3000 })
    .toBe(true);

  // 转回横向：实宽恢复，两档必须随之清除——滞留即 #1844 复发的 bug
  await rotateFrame(page);
  await expect
    .poll(
      async () => {
        const c = await classes();
        return !c.compact && !c.ultra ? "restored" : "stale";
      },
      { timeout: 3000 },
    )
    .toBe("restored");
});
