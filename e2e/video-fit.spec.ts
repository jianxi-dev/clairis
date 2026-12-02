import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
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
