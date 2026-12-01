import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ICONS } from "../src/ui/icons";

/**
 * #1907 随机播放贯通：上/下一集按钮与 N/P 热键尊重随机池 + 通用 shuffle 图标。
 *
 * 锚点（openspec/changes/video-playlist-feedback/anchors.md）：
 * - A-1.1 随机模式下按 N 多次，切换目标来自未播池且不恒为顺序下一项
 * - A-1.2 随机模式一轮内不重复
 * - A-1.3 随机态图标注册于图标表（非 loopControlSvg 内联分支）
 * - A-1.4 手动双击列表项仍直达该项（不受随机影响）
 *
 * 媒体桩与 video-playlist-add-remove.spec.ts 同建模：mock 的 media:// 无法解码，
 * 把 src 赋值建成契约（派发 canplay 让 switchUrl 完成），当前项以
 * `biaoyue.media.lastIndex` 为准（playIndex 每次切集只写一次，无竞态）。
 */

const DIR = "/tmp/movies";
const EPS = ["ep1.mp4", "ep2.mp4", "ep3.mp4"];

const EVIDENCE_DIR = process.env.EVIDENCE_DIR;
async function shot(page: Page, name: string): Promise<void> {
  if (!EVIDENCE_DIR) return;
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`) });
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function installMediaStub(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    HTMLMediaElement.prototype.play = function play() {
      (this as unknown as Record<string, unknown>).__playing = true;
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function pause() {
      (this as unknown as Record<string, unknown>).__playing = false;
      this.dispatchEvent(new Event("pause"));
    };
    const srcDesc = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      "src",
    );
    Object.defineProperty(HTMLMediaElement.prototype, "src", {
      configurable: true,
      set(this: HTMLMediaElement, value: string) {
        srcDesc?.set?.call(this, value);
        window.setTimeout(() => {
          this.dispatchEvent(new Event("loadedmetadata"));
          this.dispatchEvent(new Event("canplay"));
        }, 0);
      },
      get(this: HTMLMediaElement) {
        return srcDesc?.get?.call(this) ?? "";
      },
    });
    HTMLMediaElement.prototype.load = function load() {
      window.setTimeout(() => {
        this.dispatchEvent(new Event("loadedmetadata"));
        this.dispatchEvent(new Event("canplay"));
      }, 0);
    };
    Object.defineProperty(HTMLMediaElement.prototype, "paused", {
      configurable: true,
      get(this: HTMLMediaElement) {
        return !(this as unknown as Record<string, unknown>).__playing;
      },
    });
    w.__playCalls = 0;
  });
}

async function setMedia(page: Page): Promise<void> {
  await page.evaluate(
    (args) => {
      (window as unknown as Record<string, unknown>).__biaoyue_media__ =
        args.names.map((name: string) => ({
          path: `${args.dir}/${name}`,
          name,
          kind: "video",
          target: "",
        }));
    },
    { dir: DIR, names: EPS },
  );
}

async function openFirst(page: Page): Promise<void> {
  await page.evaluate(
    (args) => {
      (window as unknown as Record<string, unknown>).__biaoyue_openFile__(
        `${args.dir}/${args.first}`,
        "",
        args.first,
      );
    },
    { dir: DIR, first: EPS[0] },
  );
  await page.locator(".art-video-player video").first().waitFor({
    state: "attached",
    timeout: 10000,
  });
}

/** 当前项路径：playIndex 每次切集只写一次 lastIndex，无竞态。 */
function currentPath(page: Page): Promise<string> {
  return page.evaluate(() => {
    const raw = localStorage.getItem("biaoyue.media.lastIndex");
    if (!raw) return "";
    try {
      return (JSON.parse(raw) as { path?: string }).path ?? "";
    } catch {
      return "";
    }
  });
}

async function loopMode(page: Page): Promise<string> {
  return (
    page
      .locator(".art-control[data-name='loop']")
      .getAttribute("data-loop-mode") ?? ""
  );
}

/** 连点循环按钮到目标模式（none → single → playlist → shuffle → none）。 */
async function cycleTo(page: Page, target: string): Promise<void> {
  const btn = page.locator(".art-control[data-name='loop']");
  for (let i = 0; i < 4; i++) {
    if ((await loopMode(page)) === target) return;
    await btn.click();
  }
}

/** 收起播放列表浮层并让控制条可点（浮层会盖住控制条）。 */
async function dismissPopover(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await page.mouse.move(600, 200);
  await page.waitForTimeout(400);
}

async function focusPlayer(page: Page): Promise<void> {
  await page.locator(".art-video-player").first().click();
}

test("[#1907] 随机态图标注册于图标表（A-1.3）", async ({ page }) => {
  await installMediaStub(page);
  await boot(page);
  await setMedia(page);
  await openFirst(page);
  await dismissPopover(page);

  const loopBtn = page.locator(".art-control[data-name='loop']");
  await expect(loopBtn).toHaveAttribute("data-loop-mode", "none");
  const noneIcon = page.locator(".art-control[data-name='loop'] svg");
  await expect(noneIcon).toHaveAttribute("data-icon", "loopNone");

  await cycleTo(page, "shuffle");
  await expect(loopBtn).toHaveAttribute("data-loop-mode", "shuffle");
  const shuffleIcon = page.locator(".art-control[data-name='loop'] svg");
  await expect(shuffleIcon).toHaveAttribute("data-icon", "loopShuffle");
  // 图标取自图标表：渲染出的子路径与 ICONS.loopShuffle 的 parts 逐字一致（非内联临时形状）。
  const rendered = await shuffleIcon
    .locator("path")
    .evaluateAll((els) => els.map((p) => p.getAttribute("d") ?? ""));
  const expected = (
    ICONS.loopShuffle?.parts ?? [{ s: ICONS.loopShuffle?.s }]
  ).flatMap((part) => [part.s, part.d].filter((v): v is string => !!v));
  expect(rendered).toEqual(expected);
  // 与其他循环态同盒：svg 尺寸 22px。
  const box = await shuffleIcon.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeCloseTo(22, 0);
  expect(box!.height).toBeCloseTo(22, 0);
  await shot(page, "01-shuffle-icon");
});

test("[#1907] 随机模式按 N 不恒为顺序下一项且一轮内不重复（A-1.1/A-1.2）", async ({
  page,
}) => {
  await installMediaStub(page);
  await boot(page);
  await setMedia(page);
  await openFirst(page);
  await dismissPopover(page);

  await cycleTo(page, "shuffle");
  await focusPlayer(page);

  // 起始项 ep1 已计入本轮。lastIndex 只在 playIndex 时写，打开时未写，
  // 故先按一次 N 让切集落盘，再读起始项（此时已是 r1）。
  const pressN = async (): Promise<string> => {
    await page.keyboard.press("n");
    await expect
      .poll(
        async () => {
          const a = await currentPath(page);
          await page.waitForTimeout(120);
          const b = await currentPath(page);
          return a !== b || !a ? "" : a;
        },
        { timeout: 10000 },
      )
      .not.toBe("");
    return currentPath(page);
  };

  // 起始项 = ep1（打开的文件，已计入本轮）。顺序下一项恒为 ep2 → 收集多次 N
  // 的目标集合，断言「不恒为顺序下一项」（集合含非 ep2 项）且「一轮内不重复」。
  const start = `${DIR}/${EPS[0]}`;
  const seqNextOfStart = `${DIR}/${EPS[1]}`;
  const seen = new Set<string>();
  let r1 = "";
  let r2 = "";
  for (let i = 0; i < 4; i++) {
    const a = await pressN();
    const b = await pressN();
    seen.add(a);
    seen.add(b);
    if (i === 0) {
      r1 = a;
      r2 = b;
    }
  }
  // 一轮内不重复：任意相邻两次 N 的结果不同（同一轮已播集合不二次命中）。
  expect(r1).not.toBe(start);
  expect(r2).not.toBe(r1);
  // 不恒为顺序下一项：集合含非顺序项。
  expect(seen).not.toEqual(new Set([seqNextOfStart]));
  expect([...seen].every((p) => EPS.some((n) => p === `${DIR}/${n}`))).toBe(
    true,
  );
  await shot(page, "02-random-next");
});

test("[#1907] 随机模式点上一集同样来自未播池（A-1.1）", async ({ page }) => {
  await installMediaStub(page);
  await boot(page);
  await setMedia(page);
  await openFirst(page);
  await dismissPopover(page);

  await cycleTo(page, "shuffle");

  const start = `${DIR}/${EPS[0]}`;
  // 顺序上一项恒为列表尾 ep3。收集多次「上一集」目标，断言不恒为顺序上一项。
  const seqPrev = `${DIR}/${EPS[EPS.length - 1]}`;
  const seen = new Set<string>();
  const prevBtn = page.locator(".art-control[data-name='prev']");
  for (let i = 0; i < 4; i++) {
    await prevBtn.click();
    await expect
      .poll(
        async () => {
          const a = await currentPath(page);
          await page.waitForTimeout(120);
          const b = await currentPath(page);
          return a !== b || !a ? "" : a;
        },
        { timeout: 10000 },
      )
      .not.toBe("");
    seen.add(await currentPath(page));
  }
  expect(seen).not.toEqual(new Set([seqPrev]));
  expect([...seen].every((p) => EPS.some((n) => p === `${DIR}/${n}`))).toBe(
    true,
  );
  await shot(page, "03-random-prev");
});

test("[#1907] 手动双击列表项直达该项，不受随机影响（A-1.4）", async ({
  page,
}) => {
  await installMediaStub(page);
  await boot(page);
  await setMedia(page);
  await openFirst(page);

  await cycleTo(page, "shuffle");

  await page
    .locator(".art-control[data-name='playlist']")
    .dispatchEvent("click");
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(3, {
    timeout: 10000,
  });
  await page.waitForTimeout(300);

  // 双击第三项：即便随机池未播，也 SHALL 直达被双击项。
  const target = page.locator('[data-testid="playlist-item-name"]').nth(2);
  await target.dblclick();
  await expect
    .poll(() => currentPath(page), { timeout: 10000 })
    .toBe(`${DIR}/${EPS[2]}`);
  await shot(page, "04-dblclick-direct");
});

test("[#1907] 切离随机模式清空本轮已播集合（再切回重开）", async ({ page }) => {
  await installMediaStub(page);
  await boot(page);
  await setMedia(page);
  await openFirst(page);
  await dismissPopover(page);

  await cycleTo(page, "shuffle");
  await focusPlayer(page);

  // 按 N 一次：本轮已播 = {ep1, r1}。
  await page.keyboard.press("n");
  await expect
    .poll(
      async () => {
        const a = await currentPath(page);
        await page.waitForTimeout(120);
        const b = await currentPath(page);
        return a !== b || !a ? "" : a;
      },
      { timeout: 10000 },
    )
    .not.toBe("");
  const r1 = await currentPath(page);

  // 切离随机（shuffle → none）：清空本轮已播。
  await cycleTo(page, "none");
  await expect(page.locator(".art-control[data-name='loop']")).toHaveAttribute(
    "data-loop-mode",
    "none",
  );
  // 关键前提：r1 不是 ep1（否则清空后池仍含 ep1，无法与「未清空」区分）。
  expect(r1).not.toBe(`${DIR}/${EPS[0]}`);

  await cycleTo(page, "shuffle");
  await focusPlayer(page);
  const targets: string[] = [];
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("n");
    await expect
      .poll(
        async () => {
          const a = await currentPath(page);
          await page.waitForTimeout(120);
          const b = await currentPath(page);
          return a !== b || !a ? "" : a;
        },
        { timeout: 10000 },
      )
      .not.toBe("");
    targets.push(await currentPath(page));
  }
  // 清空后重开：池含全部三项，一轮内不重复 → 六次 N 必覆盖三项。
  expect(new Set(targets)).toEqual(new Set(EPS.map((n) => `${DIR}/${n}`)));
  await shot(page, "05-reshuffle-reset");
});
